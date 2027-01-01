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

// Crée un élément HTML : balise, texte et classe CSS facultatifs
const el = (tag, text, className) => {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    if (className) node.className = className;
    return node;
};
// Crée un élément SVG (trait, texte, rectangle…) avec ses attributs
const svgEl = (tag, attrs, text) => {
    const node = document.createElementNS(SVG_NS, tag);
    for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, value);
    if (text !== undefined) node.textContent = text;
    return node;
};
const num = (value, digits = 2) => Number.isFinite(value) ? value.toFixed(digits).replace(".", ",") : "—";

// Construit un tableau HTML ; une valeur { text, better: true } s'affiche en vert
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
// Proportion -> pourcentage : 0,25 -> « 25 % »
const pct = value => Number.isFinite(value) ? `${(value * 100).toFixed(0)} %` : "—";

// Tableau complet de détection d'un événement : modèle / persistance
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

const DEFAULT_CURVES = [["mae_persistance", "Persistance", "#b7c0ca", ""], ["mae", "Modèle", "#ff8c1a", ""]];
// Erreur moyenne selon l'échéance : une courbe par source
function leadChart(name, unit, leads, curves = DEFAULT_CURVES) {
    const width = 420;
    const height = 220;
    const margin = { top: 14, right: 22, bottom: 30, left: 42 };
    const values = leads.flatMap(l => curves.map(([key]) => l[key])).filter(Number.isFinite);
    const card = el("article", undefined, "chart");
    card.append(el("h3", `Erreur moyenne selon l'échéance (${unit})`));
    if (!values.length) return card;
    const ticks = niceTicks(Math.max(...values));
    const hi = ticks[ticks.length - 1].value;
    // Position horizontale dans le dessin
    const px = lead => margin.left + lead / 24 * (width - margin.left - margin.right);
    // Position verticale dans le dessin : les grandes valeurs sont en haut
    const py = v => margin.top + (1 - v / hi) * (height - margin.top - margin.bottom);
    const svg = svgEl("svg", { viewBox: `0 0 ${width} ${height}`, role: "img", "aria-label": `${name} : erreur moyenne selon l'échéance` });
    ticks.forEach(({ value, text }) => {
        svg.append(svgEl("line", { x1: margin.left, x2: width - margin.right, y1: py(value), y2: py(value), stroke: "#3b4652", "stroke-width": 0.5 }));
        svg.append(svgEl("text", { x: margin.left - 6, y: py(value) + 4, "text-anchor": "end", "font-size": 13, fill: "#b7c0ca" }, text));
    });
    [0, 6, 12, 18, 24].forEach(lead => svg.append(svgEl("text", { x: px(lead), y: height - 8, "text-anchor": "middle", "font-size": 13, fill: "#b7c0ca" }, `+${lead} h`)));
    for (const [key, , color, dash] of curves) {
        const points = leads.filter(l => Number.isFinite(l[key])).map(l => `${px(l.echeance)},${py(l[key])}`);
        svg.append(svgEl("polyline", { points: points.join(" "), fill: "none", stroke: color, "stroke-width": 2.5, "stroke-dasharray": dash }));
    }
    const legend = el("div", undefined, "legend");
    curves.forEach(([, text, color]) => {
        const item = el("span", text);
        item.style.setProperty("--c", color);
        legend.append(item);
    });
    card.append(svg, legend);
    return card;
}

// Gain sur la persistance : 1 = parfait, 0 = pas mieux, négatif = moins bien
const gain = entry => entry.persistance.rmse ? 1 - entry.modele.rmse / entry.persistance.rmse : null;
// Gain en pourcentage, avec son signe
const gainText = value => Number.isFinite(value) ? `${value >= 0 ? "+" : "−"}${Math.abs(value * 100).toFixed(0)} %` : "—";
// Nombre avec son signe
const signed = (value, digits) => Number.isFinite(value) ? `${value < 0 ? "−" : "+"}${num(Math.abs(value), digits)}` : "—";
// Nombre de décimales d'une variable, dans les détails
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

// Section repliable ; elle reste ouverte quand on change de période ou de variable
const opened = new Set();
// Bloc repliable
function details(title, ...nodes) {
    const box = el("details");
    box.open = opened.has(title);
    box.addEventListener("toggle", () => { if (box.isConnected) opened[box.open ? "add" : "delete"](title); });
    box.append(el("summary", title), ...nodes);
    return box;
}

// Modèle et persistance dans deux colonnes, pour tenir sur un téléphone
const COMPACT_HEADERS = ["", "Modèle", "Persis.", "Gain", "Biais"];
// Ligne : erreur du modèle, de la persistance, gain et biais
function compactRow(label, entry, digits) {
    const value = gain(entry);
    return [label, { text: num(entry.modele.rmse, digits), better: value > 0 }, { text: num(entry.persistance.rmse, digits), better: value < 0 },
        gainText(value), signed(entry.modele.biais, digits)];
}

// Détection d'un événement : part prévue et part de fausses alertes, modèle puis persistance
const EVENT_HEADERS = ["", "Source", "Détectés", "Fausses alertes", "CSI"];
// Deux lignes par événement, modèle puis persistance
function eventRows(items) {
    return items.flatMap(item => {
        const m = detection(item.modele), p = detection(item.persistance);
        // Une ligne : la source a, comparée à b
        const row = (label, source, a, b) => [label, source, { text: pct(a.pod), better: better(a.pod, b.pod, false) },
            { text: pct(a.far), better: better(a.far, b.far) }, { text: pct(a.csi), better: better(a.csi, b.csi, false) }];
        return [row(item.groupe, "Modèle", m, p), row("", "Persis.", p, m)];
    });
}
// Nom court d'une variable
const shortName = column => NAMES[column][0].replace(" (maximum horaire)", "").replace("Direction du vent", "Direction").replace(" horaire", "");
// Nombre de décimales d'une variable, dans les tableaux
const tableDigits = column => column === "WindAngle" ? 0 : column === "Rain" ? 2 : 1;

