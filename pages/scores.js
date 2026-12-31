// Scores des prévisions archivées (data/previsions/scores.json et stats.json, calculés par scripts/forecast.py)
const ROOT = "../data/previsions";
const NAMES = {
    Temperature: ["Température", "°C"], Humidity: ["Humidité", "%"], Pressure: ["Pression", "hPa"],
    WindStrength: ["Vent moyen", "km/h"], GustStrength: ["Rafales (maximum horaire)", "km/h"], WindAngle: ["Direction du vent", "°"],
    Rain: ["Pluie horaire", "mm"]
};
const DAILY = {
    tmin: ["Température minimale 24 h", "°C"], tmax: ["Température maximale 24 h", "°C"], pluie: ["Pluie cumulée 24 h", "mm"],
    rafale_max: ["Rafale maximale 24 h", "km/h"]
};
const SVG_NS = "http://www.w3.org/2000/svg";
const statusEl = document.getElementById("status");
const content = document.getElementById("content");
const summaryEl = document.getElementById("summary");

const el = (tag, text, className) => {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    if (className) node.className = className;
    return node;
};
const svgEl = (tag, attrs, text) => {
    const node = document.createElementNS(SVG_NS, tag);
    for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, value);
    if (text !== undefined) node.textContent = text;
    return node;
};
const num = (value, digits = 2) => Number.isFinite(value) ? value.toFixed(digits).replace(".", ",") : "—";

function table(headers, rows) {
    const wrap = el("div", undefined, "table-wrap");
    const t = el("table");
    const head = el("tr");
    headers.forEach(h => head.append(el("th", h)));
    t.append(head);
    rows.forEach(values => {
        const tr = el("tr");
        values.forEach(v => {
            const cell = el("td", typeof v === "object" ? v.text : v);
            if (typeof v === "object" && v.better) cell.className = "better";
            tr.append(cell);
        });
        t.append(tr);
    });
    wrap.append(t);
    return wrap;
}

const better = (a, b, lowerIsBetter = true) => Number.isFinite(a) && Number.isFinite(b) && (lowerIsBetter ? a < b : a > b);

// Une ligne de scores continus : modèle / persistance
function errorRow(label, entry) {
    const { modele: m, persistance: p } = entry;
    const cell = (a, b, digits, lower = true) => ({ text: `${num(a, digits)} / ${num(b, digits)}`, better: better(a, b, lower) });
    return [
        label, m.n,
        { text: `${num(m.biais, 2)} / ${num(p.biais, 2)}`, better: better(Math.abs(m.biais), Math.abs(p.biais)) },
        cell(m.rmse, p.rmse, 2), cell(m.mae, p.mae, 2), cell(m.correlation, p.correlation, 2, false),
        { text: Number.isFinite(entry.skill) ? `${entry.skill >= 0 ? "+" : ""}${(entry.skill * 100).toFixed(0)} %` : "—", better: entry.skill > 0 }
    ];
}
const ERROR_HEADERS = ["", "N", "Biais (modèle / pers.)", "RMSE", "MAE", "Corrélation", "Gain RMSE vs pers."];

// Scores de détection à partir d'une table de contingence
function detection(c) {
    const { hits: h, misses: m, false_alarms: f, correct_negatives: n } = c;
    const total = h + m + f + n;
    return {
        pod: h + m ? h / (h + m) : null, far: h + f ? f / (h + f) : null, csi: h + m + f ? h / (h + m + f) : null,
        accuracy: total ? (h + n) / total : null, bias: h + m ? (h + f) / (h + m) : null
    };
}
const pct = value => Number.isFinite(value) ? `${(value * 100).toFixed(0)} %` : "—";

function detectionRows(items, label = item => item.groupe) {
    return items.map(item => {
        const m = detection(item.modele);
        const p = detection(item.persistance);
        const c = item.modele;
        return [
            label(item), `${c.hits} / ${c.misses} / ${c.false_alarms} / ${c.correct_negatives}`,
            { text: `${pct(m.pod)} / ${pct(p.pod)}`, better: better(m.pod, p.pod, false) },
            { text: `${pct(m.far)} / ${pct(p.far)}`, better: better(m.far, p.far) },
            { text: `${pct(m.csi)} / ${pct(p.csi)}`, better: better(m.csi, p.csi, false) },
            { text: `${pct(m.accuracy)} / ${pct(p.accuracy)}`, better: better(m.accuracy, p.accuracy, false) },
            `${num(m.bias, 2)} / ${num(p.bias, 2)}`
        ];
    });
}
const DETECTION_HEADERS = ["", "Détections / manquées / fausses alertes / rejets corrects (modèle)", "Taux de bonne détection (POD)", "Taux de fausses alertes (FAR)", "CSI", "Exactitude", "Biais de fréquence"];

