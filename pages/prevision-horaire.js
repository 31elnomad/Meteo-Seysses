// Prévisions heure par heure (data/previsions, générées par scripts/forecast.py à 0 h, 6 h, 12 h, 18 h)
// et statistiques d'erreur des prévisions passées.
const FORECAST_ROOT = "../data/previsions";
const VARIABLES = [
    { key: "Temperature", label: "Température", unit: "°C", color: "#ff8c1a", digits: 1 },
    { key: "Humidity", label: "Humidité", unit: "%", color: "#4fc3f7", digits: 0 },
    { key: "Pressure", label: "Pression", unit: "hPa", color: "#b39ddb", digits: 1 },
    { key: "WindStrength", label: "Vent moyen", unit: "km/h", color: "#81c784", digits: 1 },
    { key: "Rain", label: "Pluie horaire", unit: "mm", color: "#1e88e5", digits: 1, bars: true }
];
const STAT_LEADS = [1, 3, 6, 12, 18, 24];
const SVG_NS = "http://www.w3.org/2000/svg";

const hourlyEl = document.getElementById("hourly");
const picker = document.getElementById("forecast-picker");
const chartsEl = document.getElementById("hourly-charts");
const tableEl = document.getElementById("hourly-table");
const statsEl = document.getElementById("hourly-stats");
const hourlyStatus = document.getElementById("hourly-status");

function el(tag, text, className) {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    if (className) node.className = className;
    return node;
}

function svgEl(tag, attrs, text) {
    const node = document.createElementNS(SVG_NS, tag);
    for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, value);
    if (text !== undefined) node.textContent = text;
    return node;
}

function parseCsv(text) {
    const [head, ...lines] = text.trim().split(/\r?\n/);
    const headers = head.split(",");
    return lines.map(line => {
        const values = line.split(",");
        return Object.fromEntries(headers.map((h, i) => [h, isNaN(Number(values[i])) ? values[i] : Number(values[i])]));
    });
}

function chart(variable, rows) {
    const width = 420;
    const height = 190;
    const margin = { top: 14, right: 12, bottom: 28, left: 46 };
    const values = rows.map(row => row[variable.key]);
    let min = Math.min(...values);
    let max = Math.max(...values);
    if (variable.bars) min = 0;
    if (max - min < 1e-6) max = min + 1;
    const pad = variable.bars ? 0 : (max - min) * 0.1;
    const lo = min - pad;
    const hi = max + pad;
    const px = i => margin.left + (i + 0.5) / rows.length * (width - margin.left - margin.right);
    const py = v => margin.top + (1 - (v - lo) / (hi - lo)) * (height - margin.top - margin.bottom);
    const svg = svgEl("svg", { viewBox: `0 0 ${width} ${height}`, role: "img", "aria-label": variable.label });
    [lo, (lo + hi) / 2, hi].forEach(v => {
        svg.append(svgEl("line", { x1: margin.left, x2: width - margin.right, y1: py(v), y2: py(v), stroke: "#3b4652", "stroke-width": 0.5 }));
        svg.append(svgEl("text", { x: margin.left - 6, y: py(v) + 4, "text-anchor": "end", "font-size": 10, fill: "#b7c0ca" }, v.toFixed(variable.digits)));
    });
    rows.forEach((row, i) => {
        if (i % 4 === 0 || i === rows.length - 1) {
            svg.append(svgEl("text", { x: px(i), y: height - 8, "text-anchor": "middle", "font-size": 10, fill: "#b7c0ca" }, `${row.heure.slice(11, 13)} h`));
        }
    });
    if (variable.bars) {
        const barWidth = (width - margin.left - margin.right) / rows.length * 0.7;
        rows.forEach((row, i) => {
            const bar = svgEl("rect", { x: px(i) - barWidth / 2, y: py(row.Rain), width: barWidth, height: Math.max(0, py(0) - py(row.Rain)), fill: variable.color });
            bar.append(svgEl("title", {}, `${row.heure} : ${row.Rain} mm`));
            svg.append(bar);
        });
    } else {
        svg.append(svgEl("polyline", { points: rows.map((row, i) => `${px(i)},${py(row[variable.key])}`).join(" "), fill: "none", stroke: variable.color, "stroke-width": 2 }));
        rows.forEach((row, i) => {
            const dot = svgEl("circle", { cx: px(i), cy: py(row[variable.key]), r: 2.5, fill: variable.color });
            dot.append(svgEl("title", {}, `${row.heure} : ${row[variable.key]} ${variable.unit}`));
            svg.append(dot);
        });
    }
    const card = el("article", undefined, "chart");
    card.append(el("h3", `${variable.label} (${variable.unit})`), svg);
    return card;
}

function dataTable(headers, rows) {
    const table = el("table");
    const head = el("tr");
    headers.forEach(h => head.append(el("th", h)));
    table.append(head);
    rows.forEach(values => {
        const tr = el("tr");
        values.forEach(v => tr.append(el("td", v)));
        table.append(tr);
    });
    return table;
}

async function showForecast(path) {
    const response = await fetch(`${FORECAST_ROOT}/${path}`, { cache: "no-cache" });
    if (!response.ok) throw new Error(`Prévision introuvable (${path}).`);
    const rows = parseCsv(await response.text());
    chartsEl.replaceChildren(...VARIABLES.map(variable => chart(variable, rows)));
    tableEl.replaceChildren(dataTable(
        ["Heure", ...VARIABLES.map(v => `${v.label} (${v.unit})`)],
        rows.map(row => [row.heure.slice(5, 16).replace("-", "/").replace(" ", " à "), ...VARIABLES.map(v => row[v.key].toFixed(v.digits))])
    ));
}

function showStats(stats) {
    statsEl.replaceChildren();
    statsEl.append(el("p", `${stats.forecasts} prévisions archivées, comparées aux observations. Erreur moyenne absolue : modèle / persistance (dernière heure observée prolongée).`, "note"));
    const rows = VARIABLES.map(variable => {
        const leads = stats.variables[variable.key].echeances;
        return [`${variable.label} (${variable.unit})`, ...STAT_LEADS.map(lead => {
            const item = leads.find(l => l.echeance === lead);
            return item && item.n ? `${item.mae.toFixed(2)} / ${item.mae_persistance.toFixed(2)}` : "—";
        })];
    });
    statsEl.append(dataTable(["Variable", ...STAT_LEADS.map(lead => `+${lead} h`)], rows));
}

async function init() {
    const index = await (await fetch(`${FORECAST_ROOT}/index.json`, { cache: "no-cache" })).json();
    if (!index.length) {
        hourlyStatus.textContent = "Aucune prévision archivée pour l'instant.";
        return;
    }
    const sorted = [...index].sort().reverse();
    sorted.forEach(path => {
        const [, , file] = path.split("/");
        const [date, hour] = file.replace(".csv", "").split("_");
        picker.append(new Option(`${date.split("-").reverse().join("/")} à ${hour} h`, path));
    });
    picker.addEventListener("change", () => showForecast(picker.value).catch(e => { hourlyStatus.textContent = e.message; }));
    await showForecast(sorted[0]);
    hourlyStatus.textContent = "";
    const statsResponse = await fetch(`${FORECAST_ROOT}/stats.json`, { cache: "no-cache" });
    if (statsResponse.ok) showStats(await statsResponse.json());
}

init().catch(error => { hourlyStatus.textContent = error.message; });