// Références plus exigeantes que la persistance, et part de l'erreur due à un biais régulier
function showDiagnostic(box, scores) {
    const data = scores.diagnostic;
    box.replaceChildren();
    if (!data || !Object.keys(data.references).length) return;
    // Autorise la première colonne à passer à la ligne
    const wrapFirst = node => { node.classList.add("wrap-first"); return node; };
    box.append(details("Face à la veille et à la normale",
        el("p", "Erreur (RMSE) comparée à deux références simples. Veille : la valeur observée à la même heure la veille. Normale : la valeur habituelle à cette date et à cette heure. Gain : par rapport à la meilleure référence, persistance comprise.", "note"),
        wrapFirst(table(["", "Modèle", "Veille", "Normale", "Gain"], Object.entries(data.references).map(([column, r]) => {
            const best = Math.min(...[r.persistance, r.veille, r.normale].filter(Number.isFinite));
            const value = best ? 1 - r.modele / best : null;
            const digits = tableDigits(column);
            return [`${shortName(column)} (${NAMES[column][1]})`, num(r.modele, digits), num(r.veille, digits), num(r.normale, digits), { text: gainText(value), better: value > 0.02 }];
        }))),
        ...(Object.keys(data.biais_regulier).length ? [el("h3", "Part de l'erreur corrigible"),
        el("p", "Biais régulier : erreur moyenne du modèle à chaque heure de la journée, mois par mois. Elle se corrige par un réglage. Le reste vient de ce que le modèle ne voit pas. Une part de moins de 5 % n'est pas significative.", "note"),
        wrapFirst(table(["", "Erreur", "Sans biais", "Part"], Object.entries(data.biais_regulier).map(([column, b]) => {
            const digits = tableDigits(column) + (column === "WindAngle" ? 0 : 1);
            return [`${shortName(column)} (${NAMES[column][1]})`, num(b.rmse, digits), num(b.sans_biais, digits), { text: pct(b.part), better: b.part >= 0.1 }];
        })))] : [])));
}

// Légende d'un graphique
function chartLegend(items) {
    const legend = el("div", undefined, "legend");
    items.forEach(([text, color]) => { const item = el("span", text); item.style.setProperty("--c", color); legend.append(item); });
    return legend;
}

// Biais moyen à chaque heure de la journée : rouge = trop, bleu = pas assez
function hourChart(column, values, data) {
    const others = data && data.heures ? SOURCES.slice(1).map(([key, name, , color, dash]) => [name, color, dash, data.heures[column][key]]) : [];
    const [label, unit] = NAMES[column];
    const width = 420, height = 220, margin = { top: 14, right: 12, bottom: 30, left: 46 };
    const card = el("article", undefined, "chart");
    card.append(el("h3", `Biais selon l'heure de la journée (${unit})`));
    const known = [values, ...others.map(([, , , list]) => list)].flat().filter(Number.isFinite);
    if (!known.length) return card;
    const steps = niceTicks(Math.max(...known.map(Math.abs), 1e-3));
    const hi = steps[steps.length - 1].value;
    const plotWidth = width - margin.left - margin.right;
    // Position verticale dans le dessin : les grandes valeurs sont en haut
    const py = v => margin.top + (1 - (v + hi) / (2 * hi)) * (height - margin.top - margin.bottom);
    const svg = svgEl("svg", { viewBox: `0 0 ${width} ${height}`, role: "img", "aria-label": `${label} : biais selon l'heure de la journée` });
    const shown = steps.length > 4 ? steps.filter((_, i) => i % 2 === (steps.length - 1) % 2) : steps;
    [...shown.filter(s => s.value).flatMap(s => [[s.value, `+${s.text}`], [-s.value, `−${s.text}`]]), [0, "0"]].forEach(([value, text]) => {
        svg.append(svgEl("line", { x1: margin.left, x2: width - margin.right, y1: py(value), y2: py(value), stroke: value ? "#3b4652" : "#b7c0ca", "stroke-width": value ? 0.5 : 1 }));
        svg.append(svgEl("text", { x: margin.left - 6, y: py(value) + 4, "text-anchor": "end", "font-size": 13, fill: "#b7c0ca" }, text));
    });
    values.forEach((value, hour) => {
        const x = margin.left + (hour + 0.12) * plotWidth / 24;
        if (hour % 3 === 0) svg.append(svgEl("text", { x: margin.left + (hour + 0.5) * plotWidth / 24, y: height - 8, "text-anchor": "middle", "font-size": 13, fill: "#b7c0ca" }, `${hour} h`));
        if (!Number.isFinite(value)) return;
        const bar = svgEl("rect", { x, width: 0.76 * plotWidth / 24, y: Math.min(py(0), py(value)), height: Math.abs(py(value) - py(0)), fill: value > 0 ? "#ff6b6b" : "#5b9dff", opacity: others.length ? 0.75 : 1 });
        bar.append(svgEl("title", {}, `${hour} h : ${signed(value, 2)} ${unit}`));
        svg.append(bar);
    });
    others.forEach(([, color, dash, list]) => {
        const line = list.map((value, hour) => Number.isFinite(value) ? `${margin.left + (hour + 0.5) * plotWidth / 24},${py(value)}` : null).filter(Boolean);
        svg.append(svgEl("polyline", { points: line.join(" "), fill: "none", stroke: color, "stroke-width": 2.5, "stroke-dasharray": dash }));
    });
    card.append(svg);
    if (others.length) card.append(chartLegend(others.map(([name, color]) => [name, color])));
    card.append(el("p", `Barres : prévi V1.1.1, en rouge si elle prévoit trop, en bleu si elle ne prévoit pas assez.${others.length ? " Lignes : AROME et ARPEGE." : ""}`, "note"));
    return card;
}

// Erreur selon le réseau, c'est-à-dire l'heure d'émission de la prévision
function runScores(column, runs) {
    const digits = digitsOf(column);
    const best = Math.min(...runs.map(run => run.modele));
    return [el("h3", "Selon le réseau (heure de départ)"),
        el("p", `RMSE en ${NAMES[column][1]} sur les 24 h de chaque prévision. Gain : par rapport à la meilleure des trois références (persistance, veille, normale). En vert : le réseau où l'erreur est la plus faible.`, "note"),
        table(["Réseau", "Modèle", "Veille", "Gain", "Biais"], runs.map(run => {
            const reference = Math.min(...[run.persistance, run.veille, run.normale].filter(Number.isFinite));
            return [`${run.reseau} h`, { text: num(run.modele, digits), better: run.modele === best }, num(run.veille, digits), gainText(reference ? 1 - run.modele / reference : null), signed(run.biais, digits)];
        }))];
}