// Graduations rondes (pas de 1, 2 ou 5 × 10^n) à partir de zéro
function niceTicks(max) {
    const raw = (max || 1) / 4;
    const power = 10 ** Math.floor(Math.log10(raw) + 1e-9);
    const step = [1, 2, 5, 10].find(factor => factor * power >= raw * 0.999) * power;
    const digits = Math.max(0, -Math.floor(Math.log10(step) + 1e-9));
    return Array.from({ length: Math.ceil(max / step - 1e-6) + 1 }, (_, i) => ({ value: i * step, text: num(i * step, digits) }));
}

function leadChart(name, unit, leads) {
    const width = 420;
    const height = 220;
    const margin = { top: 14, right: 22, bottom: 30, left: 42 };
    const values = leads.flatMap(l => [l.mae, l.mae_persistance]).filter(Number.isFinite);
    const card = el("article", undefined, "chart");
    card.append(el("h3", `Erreur moyenne selon l'échéance (${unit})`));
    if (!values.length) return card;
    const ticks = niceTicks(Math.max(...values));
    const hi = ticks[ticks.length - 1].value;
    const px = lead => margin.left + lead / 24 * (width - margin.left - margin.right);
    const py = v => margin.top + (1 - v / hi) * (height - margin.top - margin.bottom);
    const svg = svgEl("svg", { viewBox: `0 0 ${width} ${height}`, role: "img", "aria-label": `${name} : erreur moyenne selon l'échéance` });
    ticks.forEach(({ value, text }) => {
        svg.append(svgEl("line", { x1: margin.left, x2: width - margin.right, y1: py(value), y2: py(value), stroke: "#3b4652", "stroke-width": 0.5 }));
        svg.append(svgEl("text", { x: margin.left - 6, y: py(value) + 4, "text-anchor": "end", "font-size": 13, fill: "#b7c0ca" }, text));
    });
    [0, 6, 12, 18, 24].forEach(lead => svg.append(svgEl("text", { x: px(lead), y: height - 8, "text-anchor": "middle", "font-size": 13, fill: "#b7c0ca" }, `+${lead} h`)));
    for (const [key, color] of [["mae_persistance", "#b7c0ca"], ["mae", "#ff8c1a"]]) {
        const points = leads.filter(l => Number.isFinite(l[key])).map(l => `${px(l.echeance)},${py(l[key])}`);
        svg.append(svgEl("polyline", { points: points.join(" "), fill: "none", stroke: color, "stroke-width": 2.5 }));
    }
    const legend = el("div", undefined, "legend");
    [["Modèle", "#ff8c1a"], ["Persistance", "#b7c0ca"]].forEach(([text, color]) => {
        const item = el("span", text);
        item.style.setProperty("--c", color);
        legend.append(item);
    });
    card.append(svg, legend);
    return card;
}

const gain = entry => entry.persistance.rmse ? 1 - entry.modele.rmse / entry.persistance.rmse : null;
const gainText = value => Number.isFinite(value) ? `${value >= 0 ? "+" : "−"}${Math.abs(value * 100).toFixed(0)} %` : "—";
const signed = (value, digits) => Number.isFinite(value) ? `${value < 0 ? "−" : "+"}${num(Math.abs(value), digits)}` : "—";
const digitsOf = column => column === "WindAngle" ? 0 : column === "Humidity" ? 1 : 2;
const RECENT = 8; // prévisions visibles avant de déplier la liste

// Une carte par grandeur : erreur du modèle, de la persistance, et gain
function summaryCard(label, unit, entry, digits) {
    const value = gain(entry);
    const card = el("div", undefined, `summary ${value > 0.02 ? "good" : value < -0.02 ? "bad" : "even"}`);
    card.append(el("span", label, "name"), el("strong", gainText(value)),
        el("span", `${num(entry.modele.rmse, digits)} ${unit} contre ${num(entry.persistance.rmse, digits)}`, "detail"));
    return card;
}

function details(title, ...nodes) {
    const box = el("details");
    box.append(el("summary", title), ...nodes);
    return box;
}

// Modèle et persistance dans deux colonnes, pour tenir sur un téléphone
const COMPACT_HEADERS = ["", "Modèle", "Persis.", "Gain", "Biais"];
function compactRow(label, entry, digits) {
    const value = gain(entry);
    return [label, { text: num(entry.modele.rmse, digits), better: value > 0 }, { text: num(entry.persistance.rmse, digits), better: value < 0 },
        gainText(value), signed(entry.modele.biais, digits)];
}

