// Page Capteurs : lit data/controle.json, écrit chaque nuit par scripts/controle.py, et data/journal.json, rempli à la main
(() => {
    const SVG_NS = "http://www.w3.org/2000/svg", DAY = 86400000, WIDTH = 420;
    const ALERT = "#ff8c1a", BREAK = "#ffd9a8", EVENT = "#8ecbff", GRID = "#3b4652", TEXT = "#b7c0ca";
    const MODELS = [["AROME", "#4da3ff", 1], ["ARPEGE", "#40e0b0", 2]]; // nom, couleur, colonne du suivi mensuel
    const byId = id => document.getElementById(id);
    // Crée un élément avec son texte et sa classe
    const el = (tag, text, className) => { const node = document.createElement(tag); if (text !== undefined) node.textContent = text; if (className) node.className = className; return node; };
    // Crée un élément SVG avec ses attributs
    const svgEl = (tag, attrs, text) => { const node = document.createElementNS(SVG_NS, tag); Object.entries(attrs).forEach(([k, v]) => node.setAttribute(k, v)); if (text !== undefined) node.textContent = text; return node; };
    // Nombre à la française, avec son signe si demandé
    const number = (value, digits, sign = false) => `${value < 0 ? "−" : sign && value > 0 ? "+" : ""}${Math.abs(value).toFixed(digits).replace(".", ",")}`;
    // « 2026-12-31 » -> « 31/12/2026 »
    const french = day => day.split("-").reverse().join("/");
    // « 2026-12 » -> « décembre 2026 »
    const monthName = month => new Date(`${month}-15T12:00:00Z`).toLocaleDateString("fr-FR", { month: "long", year: "numeric", timeZone: "UTC" });
    // Décimales utiles pour un paramètre
    const digits = key => key === "D" || key === "R" ? 0 : 1;
    // Relevés du mois d'une date, sur la page Observations
    const readings = day => `./graphiques.html?periode=mensuel&date=${day.slice(0, 7)}`;

    // --- état actuel : une ligne par capteur ---
    function showSensors(sensors) {
        byId("sensors").replaceChildren(...sensors.map(sensor => {
            const row = el("div", undefined, "sensor"), { cle, etat, unite } = sensor;
            const [text, className] = etat === "ok" ? [cle === "C" ? "✓ Normal" : "✓ Suit AROME", "state good"] : etat === "inconnu" ? ["Pas assez de mesures", "state"]
                : etat === "rupture" ? [`⚠️ Rupture vers le ${french(sensor.depuis)}`, "state bad"] : [etat === "plancher" ? "⚠️ Ne descend plus" : "⚠️ Ne suit plus AROME", "state bad"];
            const figures = etat === "inconnu" ? "" : cle === "C" ? `${number(sensor.part, 1)} % des relevés à 0 ou 1 km/h en 30 jours${etat === "ok" ? "" : ` · signalé depuis le ${french(sensor.depuis)}`}` : cle === "R" ? `${number(sensor.station, 0)} mm en 30 jours, contre ${number(sensor.modele, 0)} mm pour AROME`
                : `Écart ${number(sensor.ecart, digits(cle), true)}${unite === "°" ? "°" : ` ${unite}`}${sensor.correlation === undefined ? "" : ` · accord ${number(sensor.correlation, 2)}`}${etat === "accord" ? ` · signalé depuis le ${french(sensor.depuis)}` : ""}`;
            row.append(el("strong", sensor.nom), el("span", text, className), el("span", figures, "figures"));
            return row;
        }));
    }

    // Phrase décrivant une alerte ; `last` : dernier jour contrôlé
    function describe(alert, last) {
        const current = Date.parse(last) - Date.parse(alert.fin) <= 5 * DAY;
        const when = current ? `depuis le ${french(alert.debut)}` : `du ${french(alert.debut)} au ${french(alert.fin)}`;
        if (alert.etat === "plancher") return `${current ? "ne descend plus" : "ne descendait plus"} à 0 ou 1 km/h ${when}`;
        return alert.etat === "accord" ? `${current ? "ne suit plus" : "ne suivait plus"} AROME ${when}` : `rupture ${alert.rupture ? `vers le ${french(alert.rupture)}, signalée ` : "signalée "}${when}`;
    }

    // Début et fin (instants) d'une date du journal : « 2026 », « 2026-06 » ou « 2026-06-18 »
    function limits(date) {
        const [year, month, day] = date.split("-").map(Number);
        return [Date.UTC(year, (month || 1) - 1, day || 1), day ? Date.UTC(year, month - 1, day + 1) : month ? Date.UTC(year, month, 1) : Date.UTC(year + 1, 0, 1)];
    }
    // La même date en clair
    const dateText = date => date.length === 4 ? date : date.length === 7 ? monthName(date) : french(date);

    // --- frise : une ligne par capteur, une bande par alerte, un trait au jour estimé de la rupture ---
    function showTimeline(sensors, alerts, last, journal) {
        const start = Date.parse("2024-04-01"), end = Date.parse(last) + DAY, left = 106, line = 24, top = 6 + (journal.length ? line : 0), height = top + sensors.length * line;
        // Date -> position horizontale
        const x = time => left + (time - start) / (end - start) * (WIDTH - left - 6);
        const svg = svgEl("svg", { viewBox: `0 0 ${WIDTH} ${height + 20}`, role: "img", "aria-label": "Alertes de chaque capteur depuis avril 2024" });
        for (let year = 2024, month = 3; Date.UTC(year, month, 1) < end; month += 3) {
            const time = Date.UTC(year, month, 1), date = new Date(time), january = date.getUTCMonth() === 0;
            svg.append(svgEl("line", { x1: x(time), x2: x(time), y1: top, y2: height, stroke: january ? "#66717d" : GRID, "stroke-width": january ? 1 : 0.5 }));
            if (january) svg.append(svgEl("text", { x: x(time), y: height + 14, "text-anchor": "middle", "font-size": 12, fill: TEXT }, date.getUTCFullYear()));
        }
        if (journal.length) {
            svg.append(svgEl("text", { x: 0, y: 20, "font-size": 12, fill: EVENT }, "Journal"), svgEl("line", { x1: 0, x2: WIDTH, y1: top, y2: top, stroke: GRID, "stroke-width": 0.5 }));
            journal.forEach(({ date, texte }, i) => {
                const [from, to] = limits(date).map(time => x(Math.min(Math.max(time, start), end))), middle = (from + to) / 2, mark = svgEl("g", {});
                mark.append(svgEl("title", {}, `${dateText(date)} : ${texte}`));
                if (date.length < 10) mark.append(svgEl("rect", { x: from + 2, y: 14, width: Math.max(2, to - from - 4), height: 4, rx: 2, fill: EVENT, opacity: 0.45 })); // date incertaine : toute la période
                mark.append(svgEl("circle", { cx: middle, cy: 16, r: 8, fill: EVENT }), svgEl("text", { x: middle, y: 20, "text-anchor": "middle", "font-size": 11, "font-weight": 700, fill: "#1b1f24" }, i + 1));
                if (date.length === 10) mark.append(svgEl("line", { x1: middle, x2: middle, y1: 24, y2: height, stroke: EVENT, "stroke-width": 1, "stroke-dasharray": "2 3" }));
                svg.append(mark);
            });
        }
        sensors.forEach(({ cle, nom }, i) => {
            const y = top + i * line;
            svg.append(svgEl("line", { x1: 0, x2: WIDTH, y1: y + line, y2: y + line, stroke: GRID, "stroke-width": 0.5 }),
                svgEl("text", { x: 0, y: y + 16, "font-size": 12, fill: "#e6e6e6" }, nom.replace(" du vent", "")));
            alerts.filter(alert => alert.cle === cle).forEach(alert => {
                const from = x(Date.parse(alert.debut)), wide = Math.max(4, x(Date.parse(alert.fin) + DAY) - from), first = alert.rupture ? x(Date.parse(alert.rupture)) : from;
                const link = svgEl("a", { href: readings(alert.rupture || alert.debut) });
                link.append(svgEl("title", {}, `${nom} : ${describe(alert, last)}`),
                    svgEl("rect", { x: first - 6, y, width: from + wide - first + 12, height: line, fill: "transparent" }), // zone plus large, pour le doigt
                    svgEl("rect", { x: from, y: y + 6, width: wide, height: 12, rx: 2, fill: ALERT }));
                if (alert.rupture) link.append(svgEl("line", { x1: first, x2: first, y1: y + 3, y2: y + 21, stroke: BREAK, "stroke-width": 2, "stroke-dasharray": "3 2" }));
                svg.append(link);
            });
        });
        byId("timeline").replaceChildren(svg);
        byId("journal").replaceChildren(...journal.map(({ date, texte }) => { const item = el("li"); item.append(el("strong", dateText(date)), ` : ${texte}`); return item; }));
        byId("journal-box").hidden = !journal.length;
        const names = Object.fromEntries(sensors.map(({ cle, nom }) => [cle, nom]));
        byId("episodes").replaceChildren(...[...alerts].reverse().map(alert => {
            const item = el("li", `${names[alert.cle]} : ${describe(alert, last)}. `), link = el("a", "Relevés");
            link.href = readings(alert.rupture || alert.debut);
            item.append(link);
            return item;
        }));
    }

    // Graduations rondes entre deux valeurs, 0 compris
    function ticks(low, high) {
        const raw = (high - low || 1) / 4, power = 10 ** Math.floor(Math.log10(raw)), step = [1, 2, 5, 10].find(factor => factor * power >= raw * 0.999) * power, list = [];
        for (let i = Math.floor(low / step + 1e-9); (i - 1) * step < high - 1e-9 || !list.length; i++) list.push(Number((i * step).toFixed(6)));
        return list;
    }

    // --- un graphique mensuel : une courbe par modèle, avec les alertes du capteur ---
    function chart({ title, rows, lines, alerts, unit, precision, limit, range }) {
        const box = el("div", undefined, "box"), reader = el("p", "Touche le graphique pour lire les valeurs.", "reader");
        const height = 210, left = 38, right = 8, top = 14, bottom = 26, slot = (WIDTH - left - right) / rows.length;
        const values = [0, ...(limit ? [limit] : []), ...rows.flatMap(row => lines.map(([, , column]) => row[column]))].filter(Number.isFinite);
        const marks = range || ticks(Math.min(...values), Math.max(...values)), lo = Math.min(marks[0], ...values), hi = marks[marks.length - 1];
        // Mois (rang) -> position au milieu de sa case
        const px = i => left + (i + 0.5) * slot;
        // Valeur -> position verticale
        const py = value => top + (hi - value) / (hi - lo) * (height - top - bottom);
        // Date -> position, à l'intérieur de la case de son mois ; null hors du graphique
        const place = day => {
            const i = rows.findIndex(row => row[0] === day.slice(0, 7)), [year, month, date] = day.split("-").map(Number);
            return i < 0 ? null : left + (i + (date - 1) / new Date(Date.UTC(year, month, 0)).getUTCDate()) * slot;
        };
        const svg = svgEl("svg", { viewBox: `0 0 ${WIDTH} ${height}`, role: "img", "aria-label": title });
        marks.forEach(value => svg.append(svgEl("line", { x1: left, x2: WIDTH - right, y1: py(value), y2: py(value), stroke: value === 0 ? "#8b96a2" : GRID, "stroke-width": value === 0 ? 1 : 0.5 }),
            svgEl("text", { x: left - 5, y: py(value) + 4, "text-anchor": "end", "font-size": 12, fill: TEXT }, String(value).replace(".", ",").replace("-", "−"))));
        rows.forEach(([month], i) => {
            if (month.endsWith("-01") || i === 0 && !rows.slice(1, 4).some(([next]) => next.endsWith("-01"))) svg.append(svgEl("text", { x: Math.max(left + 12, px(i)), y: height - 8, "text-anchor": "middle", "font-size": 12, fill: TEXT }, month.slice(0, 4)));
            if (month.endsWith("-01") && i) svg.append(svgEl("line", { x1: px(i) - slot / 2, x2: px(i) - slot / 2, y1: top, y2: height - bottom, stroke: "#66717d", "stroke-width": 0.7 }));
        });
        if (limit) svg.append(svgEl("line", { x1: left, x2: WIDTH - right, y1: py(limit), y2: py(limit), stroke: ALERT, "stroke-width": 1, "stroke-dasharray": "2 3" }));
        alerts.forEach(alert => {
            const from = place(alert.debut), to = place(alert.fin) ?? WIDTH - right, step = alert.rupture && place(alert.rupture);
            if (from !== null) svg.append(svgEl("rect", { x: from, y: top - 8, width: Math.max(3, to - from), height: 5, fill: ALERT }));
            if (step) svg.append(svgEl("line", { x1: step, x2: step, y1: top - 8, y2: height - bottom, stroke: ALERT, "stroke-width": 1.5, "stroke-dasharray": "5 4" }));
        });
        lines.forEach(([, color, column]) => {
            const points = rows.map((row, i) => [px(i), row[column]]).filter(([, value]) => Number.isFinite(value));
            svg.append(svgEl("polyline", { points: points.map(([x, value]) => `${x},${py(value)}`).join(" "), fill: "none", stroke: color, "stroke-width": 2.2, "stroke-linejoin": "round" }),
                ...points.map(([x, value]) => svgEl("circle", { cx: x, cy: py(value), r: 2, fill: color })));
        });
        const cursor = svgEl("line", { y1: top, y2: height - bottom, stroke: "#fff", "stroke-width": 1, opacity: 0 });
        svg.append(cursor);
        // Affiche les valeurs du mois touché ou survolé
        const read = event => {
            const area = svg.getBoundingClientRect(), i = Math.floor(((event.clientX - area.left) / area.width * WIDTH - left) / slot), row = rows[i];
            if (!row) return;
            cursor.setAttribute("x1", px(i)); cursor.setAttribute("x2", px(i)); cursor.setAttribute("opacity", 0.6);
            reader.textContent = `${monthName(row[0])} : ${lines.map(([name, , column]) => `${name} ${Number.isFinite(row[column]) ? `${number(row[column], precision, Boolean(unit))}${unit}` : "—"}`).join(", ")}`;
        };
        svg.addEventListener("pointermove", read);
        svg.addEventListener("pointerdown", read);
        const legend = el("div", undefined, "legend");
        lines.forEach(([name, color]) => { const item = el("span", name); item.style.setProperty("--c", color); legend.append(item); });
        if (limit) { const item = el("span", `Seuil d'alerte : ${number(limit, 2)}`); item.style.setProperty("--c", ALERT); item.style.setProperty("--s", "dotted"); legend.append(item); }
        box.append(el("h3", title), reader, svg, legend);
        return box;
    }

    const NOTES = {
        A: "Écart moyen de 13 h à 18 h. Un abri mal protégé du soleil fait monter cette courbe, surtout au printemps et en été.",
        N: "Écart moyen de 0 h à 6 h. La nuit, le soleil ne joue pas : un changement vient plutôt de l'emplacement ou du capteur.",
        C: "Un anémomètre en bon état descend souvent à 0 ou 1 km/h la nuit et par temps calme. Une alerte part sous 1 % des relevés en 30 jours, si les modèles voient au moins 15 heures calmes.",
        P: "La vague régulière d'une saison à l'autre n'est pas une panne. Elle vient très probablement de la conversion au niveau de la mer : si la station la calcule avec une température fixe, elle donne environ 1 hPa de moins qu'AROME en hiver, et un peu plus en été.",
        W: "Le vent d'AROME est donné à 10 m en terrain dégagé : la station, plus basse et abritée, mesure toujours moins. L'écart se creuse aussi les mois ventés ; c'est surtout l'accord qui montre si le capteur va bien. Il est naturellement plus faible les étés calmes.",
        G: "AROME donne les rafales en terrain dégagé : la station en mesure toujours moins, et l'écart se creuse les mois ventés.",
        D: "Angle entre la girouette et le modèle, quand le vent est suffisant : positif si la station indique une direction plus à droite (sens des aiguilles d'une montre).",
        R: "Cumul du mois à la station moins celui du modèle. Les orages, très locaux, donnent de gros écarts en été sans que le pluviomètre soit en cause."
    };
    // Graphiques du paramètre choisi
    function showCharts(sensor, rows, alerts) {
        const { cle, nom, unite, minimum } = sensor, unit = unite === "°" ? "°" : ` ${unite}`;
        const nodes = cle === "C" ? [chart({ title: "Vent faible : relevés à 0 ou 1 km/h (%)", rows, lines: [["Station", "#ffffff", 1]], alerts, unit: "", precision: 0 })] : [chart({ title: `${nom} : station moins modèle (${unite})`, rows, lines: MODELS, alerts, unit, precision: digits(cle) })];
        if (minimum !== null && minimum !== undefined) {
            const low = Math.min(...rows.map(row => row[3]).filter(Number.isFinite)) < 0;
            nodes.push(chart({ title: `${nom} : accord avec AROME (corrélation)`, rows, lines: [["AROME", "#4da3ff", 3]], alerts, unit: "", precision: 2, limit: minimum, range: low ? [-0.5, 0, 0.5, 1] : [0, 0.25, 0.5, 0.75, 1] }));
        }
        if (NOTES[cle]) nodes.push(el("p", NOTES[cle], "note"));
        byId("charts").replaceChildren(...nodes);
    }

    // Point de départ : charge le fichier et remplit la page
    async function init() {
        const [response, journal] = await Promise.all([fetch("../data/controle.json", { cache: "no-cache" }),
            fetch("../data/journal.json", { cache: "no-cache" }).then(answer => answer.ok ? answer.json() : []).catch(() => [])]);
        if (!response.ok) throw new Error("Le contrôle des capteurs n'est pas encore disponible.");
        const { jour, capteurs, alertes, mois } = await response.json(), select = byId("sensor");
        const good = capteurs.filter(sensor => sensor.etat === "ok").length;
        byId("status").textContent = `${good} contrôles sur ${capteurs.length} sont bons. Dernière journée contrôlée : ${french(jour)}.`;
        byId("content").hidden = false;
        showSensors(capteurs);
        showTimeline(capteurs, alertes, jour, journal);
        select.replaceChildren(...capteurs.map(({ cle, nom }) => new Option(nom, cle)));
        select.value = (capteurs.find(sensor => sensor.texte) || capteurs[0]).cle; // d'abord un capteur en alerte
        // Affiche le paramètre choisi dans le menu
        const show = () => showCharts(capteurs.find(({ cle }) => cle === select.value), mois[select.value], alertes.filter(({ cle }) => cle === select.value));
        select.addEventListener("change", show);
        show();
    }
    init().catch(error => { byId("status").textContent = error.message; });
})();