// Comparaison avec AROME et ARPEGE, sur les mêmes prévisions et les mêmes heures
const SOURCES = [["modele", "Prévi V1.1.1", "V1.1.1", "#ff8c1a", ""], ["arome", "AROME", "AROME", "#4da3ff", "7 3"],
    ["arpege", "ARPEGE", "ARPEGE", "#40e0b0", "2 3"]];
const SOURCE_HEADERS = ["", ...SOURCES.map(([, , short]) => short)];
// Une ligne de valeurs, la meilleure en vert
function sourceRow(label, values, format, lowerIsBetter = true) {
    const known = values.filter(Number.isFinite);
    const best = known.length ? (lowerIsBetter ? Math.min(...known) : Math.max(...known)) : null;
    return [label, ...values.map(value => ({ text: Number.isFinite(value) ? format(value) : "—", better: known.length > 1 && Number.isFinite(value) && format(value) === format(best) }))];
}
// Ligne des erreurs (RMSE) de chaque source
const rmseRow = (label, entry, digits) => sourceRow(label, SOURCES.map(([key]) => entry[key].rmse), value => num(value, digits));
// Nom court d'une grandeur sur 24 h
const shortDaily = key => DAILY[key][0].replace("Température minimale 24 h", "Tmin").replace("Température maximale 24 h", "Tmax").replace(" cumulée", "").replace(" maximale", " max");
// Étoile : la période contient des prévisions en cours, jugées sur leurs heures déjà observées
const star = data => data && data.en_cours ? " *" : "";
// Phrase : nombre de prévisions, dont celles en cours
const forecastCount = ({ forecasts, en_cours: running = 0 }) => {
    const s = forecasts > 1 ? "s" : "";
    return `${forecasts.toLocaleString("fr-FR")} prévision${s}${running === forecasts ? " en cours *" : running ? `, dont ${running} en cours *` : ` terminée${s}`}`;
};
// Phrase : nombre de prévisions comparées et dates
const compareNote = data => {
    // « 2026-12-31 » -> « 31/12/2026 »
    const day = text => text.split("-").reverse().join("/");
    return `En commun : ${forecastCount(data)} ; émission${data.forecasts > 1 ? "s" : ""} du ${day(data.debut)} au ${day(data.fin)}.`;
};

// Scores d'une source contre les observations : une ligne par variable, puis les valeurs sur 24 h
const OBS_HEADERS = ["", "Biais", "RMSE", "MAE", "Corr."];
// Ligne : biais, RMSE, MAE et corrélation d'une source
const obsRow = (label, entry, digits) => [label, signed(entry.biais, digits), num(entry.rmse, digits), num(entry.mae, digits), num(entry.correlation, 2)];
// Tableaux d'une source contre les observations : heure par heure, puis sur 24 h
function againstObs(data, key) {
    const rows = Object.entries(NAMES).flatMap(([column, [, unit]]) => {
        const all = (data.horaire[column] || []).find(g => g.groupe === "0–24 h");
        return all ? [obsRow(`${shortName(column)} (${unit})`, all[key], tableDigits(column))] : [];
    });
    const daily = Object.entries(data.journalier).map(([name, entry]) => obsRow(`${shortDaily(name)} (${DAILY[name][1]})`, entry[key], 1));
    const hourly = table(OBS_HEADERS, rows), extremes = table(OBS_HEADERS, daily);
    [hourly, extremes].forEach(node => node.classList.add("wrap-first"));
    return daily.length ? [hourly, el("p", "Extrêmes et cumul sur 24 h :", "note"), extremes] : [hourly];
}

// Section « AROME et ARPEGE contre les observations »
function showComparison(box, scores) {
    const data = scores.comparaison;
    box.replaceChildren();
    if (!data) return;
    const fold = details("AROME et ARPEGE contre les observations");
    box.append(fold);
    box = fold;
    box.append(el("p", `Prévu moins observé à la station, heure par heure, de 0 à 24 h. Biais : + si le modèle prévoit trop, − s'il prévoit trop peu. ${compareNote(data)}`, "note"),
        el("h3", "AROME"), ...againstObs(data, "arome"), el("h3", "ARPEGE"), ...againstObs(data, "arpege"),
        details("Prévi V1.1.1, sur les mêmes prévisions", ...againstObs(data, "modele")),
        el("h3", "Les trois côte à côte"), el("p", "Erreur (RMSE) contre les observations, sur les mêmes prévisions et les mêmes heures. La plus faible est en vert.", "note"));
    const rows = Object.entries(NAMES).flatMap(([column, [label, unit]]) => {
        const all = (data.horaire[column] || []).find(g => g.groupe === "0–24 h");
        return all ? [rmseRow(`${label.replace(" (maximum horaire)", "").replace("Direction du vent", "Direction")} (${unit})`, all, column === "WindAngle" ? 0 : 1 + (column === "Rain"))] : [];
    });
    const compact = table(SOURCE_HEADERS, rows);
    compact.classList.add("wrap-first");
    box.append(el("h3", "Heure par heure, de 0 à 24 h"), compact);
    const daily = Object.entries(data.journalier);
    if (daily.length) {
        const extremes = table(SOURCE_HEADERS, daily.map(([key, entry]) => rmseRow(`${shortDaily(key)} (${DAILY[key][1]})`, entry, 1)));
        extremes.classList.add("wrap-first");
        box.append(el("h3", "Extrêmes et cumul sur 24 h"), extremes);
    }
    box.append(el("p", "AROME et ARPEGE donnent le vent à 10 m en terrain dégagé : leur erreur sur le vent et les rafales vient en grande partie de là.", "note"));
}

