// Page Vigilances : un tableau jour × phénomène ; toucher une case montre les relevés et les prévisions de ce jour-là
(() => {
    const DATA = "../data", HOUR = 3600000, DAY = 24 * HOUR, PAGE = 40, SVG_NS = "http://www.w3.org/2000/svg";
    const { NAMES, COLORS, ORDER, capital } = VIGILANCE;
    const byId = id => document.getElementById(id);
    // Crée un élément HTML : balise, texte et classe CSS facultatifs
    const el = (tag, text, className) => {
        const node = document.createElement(tag);
        if (text !== undefined) node.textContent = text;
        if (className) node.className = className;
        return node;
    };
    // Crée un élément SVG avec ses attributs
    const svgEl = (tag, attrs, text) => {
        const node = document.createElementNS(SVG_NS, tag);
        Object.entries(attrs).forEach(([name, value]) => node.setAttribute(name, value));
        if (text !== undefined) node.textContent = text;
        return node;
    };
    const num = (value, digits = 0) => Number.isFinite(value) ? value.toFixed(digits).replace(".", ",").replace("-", "−") : "—";
    // Grandeurs tracées : nom, unité, décimales, regroupement dans l'heure, et résumé de la journée
    const GUST = { key: "GustStrength", label: "Rafales", unit: "km/h", digits: 0, hour: "max", best: Math.max, word: "maximum", zero: true };
    const RAIN = { key: "Rain", label: "Pluie cumulée", unit: "mm", digits: 1, hour: "sum", best: Math.max, word: "total", zero: true, total: true };
    const COLD = { key: "Temperature", label: "Température", unit: "°C", digits: 1, hour: "mean", best: Math.min, word: "minimum" };
    const HEAT = { ...COLD, best: Math.max, word: "maximum" };
    // Phénomène : colonne du tableau, valeur mesurée écrite dans la case, graphiques du détail
    const PHENOMENA = {
        "vent": { short: "Vent", value: day => [day.rafale, "km/h", 0], charts: [GUST] },
        "pluie-inondation": { short: "Pluie", value: day => [day.pluie, "mm", 1], charts: [RAIN] },
        "orages": { short: "Orages", value: day => [day.pluie_1h, "mm/h", 1], charts: [RAIN, GUST] },
        "crues": { short: "Crues", value: day => [day.pluie, "mm", 1], charts: [RAIN] },
        "neige-verglas": { short: "Neige", value: day => [day.tmin, "°C", 1], charts: [COLD, RAIN] },
        "canicule": { short: "Canicule", value: day => [day.tmax, "°C", 1], charts: [HEAT] },
        "grand froid": { short: "Froid", value: day => [day.tmin, "°C", 1], charts: [COLD] }
    };
    const SOURCES = [["seen", "Observations", "#ffffff", ""], ["own", "V1.1", "#ff8c1a", "6 4"], ["arome", "AROME", "#4da3ff", ""], ["arpege", "ARPEGE", "#40e0b0", "2 3"]];

    // --- données ---
    const parse = text => {
        const lines = text.trim().split(/\r?\n/), names = lines[0].split(",");
        return lines.slice(1).map(line => { const values = line.split(","); return Object.fromEntries(names.map((name, i) => [name, values[i]])); });
    };
    // Tableau d'un fichier CSV, ou null s'il n'existe pas
    const table = async path => {
        const answer = await fetch(`${DATA}/${path}`, { cache: "no-cache" });
        if (answer.status === 404) return null;
        if (!answer.ok) throw new Error(`Chargement impossible (HTTP ${answer.status}).`);
        return parse(await answer.text());
    };
    const number = text => text === undefined || text === "" ? NaN : Number(text);
    const nextDate = date => new Date(Date.parse(`${date}T12:00Z`) + DAY).toISOString().slice(0, 10);
    const folder = date => `${date.slice(0, 4)}/${date.slice(5, 7)}/${date}`;
    const FRENCH = { Rafales: "GustStrength", "Température": "Temperature", "Pluie 5min": "Rain" }; // anciens fichiers
    // Relevés d'un jour, heure par heure : { GustStrength: 24 valeurs, … }
    async function observed(date) {
        const rows = await table(`${folder(date)}.csv`);
        if (!rows) return null;
        const hours = Array.from({ length: 24 }, () => ({ GustStrength: [], Temperature: [], Rain: [] }));
        rows.forEach(row => {
            const time = row.heure || row.Date || "", hour = Number(time.slice(11, 13));
            if (!time.startsWith(date) || !hours[hour]) return;
            Object.entries(hours[hour]).forEach(([key, list]) => { const value = number(row[key] ?? row[Object.keys(FRENCH).find(name => FRENCH[name] === key)]); if (Number.isFinite(value)) list.push(value); });
        });
        const sum = list => list.reduce((a, b) => a + b, 0), pick = (key, fn) => hours.map(hour => hour[key].length ? fn(hour[key]) : NaN);
        return { GustStrength: pick("GustStrength", list => Math.max(...list)), Temperature: pick("Temperature", list => sum(list) / list.length), Rain: pick("Rain", sum) };
    }
    // Lignes d'une prévision -> 24 valeurs par grandeur pour le jour demandé
    const hourly = (rows, date) => {
        const result = { GustStrength: Array(24).fill(NaN), Temperature: Array(24).fill(NaN), Rain: Array(24).fill(NaN) };
        rows.forEach(row => { if (row.heure.startsWith(date)) Object.keys(result).forEach(key => { result[key][Number(row.heure.slice(11, 13))] = number(row[key]); }); });
        return Object.values(result).some(list => list.some(Number.isFinite)) ? result : null;
    };
    let issues;
    // Émission à montrer : celle de 0 h ce jour-là, sinon la dernière qui couvre une partie du jour
    async function issueFor(date) {
        issues ||= fetch(`${DATA}/previsions/index.json`, { cache: "no-cache" }).then(answer => answer.ok ? answer.json() : []).then(list => list.map(path => path.split("/").pop().replace(".csv", "")).sort());
        const list = await issues;
        if (list.includes(`${date}_00`)) return `${date}_00`;
        const from = new Date(Date.parse(`${date}T12:00Z`) - DAY).toISOString().slice(0, 10);
        return list.filter(name => name > `${from}_00` && name < `${date}_24`).pop() || null;
    }
    const old = {};
    // Passé d'un modèle jusqu'en novembre 2026 : prévisions à très courte échéance mises bout à bout
    const past = name => old[name] ||= fetch(`${DATA}/modeles/historique/${name}.csv.gz`).then(async answer => {
        if (!answer.ok) throw new Error();
        return parse(await new Response(answer.body.pipeThrough(new DecompressionStream("gzip"))).text());
    }).catch(() => []);
    // AROME ou ARPEGE pour un jour
    async function model(name, date, issue) {
        const rows = issue && await table(`modeles/${name}/${folder(issue.slice(0, 10))}${issue.slice(10)}.csv`);
        const found = rows && hourly(rows, date);
        if (found) return { ...found, chained: false };
        const chained = hourly(await past(name), date);
        return chained && { ...chained, chained: true };
    }

    // --- détail d'une case ---
    // Graphique d'une grandeur sur la journée : relevés, V1.1, AROME, ARPEGE, et la vigilance en dessous
    function chart(variable, found, date, data, name) {
        const width = 420, height = 236, margin = { top: 12, right: 12, bottom: 36, left: 40 }, from = PARIS.time(date), to = PARIS.time(nextDate(date));
        // Série tracée : [heure, valeur] ; un cumul part de 0 et se lit à la fin de chaque heure
        const points = list => {
            if (!variable.total) return list.map((value, hour) => [hour + 0.5, value]).filter(([, value]) => Number.isFinite(value));
            let sum = 0;
            const known = list.map((value, hour) => [hour, value]).filter(([, value]) => Number.isFinite(value));
            return known.length ? [[known[0][0], 0], ...known.map(([hour, value]) => [hour + 1, sum += value])] : [];
        };
        const series = SOURCES.filter(([key]) => found[key]).map(([key, label, color, dash]) => ({ label, color, dash, points: points(found[key][variable.key]) })).filter(item => item.points.length);
        const card = el("article", undefined, "chart");
        card.append(el("h3", `${variable.label} (${variable.unit})`));
        if (!series.length) { card.append(el("p", "Ni relevé ni prévision pour ce jour.", "note")); return card; }
        const values = series.flatMap(item => item.points.map(([, value]) => value)), low = variable.zero ? 0 : Math.min(...values), high = Math.max(...values, low + 1);
        const step = [0.5, 1, 2, 5, 10, 20, 50].find(size => (high - low) / size <= 5) || 100, lo = Math.floor(low / step) * step, hi = Math.ceil(high / step) * step;
        const px = hour => margin.left + hour / 24 * (width - margin.left - margin.right), py = value => margin.top + (1 - (value - lo) / (hi - lo)) * (height - margin.top - margin.bottom);
        const svg = svgEl("svg", { viewBox: `0 0 ${width} ${height}`, role: "img", "aria-label": `${variable.label} du ${date.split("-").reverse().join("/")}, observations et prévisions` });
        for (let value = lo; value <= hi + 1e-9; value += step) svg.append(svgEl("line", { x1: margin.left, x2: width - margin.right, y1: py(value), y2: py(value), stroke: "#3b4652", "stroke-width": 0.5 }), svgEl("text", { x: margin.left - 6, y: py(value) + 4, "text-anchor": "end", "font-size": 12, fill: "#b7c0ca" }, num(value, step < 1 ? 1 : 0)));
        for (let hour = 0; hour <= 24; hour += 3) svg.append(svgEl("text", { x: px(hour), y: height - 8, "text-anchor": "middle", "font-size": 12, fill: "#b7c0ca" }, `${hour} h`));
        [...series].reverse().forEach(({ points: list, color, dash }) => svg.append(svgEl("polyline", { points: list.map(([x, y]) => `${px(x)},${py(y)}`).join(" "), fill: "none", stroke: color, "stroke-width": color === "#ffffff" ? 2.8 : 2.2, "stroke-dasharray": dash, "stroke-linejoin": "round" })));
        VIGILANCE.strip(svg, VIGILANCE.only(data, name), from, to, t => px((t - from) / (to - from) * 24), height - margin.bottom + 4, 7, true);
        const legend = el("div", undefined, "legend");
        series.forEach(({ label, color, points: list }) => { const item = el("span", `${label} : ${num(variable.best(...list.map(([, value]) => value)), variable.digits)}`); item.style.setProperty("--c", color); legend.append(item); });
        card.append(svg, legend, el("p", `À côté du nom : ${variable.word} de la journée, en ${variable.unit}${variable.hour === "mean" ? " (moyennes horaires)" : ""}.`, "note"));
        return card;
    }
    // Ouvre le détail d'une case
    async function open(data, date, name) {
        const box = byId("detail"), from = PARIS.time(date), to = PARIS.time(nextDate(date)), mine = VIGILANCE.only(data, name), { color } = VIGILANCE.worst(mine, from, to);
        const clock = t => t === to ? "minuit" : `${PARIS.hour(t)} h${PARIS.minute(t) === "00" ? "" : ` ${PARIS.minute(t)}`}`;
        const head = el("h2", new Date(`${date}T12:00Z`).toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).replace(/ 1 /, " 1er ")), tag = el("span", `${capital(name)} : ${NAMES[color]}`, "tag");
        tag.style.setProperty("--v", COLORS[color]);
        if (color === 4) tag.style.color = "#fff";
        const hours = el("p", VIGILANCE.segments(mine, from, to).filter(s => s.color >= 2).map((s, i) => `${i ? NAMES[s.color] : capital(NAMES[s.color])} de ${clock(s.from)} à ${clock(s.to)}`).join(", "), "note"), body = el("div"), links = el("div", undefined, "links"), close = el("button", "Fermer", "more");
        body.append(el("p", "Chargement…", "note"));
        close.type = "button";
        close.addEventListener("click", () => box.close());
        box.replaceChildren(head, tag, hours, body, links, close);
        box.dataset.cell = `${date}=${name}`;
        if (!box.open) box.showModal();
        box.scrollTop = 0;
        history.replaceState(null, "", `#${date}=${encodeURIComponent(name)}`);
        try {
            const issue = await issueFor(date);
            const [seen, rows, arome, arpege] = await Promise.all([observed(date), issue ? table(`previsions/${folder(issue.slice(0, 10))}${issue.slice(10)}.csv`) : null, model("arome", date, issue), model("arpege", date, issue)]);
            if (box.dataset.cell !== `${date}=${name}`) return; // une autre case a été ouverte entre-temps
            const found = { seen, own: rows && hourly(rows, date), arome, arpege }, notes = [];
            if (!seen) notes.push(date > PARIS.day(Date.now()) ? "Pas encore d'observations." : "Pas de relevés ce jour-là.");
            if (found.own) notes.push(`V1.1 : prévision de ${Number(issue.slice(11))} h${issue.startsWith(date) ? "" : " la veille"}.`); else notes.push("V1.1 : pas de prévision archivée (elle commence en janvier 2026).");
            if (arome?.chained || arpege?.chained) notes.push("AROME et ARPEGE : suite de prévisions à très courte échéance, plus faciles qu'une vraie prévision de 24 h."); else if (arome || arpege) notes.push("AROME et ARPEGE : ce qui était disponible au même moment que la V1.1."); else notes.push("AROME et ARPEGE : pas de données.");
            if (PHENOMENA[name].charts.includes(GUST)) notes.push("Les modèles donnent les rafales en terrain dégagé ; la station est abritée.");
            if (name === "crues") notes.push("La station ne mesure pas le niveau des rivières : voici la pluie.");
            if (name === "neige-verglas") notes.push("La station ne mesure pas la neige : voici la température et la pluie.");
            body.replaceChildren(...PHENOMENA[name].charts.map(variable => chart(variable, found, date, data, name)), el("p", notes.join(" "), "note"));
            const link = (href, text) => { const node = el("a", text); node.href = href; links.append(node); };
            if (seen) link(`./graphiques.html?periode=quotidien&date=${date}`, "Tous les relevés du jour");
            if (found.own) link(`./prevision.html?emission=${issue}`, "La prévision en détail");
        } catch (error) { body.replaceChildren(el("p", error.message || "Chargement impossible.", "note")); }
    }

    // --- tableau ---
    async function init() {
        const [data, days] = await Promise.all([VIGILANCE.all(), table("journaliers.csv")]);
        if (!data) throw new Error("Vigilance indisponible.");
        const measured = new Map((days || []).map(day => [day.date, Object.fromEntries(Object.entries(day).map(([key, value]) => [key, number(value)]))]));
        // Jours avec au moins un phénomène en jaune ou plus, du plus récent au plus ancien
        const rows = [];
        for (let date = PARIS.day(data.from); PARIS.time(date) < data.to; date = nextDate(date)) {
            const from = PARIS.time(date), to = PARIS.time(nextDate(date)), names = VIGILANCE.active(data, from, to).filter(name => PHENOMENA[name]);
            if (names.length) rows.unshift({ date, colors: Object.fromEntries(names.map(name => [name, VIGILANCE.worst(VIGILANCE.only(data, name), from, to).color])) });
        }
        const year = byId("year"), phenomenon = byId("phenomenon"), level = byId("level"), more = byId("more");
        year.append(new Option("Toutes", ""), ...[...new Set(rows.map(row => row.date.slice(0, 4)))].map(text => new Option(text, text)));
        phenomenon.append(new Option("Tous", ""), ...ORDER.map(name => new Option(capital(name), name)));
        let shown = PAGE;
        const today = PARIS.day(Date.now());
        const draw = () => {
            const names = phenomenon.value ? [phenomenon.value] : ORDER, least = Number(level.value);
            const list = rows.filter(row => row.date.startsWith(year.value) && names.some(name => row.colors[name] >= least));
            const head = el("tr"), thead = el("thead"), tbody = el("tbody");
            head.append(el("th", "Jour"), ...names.map(name => el("th", PHENOMENA[name].short)));
            thead.append(head);
            list.slice(0, shown).forEach(({ date, colors }) => {
                const line = el("tr"), label = date === today ? "Aujourd'hui" : date > today ? "Demain" : new Date(`${date}T12:00Z`).toLocaleDateString("fr-FR", { day: "numeric", month: "short", year: "2-digit", timeZone: "UTC" });
                line.append(el("th", label));
                names.forEach(name => {
                    const cell = el("td"), color = colors[name];
                    if (color) {
                        const button = el("button", capital(NAMES[color]), color === 4 ? "red" : undefined), day = measured.get(date), [value, unit, digits] = day ? PHENOMENA[name].value(day) : [NaN];
                        button.type = "button";
                        button.style.setProperty("--v", COLORS[color]);
                        if (Number.isFinite(value)) button.append(el("small", `${num(value, digits)} ${unit}`));
                        button.setAttribute("aria-label", `${label}, ${name} : ${NAMES[color]}. Voir le détail`);
                        button.addEventListener("click", () => open(data, date, name));
                        cell.append(button);
                    }
                    line.append(cell);
                });
                tbody.append(line);
            });
            byId("table").replaceChildren(thead, tbody);
            const count = color => list.filter(row => Math.max(...names.map(name => row.colors[name] || 0)) === color).length;
            byId("status").textContent = list.length ? `${list.length} jour${list.length > 1 ? "s" : ""} : ${[4, 3, 2].filter(count).map(color => `${count(color)} en ${NAMES[color]}`).join(", ")}.` : "Aucun jour pour ces choix.";
            more.hidden = list.length <= shown;
            more.textContent = `Afficher plus de jours (${list.length - Math.min(shown, list.length)} restants)`;
        };
        [year, phenomenon, level].forEach(select => select.addEventListener("change", () => { shown = PAGE; draw(); }));
        more.addEventListener("click", () => { shown += 100; draw(); });
        byId("detail").addEventListener("close", () => history.replaceState(null, "", location.pathname));
        byId("detail").addEventListener("click", event => { if (event.target === event.currentTarget) event.currentTarget.close(); }); // toucher à côté ferme
        draw();
        // #AAAA-MM-JJ=vent ouvre directement une case
        const [date, name] = decodeURIComponent(location.hash.slice(1)).split("=");
        if (rows.some(row => row.date === date && row.colors[name])) open(data, date, name);
    }
    init().catch(error => { byId("status").textContent = error.message || "Chargement impossible."; });
})();
