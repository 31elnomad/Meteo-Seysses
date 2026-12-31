// Page Capteurs : lit data/controle.json, écrit chaque nuit par scripts/controle.py, et data/journal.json, rempli à la main
(() => {
    const SVG_NS = "http://www.w3.org/2000/svg", DAY = 86400000, WIDTH = 420, LOW_BATTERY = 15; // % (même seuil dans alerte.js)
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
            const [text, className] = etat === "ok" ? [cle === "C" || cle === "S" ? "✓ Normal" : "✓ Suit AROME", "state good"] : etat === "inconnu" ? [cle === "S" ? "Trop peu d'heures saturées" : "Pas assez de mesures", "state"]
                : etat === "rupture" ? [`⚠️ Rupture vers le ${french(sensor.depuis)}`, "state bad"] : [etat === "plancher" ? "⚠️ Ne descend plus" : etat === "plafond" ? "⚠️ Ne monte plus assez" : "⚠️ Ne suit plus AROME", "state bad"];
            const figures = etat === "inconnu" ? "" : cle === "S" ? `${number(sensor.moyenne, 0)} % en moyenne quand AROME prévoit de l'air saturé (60 jours)${etat === "ok" ? "" : ` · signalé depuis le ${french(sensor.depuis)}`}` : cle === "C" ? `${number(sensor.part, 1)} % des relevés à 0 ou 1 km/h en 30 jours${etat === "ok" ? "" : ` · signalé depuis le ${french(sensor.depuis)}`}` : cle === "R" ? `${number(sensor.station, 0)} mm en 30 jours, contre ${number(sensor.modele, 0)} mm pour AROME`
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
        if (alert.etat === "plafond") return `${current ? "ne monte plus" : "ne montait plus"} assez quand l'air est saturé, ${when}`;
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
        const start = Date.parse("2024-04-01"), end = Date.parse(last) + DAY, left = 106, line = 24;
        // Date -> position horizontale
        const x = time => left + (time - start) / (end - start) * (WIDTH - left - 6);
        // interventions : milieu de leur période, et ligne libre pour que deux ronds ne se touchent pas
        const lanes = [], events = journal.map(entry => {
            const [from, to] = limits(entry.date).map(time => x(Math.min(Math.max(time, start), end))), middle = Math.min((from + to) / 2, WIDTH - 9);
            let lane = lanes.findIndex(taken => middle - taken >= 18);
            if (lane < 0) lane = lanes.length;
            lanes[lane] = middle;
            return { ...entry, from, to, middle, y: 16 + lane * 20 };
        });
        const top = 6 + (lanes.length ? 4 + lanes.length * 20 : 0), height = top + sensors.length * line;
        const svg = svgEl("svg", { viewBox: `0 0 ${WIDTH} ${height + 20}`, role: "img", "aria-label": "Alertes de chaque capteur depuis avril 2024" });
        for (let year = 2024, month = 3; Date.UTC(year, month, 1) < end; month += 3) {
            const time = Date.UTC(year, month, 1), date = new Date(time), january = date.getUTCMonth() === 0;
            svg.append(svgEl("line", { x1: x(time), x2: x(time), y1: top, y2: height, stroke: january ? "#66717d" : GRID, "stroke-width": january ? 1 : 0.5 }));
            if (january) svg.append(svgEl("text", { x: x(time), y: height + 14, "text-anchor": "middle", "font-size": 12, fill: TEXT }, date.getUTCFullYear()));
        }
        if (events.length) svg.append(svgEl("text", { x: 0, y: 20, "font-size": 12, fill: EVENT }, "Journal"), svgEl("line", { x1: 0, x2: WIDTH, y1: top, y2: top, stroke: GRID, "stroke-width": 0.5 }));
        events.forEach(({ date, texte, suppose, controles = [], from, to, middle, y }, i) => {
            const mark = svgEl("g", {}), rows = sensors.map(({ cle }, row) => controles.includes(cle) ? row : -1).filter(row => row >= 0);
            mark.append(svgEl("title", {}, `${dateText(date)} : ${texte}`));
            if (date.length < 10) mark.append(svgEl("rect", { x: from + 2, y: y - 2, width: Math.max(2, to - from - 4), height: 4, rx: 2, fill: EVENT, opacity: 0.45 })); // date incertaine : toute la période
            // jour connu : trait à travers les contrôles concernés
            if (date.length === 10) rows.forEach(row => mark.append(svgEl("line", { x1: middle, x2: middle, y1: top + row * line + 2, y2: top + (row + 1) * line, stroke: EVENT, "stroke-width": 1.2, "stroke-dasharray": suppose ? "2 3" : "none" })));
            // rond plein : intervention sûre ; rond vide : supposée
            mark.append(svgEl("circle", { cx: middle, cy: y, r: 8, fill: suppose ? "#252b33" : EVENT, stroke: EVENT, "stroke-width": 1.5 }),
                svgEl("text", { x: middle, y: y + 4, "text-anchor": "middle", "font-size": 11, "font-weight": 700, fill: suppose ? EVENT : "#1b1f24" }, i + 1));
            svg.append(mark);
        });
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
        const values = [...(range ? [] : [0]), ...(limit ? [limit] : []), ...rows.flatMap(row => lines.map(([, , column]) => row[column]))].filter(Number.isFinite);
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
        if (limit) { const item = el("span", `Seuil d'alerte : ${number(limit, limit > 1 ? 0 : 2)}`); item.style.setProperty("--c", ALERT); item.style.setProperty("--s", "dotted"); legend.append(item); }
        box.append(el("h3", title), reader, svg, legend);
        return box;
    }

    const NOTES = {
        S: "Humidité mesurée aux heures où AROME prévoit au moins 95 %. Rester autour de 90 à 95 % est normal pour ce capteur. Une baisse d'une année à l'autre montrerait qu'il vieillit. Une alerte part sous 85 % en moyenne sur 60 jours. Les mois secs, il n'y a pas de valeur.",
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
        const nodes = cle === "S" ? [chart({ title: "Air saturé : humidité mesurée (%)", rows, lines: [["Station", "#ffffff", 1]], alerts, unit: "", precision: 0, limit: 85, range: [80, 85, 90, 95, 100] })] : cle === "C" ? [chart({ title: "Vent faible : relevés à 0 ou 1 km/h (%)", rows, lines: [["Station", "#ffffff", 1]], alerts, unit: "", precision: 0 })] : [chart({ title: `${nom} : station moins modèle (${unite})`, rows, lines: MODELS, alerts, unit, precision: digits(cle) })];
        if (minimum !== null && minimum !== undefined) {
            const low = Math.min(...rows.map(row => row[3]).filter(Number.isFinite)) < 0;
            nodes.push(chart({ title: `${nom} : accord avec AROME (corrélation)`, rows, lines: [["AROME", "#4da3ff", 3]], alerts, unit: "", precision: 2, limit: minimum, range: low ? [-0.5, 0, 0.5, 1] : [0, 0.25, 0.5, 0.75, 1] }));
        }
        if (NOTES[cle]) nodes.push(el("p", NOTES[cle], "note"));
        byId("charts").replaceChildren(...nodes);
    }

    // --- piles et signal : data/modules.csv, une ligne par module et par jour ---
    // Fichier -> lignes { date, name, battery, signal }
    const parseModules = text => text.trim().split(/\r?\n/).slice(1).map(line => { const [date, name, battery, signal] = line.split(","); return { date, name, battery: battery === "" ? null : Number(battery), signal: signal === "" ? null : Number(signal) }; });
    // Changements de pile d'un module : jours où elle remonte d'au moins 20 points depuis le relevé précédent
    const batteryChanges = (rows, name) => rows.filter(row => row.name === name && row.battery !== null).filter((row, i, list) => i && row.battery - list[i - 1].battery >= 20).map(row => row.date);
    const MODULE_CHECKS = { "Thermomètre": ["T", "A", "N", "H", "S"], "Anémomètre": ["W", "C", "G", "D"], "Pluviomètre": ["R"] };
    // Interventions à montrer : le journal écrit à la main, et les changements de pile détectés, par ordre de date
    function events(journal, rows) {
        const found = Object.entries(MODULE_CHECKS).flatMap(([name, controles]) => batteryChanges(rows, name).map(date => ({ date, texte: `Pile changée : ${name.toLowerCase()} (détecté automatiquement)`, controles })));
        // Milieu de la période d'une intervention
        const middle = ({ date }) => limits(date)[0] + limits(date)[1];
        return [...journal, ...found].sort((a, b) => middle(a) - middle(b));
    }
    function showModules(rows) {
        if (!rows.length) return;
        const last = rows[rows.length - 1].date;
        byId("modules").replaceChildren(...rows.filter(row => row.date === last).map(({ name, battery, signal }) => {
            const box = el("div", undefined, "sensor"), history = rows.filter(row => row.name === name && row.battery !== null);
            // signal Netatmo : plus le nombre est petit, meilleur il est (l'échelle du wifi de la base est un peu différente)
            const [good, poor] = name === "Base" ? [60, 78] : [70, 85], quality = signal === null ? "" : `signal ${signal <= good ? "bon" : signal <= poor ? "moyen" : "faible"} (${signal})`;
            const changed = batteryChanges(rows, name).pop();
            const low = battery !== null && battery <= LOW_BATTERY;
            box.append(el("strong", name), el("span", battery === null ? "Sur secteur" : `${low ? "⚠️ " : ""}Pile à ${battery} %`, battery === null ? "state" : `state ${low ? "bad" : "good"}`),
                el("span", [quality, changed ? `pile changée vers le ${french(changed)}` : ""].filter(Boolean).join(" · "), "figures"));
            if (history.length > 1) {
                const first = Date.parse(history[0].date), span = Date.parse(last) - first || 1, svg = svgEl("svg", { viewBox: "0 0 400 40", role: "img", "aria-label": `Pile du module ${name} depuis le ${french(history[0].date)}`, class: "battery" });
                svg.append(svgEl("line", { x1: 0, x2: 400, y1: 38, y2: 38, stroke: GRID }), svgEl("polyline", { points: history.map(row => `${(Date.parse(row.date) - first) / span * 400},${38 - row.battery / 100 * 36}`).join(" "), fill: "none", stroke: low ? ALERT : "#7fd18b", "stroke-width": 2 }));
                box.append(svg);
            }
            return box;
        }));
        byId("modules-date").textContent = `Relevé du ${french(last)}, une fois par jour depuis le ${french(rows[0].date)}. Une pile à ${LOW_BATTERY} % ou moins est signalée dans le bandeau.`;
        byId("modules-box").hidden = false;
    }

    // --- vent par direction ---
    const SECTORS = ["N", "NE", "E", "SE", "S", "SO", "O", "NO"], FEW = 10; // moins de 10 heures : pas de valeur
    // Moyennes par direction sur des mois : [heures, vent station, vent AROME, rafales station, rafales AROME], null s'il y a trop peu d'heures
    const averages = months => SECTORS.map((_, i) => {
        const sums = months.reduce((total, rows) => total.map((value, k) => value + rows[i][k]), [0, 0, 0, 0, 0]);
        return sums[0] < FEW ? null : [sums[0], ...sums.slice(1).map(value => value / sums[0])];
    });

    // Rose : la distance au centre est la vitesse moyenne, une ligne pour la station et une pour AROME
    function rose(title, sectors, own, other) {
        const box = el("div", undefined, "box"), size = 300, center = size / 2, radius = 112;
        const top = Math.max(...sectors.filter(Boolean).map(row => Math.max(row[own], row[other]))), step = [2, 5, 10, 20].find(value => top / value <= 4) || 25, rings = Math.ceil(top / step);
        // Direction et vitesse -> position ; le nord est en haut
        const point = (i, value) => { const angle = i * Math.PI / 4, length = value / (rings * step) * radius; return [center + length * Math.sin(angle), center - length * Math.cos(angle)]; };
        const svg = svgEl("svg", { viewBox: `0 0 ${size} ${size}`, role: "img", "aria-label": title });
        for (let ring = 1; ring <= rings; ring++) svg.append(svgEl("circle", { cx: center, cy: center, r: ring / rings * radius, fill: "none", stroke: GRID, "stroke-width": 0.8 }));
        SECTORS.forEach((name, i) => {
            const [x, y] = point(i, rings * step), [tx, ty] = point(i, rings * step * 1.13);
            svg.append(svgEl("line", { x1: center, y1: center, x2: x, y2: y, stroke: GRID, "stroke-width": 0.6 }), svgEl("text", { x: tx, y: ty + 4, "text-anchor": "middle", "font-size": 13, fill: "#e6e6e6" }, name));
        });
        [[other, "#4da3ff", "AROME"], [own, "#ffffff", "Station"]].forEach(([column, color, name]) => {
            const points = sectors.map((row, i) => row && point(i, row[column]));
            // la courbe ne se ferme que si toutes les directions ont une valeur ; sinon on ne relie que les voisines
            if (points.every(Boolean)) svg.append(svgEl("polygon", { points: points.map(p => p.join(",")).join(" "), fill: color, "fill-opacity": 0.15, stroke: color, "stroke-width": 2 }));
            else points.forEach((p, i) => { const next = points[(i + 1) % 8]; if (p && next) svg.append(svgEl("line", { x1: p[0], y1: p[1], x2: next[0], y2: next[1], stroke: color, "stroke-width": 2 })); });
            points.forEach((p, i) => { if (p) { const dot = svgEl("circle", { cx: p[0], cy: p[1], r: 3.5, fill: color }); dot.append(svgEl("title", {}, `${name}, vent de ${SECTORS[i]} : ${number(sectors[i][column], 1)} km/h`)); svg.append(dot); } });
        });
        for (let ring = 1; ring <= rings; ring++) svg.append(svgEl("text", { x: center + ring / rings * radius * Math.sin(Math.PI / 8) + 2, y: center - ring / rings * radius * Math.cos(Math.PI / 8) + 4, "font-size": 11, fill: TEXT }, ring * step));
        const legend = el("div", undefined, "legend");
        [["Station", "#ffffff"], ["AROME", "#4da3ff"]].forEach(([name, color]) => { const item = el("span", name); item.style.setProperty("--c", color); legend.append(item); });
        box.append(el("h3", title), svg, legend);
        return box;
    }

    // Tableau : part du vent d'AROME mesurée par la station, sur la période et sur toutes les données
    function shares(sectors, usual, own, other, title, whole) {
        const box = el("div", undefined, "box"), table = el("table"), head = el("tr"), share = row => row ? row[own] / row[other] * 100 : null;
        // Une case de pourcentage
        const cell = value => el("td", value === null ? "—" : `${number(value, 0)} %`);
        ["Vent de", "Heures", "Station / AROME", ...(whole ? [] : ["D'habitude"])].forEach(name => head.append(el("th", name)));
        table.append(head, ...SECTORS.map((name, i) => {
            const row = el("tr");
            row.append(el("td", name), el("td", sectors[i] ? sectors[i][0].toLocaleString("fr-FR") : `< ${FEW}`), cell(share(sectors[i])), ...(whole ? [] : [cell(share(usual[i]))]));
            return row;
        }));
        box.append(el("h3", title), table);
        return box;
    }

    // Section « Vent par direction » : menu des périodes, roses et tableaux
    function showDirections(data, journal) {
        const select = byId("wind-period"), months = Object.keys(data), years = [...new Set(months.map(month => month.slice(0, 4)))];
        // périodes : tout, chaque année, puis avant et après chaque intervention datée au mois ou au jour près
        const periods = [["Toutes les données", () => true], ...years.map(year => [year, month => month.startsWith(year)])];
        journal.filter(({ date, suppose, controles = [] }) => date.length >= 7 && !suppose && controles.includes("W")).forEach(({ date }) => {
            const month = date.slice(0, 7), n = journal.findIndex(entry => entry.date === date) + 1;
            const same = months.filter(item => item >= month).map(item => item.slice(5)); // mêmes mois, les années d'avant
            const name = `Depuis ${monthName(month)} (journal n° ${n})`;
            if (!same.length || periods.some(([known]) => known.startsWith(`Depuis ${monthName(month)} `))) return; // une seule période par mois
            periods.push([name, item => item >= month]);
            if (same.length < 12) periods.push([`Avant ${monthName(month)}, mêmes mois`, item => item < month && same.includes(item.slice(5))]);
        });
        select.replaceChildren(...periods.map(([name], i) => new Option(name, i)));
        const usual = averages(Object.values(data));
        // Affiche la période choisie
        const show = () => {
            const i = Number(select.value), sectors = averages(months.filter(periods[i][1]).map(month => data[month]));
            if (!sectors.some(Boolean)) { byId("roses").replaceChildren(el("p", "Pas assez d'heures de vent sur cette période.", "note")); return; }
            const pair = el("div", undefined, "pair");
            pair.append(rose("Vent moyen (km/h)", sectors, 1, 2), rose("Rafales (km/h)", sectors, 3, 4), shares(sectors, usual, 1, 2, "Vent moyen", i === 0), shares(sectors, usual, 3, 4, "Rafales", i === 0));
            byId("roses").replaceChildren(pair, el("p", `Moyenne des heures où AROME prévoit au moins 5 km/h. AROME donne le vent à 10 m en terrain dégagé : la station mesure toujours moins. Ce qui compte, c'est une direction beaucoup plus basse que les autres, ou qui change après une intervention. « D'habitude » : toutes les données depuis janvier 2024.`, "note"));
        };
        select.addEventListener("change", show);
        show();
    }

    // Point de départ : charge le fichier et remplit la page
    async function init() {
        const [response, written, modules] = await Promise.all([fetch("../data/controle.json", { cache: "no-cache" }),
            fetch("../data/journal.json", { cache: "no-cache" }).then(answer => answer.ok ? answer.json() : []).catch(() => []),
            fetch("../data/modules.csv", { cache: "no-cache" }).then(answer => answer.ok ? answer.text() : "").then(parseModules).catch(() => [])]), journal = events(written, modules);
        if (!response.ok) throw new Error("Le contrôle des capteurs n'est pas encore disponible.");
        const { jour, capteurs, alertes, mois, secteurs } = await response.json(), select = byId("sensor");
        const bad = capteurs.filter(sensor => sensor.texte).length;
        byId("status").textContent = `${bad ? `${bad} alerte${bad > 1 ? "s" : ""}` : "Aucune alerte"} sur ${capteurs.length} contrôles. Dernière journée contrôlée : ${french(jour)}.`;
        byId("content").hidden = false;
        showSensors(capteurs);
        showTimeline(capteurs, alertes, jour, journal);
        select.replaceChildren(...capteurs.map(({ cle, nom }) => new Option(nom, cle)));
        select.value = (capteurs.find(sensor => sensor.texte) || capteurs[0]).cle; // d'abord un capteur en alerte
        // Affiche le paramètre choisi dans le menu
        const show = () => showCharts(capteurs.find(({ cle }) => cle === select.value), mois[select.value], alertes.filter(({ cle }) => cle === select.value));
        select.addEventListener("change", show);
        show();
        if (secteurs) showDirections(secteurs, journal);
        showModules(modules);
    }
    init().catch(error => { byId("status").textContent = error.message; });
})();