// Détail d'une variable : par échéance, courbes et détection
function variableComparison(column, data) {
    const [label, unit] = NAMES[column];
    const groups = data.horaire[column] || [];
    if (!groups.length) return [];
    const digits = digitsOf(column);
    const leads = Array.from({ length: 25 }, (_, lead) => ({ echeance: lead, ...Object.fromEntries(SOURCES.map(([key]) => [key, data.echeances[column][key][lead]])) }));
    const nodes = [el("h3", "AROME et ARPEGE contre les observations"), el("p", `En ${unit}. ${compareNote(data)}`, "note"),
        ...["arome", "arpege"].flatMap(key => [el("h3", key.toUpperCase()), table(OBS_HEADERS, groups.map(g => obsRow(g.groupe, g[key], digits)))]),
        el("h3", "RMSE des trois, côte à côte"), table(SOURCE_HEADERS, groups.map(g => rmseRow(g.groupe, g, digits))), leadChart(label, unit, leads, SOURCES.map(([key, name, , color, dash]) => [key, name, color, dash]))];
    const kind = column === "Rain" ? "pluie" : column === "GustStrength" ? "rafales" : null;
    if (kind && data.evenements[kind]) {
        nodes.push(...Object.entries(data.evenements[kind]).flatMap(([threshold, entry]) => {
            const found = SOURCES.map(([key]) => detection(entry[key]));
            const seen = entry.modele.hits + entry.modele.misses;
            return [el("h3", `${column === "Rain" ? "Pluie" : "Rafale"} ≥ ${threshold.replace(/\.0$/, "").replace(".", ",")} ${column === "Rain" ? "mm/h" : "km/h"}, de 0 à 24 h`),
                el("p", `${seen.toLocaleString("fr-FR")} heure${seen > 1 ? "s" : ""} concernée${seen > 1 ? "s" : ""} dans les observations de ces prévisions.`, "note"),
                table(SOURCE_HEADERS, [sourceRow("Détectés", found.map(f => f.pod), pct, false), sourceRow("Fausses alertes", found.map(f => f.far), pct), sourceRow("CSI", found.map(f => f.csi), pct, false)])];
        }));
    }
    return nodes;
}

// AROME et ARPEGE n'existent pas pour toutes les prévisions : on le dit sous le titre des graphiques
function sampleNote(scores) {
    const { forecasts, debut, fin } = scores.comparaison;
    // « 2026-12-31 » -> « 31/12/2026 »
    const day = text => text.split("-").reverse().join("/");
    return forecasts < scores.forecasts ? `Sur les graphiques, AROME et ARPEGE portent sur ${forecasts.toLocaleString("fr-FR")} prévisions (du ${day(debut)} au ${day(fin)}), la V1.1.1 et la persistance sur ${scores.forecasts.toLocaleString("fr-FR")}.` : "Sur les graphiques, toutes les sources portent sur les mêmes prévisions.";
}

const eventNote = "Détectés : part des heures concernées qui étaient prévues. Fausses alertes : part des heures prévues où rien ne s'est produit. CSI : score global (100 % = parfait).";

// Graphiques et tableaux de la variable choisie
function showVariable(box, column, scores, stats) {
    const [label, unit] = NAMES[column];
    const digits = digitsOf(column);
    const groups = scores.horaire[column] || [];
    box.replaceChildren();
    if (!groups.length) {
        box.append(el("p", "Pas encore assez de prévisions.", "note"));
        return;
    }
    const compared = scores.comparaison && scores.comparaison.echeances[column];
    if (compared) box.append(el("p", sampleNote(scores), "note"));
    if (stats && stats.variables[column]) {
        const leads = stats.variables[column].echeances.map(lead => compared ? { ...lead, arome: compared.arome[lead.echeance], arpege: compared.arpege[lead.echeance] } : lead);
        box.append(leadChart(label, unit, leads, [["mae_persistance", "Persistance", "#b7c0ca", ""], ["mae", "Prévi V1.1.1", "#ff8c1a", ""],
            ...(compared ? SOURCES.slice(1).map(([key, name, , color, dash]) => [key, name, color, dash]) : [])]));
    }
    const hours = scores.diagnostic && scores.diagnostic.heures[column];
    if (hours && column !== "WindAngle") box.append(hourChart(column, hours.biais, scores.comparaison));
    const charts = box;
    box = details("Tableau par échéance et détection", el("p", `RMSE en ${unit}, selon l'échéance. Biais du modèle : + s'il prévoit trop, − s'il prévoit trop peu.`, "note"),
        table(COMPACT_HEADERS, groups.map(g => compactRow(g.groupe, g, digits))));
    charts.append(box);
    const runs = scores.diagnostic && scores.diagnostic.reseaux && scores.diagnostic.reseaux[column];
    if (runs && runs.length) charts.append(details("Selon le réseau (heure de départ)", ...runScores(column, runs).slice(1)));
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
    if (scores.comparaison) charts.append(details("AROME et ARPEGE, échéance par échéance", ...variableComparison(column, scores.comparaison).slice(1)));
    charts.append(details("Tous les scores (nombre de cas, MAE, corrélation…)",
        el("p", "Format : modèle / persistance.", "note"), table(ERROR_HEADERS, groups.map(g => errorRow(g.groupe, g))),
        ...Object.entries(events).flatMap(([threshold, items]) => [el("h3", `${name} ≥ ${threshold.replace(/\.0$/, "").replace(".", ",")} ${suffix}`), table(DETECTION_HEADERS, detectionRows(items))])));
}

// Tableau des dernières prévisions
function recentTable(rows) {
    // Case : erreur du modèle / de la persistance
    const rmse = (entry, column, digits) => {
        const v = entry.variables[column];
        return v ? { text: `${num(v.rmse, digits)} / ${num(v.rmse_persistance, digits)}`, better: better(v.rmse, v.rmse_persistance) } : "—";
    };
    const pair = (values, digits = 1) => values ? `${num(values[0], digits)} / ${num(values[1], digits)}` : "—";
    return table(
        ["Émission", "Température (°C)", "Humidité (%)", "Pression (hPa)", "Vent (km/h)", "Rafales (km/h)", "Direction (°)", "Pluie horaire (mm)", "Tmin (°C)", "Tmax (°C)", "Pluie 24 h (mm)", "Rafale max (km/h)"],
        rows.map(d => [
            `${d.emission.slice(8, 10)}/${d.emission.slice(5, 7)} ${d.emission.slice(11, 13)} h${d.heures ? ` * (${d.heures} h)` : ""}`,
            rmse(d, "Temperature", 2), rmse(d, "Humidity", 1), rmse(d, "Pressure", 2), rmse(d, "WindStrength", 2),
            rmse(d, "GustStrength", 1), rmse(d, "WindAngle", 0), rmse(d, "Rain", 2),
            pair(d.tmin), pair(d.tmax), pair(d.pluie), pair(d.rafale_max)
        ])
    );
}

