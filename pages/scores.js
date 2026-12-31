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
const num = (value, digits = 2) => Number.isFinite(value) ? value.toFixed(digits) : "—";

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

function leadChart(name, unit, leads) {
    const width = 420;
    const height = 200;
    const margin = { top: 14, right: 12, bottom: 28, left: 46 };
    const values = leads.flatMap(l => [l.mae, l.mae_persistance]).filter(Number.isFinite);
    const card = el("article", undefined, "chart");
    card.append(el("h3", `${name} : erreur moyenne absolue (${unit}) selon l'échéance`));
    if (!values.length) return card;
    const hi = Math.max(...values) * 1.1 || 1;
    const px = lead => margin.left + lead / 24 * (width - margin.left - margin.right);
    const py = v => margin.top + (1 - v / hi) * (height - margin.top - margin.bottom);
    const svg = svgEl("svg", { viewBox: `0 0 ${width} ${height}` });
    [0, hi / 2, hi].forEach(v => {
        svg.append(svgEl("line", { x1: margin.left, x2: width - margin.right, y1: py(v), y2: py(v), stroke: "#3b4652", "stroke-width": 0.5 }));
        svg.append(svgEl("text", { x: margin.left - 6, y: py(v) + 4, "text-anchor": "end", "font-size": 10, fill: "#b7c0ca" }, v.toFixed(2)));
    });
    [0, 6, 12, 18, 24].forEach(lead => svg.append(svgEl("text", { x: px(lead), y: height - 8, "text-anchor": "middle", "font-size": 10, fill: "#b7c0ca" }, `+${lead} h`)));
    for (const [key, color] of [["mae_persistance", "#b7c0ca"], ["mae", "#ff8c1a"]]) {
        const points = leads.filter(l => Number.isFinite(l[key])).map(l => `${px(l.echeance)},${py(l[key])}`);
        svg.append(svgEl("polyline", { points: points.join(" "), fill: "none", stroke: color, "stroke-width": 2 }));
    }
    card.append(svg);
    return card;
}