// Détection d'un événement : part prévue et part de fausses alertes, modèle puis persistance
const EVENT_HEADERS = ["", "Source", "Détectés", "Fausses alertes", "CSI"];
function eventRows(items) {
    return items.flatMap(item => {
        const m = detection(item.modele), p = detection(item.persistance);
        const row = (label, source, a, b) => [label, source, { text: pct(a.pod), better: better(a.pod, b.pod, false) },
            { text: pct(a.far), better: better(a.far, b.far) }, { text: pct(a.csi), better: better(a.csi, b.csi, false) }];
        return [row(item.groupe, "Modèle", m, p), row("", "Persis.", p, m)];
    });
}
const eventNote = "Détectés : part des heures concernées qui étaient prévues. Fausses alertes : part des heures prévues où rien ne s'est produit. CSI : score global (100 % = parfait).";

function showVariable(box, column, scores, stats) {
    const [label, unit] = NAMES[column];
    const digits = digitsOf(column);
    const groups = scores.horaire[column] || [];
    box.replaceChildren();
    if (!groups.length) {
        box.append(el("p", "Pas encore assez de prévisions.", "note"));
        return;
    }
    box.append(el("p", `RMSE en ${unit}, selon l'échéance. Biais du modèle : + s'il prévoit trop, − s'il prévoit trop peu.`, "note"));
    box.append(table(COMPACT_HEADERS, groups.map(g => compactRow(g.groupe, g, digits))));
    if (stats && stats.variables[column]) box.append(leadChart(label, unit, stats.variables[column].echeances));
    if (column === "WindAngle") {
        box.append(el("h3", "Direction correcte (écart ≤ 45°)"));
        box.append(table(["", "Modèle", "Persis."], groups.map(g => [g.groupe,
            { text: pct(g.modele.bonne_direction), better: better(g.modele.bonne_direction, g.persistance.bonne_direction, false) },
            { text: pct(g.persistance.bonne_direction), better: better(g.persistance.bonne_direction, g.modele.bonne_direction, false) }])));
        box.append(el("p", "Écarts angulaires calculés sur les heures où le vent moyen vectoriel atteint 2 km/h.", "note"));
    }
    const [events, name, suffix] = column === "Rain" ? [scores.pluie, "Pluie", "mm/h"] : column === "GustStrength" ? [scores.rafales || {}, "Rafale", "km/h"] : [{}, "", ""];
    for (const [threshold, items] of Object.entries(events)) {
        box.append(el("h3", `${name} ≥ ${threshold.replace(/\.0$/, "").replace(".", ",")} ${suffix}`), table(EVENT_HEADERS, eventRows(items)));
    }
    if (Object.keys(events).length) box.append(el("p", eventNote, "note"));
    box.append(details("Tous les scores (nombre de cas, MAE, corrélation…)",
        el("p", "Format : modèle / persistance.", "note"), table(ERROR_HEADERS, groups.map(g => errorRow(g.groupe, g))),
        ...Object.entries(events).flatMap(([threshold, items]) => [el("h3", `${name} ≥ ${threshold.replace(/\.0$/, "").replace(".", ",")} ${suffix}`), table(DETECTION_HEADERS, detectionRows(items))])));
}

function recentTable(rows) {
    const rmse = (entry, column, digits) => {
        const v = entry.variables[column];
        return v ? { text: `${num(v.rmse, digits)} / ${num(v.rmse_persistance, digits)}`, better: better(v.rmse, v.rmse_persistance) } : "—";
    };
    const pair = (values, digits = 1) => values ? `${num(values[0], digits)} / ${num(values[1], digits)}` : "—";
    return table(
        ["Émission", "Température (°C)", "Humidité (%)", "Pression (hPa)", "Vent (km/h)", "Rafales (km/h)", "Direction (°)", "Pluie horaire (mm)", "Tmin (°C)", "Tmax (°C)", "Pluie 24 h (mm)", "Rafale max (km/h)"],
        rows.map(d => [
            `${d.emission.slice(8, 10)}/${d.emission.slice(5, 7)} ${d.emission.slice(11, 13)} h`,
            rmse(d, "Temperature", 2), rmse(d, "Humidity", 1), rmse(d, "Pressure", 2), rmse(d, "WindStrength", 2),
            rmse(d, "GustStrength", 1), rmse(d, "WindAngle", 0), rmse(d, "Rain", 2),
            pair(d.tmin), pair(d.tmax), pair(d.pluie), pair(d.rafale_max)
        ])
    );
}