const PERIOD_MONTHS = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"];
const SEASON_NAMES = ["printemps", "ete", "automne", "hiver"];
// Type de période d'après son nom : total, année, mois ou saison
const periodKind = name => name === "total" ? "total" : /^\d{4}$/.test(name) ? "annee" : /^\d{4}-\d{2}$/.test(name) ? "mois" : "saison";
// Nom complet d'une période : « juillet 2026 »
function periodLabel(name) {
    const [year, part] = name.split("-");
    const kind = periodKind(name);
    if (kind === "total") return "Total";
    if (kind === "annee") return `Année ${year}`;
    if (kind === "mois") return `${PERIOD_MONTHS[Number(part) - 1]} ${year}`;
    return part === "hiver" ? `hiver ${year}-${Number(year) + 1}` : `${part === "ete" ? "été" : part} ${year}`;
}
// Mois et saisons s'écrivent en abrégé dans le tableau et sous le graphique
const SHORT_MONTHS = ["janv.", "févr.", "mars", "avril", "mai", "juin", "juil.", "août", "sept.", "oct.", "nov.", "déc."];
// Nom abrégé d'une période : « juil. 26 »
function shortPeriod(name) {
    const [year, part] = name.split("-");
    const kind = periodKind(name);
    if (kind === "mois") return `${SHORT_MONTHS[Number(part) - 1]} ${year.slice(2)}`;
    if (kind === "saison") return part === "hiver" ? `Hiver ${year.slice(2)}-${String(Number(year) + 1).slice(2)}` : `${{ printemps: "Print.", ete: "Été", automne: "Aut." }[part]} ${year.slice(2)}`;
    return kind === "annee" ? year : "Total";
}
// Rang d'une période, pour les trier par date
const periodOrder = name => {
    const [year, part = "00"] = name.split("-");
    const rank = SEASON_NAMES.indexOf(part);
    return Number(year) * 100 + (rank < 0 ? Number(part) : rank);
};

// Qui se trompe le moins ? Une barre par source : son erreur (RMSE) rapportée à celle de la persistance
function synthesisChart(scores) {
    const data = scores.comparaison;
    const sources = data ? SOURCES : SOURCES.slice(0, 1);
    const from = data || scores;
    const rows = Object.entries(NAMES).flatMap(([column, [, unit]]) => {
        const entry = (from.horaire[column] || []).find(g => g.groupe === "0–24 h");
        return entry ? [[shortName(column), unit, entry, tableDigits(column)]] : [];
    });
    const hourly = rows.length;
    Object.entries(from.journalier).forEach(([key, entry]) => rows.push([shortDaily(key).replace(" 24 h", ""), DAILY[key][1], entry, 1]));
    const card = el("article", undefined, "chart");
    card.append(el("h3", "Qui se trompe le moins ?"));
    if (!rows.length) return card;
    const width = 420, left = 104, right = 40, top = 34, bar = sources.length > 1 ? 13 : 20, limit = 2;
    const rowHeight = sources.length * bar + (sources.length > 1 ? 13 : 18), split = 26;
    // Position verticale d'une ligne
    const y = i => top + i * rowHeight + (i >= hourly ? split : 0);
    const height = y(rows.length - 1) + rowHeight + 4;
    // Position horizontale dans le dessin
    const px = ratio => left + Math.min(ratio, limit) / limit * (width - left - right);
    const svg = svgEl("svg", { viewBox: `0 0 ${width} ${height}`, role: "img", "aria-label": "Erreur de chaque source rapportée à celle de la persistance, par variable" });
    svg.append(svgEl("text", { x: px(1), y: 14, "text-anchor": "middle", "font-size": 13, fill: "#b7c0ca" }, "persistance"),
        svgEl("line", { x1: px(1), x2: px(1), y1: 20, y2: height - 4, stroke: "#b7c0ca", "stroke-width": 1.5, "stroke-dasharray": "4 3" }));
    if (rows.length > hourly) svg.append(svgEl("text", { x: 4, y: y(hourly) - 9, "font-size": 13, fill: "#8ecbff" }, "Sur 24 h"));
    const values = []; // écrites à la fin, pour rester devant les barres et le trait
    rows.forEach(([name, unit, entry, digits], i) => {
        const base = entry.persistance.rmse, middle = y(i) + sources.length * bar / 2;
        svg.append(svgEl("text", { x: 4, y: middle + 1, "font-size": 14, fill: "#e6e6e6" }, name), svgEl("text", { x: 4, y: middle + 14, "font-size": 12, fill: "#b7c0ca" }, unit));
        sources.forEach(([key, label, , color], j) => {
            const value = entry[key].rmse, ratio = base ? value / base : NaN;
            if (!Number.isFinite(ratio)) return;
            const at = y(i) + j * bar, over = ratio > limit;
            const rect = svgEl("rect", { x: left, y: at, width: Math.max(px(ratio) - left, 1), height: bar - 2, rx: 1.5, fill: color });
            rect.append(svgEl("title", {}, `${name}, ${label} : ${num(value, digits)} ${unit} (persistance : ${num(base, digits)})`));
            const text = `${over ? "▸ " : ""}${num(value, digits)}`, end = px(ratio), size = text.length * 7 + 4;
            // un chiffre qui tomberait sur le trait de la persistance passe juste à sa droite
            const x = end + 4 < px(1) + 3 && end + 4 + size > px(1) - 2 ? px(1) + 5 : end + 4;
            svg.append(rect);
            values.push(svgEl("text", { x, y: at + bar / 2 + 3.5, "font-size": 12.5, fill: "#e6e6e6", stroke: "#252b33", "stroke-width": 3, "paint-order": "stroke" }, text));
        });
    });
    svg.append(...values);
    card.append(svg, chartLegend(sources.map(([, name, , color]) => [name, color])),
        el("p", `Plus la barre est courte, plus l'erreur est faible. À gauche du trait, la source fait mieux que la persistance. Au bout : l'erreur (RMSE) de 0 à 24 h${data ? " (▸ : barre coupée, erreur plus du double)" : ""}. ${data ? compareNote(data) : "AROME et ARPEGE ne sont pas encore disponibles pour cette période."}`, "note"));
    return card;
}