async function init() {
    const [scoresResponse, statsResponse] = await Promise.all([
        fetch(`${ROOT}/scores.json`, { cache: "no-cache" }), fetch(`${ROOT}/stats.json`, { cache: "no-cache" })
    ]);
    if (!scoresResponse.ok) throw new Error("Aucun score disponible pour l'instant.");
    const scores = await scoresResponse.json();
    const stats = statsResponse.ok ? await statsResponse.json() : null;
    statusEl.textContent = `${scores.forecasts} prévisions terminées sur ${scores.archived ?? scores.forecasts} archivées (les scores ne portent que sur celles dont les 24 h sont observées) — mis à jour le ${scores.updated}. En vert : le meilleur des deux (modèle ou persistance).`;

    content.append(el("h2", "Prévisions de 24 h (Tmin, Tmax, pluie cumulée)"));
    content.append(el("p", "Une valeur par prévision entièrement observée. Pour la persistance : les 24 h précédant l'émission.", "note"));
    const daily = Object.entries(scores.journalier);
    if (daily.length) {
        content.append(table(ERROR_HEADERS, daily.map(([key, entry]) => errorRow(`${DAILY[key][0]} (${DAILY[key][1]})`, entry))));
        const rain = scores.journalier.pluie;
        if (rain && rain.detection_1mm) {
            content.append(el("h3", "Détection d'une pluie ≥ 1 mm sur 24 h"));
            content.append(table(DETECTION_HEADERS, detectionRows([{ groupe: "24 h", ...rain.detection_1mm }])));
        }
    } else {
        content.append(el("p", "Pas encore assez de prévisions entièrement observées.", "note"));
    }

    content.append(el("h2", "Score de chaque prévision terminée"));
    content.append(el("p", "Les 240 dernières au plus. RMSE de chaque variable sur les 24 h (modèle / persistance), puis extrêmes et cumul 24 h (prévu / observé). En vert : le meilleur des deux. Direction : écart angulaire quadratique moyen en °.", "note"));
    const details = [...(scores.detail || [])].reverse();
    if (details.length) {
        const rmse = (entry, column, digits) => {
            const v = entry.variables[column];
            return v ? { text: `${num(v.rmse, digits)} / ${num(v.rmse_persistance, digits)}`, better: better(v.rmse, v.rmse_persistance) } : "—";
        };
        const pair = (values, digits = 1) => values ? `${num(values[0], digits)} / ${num(values[1], digits)}` : "—";
        content.append(table(
            ["Émission", "Température (°C)", "Humidité (%)", "Pression (hPa)", "Vent (km/h)", "Rafales (km/h)", "Direction (°)", "Pluie horaire (mm)", "Tmin (°C)", "Tmax (°C)", "Pluie 24 h (mm)", "Rafale max (km/h)"],
            details.map(d => [
                `${d.emission.slice(8, 10)}/${d.emission.slice(5, 7)} ${d.emission.slice(11, 13)} h`,
                rmse(d, "Temperature", 2), rmse(d, "Humidity", 1), rmse(d, "Pressure", 2), rmse(d, "WindStrength", 2),
                rmse(d, "GustStrength", 1), rmse(d, "WindAngle", 0), rmse(d, "Rain", 2),
                pair(d.tmin), pair(d.tmax), pair(d.pluie), pair(d.rafale_max)
            ])
        ));
    } else {
        content.append(el("p", "Aucune prévision terminée pour l'instant.", "note"));
    }

    content.append(el("h2", "Prévisions heure par heure"));
    content.append(el("p", "Valeur prévue de chaque heure comparée à la valeur observée, selon l'échéance (nombre d'heures après l'émission). Format : modèle / persistance.", "note"));
    for (const [column, [label, unit]] of Object.entries(NAMES)) {
        const groups = scores.horaire[column];
        if (!groups || !groups.length) continue;
        content.append(el("h3", `${label} (${unit})`));
        content.append(table(ERROR_HEADERS, groups.map(g => errorRow(g.groupe, g))));
        if (column === "WindAngle") {
            content.append(el("p", "Écarts angulaires (modulo 360°) calculés sur les heures où le vent moyen vectoriel atteint 2 km/h ; corrélation circulaire. Part des prévisions à moins de 45° de la direction observée : modèle / persistance.", "note"));
            content.append(table(["", "Direction correcte (écart ≤ 45°)"], groups.map(g => [
                g.groupe, { text: `${pct(g.modele.bonne_direction)} / ${pct(g.persistance.bonne_direction)}`, better: better(g.modele.bonne_direction, g.persistance.bonne_direction, false) }
            ])));
        }
    }

    if (stats) {
        content.append(el("h2", "Erreur selon l'échéance"));
        const legend = el("div", undefined, "legend");
        const model = el("span", "Modèle");
        model.style.setProperty("--c", "#ff8c1a");
        const persistence = el("span", "Persistance");
        persistence.style.setProperty("--c", "#b7c0ca");
        legend.append(model, persistence);
        content.append(legend);
        const charts = el("div", undefined, "charts");
        for (const [column, [label, unit]] of Object.entries(NAMES)) {
            if (stats.variables[column]) charts.append(leadChart(label, unit, stats.variables[column].echeances));
        }
        content.append(charts);
    }

    content.append(el("h2", "Détection de la pluie, heure par heure"));
    content.append(el("p", "Un événement est une heure avec une pluie supérieure ou égale au seuil. Format : modèle / persistance.", "note"));
    for (const [threshold, items] of Object.entries(scores.pluie)) {
        content.append(el("h3", `Pluie horaire ≥ ${threshold.replace(".", ",")} mm`));
        content.append(table(DETECTION_HEADERS, detectionRows(items)));
    }

    content.append(el("h2", "Détection des rafales, heure par heure"));
    content.append(el("p", "Un événement est une heure dont la rafale maximale atteint le seuil. Format : modèle / persistance.", "note"));
    for (const [threshold, items] of Object.entries(scores.rafales || {})) {
        content.append(el("h3", `Rafale ≥ ${threshold.replace(".0", "")} km/h`));
        content.append(table(DETECTION_HEADERS, detectionRows(items)));
    }
}

init().then(() => { /* statut déjà affiché */ }).catch(error => { statusEl.textContent = error.message; });