async function init() {
    const [scoresResponse, statsResponse] = await Promise.all([
        fetch(`${ROOT}/scores.json`, { cache: "no-cache" }), fetch(`${ROOT}/stats.json`, { cache: "no-cache" })
    ]);
    if (!scoresResponse.ok) throw new Error("Aucun score disponible pour l'instant.");
    const scores = await scoresResponse.json();
    const stats = statsResponse.ok ? await statsResponse.json() : null;
    const [date, hour] = scores.updated.split(" ");
    const count = value => value.toLocaleString("fr-FR");
    statusEl.textContent = `${count(scores.forecasts)} prévisions terminées sur ${count(scores.archived ?? scores.forecasts)} archivées. Mis à jour le ${date.split("-").reverse().join("/")} à ${hour}.`;

    // 1. Résumé
    const hourly = el("div", undefined, "summaries");
    Object.entries(NAMES).forEach(([column, [label, unit]]) => {
        const all = (scores.horaire[column] || []).find(g => g.groupe === "0–24 h");
        if (all) hourly.append(summaryCard(label.replace(" (maximum horaire)", ""), unit, all, digitsOf(column)));
    });
    const daily = Object.entries(scores.journalier);
    const extremes = el("div", undefined, "summaries");
    daily.forEach(([key, entry]) => extremes.append(summaryCard(DAILY[key][0], DAILY[key][1], entry, DAILY[key][1] === "km/h" ? 1 : 2)));
    summaryEl.append(el("h2", "En bref"),
        el("p", "Gain du modèle sur la persistance, puis erreur (RMSE) du modèle contre celle de la persistance. Vert : le modèle fait mieux ; rouge : il fait moins bien.", "note"),
        el("h3", "Heure par heure, de 0 à 24 h"), hourly);
    if (daily.length) summaryEl.append(el("h3", "Sur l'ensemble des 24 h"), extremes, el("p", "Ici, la persistance reprend les 24 h précédant l'émission.", "note"));

    // 2. Détail d'une variable
    content.append(el("h2", "Détail par variable"));
    const pickers = el("div", undefined, "pickers");
    const label = el("label", "Variable ");
    const select = el("select");
    Object.entries(NAMES).forEach(([column, [name]]) => select.append(new Option(name, column)));
    label.append(select);
    pickers.append(label);
    const box = el("div");
    content.append(pickers, box);
    select.addEventListener("change", () => showVariable(box, select.value, scores, stats));
    showVariable(box, select.value, scores, stats);

    // 3. Prévisions de 24 h
    content.append(el("h2", "Extrêmes et cumul sur 24 h"));
    if (daily.length) {
        content.append(el("p", "RMSE sur une valeur par prévision terminée.", "note"));
        const compact = table(COMPACT_HEADERS, daily.map(([key, entry]) => compactRow(`${DAILY[key][0].replace("Température minimale 24 h", "Tmin").replace("Température maximale 24 h", "Tmax").replace(" cumulée", "").replace(" maximale", " max").replace(" 24 h", "")} (${DAILY[key][1]})`, entry, DAILY[key][1] === "km/h" ? 1 : 2)));
        compact.classList.add("wrap-first");
        content.append(compact);
        const rain = scores.journalier.pluie;
        if (rain && rain.detection_1mm) {
            content.append(el("h3", "Pluie ≥ 1 mm sur 24 h"), table(EVENT_HEADERS, eventRows([{ groupe: "24 h", ...rain.detection_1mm }])));
        }
        content.append(details("Tous les scores (nombre de cas, MAE, corrélation…)", el("p", "Format : modèle / persistance.", "note"),
            table(ERROR_HEADERS, daily.map(([key, entry]) => errorRow(`${DAILY[key][0]} (${DAILY[key][1]})`, entry))),
            ...(rain && rain.detection_1mm ? [table(DETECTION_HEADERS, detectionRows([{ groupe: "24 h", ...rain.detection_1mm }]))] : [])));
    } else {
        content.append(el("p", "Pas encore assez de prévisions entièrement observées.", "note"));
    }

    // 4. Dernières prévisions
    content.append(el("h2", "Dernières prévisions terminées"));
    const recent = [...(scores.detail || [])].reverse();
    if (!recent.length) {
        content.append(el("p", "Aucune prévision terminée pour l'instant.", "note"));
        return;
    }
    content.append(el("p", "RMSE sur les 24 h (modèle / persistance), puis extrêmes et cumul (prévu / observé). En vert : le modèle fait mieux. Le tableau défile vers la droite.", "note"));
    const list = el("div");
    list.append(recentTable(recent.slice(0, RECENT)));
    content.append(list);
    if (recent.length > RECENT) {
        const toggle = el("button", `Afficher les ${recent.length} dernières`, "more");
        toggle.type = "button";
        let open = false;
        toggle.addEventListener("click", () => {
            open = !open;
            list.replaceChildren(recentTable(open ? recent : recent.slice(0, RECENT)));
            toggle.textContent = open ? "Réduire la liste" : `Afficher les ${recent.length} dernières`;
        });
        content.append(toggle);
    }
}

init().catch(error => { statusEl.textContent = error.message; });