// Partie « En bref »
function showSummary(box, scores) {
    const hourly = el("div", undefined, "summaries");
    Object.entries(NAMES).forEach(([column, [label, unit]]) => {
        const all = (scores.horaire[column] || []).find(g => g.groupe === "0–24 h");
        if (all) hourly.append(summaryCard(label.replace(" (maximum horaire)", ""), unit, all, digitsOf(column)));
    });
    const daily = Object.entries(scores.journalier);
    const extremes = el("div", undefined, "summaries");
    daily.forEach(([key, entry]) => extremes.append(summaryCard(DAILY[key][0], DAILY[key][1], entry, DAILY[key][1] === "km/h" ? 1 : 2)));
    const cards = details("Gain de la V1.1.1 sur la persistance");
    box.replaceChildren(synthesisChart(scores), cards);
    cards.append(
        el("p", "Gain du modèle sur la persistance, puis erreur (RMSE) du modèle contre celle de la persistance. Vert : le modèle fait mieux ; rouge : il fait moins bien.", "note"),
        el("h3", "Heure par heure, de 0 à 24 h"), hourly);
    if (daily.length) cards.append(el("h3", "Sur l'ensemble des 24 h"), extremes, el("p", "Ici, la persistance reprend les 24 h précédant l'émission.", "note"));
}

// Scores sur 24 h : minimum, maximum, pluie, rafale
function showDaily(box, scores) {
    const daily = Object.entries(scores.journalier);
    box.replaceChildren();
    if (daily.length) {
        const fold = details("Extrêmes et cumul sur 24 h");
        box.append(fold);
        box = fold;
        box.append(el("p", "RMSE sur une valeur par prévision terminée.", "note"));
        const compact = table(COMPACT_HEADERS, daily.map(([key, entry]) => compactRow(`${DAILY[key][0].replace("Température minimale 24 h", "Tmin").replace("Température maximale 24 h", "Tmax").replace(" cumulée", "").replace(" maximale", " max").replace(" 24 h", "")} (${DAILY[key][1]})`, entry, DAILY[key][1] === "km/h" ? 1 : 2)));
        compact.classList.add("wrap-first");
        box.append(compact);
        const rain = scores.journalier.pluie;
        if (rain && rain.detection_1mm) {
            box.append(el("h3", "Pluie ≥ 1 mm sur 24 h"), table(EVENT_HEADERS, eventRows([{ groupe: "24 h", ...rain.detection_1mm }])));
        }
        box.append(details("Tous les scores sur 24 h (nombre de cas, MAE, corrélation…)", el("p", "Format : modèle / persistance.", "note"),
            table(ERROR_HEADERS, daily.map(([key, entry]) => errorRow(`${DAILY[key][0]} (${DAILY[key][1]})`, entry))),
            ...(rain && rain.detection_1mm ? [table(DETECTION_HEADERS, detectionRows([{ groupe: "24 h", ...rain.detection_1mm }]))] : [])));
    } else {
        box.append(el("p", "Pas encore assez de prévisions entièrement observées.", "note"));
    }
}

// Comparaison des périodes d'un onglet : gain sur la persistance, une ligne par période
const OVERVIEW = [["Temperature", "Temp."], ["Humidity", "Hum."], ["Pressure", "Pres."], ["WindStrength", "Vent"], ["GustStrength", "Raf."], ["WindAngle", "Dir."], ["Rain", "Pluie"]];
// Tableau des gains, une ligne par période, coloré en vert ou rouge
function overviewTable(names, synthesis, selected, choose) {
    const wrap = table(["", ...OVERVIEW.map(([, short]) => short)], [...names].reverse().map(name => [
        "", ...OVERVIEW.map(([column]) => {
            const pair = synthesis[name].horaire[column];
            return pair && pair[1] ? gainText(1 - pair[0] / pair[1]).replace(" %", "") : "—";
        })]));
    wrap.classList.add("overview");
    const rows = [...wrap.querySelectorAll("tr")].slice(1);
    [...names].reverse().forEach((name, i) => {
        const cells = rows[i].children;
        const button = el("button", shortPeriod(name) + star(synthesis[name]));
        button.type = "button";
        button.setAttribute("aria-label", `Voir ${periodLabel(name)}`);
        button.addEventListener("click", () => choose(name));
        cells[0].append(button);
        if (name === selected) rows[i].className = "current";
        OVERVIEW.forEach(([column], j) => {
            const pair = synthesis[name].horaire[column];
            if (!pair || !pair[1]) return;
            const value = 1 - pair[0] / pair[1];
            const strength = Math.min(Math.abs(value) / 0.6, 1) * 0.55;
            cells[j + 1].style.background = value >= 0 ? `rgba(63, 185, 80, ${strength})` : `rgba(248, 81, 73, ${strength})`;
        });
    });
    return wrap;
}

