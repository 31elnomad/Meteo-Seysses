// Bandeaux affichés sous le menu : données en retard, capteurs qui ne suivent plus AROME (scripts/controle.py),
// et records battus (data/records.json, scripts/bilans.py).
// Rien ne s'affiche si tout va bien.
(() => {
    const DATA = new URL("../data/", document.currentScript.src).href, SENSORS_PAGE = new URL("capteurs.html", document.currentScript.src).href, RECORDS_PAGE = new URL("records.html", document.currentScript.src).href, HOUR = 3600000;
    // Télécharge un fichier du dossier data ; erreur s'il n'existe pas
    const get = async path => { const response = await fetch(DATA + path, { cache: "no-cache" }); if (!response.ok) throw new Error(path); return response; };
    // Découpe un instant en année, mois, jour, heure et minute, à l'heure de Paris
    const parts = time => Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris", hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" })
        .formatToParts(time).map(({ type, value }) => [type, value]));
    // « AAAA-MM-JJ HH:MM » à l'heure de Paris -> instant, quel que soit le fuseau de l'appareil
    const paris = text => {
        const utc = Date.parse(`${text.slice(0, 10)}T${text.slice(11, 16)}:00Z`), p = parts(utc);
        return utc - (Date.parse(`${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:00Z`) - utc);
    };
    // Dernier élément d'une liste
    const last = list => list[list.length - 1];

    // Heure du dernier relevé de la station : on remonte jusqu'à 3 jours en arrière
    async function station() {
        for (const back of [0, 24, 48, 72]) { // aujourd'hui, sinon les jours précédents
            const { year, month, day } = parts(Date.now() - back * HOUR);
            try {
                const lines = (await (await get(`${year}/${month}/${year}-${month}-${day}.csv`)).text()).trim().split("\n");
                if (lines.length > 1) return Date.parse(last(lines).split(",")[0].replace(" ", "T"));
            } catch { /* pas de fichier ce jour-là */ }
        }
        return 0;
    }
    // Liste des prévisions V1.1.1 archivées
    const forecasts = () => get("previsions/index.json").then(response => response.json());
    // Heure d'émission de la dernière prévision V1.1.1
    const own = async () => { const path = last(await forecasts()); return paris(`${path.slice(8, 18)} ${path.slice(19, 21)}:00`); };
    // Prépare la recherche du dernier réseau AROME ou ARPEGE : on regarde les 4 dernières prévisions
    const model = name => async () => {
        for (const path of (await forecasts()).slice(-4).reverse()) {
            try { return Date.parse(`${(await (await get(`modeles/${name}/${path}`)).text()).split("\n")[1].split(",")[1].slice(0, 16).replace(" ", "T")}:00Z`); } catch { /* pas encore téléchargé */ }
        }
        return 0;
    };
    // Heure de départ du dernier réseau PE-AROME
    const ensemble = async () => paris(last(await (await get("modeles/pe-arome/index.json")).json())[0]);
    // Heure de départ du dernier réseau AROME-PI
    const nowcast = async () => {
        for (const back of [0, 6]) { // un changement de mois peut laisser le dossier courant vide
            const month = new Date(Date.now() - back * HOUR).toISOString().slice(0, 7).replace("-", "/");
            try { const name = last(await (await get(`modeles/arome-pi/${month}/index.json`)).json()); return Date.parse(`${name.slice(0, 10)}T${name.slice(11, 13)}:00:00Z`); } catch { /* mois précédent */ }
        }
        return 0;
    };
    // Heure du dernier départ d'une de nos PI ; un fichier par journée UTC
    const ownNowcast = folder => async () => {
        for (const back of [0, 24]) { // juste après minuit, le fichier du jour n'existe pas encore
            const day = new Date(Date.now() - back * HOUR).toISOString().slice(0, 10);
            try { const name = last((await (await get(`previsions/pi/${folder}${day.slice(0, 4)}/${day.slice(5, 7)}/${day}.csv`)).text()).trim().split(/\r?\n/)); return Date.parse(`${name.slice(0, 10)}T${name.slice(11, 13)}:00:00Z`); } catch { /* veille */ }
        }
        return 0;
    };
    // Dernier relevé des stations Météo-France proches ; un fichier par journée UTC
    const neighbours = async () => {
        for (const back of [0, 24]) {
            const day = new Date(Date.now() - back * HOUR).toISOString().slice(0, 10);
            try { const line = last((await (await get(`stations/${day.slice(0, 4)}/${day.slice(5, 7)}/${day}.csv`)).text()).trim().split(/\r?\n/)); return Date.parse(`${line.slice(0, 10)}T${line.slice(11, 16)}:00Z`); } catch { /* veille */ }
        }
        return 0;
    };
    // âge à partir duquel le retard n'est plus normal (h) : délai de publication + intervalle + marge
    const SOURCES = [["Station", station, 1, "dernier relevé"], ["V1.1.1", own, 7.5, "dernière prévision"], ["AROME", model("arome"), 13, "dernier réseau"],
        ["ARPEGE", model("arpege"), 18, "dernier réseau"], ["PE-AROME", ensemble, 17, "dernier réseau"], ["AROME-PI", nowcast, 5, "dernier réseau"], ["PI V1.1.1", ownNowcast(""), 4, "dernier départ"], ["PI V1.1.6", ownNowcast("v1-1-6/"), 4, "dernier départ"], ["PI V1.2.2", ownNowcast("v1-2-2/"), 4, "dernier départ"], ["PI V1.3.1", ownNowcast("v1-3-1/"), 4, "dernier départ"], ["PI V1.3.3", ownNowcast("v1-3-3/"), 4, "dernier départ"], ["Stations Météo-France", neighbours, 5, "dernier relevé"]];

    // Âge d'une donnée en clair : « il y a 1 h 35 » ou « il y a 3 jours »
    const age = time => { const hours = (Date.now() - time) / HOUR; return hours < 48 ? `il y a ${Math.floor(hours)} h${hours < 5 ? ` ${String(Math.floor(hours % 1 * 60)).padStart(2, "0")}` : ""}` : `il y a ${Math.floor(hours / 24)} jours`; };
    // Compare l'âge de chaque source à sa limite
    async function check() {
        const late = (await Promise.all(SOURCES.map(async ([name, find, limit, what]) => {
            try {
                const time = await find();
                return Date.now() - time > limit * HOUR ? `${name} : ${time ? `${what} ${age(time)}` : "aucune donnée récente"}` : null;
            } catch { return null; } // réseau coupé chez le visiteur : ce n'est pas une panne des données
        }))).filter(Boolean);
        show("alerte", "⚠️ Données en retard", late);
    }
    // Modules dont la pile est à 15 % ou moins au dernier relevé (data/modules.csv)
    async function lowBatteries() {
        try {
            const rows = (await (await get("modules.csv")).text()).trim().split(/\r?\n/).slice(1).map(line => line.split(","));
            return rows.filter(([date, , battery]) => date === last(rows)[0] && battery !== "" && Number(battery) <= 15).map(([, name, battery]) => ({ name, battery }));
        } catch { return []; } // pas encore de relevé
    }
    // Capteurs en alerte d'après le contrôle de la nuit
    async function checkSensors() {
        try {
            const { capteurs } = await (await get("controle.json")).json(), found = capteurs.filter(sensor => sensor.texte);
            if (location.pathname.endsWith("/capteurs.html")) return; // la page le dit déjà
            // une seule ligne : les noms, et le détail dans la page Capteurs
            const names = [...(await lowBatteries()).map(({ name }) => `pile de ${name}`), ...found.map(sensor => sensor.nom.toLowerCase())], link = document.createElement("a");
            link.href = SENSORS_PAGE;
            link.textContent = `⚠️ À vérifier : ${names.join(", ")}`;
            link.style.color = "inherit";
            show("alerte-capteurs", "", names.length ? [link] : [], "background:#5a3a10;border-bottom:1px solid #ff8c1a;color:#ffe0b8;padding:5px 12px;font-size:13px");
        } catch { /* pas encore de contrôle, ou réseau coupé */ }
    }
    // Records battus : ceux de toute la période pendant deux jours, ceux du mois pendant une journée
    async function checkRecords() {
        try {
            const records = await (await get("records.json")).json(), day = time => { const p = parts(time); return `${p.year}-${p.month}-${p.day}`; };
            const today = day(Date.now()), yesterday = day(Date.now() - 24 * HOUR);
            const recent = records.filter(({ date, portee, complet }) => date === today || date === yesterday && (portee === "absolu" || complet));
            const last = new Map(recent.map(record => [record.nom + record.portee, record])); // battu deux jours de suite : seulement le dernier
            const number = value => String(value).replace(".", ",").replace("-", "−"), french = date => date.split("-").reverse().join("/");
            const month = date => new Date(`${date.slice(0, 7)}-15T12:00:00Z`).toLocaleDateString("fr-FR", { month: "long", timeZone: "UTC" });
            const line = ({ date, nom, valeur, unite, portee, ancien, ancien_date }) => {
                const with_unit = value => `${number(value)}${unite ? ` ${unite}` : ""}`;
                return `${date === today ? "Aujourd'hui" : "Hier"}, ${nom.toLowerCase()} : ${with_unit(valeur)}${portee === "absolu" ? "" : `, record pour ${/^[ao]/.test(month(date)) ? "un mois d'" : "un mois de "}${month(date)}`} (avant : ${with_unit(ancien)}, ${ancien_date.length === 10 ? "le " : "en "}${french(ancien_date)})`;
            };
            // Un bandeau par sorte de record : violet pour la station, vert pour le mois ; le dernier affiché se place au-dessus
            [["mois", "du mois", "background:#1f3d33;border-bottom:1px solid #4fc38a;color:#d5f5e4"],
             ["absolu", "de la station", "background:#3b2a5c;border-bottom:1px solid #b18cff;color:#eadfff"]].forEach(([scope, label, colors]) => {
                const lines = [...last.values()].filter(({ portee }) => portee === scope).map(line), link = document.createElement("a");
                link.href = RECORDS_PAGE;
                link.textContent = "Voir les records";
                link.style.color = "#8ecbff";
                show(`alerte-records-${scope}`, `🏆 ${lines.length > 1 ? "Records" : "Record"} ${label} ${lines.length > 1 ? "battus" : "battu"}`, lines.length ? [...lines, link] : [], colors);
            });
        } catch { /* pas encore de fichier, ou réseau coupé */ }
    }
    // Affiche, met à jour ou retire un bandeau
    function show(id, heading, lines, colors = "background:#5a3a10;border-bottom:1px solid #ff8c1a;color:#ffe0b8") {
        let banner = document.getElementById(id);
        if (!lines.length) { banner?.remove(); return; }
        if (!banner) {
            banner = document.createElement("div");
            banner.id = id;
            banner.setAttribute("role", "status");
            banner.style.cssText = `margin:0;padding:10px 16px;font-size:14px;line-height:1.5;text-align:center;${colors}`;
            (document.getElementById("vigilance-banner") || document.querySelector("nav")).after(banner); // la vigilance reste au-dessus
        }
        const title = document.createElement("strong");
        title.textContent = heading;
        banner.replaceChildren(...(heading ? [title] : []), ...lines.map(text => { const line = document.createElement("div"); line.append(text); return line; }));
    }
    check();
    checkSensors();
    checkRecords();
    setInterval(() => { check(); checkRecords(); }, 5 * 60000);
})();
