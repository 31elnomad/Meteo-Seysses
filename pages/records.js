// Page Records : un seul tableau, calculé dans le navigateur à partir des bilans journaliers (data/journaliers.csv, scripts/bilans.py)
(() => {
    const MONTHS = ["Janv.", "Févr.", "Mars", "Avril", "Mai", "Juin", "Juil.", "Août", "Sept.", "Oct.", "Nov.", "Déc."];
    const WINDS = ["N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE", "S", "SSO", "SO", "OSO", "O", "ONO", "NO", "NNO"];
    const HIGH = 1, LOW = -1, FULL_DAY = 250; // relevés pour qu'une journée soit jugée complète
    // groupe : lignes [nom, colonne du bilan, sens, unité, décimales, journée complète exigée]
    const ROWS = {
        "Température": [["Max la plus haute", "tmax", HIGH, "°C", 1], ["Min la plus basse", "tmin", LOW, "°C", 1], ["Min la plus haute", "tmin", HIGH, "°C", 1, true], ["Max la plus basse", "tmax", LOW, "°C", 1, true],
            ["Journée la plus chaude", "tmoy", HIGH, "°C", 1, true], ["Journée la plus froide", "tmoy", LOW, "°C", 1, true]],
        "Ressenti": [["Humidex max", "humidex_max", HIGH, "", 1], ["Windchill min", "ressenti_min", LOW, "°C", 1]],
        "Point de rosée": [["Le plus haut", "rosee_max", HIGH, "°C", 1], ["Le plus bas", "rosee_min", LOW, "°C", 1]],
        "Humidité": [["La plus haute", "humidite_max", HIGH, "%", 0], ["La plus basse", "humidite_min", LOW, "%", 0]],
        "Pression": [["La plus haute", "pression_max", HIGH, "hPa", 1], ["La plus basse", "pression_min", LOW, "hPa", 1]],
        "Vent": [["Rafale max", "rafale", HIGH, "km/h", 0], ["Vent moyen max (5 min)", "vent", HIGH, "km/h", 0]],
        "Pluie": [["En 1 heure", "pluie_1h", HIGH, "mm", 1], ["En un jour", "pluie", HIGH, "mm", 1], ["Cumul le plus fort", "total", HIGH, "mm", 1], ["Cumul le plus faible", "total", LOW, "mm", 1]]
    };
    const byId = id => document.getElementById(id);
    // Crée un élément avec son texte et sa classe
    const el = (tag, text, className) => { const node = document.createElement(tag); if (text !== undefined) node.textContent = text; if (className) node.className = className; return node; };
    // Nombre à la française
    const number = (value, digits) => value.toFixed(digits).replace(".", ",").replace("-", "−");
    // « 2026-12-31 » -> « 31/12/2026 » ; « 2026-12 » -> « 12/2026 »
    const french = date => date.split("-").reverse().join("/");
    // Direction en lettres ; les plus anciens relevés la donnent en degrés
    const compass = text => text === "" || Number.isNaN(Number(text)) ? text : WINDS[Math.round(Number(text) / 22.5) % 16];

    // Fichier -> une ligne par jour ; les nombres sont convertis, une case vide devient null
    function parse(text) {
        const [head, ...lines] = text.trim().split(/\r?\n/).map(line => line.split(","));
        return lines.map(values => Object.fromEntries(head.map((name, i) => [name, name === "date" || name === "rafale_dir" ? values[i] : values[i] === "" || values[i] === undefined ? null : Number(values[i])])));
    }

    // Record d'une colonne parmi des jours : { value, date, extra }, ou null ; à égalité, le plus ancien
    function record(days, [, column, sense, , , whole]) {
        const best = days.filter(day => Number.isFinite(day[column]) && (!whole || !day.partial && day.releves >= FULL_DAY)).reduce((top, day) => !top || (day[column] - top[column]) * sense > 0 ? day : top, null);
        return best && { value: best[column], date: best.date, extra: column === "rafale" ? compass(best.rafale_dir) : "" };
    }

    // Cumuls de pluie des mois complets, ou des années complètes : [{ date, value }]
    function totals(days, length) {
        const sums = new Map();
        days.filter(day => day.pluie !== null).forEach(day => { const key = day.date.slice(0, length), sum = sums.get(key) || { value: 0, count: 0 }; sum.value += day.pluie; sum.count++; sums.set(key, sum); });
        return [...sums].filter(([key, { count }]) => length === 4 ? count >= 353 : count >= new Date(Date.UTC(Number(key.slice(0, 4)), Number(key.slice(5, 7)), 0)).getUTCDate() - 1).map(([date, { value }]) => ({ date, value }));
    }
    // Cumul du mois ou de l'année en cours, journée en cours comprise ; null si rien n'est mesuré
    function soFar(days, date) {
        const list = days.filter(day => day.date.startsWith(date) && day.pluie !== null);
        return list.length ? { date, value: list.reduce((sum, day) => sum + day.pluie, 0), extra: "", running: true } : null;
    }
    // Cumul le plus fort ou le plus faible
    const extremeTotal = (list, sense) => list.reduce((top, item) => !top || (item.value - top.value) * sense > 0 ? item : top, null);

    // Une case : valeur, puis date qui mène aux relevés
    function cell(found, [, , , unit, digits], className) {
        const td = el("td", undefined, className);
        if (!found) { td.append(el("span", "—")); return td; }
        if (found.date.length === 10 && Date.now() - PARIS.time(found.date) < 8 * 86400000) td.classList.add("fresh"); // moins d'une semaine
        const link = el("a", french(found.date)), period = { 10: "quotidien", 7: "mensuel", 4: "annuel" }[found.date.length];
        link.href = `./graphiques.html?periode=${period}&date=${found.date}`;
        if (found.running) link.textContent = "en cours";
        td.append(el("strong", `${number(found.value, digits)}${unit ? ` ${unit}` : ""}${found.extra ? ` ${found.extra}` : ""}`), link);
        return td;
    }

    // Tableau pour une année, ou pour toutes ; première colonne : toute la période
    function show(days, year) {
        byId("records").classList.toggle("year", Boolean(year)); // le record d'une seule année n'est pas mis en couleur
        const chosen = year ? days.filter(day => day.date.startsWith(year)) : days, head = el("tr"), body = el("tbody"), thead = el("thead");
        const byMonth = MONTHS.map((_, i) => chosen.filter(day => Number(day.date.slice(5, 7)) === i + 1)), today = PARIS.day(Date.now()), month = today.slice(0, 7), now = year === today.slice(0, 4);
        // un mois ou une année en cours n'est pas un record : son cumul provisoire n'est montré que dans le tableau de l'année
        const months = totals(chosen, 7).filter(({ date }) => date !== month), years = totals(chosen, 4).filter(({ date }) => date !== today.slice(0, 4));
        head.append(el("th", "Record"), el("th", year ? `Année ${year}` : "Toutes les années", "whole"), ...MONTHS.map(name => el("th", name)));
        thead.append(head);
        Object.entries(ROWS).forEach(([group, rows]) => {
            const title = el("tr", undefined, "group"), filler = el("td");
            filler.colSpan = 13;
            title.append(el("th", group), filler);
            body.append(title);
            rows.filter(row => !(year && row[1] === "total" && row[2] === LOW)).forEach(row => { // une seule année : un seul cumul par mois
                const total = row[1] === "total", tr = el("tr");
                const all = total ? now ? soFar(chosen, year) : extremeTotal(years, row[2]) : record(chosen, row);
                const each = byMonth.map((list, i) => total ? now && i + 1 === Number(month.slice(5)) ? soFar(chosen, month) : extremeTotal(months.filter(({ date }) => Number(date.slice(5, 7)) === i + 1), row[2]) : record(list, row));
                const best = !total && all ? all.date : total ? (extremeTotal(each.filter(found => found && !found.running), row[2]) || {}).date : null;
                tr.append(el("th", total && year ? "Cumul" : row[0]), cell(all, row, "whole"), ...each.map(found => cell(found, row, found && found.date === best ? "best" : "")));
                body.append(tr);
            });
        });
        byId("records").replaceChildren(thead, body);
    }

    // Records battus depuis deux mois (data/records.json), du plus récent au plus ancien
    function showRecent(records) {
        if (!records.length) return;
        const box = byId("recent"), list = el("ul"), unit = (value, name) => `${String(value).replace(".", ",").replace("-", "−")}${name ? ` ${name}` : ""}`;
        [...records].reverse().forEach(({ date, nom, valeur, unite, portee, ancien, ancien_date }) => {
            const item = el("li", undefined, portee === "absolu" ? "station" : undefined), month = new Date(`${date.slice(0, 7)}-15T12:00:00Z`).toLocaleDateString("fr-FR", { month: "long", timeZone: "UTC" });
            item.append(el("strong", french(date)), ` : ${nom.toLowerCase()}, ${unit(valeur, unite)}. ${portee === "absolu" ? "Record de la station" : `Record de ${month}`.replace(/de ([ao])/, "d'$1")} (avant : ${unit(ancien, unite)}, ${french(ancien_date)}).`);
            list.append(item);
        });
        box.replaceChildren(el("summary", `🏆 Records battus depuis deux mois : ${records.length}`), list);
        box.hidden = false;
    }

    // Point de départ : charge les bilans et remplit le menu des années
    async function init() {
        const response = await fetch("../data/journaliers.csv", { cache: "no-cache" });
        if (!response.ok) throw new Error("Les bilans journaliers ne sont pas disponibles.");
        const days = parse(await response.text());
        // bilan provisoire de la journée en cours ; absent, les journées terminées suffisent
        const [current] = await fetch("../data/jour.csv", { cache: "no-cache" }).then(async answer => answer.ok ? parse(await answer.text()) : []).catch(() => []);
        if (current && current.date > days[days.length - 1].date) days.push({ ...current, partial: true });
        const years = [...new Set(days.map(day => day.date.slice(0, 4)))].reverse(), select = byId("year");
        select.replaceChildren(new Option("Toutes les années", ""), ...years.map(year => new Option(year, year)));
        byId("status").textContent = `Du ${french(days[0].date)} au ${french(days[days.length - 1].date)}${days[days.length - 1].partial ? " (journée en cours)" : ""}. Les relevés commencent mi-juin 2023 : de janvier à mai, l'année 2023 manque donc.`;
        select.addEventListener("change", () => show(days, select.value));
        show(days, "");
        fetch("../data/records.json", { cache: "no-cache" }).then(answer => answer.ok ? answer.json() : []).then(showRecent).catch(() => {}); // pas encore de fichier
    }
    init().catch(error => { byId("status").textContent = error.message; });
})();