// Erreur du modèle et de la persistance, période par période
function periodChart(column, names, synthesis, selected, choose) {
    const [label, unit] = NAMES[column];
    const width = 420, height = 230, margin = { top: 14, right: 14, bottom: 32, left: 42 };
    const card = el("article", undefined, "chart");
    card.append(el("h3", `Erreur (RMSE) sur 24 h, en ${unit}`));
    const points = names.map(name => synthesis[name].horaire[column] || [NaN, NaN]);
    const others = names.map(name => (synthesis[name].modeles || {})[column] || [NaN, NaN]);
    const hasOthers = others.flat().some(Number.isFinite);
    const known = [...points.flat(), ...others.flat()].filter(Number.isFinite);
    if (!known.length) return card;
    const ticks = niceTicks(Math.max(...known));
    const hi = ticks[ticks.length - 1].value;
    const slot = (width - margin.left - margin.right) / names.length;
    // Position horizontale dans le dessin
    const px = i => margin.left + (i + 0.5) * slot;
    // Position verticale dans le dessin : les grandes valeurs sont en haut
    const py = v => margin.top + (1 - v / hi) * (height - margin.top - margin.bottom);
    const svg = svgEl("svg", { viewBox: `0 0 ${width} ${height}`, role: "img", "aria-label": `${label} : erreur du modèle et de la persistance par période` });
    ticks.forEach(({ value, text }) => {
        svg.append(svgEl("line", { x1: margin.left, x2: width - margin.right, y1: py(value), y2: py(value), stroke: "#3b4652", "stroke-width": 0.5 }));
        svg.append(svgEl("text", { x: margin.left - 6, y: py(value) + 4, "text-anchor": "end", "font-size": 13, fill: "#b7c0ca" }, text));
    });
    const at = names.indexOf(selected);
    if (at >= 0) svg.prepend(svgEl("rect", { x: margin.left + at * slot, y: margin.top, width: slot, height: height - margin.top - margin.bottom, fill: "#3a434d" }));
    const every = Math.ceil(names.length / 12);
    names.forEach((name, i) => {
        if ((names.length - 1 - i) % every) return;
        const text = periodKind(name) === "mois" ? ["J", "F", "M", "A", "M", "J", "J", "A", "S", "O", "N", "D"][Number(name.slice(5)) - 1] : shortPeriod(name);
        svg.append(svgEl("text", { x: px(i), y: height - 10, "text-anchor": "middle", "font-size": 13, fill: name === selected ? "#8ecbff" : "#b7c0ca" }, text + star(synthesis[name]).trim()));
    });
    [[points, 1, "#b7c0ca", ""], [points, 0, "#ff8c1a", ""], [others, 0, "#4da3ff", "7 3"], [others, 1, "#40e0b0", "2 3"]].forEach(([points, k, color, dash]) => {
        const line = points.map((p, i) => Number.isFinite(p[k]) ? `${px(i)},${py(p[k])}` : null).filter(Boolean);
        svg.append(svgEl("polyline", { points: line.join(" "), fill: "none", stroke: color, "stroke-width": 2.5, "stroke-dasharray": dash }));
        points.forEach((p, i) => { if (Number.isFinite(p[k])) svg.append(svgEl("circle", { cx: px(i), cy: py(p[k]), r: 3.5, fill: color })); });
    });
    names.forEach((name, i) => {
        const hit = svgEl("rect", { x: margin.left + i * slot, y: 0, width: slot, height, fill: "transparent", style: "cursor:pointer" });
        hit.append(svgEl("title", {}, `${periodLabel(name)} : ${num(points[i][0], digitsOf(column))} ${unit} contre ${num(points[i][1], digitsOf(column))}`));
        hit.addEventListener("click", () => choose(name));
        svg.append(hit);
    });
    card.append(svg, chartLegend([["Prévi V1.1.1", "#ff8c1a"], ["Persistance", "#b7c0ca"], ...(hasOthers ? [["AROME", "#4da3ff"], ["ARPEGE", "#40e0b0"]] : [])]));
    return card;
}

const TABS = {
    mois: { title: "Scores par mois", compare: "Mois par mois" }, saison: { title: "Scores par saison", compare: "Saison par saison" },
    annee: { title: "Scores par année", compare: "Année par année" }, total: { title: "Scores au total" }
};
// Met la première lettre en majuscule
const capital = text => text[0].toUpperCase() + text.slice(1);

// Télécharge un fichier JSON, ou affiche le message d'erreur donné
async function fetchJson(path, message) {
    const response = await fetch(`${ROOT}/${path}`, { cache: "no-cache" });
    if (!response.ok) throw new Error(message);
    return response.json();
}

// Point de départ : construit la page et ses onglets
async function init() {
    const [scores, synthesis] = await Promise.all([
        fetchJson("scores.json", "Aucun score disponible pour l'instant."),
        fetchJson("periodes/synthese.json", "Les scores par période seront disponibles après la prochaine prévision.")
    ]);
    const cache = {};
    // Scores d'une période, gardés en mémoire
    const load = name => {
        cache[name] ??= fetchJson(`periodes/${name}.json`, "Période indisponible.");
        return cache[name].catch(error => { delete cache[name]; throw error; });
    };
    const [date, hour] = scores.updated.split(" ");
    // Nombre avec séparateur de milliers
    const count = value => value.toLocaleString("fr-FR");
    statusEl.textContent = `${count(scores.forecasts)} prévisions terminées${scores.en_cours ? ` et ${scores.en_cours} en cours *,` : ""} sur ${count(scores.archived ?? scores.forecasts)} archivées. Mis à jour le ${date.split("-").reverse().join("/")} à ${hour}.`;

    const lists = { mois: [], saison: [], annee: [], total: [] };
    Object.keys(synthesis).forEach(name => lists[periodKind(name)].push(name));
    Object.values(lists).forEach(list => list.sort((a, b) => periodOrder(a) - periodOrder(b)));

    const title = el("h2"), stepper = el("div", undefined, "stepper"), periodNote = el("p", undefined, "note");
    const previous = el("button", "‹"), next = el("button", "›"), select = el("select");
    previous.type = next.type = "button";
    previous.setAttribute("aria-label", "Période précédente");
    next.setAttribute("aria-label", "Période suivante");
    select.setAttribute("aria-label", "Période");
    stepper.append(previous, select, next);
    const compareTitle = el("h2"), compareNoteEl = el("p", "Gain du modèle sur la persistance, en %, de 0 à 24 h. Vert : le modèle fait mieux. Touche une période pour l'ouvrir.", "note"), overview = el("div");
    const summaryTitle = el("h2"), summaryBox = el("div"), modelsBox = el("div"), diagnosticBox = el("div");
    summaryEl.append(title, stepper, periodNote, summaryTitle, summaryBox, compareTitle, compareNoteEl, overview);

    const variable = el("select");
    Object.entries(NAMES).forEach(([column, [name]]) => variable.append(new Option(name, column)));
    const label = el("label", "Variable "), picker = el("div", undefined, "pickers sticky");
    label.append(variable);
    picker.append(label);
    const variableTitle = el("h2"), evolution = el("div"), variableBox = el("div"), dailyTitle = el("h2", "Tous les tableaux"), dailyBox = el("div"), recentBox = el("div");
    // Le menu Variable reste en haut de l'écran et commande les graphiques et les matrices
    const variableArea = el("section");
    variableArea.append(variableTitle, picker, evolution, variableBox, document.getElementById("matrices"));
    content.append(variableArea, dailyTitle, modelsBox, diagnosticBox, dailyBox, recentBox);

    // Adresse : #mois=2026-07, #saison=2026-ete, #annee=2026 ou #total ; sans période, la plus récente
    function fromAddress() {
        const [tab, name] = location.hash.slice(1).split("=");
        const kind = TABS[tab] ? tab : "mois";
        const list = lists[kind];
        return { kind, name: list.includes(name) ? name : list[list.length - 1] };
    }
    // Changer de période garde la position dans la page ; changer d'onglet passe par les liens
    const choose = name => {
        history.replaceState(null, "", `#${periodKind(name)}=${name}`);
        show();
    };

    let current, shown;
    let request = 0;
    // Affiche la variable choisie
    const showColumn = () => {
        const { kind, name } = shown;
        evolution.replaceChildren(...(lists[kind].length > 1 ? [periodChart(variable.value, lists[kind], synthesis, name, choose)] : []));
        showVariable(variableBox, variable.value, current, current);
        window.scoreColumn = variable.value;
        document.dispatchEvent(new CustomEvent("scorecolumn"));
    };
    // Affiche la période choisie
    async function show() {
        const mine = ++request, { kind, name } = fromAddress();
        document.querySelectorAll("#tabs a").forEach(link => {
            if (link.hash === `#${kind}`) link.setAttribute("aria-current", "page"); else link.removeAttribute("aria-current");
        });
        const list = lists[kind], position = list.indexOf(name);
        title.textContent = TABS[kind].title;
        stepper.hidden = kind === "total";
        stepper.style.display = kind === "total" ? "none" : "";
        select.replaceChildren(...[...list].reverse().map(item => new Option(capital(periodLabel(item)) + star(synthesis[item]), item)));
        select.value = name;
        previous.disabled = position <= 0;
        next.disabled = position >= list.length - 1;
        let data;
        try { data = await load(name); } catch (error) { if (mine === request) periodNote.textContent = error.message; return; }
        if (mine !== request) return;
        current = data;
        shown = { kind, name };
        const suffix = ` — ${periodLabel(name).replace("Année ", "").replace("Total", "total")}${star(data)}`;
        periodNote.textContent = `${forecastCount(data)}, selon leur date d'émission.`
            + (data.en_cours ? " * Pas terminées : seules leurs heures déjà observées comptent, le score va encore bouger." : "")
            + (data.en_cours && data.forecasts - data.en_cours < 8 ? " Peu de prévisions sont terminées : les premières heures, plus faciles à prévoir, pèsent plus que d'habitude." : "")
            + (kind === "saison" ? ` ${seasonMonths(name, lists.mois)}` : "");
        summaryTitle.textContent = `En bref${suffix}`;
        variableTitle.textContent = `Détail par variable${suffix}`;
        dailyTitle.textContent = `Tous les tableaux${suffix}`;
        showSummary(summaryBox, data);
        const several = list.length > 1;
        compareTitle.textContent = several ? TABS[kind].compare : "";
        [compareTitle, compareNoteEl, overview].forEach(node => { node.hidden = !several; });
        overview.replaceChildren(...(several ? [overviewTable(list, synthesis, name, choose)] : []));
        showComparison(modelsBox, data);
        showDiagnostic(diagnosticBox, data);
        showColumn();
        showDaily(dailyBox, data);
        showRecent(recentBox, kind, name, scores.detail || []);
        window.scorePeriod = name;
        document.dispatchEvent(new CustomEvent("scoreperiod", { detail: name }));
    }
    select.addEventListener("change", () => choose(select.value));
    // Passe à la période précédente ou suivante
    const move = step => { const list = lists[shown.kind], name = list[list.indexOf(select.value) + step]; if (name) choose(name); };
    previous.addEventListener("click", () => move(-1));
    next.addEventListener("click", () => move(1));
    variable.addEventListener("change", showColumn);
    window.addEventListener("hashchange", show);
    await show();
}

// Une saison peut être incomplète : on dit quels mois elle contient
function seasonMonths(name, months) {
    const [year, part] = name.split("-");
    const wanted = part === "hiver" ? [`${year}-12`, `${Number(year) + 1}-01`, `${Number(year) + 1}-02`]
        : { printemps: ["03", "04", "05"], ete: ["06", "07", "08"], automne: ["09", "10", "11"] }[part].map(month => `${year}-${month}`);
    const present = wanted.filter(month => months.includes(month));
    return present.length === 3 ? "" : `Saison incomplète : ${present.map(periodLabel).join(" et ")} seulement.`;
}

// Dernières prévisions, en cours comprises (30 jours gardés) : onglet Mois pour le mois choisi, onglet Total pour toutes
function showRecent(box, kind, name, detail) {
    box.replaceChildren();
    const rows = [...detail].reverse().filter(item => kind === "total" || (kind === "mois" && item.emission.startsWith(name)));
    if (!rows.length) return;
    const fold = details("Dernières prévisions");
    box.append(fold);
    box = fold;
    box.append(
        el("p", `RMSE sur les 24 h (modèle / persistance), puis extrêmes et cumul (prévu / observé). En vert : le modèle fait mieux. ${rows[0].heures ? "* En cours : RMSE sur les heures déjà observées, dont le nombre est entre parenthèses ; les extrêmes et le cumul attendent la fin. " : ""}Seuls les 30 derniers jours sont listés. Le tableau défile vers la droite.`, "note"));
    const list = el("div");
    list.append(recentTable(rows.slice(0, RECENT)));
    box.append(list);
    if (rows.length <= RECENT) return;
    const toggle = el("button", `Afficher les ${rows.length} prévisions`, "more");
    toggle.type = "button";
    let open = false;
    toggle.addEventListener("click", () => {
        open = !open;
        list.replaceChildren(recentTable(open ? rows : rows.slice(0, RECENT)));
        toggle.textContent = open ? "Réduire la liste" : `Afficher les ${rows.length} prévisions`;
    });
    box.append(toggle);
}

init().catch(error => { statusEl.textContent = error.message; });
