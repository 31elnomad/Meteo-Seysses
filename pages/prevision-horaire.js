// Prévisions heure par heure (data/previsions, générées par scripts/forecast.py toutes les 3 h)
// et statistiques d'erreur des prévisions passées.
const FORECAST_ROOT = "../data/previsions";
const MODELS_ROOT = "../data/modeles";
// Modèles de Météo-France superposés à notre prévision (scripts/modeles.py)
const NWP = [
    { key: "arome", label: "AROME", color: "#4da3ff", dash: "7 3" },
    { key: "arpege", label: "ARPEGE", color: "#40e0b0", dash: "2 3" }
];
const FORECAST_COLOR = "#ff8c1a"; // notre prévision, identique sur tous les graphiques
const VARIABLES = [
    { key: "Temperature", label: "Température", unit: "°C", digits: 1 },
    { key: "Humidity", label: "Humidité", unit: "%", digits: 0 },
    { key: "Pressure", label: "Pression", unit: "hPa", digits: 1 },
    { key: "WindStrength", label: "Vent moyen", unit: "km/h", digits: 1 },
    { key: "GustStrength", label: "Rafales (maximum horaire)", unit: "km/h", digits: 1 },
    { key: "WindAngle", label: "Direction du vent", unit: "°", digits: 0, angle: true },
    { key: "Rain", label: "Pluie horaire", unit: "mm", digits: 1, bars: true }
];
// Pluie cumulée depuis l'émission, calculée à partir de la pluie horaire (addRainTotals)
const RAIN_TOTAL = { key: "RainTotal", label: "Pluie cumulée depuis l'émission", unit: "mm", digits: 1, zero: true };
const COMPASS = ["N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE", "S", "SSO", "SO", "OSO", "O", "ONO", "NO", "NNO"];
const MIN_WIND_VECTOR = 2;
const compass = degrees => COMPASS[Math.round((((degrees % 360) + 360) % 360) / 22.5) % 16];
const angleText = degrees => `${Math.round(degrees)}° (${compass(degrees)})`;
const hasVariable = (rows, variable) => rows.some(row => Number.isFinite(row[variable.key]));
const STAT_LEADS = [0, 1, 3, 6, 12, 18, 24];
const RAIN_HOURS = 24; // le point H+24 ouvre l'heure suivante : le cumul porte sur H … H+23
const SVG_NS = "http://www.w3.org/2000/svg";

const hourlyEl = document.getElementById("hourly");
const picker = document.getElementById("forecast-picker");
const activeEl = document.getElementById("forecast-active");
const archiveButton = document.getElementById("forecast-archive");
const stateEl = document.getElementById("forecast-state");
const chartsEl = document.getElementById("hourly-charts");
const seriesEl = document.getElementById("hourly-series");
const tableEl = document.getElementById("hourly-table");
const statsEl = document.getElementById("hourly-stats");
const balanceEl = document.getElementById("forecast-balance");
const summaryEl = document.getElementById("forecast-summary");
const dayPicker = document.getElementById("day-picker");
const dayChartsEl = document.getElementById("day-charts");
const dayLegendEl = document.getElementById("day-legend");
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

// Observations horaires (data/AAAA/MM/AAAA-MM-JJ.csv) des jours couverts par une prévision
const observationCache = {};
const fiveCache = {}; // relevés toutes les 5 min d'un jour
async function loadObservations(day) {
    if (!observationCache[day]) {
        observationCache[day] = fetch(`../data/${day.slice(0, 4)}/${day.slice(5, 7)}/${day}.csv`, { cache: "no-cache" })
            .then(response => response.ok ? response.text() : "")
            .then(text => {
                const hours = {};
                fiveCache[day] = [];
                if (!text) return hours;
                const [head, ...lines] = text.trim().split(/\r?\n/);
                const headers = head.split(",");
                for (const line of lines) {
                    const values = line.split(",");
                    const row = Object.fromEntries(headers.map((h, i) => [h, values[i]]));
                    const hour = String(row.heure).slice(0, 13);
                    (hours[hour] ||= []).push(row);
                    const number = key => row[key] === undefined || row[key] === "" ? null : Number(row[key]);
                    const sector = COMPASS.indexOf(row.WindAngle);
                    fiveCache[day].push({
                        t: new Date(String(row.heure).slice(0, 19).replace(" ", "T")).getTime(),
                        Temperature: number("Temperature"), Humidity: number("Humidity"), Pressure: number("Pressure"),
                        WindStrength: number("WindStrength"), GustStrength: number("GustStrength"),
                        WindAngle: sector < 0 ? null : sector * 22.5,
                        Rain: number("Rain_1h") // cumul glissant sur 1 h, comparable aux barres horaires
                    });
                }
                const mean = (rows, key) => {
                    const numbers = rows.map(r => r[key]).filter(value => value !== undefined && value !== "").map(Number).filter(Number.isFinite);
                    return numbers.length ? numbers.reduce((a, b) => a + b, 0) / numbers.length : null;
                };
                const vector = rows => {
                    const parts = rows.map(r => COMPASS.indexOf(r.WindAngle) < 0 ? null : [Number(r.WindStrength), COMPASS.indexOf(r.WindAngle) * Math.PI / 8])
                        .filter(p => p && Number.isFinite(p[0]));
                    if (!parts.length) return null;
                    const u = parts.reduce((a, [w, t]) => a + w * Math.sin(t), 0) / parts.length;
                    const v = parts.reduce((a, [w, t]) => a + w * Math.cos(t), 0) / parts.length;
                    return Math.hypot(u, v) >= MIN_WIND_VECTOR ? (Math.atan2(u, v) * 180 / Math.PI + 360) % 360 : null;
                };
                const gusts = rows => {
                    const numbers = rows.map(r => r.GustStrength).filter(value => value !== undefined && value !== "").map(Number).filter(Number.isFinite);
                    return numbers.length ? Math.max(...numbers) : null;
                };
                return Object.fromEntries(Object.entries(hours).filter(([, rows]) => rows.length >= 6).map(([hour, rows]) => [
                    hour.replace("T", " ") + ":00",
                    {
                        Temperature: mean(rows, "Temperature"), Humidity: mean(rows, "Humidity"), Pressure: mean(rows, "Pressure"),
                        WindStrength: mean(rows, "WindStrength"), GustStrength: gusts(rows), WindAngle: vector(rows),
                        Rain: rows.reduce((sum, r) => sum + (Number(r.Rain) || 0), 0)
                    }
                ]));
            });
    }
    return observationCache[day];
}

async function attachObservations(rows) {
    const days = [...new Set(rows.map(row => row.heure.slice(0, 10)))];
    const observed = Object.assign({}, ...await Promise.all(days.map(loadObservations)));
    rows.forEach(row => { row.obs = observed[row.heure] || null; });
    rows.obs5 = days.flatMap(day => fiveCache[day] || []);
}

// Relevés 5 min : ligne blanche fine
function addFiveMinutes(svg, variable, points, px, py) {
    const valid = points.filter(p => Number.isFinite(p.value));
    if (!valid.length) return;
    svg.append(svgEl("polyline", { points: valid.map(p => `${px(p.x)},${py(p.value)}`).join(" "), fill: "none", stroke: "#fff", "stroke-width": 1, opacity: "0.8", "stroke-linejoin": "round" }));
}

function fivePoints(variable, obs5, toX) {
    return obs5.map(o => ({ x: toX(variable.bars ? o.t - 1800000 : o.t), value: o[variable.key], speed: o.WindStrength, label: new Date(o.t).toTimeString().slice(0, 5) }))
        .filter(p => p.x !== null && (!variable.angle || Number.isFinite(p.speed)));
}

// Graduations rondes (pas de 1, 2 ou 5 × 10^n) qui encadrent les valeurs
function niceScale(min, max, variable) {
    if (variable.angle) return { lo: 0, hi: 360, ticks: [0, 90, 180, 270, 360].map(value => ({ value, text: String(value) })) };
    const raw = Math.max(max - min, variable.bars ? 0.4 : 1) / 4;
    const power = 10 ** Math.floor(Math.log10(raw) + 1e-9);
    const step = [1, 2, 5, 10].find(factor => factor * power >= raw * 0.999) * power;
    const lo = Math.floor(min / step + 1e-6) * step;
    let hi = Math.ceil(max / step - 1e-6) * step;
    if (hi <= lo) hi = lo + step;
    const digits = Math.max(0, -Math.floor(Math.log10(step) + 1e-9));
    const ticks = Array.from({ length: Math.round((hi - lo) / step) + 1 }, (_, i) => ({ value: lo + i * step, text: (lo + i * step).toFixed(digits).replace(".", ",") }));
    return { lo, hi, ticks };
}

function chart(variable, rows) {
    const width = 420;
    const height = 190;
    const margin = { top: 14, right: 12, bottom: 28, left: 46 };
    const t0 = new Date(rows[0].heure.replace(" ", "T") + ":00").getTime();
    const toX = t => { const i = (t - t0) / 3600000 - 0.5; return i >= -0.5 && i <= rows.length - 0.5 ? i : null; };
    const five = fivePoints(variable, rows.obs5 || [], toX);
    const models = (rows.models || []).filter(model => !hiddenModels.has(model.key));
    const band = rows.ensemble && !hiddenModels.has(ENSEMBLE.key) ? rows.ensemble.bands[variable.key] || [] : [];
    const own = rows.scenarios ? rows.scenarios[variable.key] : null; // la dispersion a alors ses propres graphiques
    const margin80 = rows.margins && !own && !hiddenModels.has("marge") ? rows.margins[variable.key] : null;
    const values = rows.flatMap(row => [row[variable.key], row.obs ? row.obs[variable.key] : null])
        .concat(margin80 ? [...margin80.bas, ...margin80.haut] : [], band.map(point => point.median), variable.angle ? [] : five.map(p => p.value), models.flatMap(model => model.rows.map(row => row[variable.key]))).filter(Number.isFinite);
    const { lo, hi, ticks } = niceScale(variable.bars || variable.zero ? 0 : Math.min(...values), Math.max(...values), variable);
    const px = i => margin.left + (i + 0.5) / rows.length * (width - margin.left - margin.right);
    const py = v => margin.top + (1 - (v - lo) / (hi - lo)) * (height - margin.top - margin.bottom);
    const svg = svgEl("svg", { viewBox: `0 0 ${width} ${height}`, role: "img", "aria-label": variable.label });
    ticks.forEach(({ value: v, text }) => {
        svg.append(svgEl("line", { x1: margin.left, x2: width - margin.right, y1: py(v), y2: py(v), stroke: "#3b4652", "stroke-width": 0.5 }));
        svg.append(svgEl("text", { x: margin.left - 6, y: py(v) + 4, "text-anchor": "end", "font-size": 10, fill: "#b7c0ca" }, text));
    });
    rows.forEach((row, i) => {
        if (i % 3 === 0) {
            svg.append(svgEl("text", { x: px(i), y: height - 8, "text-anchor": "middle", "font-size": 10, fill: "#b7c0ca" }, `${row.heure.slice(11, 13)} h`));
        }
    });
    if (margin80) {
        const edge = list => list.map((value, i) => `${px(i)},${py(value)}`);
        svg.append(svgEl("polygon", { points: [...edge(margin80.haut), ...edge(margin80.bas).reverse()].join(" "), fill: FORECAST_COLOR, opacity: 0.2 }));
    }
    if (band.length) {
        const edge = value => band.map(point => `${px(point.x)},${py(value(point))}`);
        svg.append(svgEl("polyline", { points: edge(point => point.median).join(" "), fill: "none", stroke: ENSEMBLE.color, "stroke-width": 2 }));
        band.forEach(point => {
            const dot = svgEl("circle", { cx: px(point.x), cy: py(point.median), r: 2.5, fill: ENSEMBLE.color });
            dot.append(svgEl("title", {}, `${point.heure} : PE-AROME ${point.median.toFixed(variable.digits)} ${variable.unit} (8 scénarios sur 10 : ${point.fan[1].map(value => value.toFixed(variable.digits)).join(" à ")} ; tous : ${point.fan[0].map(value => value.toFixed(variable.digits)).join(" à ")})`));
            svg.append(dot);
        });
    }
    const observedRows = rows.map((row, i) => ({ row, i })).filter(({ row }) => row.obs && Number.isFinite(row.obs[variable.key]));
    if (variable.bars) {
        const barWidth = (width - margin.left - margin.right) / rows.length * 0.7;
        rows.forEach((row, i) => {
            const bar = svgEl("rect", { x: px(i) - barWidth / 2, y: py(row.Rain), width: barWidth, height: Math.max(0, py(0) - py(row.Rain)), fill: FORECAST_COLOR });
            bar.append(svgEl("title", {}, `${row.heure} : ${row.Rain} mm`));
            svg.append(bar);
        });
        observedRows.forEach(({ row, i }) => {
            const obs = svgEl("rect", { x: px(i) - barWidth / 2, y: py(row.obs.Rain), width: barWidth, height: Math.max(0, py(0) - py(row.obs.Rain)), fill: "none", stroke: "#fff", "stroke-width": 1.5 });
            obs.append(svgEl("title", {}, `${row.heure} : observé ${row.obs.Rain.toFixed(1)} mm`));
            svg.append(obs);
        });
    } else {
        // une direction se représente par des points : la courbe ne doit pas relier 359° à 1°
        if (!variable.angle) svg.append(svgEl("polyline", { points: rows.map((row, i) => `${px(i)},${py(row[variable.key])}`).join(" "), fill: "none", stroke: FORECAST_COLOR, "stroke-width": 2 }));
        rows.forEach((row, i) => {
            const dot = svgEl("circle", { cx: px(i), cy: py(row[variable.key]), r: 2.5, fill: FORECAST_COLOR });
            dot.append(svgEl("title", {}, `${row.heure} : ${variable.angle ? angleText(row[variable.key]) : `${row[variable.key]} ${variable.unit}`}`));
            svg.append(dot);
        });
        if (observedRows.length && variable.angle) {
            observedRows.forEach(({ row, i }) => {
                const dot = svgEl("circle", { cx: px(i), cy: py(row.obs[variable.key]), r: 3, fill: "none", stroke: "#ffffff", "stroke-width": 1.5 });
                dot.append(svgEl("title", {}, `${row.heure} : observé ${angleText(row.obs[variable.key])}`));
                svg.append(dot);
            });
        } else if (observedRows.length) {
            svg.append(svgEl("polyline", { points: observedRows.map(({ row, i }) => `${px(i)},${py(row.obs[variable.key])}`).join(" "), fill: "none", stroke: "#ffffff", "stroke-width": 2 }));
            observedRows.forEach(({ row, i }) => {
                const dot = svgEl("circle", { cx: px(i), cy: py(row.obs[variable.key]), r: 2.5, fill: "#ffffff" });
                dot.append(svgEl("title", {}, `${row.heure} : observé ${row.obs[variable.key].toFixed(variable.digits)} ${variable.unit}`));
                svg.append(dot);
            });
        }
    }
    addFiveMinutes(svg, variable, five, px, py);
    models.forEach(model => {
        const points = model.rows.map((row, i) => [px(i), row[variable.key], row]).filter(([, value]) => Number.isFinite(value));
        if (!variable.angle) svg.append(svgEl("polyline", { points: points.map(([x, value]) => `${x},${py(value)}`).join(" "), fill: "none", stroke: model.color, "stroke-width": 2, "stroke-dasharray": model.dash }));
        points.forEach(([x, value, row]) => {
            const dot = svgEl("circle", { cx: x, cy: py(value), r: variable.angle ? 2.5 : 1.5, fill: model.color });
            dot.append(svgEl("title", {}, `${row.heure} : ${model.label} ${variable.angle ? angleText(value) : `${value} ${variable.unit}`}`));
            svg.append(dot);
        });
    });
    const card = el("article", undefined, "chart");
    card.append(el("h3", `${variable.label} (${variable.unit})`), svg);
    return card;
}

// Direction du vent : une ligne de flèches par source, sans superposition ni saut entre 360° et 0°.
// La flèche montre où va le vent : vers le bas = vent de nord. sources : [{ label, color, angles: [{ at, angle, title }] }]
function arrowChart(title, sources, columns, hourLabels) {
    const width = 420, left = 66, right = 6, top = 6, row = sources.length > 6 ? 19 : 32;
    const height = top + sources.length * row + 24, slot = (width - left - right) / columns, size = Math.min(slot * 0.92, row * 0.72, 15);
    const svg = svgEl("svg", { viewBox: `0 0 ${width} ${height}`, role: "img", "aria-label": `${title} : flèches heure par heure` });
    const px = at => left + (at + 0.5) * slot;
    hourLabels.forEach(([at, text]) => svg.append(svgEl("line", { x1: px(at), x2: px(at), y1: top, y2: height - 22, stroke: "#3b4652", "stroke-width": 0.5 }),
        svgEl("text", { x: px(at), y: height - 7, "text-anchor": "middle", "font-size": 11, fill: "#b7c0ca" }, text)));
    sources.forEach(({ label, color, angles, observed }, i) => {
        const y = top + (i + 0.5) * row;
        if (observed) svg.prepend(svgEl("rect", { x: 0, y: y - row / 2, width, height: row, fill: "#3a434d" }));
        svg.append(svgEl("text", { x: 4, y: y + 4, "font-size": sources.length > 6 ? 11 : 13, fill: color }, label));
        angles.forEach(({ at, angle, title: text }) => {
            // dessin pour un vent de nord (vers le bas), puis rotation
            const h = size / 2, arrow = svgEl("path", { d: `M0 ${-h} L0 ${h} M${-h * 0.5} ${h * 0.35} L0 ${h} L${h * 0.5} ${h * 0.35}`, transform: `translate(${px(at)} ${y}) rotate(${angle})`,
                fill: "none", stroke: color, "stroke-width": 1.8, "stroke-linecap": "round", "stroke-linejoin": "round" });
            arrow.append(svgEl("title", {}, `${text} : ${label} ${angleText(angle)}`));
            svg.append(arrow);
        });
        if (!angles.length) svg.append(svgEl("text", { x: left + 4, y: y + 4, "font-size": 11, fill: "#b7c0ca" }, "pas de données"));
    });
    const card = el("article", undefined, "chart");
    card.append(el("h3", title), svg, el("p", "La flèche montre où va le vent : ↓ vent de nord, → vent d'ouest, ↑ vent de sud, ← vent d'est. Pas de flèche observée quand le vent est trop faible.", "note"));
    return card;
}

// Écart moyen (0 à 180°) entre une source et les observations, aux heures observées
function meanGap(angles, observed) {
    const seen = new Map(observed.map(({ at, angle }) => [at, angle]));
    const gaps = angles.filter(({ at }) => seen.has(at)).map(({ at, angle }) => Math.abs(((angle - seen.get(at) + 540) % 360) - 180));
    return gaps.length ? gaps.reduce((a, b) => a + b, 0) / gaps.length : null;
}

function directionChart(rows) {
    const angles = (list, value) => list.map((item, at) => ({ at, angle: value(item), title: rows[at].heure })).filter(item => Number.isFinite(item.angle));
    const observed = angles(rows, row => row.obs ? row.obs.WindAngle : null);
    const forecasts = [{ label: "V1.1", color: FORECAST_COLOR, angles: angles(rows, row => row.WindAngle) },
        ...rows.models.filter(model => !hiddenModels.has(model.key)).map(model => ({ label: model.label, color: model.color, angles: angles(model.rows, row => row.WindAngle) }))];
    const card = arrowChart("Direction du vent", [{ label: "Observé", color: "#ffffff", angles: observed, observed: true }, ...forecasts], rows.length,
        rows.map((row, i) => [i, `${row.heure.slice(11, 13)} h`]).filter(([i]) => i % 3 === 0));
    const gaps = forecasts.map(source => [source.label, meanGap(source.angles, observed)]).filter(([, gap]) => gap !== null);
    if (gaps.length) card.append(el("p", `Écart moyen avec les observations (${observed.length} h) : ${gaps.map(([label, gap]) => `${label} ${Math.round(gap)}°`).join(" · ")}`, "note"));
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

// Bilan de la prévision sélectionnée sur ses 24 h
function showSummary(rows) {
    const at = (key, pick) => rows.reduce((best, row) => pick(row[key], best[key]) ? row : best);
    const coldest = at("Temperature", (a, b) => a < b);
    const warmest = at("Temperature", (a, b) => a > b);
    const windiest = at("WindStrength", (a, b) => a > b);
    const gustiest = rows.some(row => Number.isFinite(row.GustStrength)) ? at("GustStrength", (a, b) => a > b) : null;
    const rain = rows.slice(0, RAIN_HOURS).reduce((sum, row) => sum + row.Rain, 0);
    const rainHours = rows.slice(0, RAIN_HOURS).filter(row => row.Rain >= 0.1).length;
    const mean = key => rows.reduce((sum, row) => sum + row[key], 0) / rows.length;
    const hour = row => `${row.heure.slice(11, 13)} h`;
    const cards = [
        ["Température minimale", `${coldest.Temperature.toFixed(1)} °C`, `vers ${hour(coldest)}`],
        ["Température maximale", `${warmest.Temperature.toFixed(1)} °C`, `vers ${hour(warmest)}`],
        ["Pluie cumulée sur 24 h", `${rain.toFixed(1)} mm`, `${rainHours} h avec pluie ≥ 0,1 mm`],
        ["Humidité moyenne", `${mean("Humidity").toFixed(0)} %`, ""],
        ["Pression en fin de période", `${rows[rows.length - 1].Pressure.toFixed(1)} hPa`, `${rows[0].Pressure.toFixed(1)} hPa au début`],
        ["Vent moyen", `${mean("WindStrength").toFixed(1)} km/h`, `maximum ${windiest.WindStrength.toFixed(1)} km/h vers ${hour(windiest)}`]
    ];
    if (gustiest) cards.push(["Rafale maximale", `${gustiest.GustStrength.toFixed(1)} km/h`, `vers ${hour(gustiest)}`]);
    if (rows.some(row => Number.isFinite(row.WindAngle))) {
        // direction dominante : moyenne vectorielle pondérée par la force du vent
        const u = rows.reduce((a, row) => a + row.WindStrength * Math.sin(row.WindAngle * Math.PI / 180), 0);
        const v = rows.reduce((a, row) => a + row.WindStrength * Math.cos(row.WindAngle * Math.PI / 180), 0);
        const dominant = (Math.atan2(u, v) * 180 / Math.PI + 360) % 360;
        cards.push(["Direction dominante du vent", angleText(dominant), `${angleText(rows[0].WindAngle)} au début, ${angleText(rows[rows.length - 1].WindAngle)} à la fin`]);
    }
    summaryEl.replaceChildren(...cards.map(([label, value, detail]) => {
        const card = el("div", undefined, "card");
        card.append(el("span", label, "label"), el("strong", value));
        if (detail) card.append(el("span", detail, "label"));
        return card;
    }));
    summaryEl.previousElementSibling.textContent = `Bilan de la prévision du ${rows[0].heure.slice(8, 10)}/${rows[0].heure.slice(5, 7)} à ${hour(rows[0])} au ${rows[rows.length - 1].heure.slice(8, 10)}/${rows[rows.length - 1].heure.slice(5, 7)} à ${hour(rows[rows.length - 1])}`;
}

// Ensemble PE-AROME (scripts/ensembles.py) : dernier réseau publié à l'émission, soit parti au moins 5 h avant
const ENSEMBLE = { key: "pe-arome", label: "PE-AROME", color: "#c792ff", delay: 5, oldest: 14 };
// Bandes emboîtées, de tous les scénarios au cœur de l'ensemble : [quantile bas, quantile haut, opacité]
const FAN = [[0, 1, 0.14], [0.1, 0.9, 0.18], [0.2, 0.8, 0.22], [0.3, 0.7, 0.26], [0.4, 0.6, 0.32]];
// Médiane et bornes des bandes ; le scénario k (sur n) occupe le quantile (k + 0,5) / n
function spread(members) {
    const sorted = [...members].sort((a, b) => a - b);
    const quantile = q => {
        const at = Math.min(Math.max(q * sorted.length - 0.5, 0), sorted.length - 1), low = Math.floor(at);
        return sorted[low] + (at - low) * ((sorted[low + 1] ?? sorted[low]) - sorted[low]);
    };
    return { median: quantile(0.5), fan: FAN.map(([low, high]) => [quantile(low), quantile(high)]) };
}
const drawFan = (svg, points, px, py, color) => FAN.forEach(([, , opacity], k) => {
    const edge = side => points.map(point => `${px(point.x)},${py(point.fan[k][side])}`);
    svg.append(svgEl("polygon", { points: [...edge(1), ...edge(0).reverse()].join(" "), fill: color, opacity }));
});
let ensembleIndex;
async function loadEnsemble(rows) {
    try {
        ensembleIndex ??= fetch(`${MODELS_ROOT}/pe-arome/index.json`, { cache: "no-cache" }).then(response => response.ok ? response.json() : []).catch(() => []);
        const age = depart => (new Date(rows[0].heure.replace(" ", "T")) - new Date(depart.replace(" ", "T"))) / 3600000;
        const run = (await ensembleIndex).filter(([depart]) => age(depart) >= ENSEMBLE.delay && age(depart) <= ENSEMBLE.oldest).pop();
        if (!run) return null;
        const response = await fetch(`${MODELS_ROOT}/pe-arome/${run[1]}`, { cache: "no-cache" });
        if (!response.ok) return null;
        const data = await response.json();
        const t0 = new Date(rows[0].heure.replace(" ", "T")).getTime();
        const bands = {};
        VARIABLES.filter(variable => data[variable.key]).forEach(({ key }) => {
            bands[key] = data.heures.map((heure, i) => {
                // valeur à l'instant H : début de la case de l'heure H
                return { x: (new Date(heure.replace(" ", "T")).getTime() - t0) / 3600000 - 0.5, heure, members: data[key][i], ...spread(data[key][i]) };
            }).filter(point => point.x >= -0.5 && point.x <= rows.length - 0.5);
        });
        return { depart: data.depart, bands };
    } catch { return null; }
}

const MODEL_MARKS = { arome: "M0 -5 L4.2 0 L0 5 L-4.2 0 Z", arpege: "M0 -4.5 L4.4 3.6 L-4.4 3.6 Z" };
// Boîtes à moustaches des scénarios toutes les 3 h, une par source : boîte du 1er au 3e quartile, trait à la médiane,
// moustaches jusqu'aux scénarios extrêmes. Observations en courbe blanche, toutes les 5 min ; AROME (losange) et ARPEGE (triangle) à droite.
// sources : voir scenarioChart
function boxChart(variable, rows, sources) {
    const quantile = (sorted, q) => { const at = q * (sorted.length - 1), low = Math.floor(at); return sorted[low] + (at - low) * ((sorted[low + 1] ?? sorted[low]) - sorted[low]); };
    const models = rows.models.filter(model => !hiddenModels.has(model.key));
    // heures de PE-AROME s'il est là, sinon une heure sur trois
    const ensemble = sources.find(source => source.name === ENSEMBLE.label);
    const slots = (ensemble ? ensemble.points.map(point => Math.round(point.x + 0.5)) : rows.map((_, i) => i).filter(i => i % 3 === 0)).filter(i => rows[i]).map(i => {
        return { i, models: models.map(model => [model, model.rows[i][variable.key]]).filter(([, value]) => Number.isFinite(value)), boxes: sources.map(source => {
            const members = (source === ensemble ? source.points.find(point => Math.round(point.x + 0.5) === i) : source.points[i]).members, sorted = [...members].sort((a, b) => a - b);
            return [0, 0.25, 0.5, 0.75, 1].map(q => quantile(sorted, q));
        }) };
    });
    const width = 420, height = 270, margin = { top: 14, right: 8, bottom: 28, left: 40 };
    const start = new Date(rows[0].heure.replace(" ", "T")).getTime();
    const seen = (rows.obs5 || []).map(o => [((o.t - start) / 3600000 - slots[0].i) / 3, o[variable.key]]).filter(([at, value]) => Number.isFinite(value) && at >= Math.max(-0.5, -slots[0].i / 3) && at <= slots.length - 0.5);
    const values = [...slots.flatMap(slot => [...slot.boxes.flat(), ...slot.models.map(([, value]) => value)]), ...seen.map(([, value]) => value)];
    const { lo, hi, ticks } = niceScale(Math.min(...values), Math.max(...values), variable);
    const step = (width - margin.left - margin.right) / slots.length, box = Math.min(step * 0.21, 13);
    // place de chaque élément dans la case de l'heure : boîtes, puis modèles à droite
    const places = sources.length > 1 ? [-0.25, 0.02] : [-0.12], modelPlaces = { arome: 0.23, arpege: 0.4 };
    const py = v => margin.top + (1 - (v - lo) / (hi - lo)) * (height - margin.top - margin.bottom);
    const svg = svgEl("svg", { viewBox: `0 0 ${width} ${height}`, role: "img", "aria-label": `${variable.label} : boîtes à moustaches des scénarios toutes les 3 h` });
    ticks.forEach(({ value: v, text }) => svg.append(svgEl("line", { x1: margin.left, x2: width - margin.right, y1: py(v), y2: py(v), stroke: "#3b4652", "stroke-width": 0.5 }),
        svgEl("text", { x: margin.left - 6, y: py(v) + 4, "text-anchor": "end", "font-size": 11, fill: "#b7c0ca" }, text)));
    const text = value => value.toFixed(variable.digits);
    slots.forEach((slot, k) => {
        const x = margin.left + (k + 0.5) * step;
        if (k) svg.append(svgEl("line", { x1: x - step / 2, x2: x - step / 2, y1: margin.top, y2: height - margin.bottom, stroke: "#3b4652", "stroke-width": 0.5 }));
        slot.boxes.forEach(([low, q1, median, q3, high], j) => {
            const at = x + places[j] * step, color = sources[j].color, group = svgEl("g", { stroke: color, "stroke-width": 1.5 });
            const line = (x1, y1, x2, y2, attrs = {}) => group.append(svgEl("line", { x1, y1, x2, y2, ...attrs }));
            group.append(svgEl("title", {}, `${rows[slot.i].heure}, ${sources[j].title} : médiane ${text(median)} ${variable.unit}, moitié des scénarios de ${text(q1)} à ${text(q3)}, tous de ${text(low)} à ${text(high)}`));
            line(at, py(q3), at, py(high)); line(at, py(q1), at, py(low));
            line(at - box * 0.3, py(high), at + box * 0.3, py(high)); line(at - box * 0.3, py(low), at + box * 0.3, py(low));
            group.append(svgEl("rect", { x: at - box / 2, width: box, y: py(q3), height: Math.max(1, py(q1) - py(q3)), fill: color, "fill-opacity": 0.35 }));
            line(at - box / 2, py(median), at + box / 2, py(median), { "stroke-width": 3 });
            svg.append(group);
        });
        slot.models.forEach(([model, value]) => {
            const mark = svgEl("path", { d: MODEL_MARKS[model.key], transform: `translate(${x + modelPlaces[model.key] * step} ${py(value)})`, fill: model.color, stroke: "#252b33", "stroke-width": 1 });
            mark.append(svgEl("title", {}, `${rows[slot.i].heure}, ${model.label} : ${text(value)} ${variable.unit}`));
            svg.append(mark);
        });
        svg.append(svgEl("text", { x, y: height - 8, "text-anchor": "middle", "font-size": 11, fill: "#b7c0ca" }, `${Number(rows[slot.i].heure.slice(11, 13))} h`));
    });
    const track = seen.map(([at, value]) => [margin.left + (at + 0.5) * step, py(value)]);
    [["#252b33", 4], ["#fff", 1.8]].forEach(([stroke, width]) => svg.append(svgEl("polyline", { points: track.map(point => point.join(",")).join(" "), fill: "none", stroke, "stroke-width": width, "stroke-linejoin": "round" })));
    const card = el("article", undefined, "chart"), legend = el("div", undefined, "legend");
    [...sources.map(source => [source.name === ENSEMBLE.label ? source.name : "V1.1", source.color]), ...models.map(model => [model.label, model.color, model.key === "arome" ? "◆" : "▲"]), ...(seen.length ? [["Observations", "#fff"]] : [])].forEach(([name, color, glyph]) => {
        const item = el("span", name, glyph ? undefined : "legend-item");
        item.style.setProperty("--c", color);
        if (glyph) {
            const mark = el("b", `${glyph} `);
            mark.style.color = color;
            item.prepend(mark);
        }
        legend.append(item);
    });
    card.append(el("h3", `${variable.label} : boîtes à moustaches (${variable.unit})`), svg, legend,
        el("p", "Boîte : la moitié des scénarios. Trait : la médiane. Moustaches : du scénario le plus bas au plus haut.", "note"));
    return card;
}

// Scénarios de la V1.1 (scripts/forecast.py, scenarios) ou de PE-AROME, avec les probabilités.
// source : { name, color, light, points: [{ x, members }], main: [[x, valeur]], others: modèles à superposer, note } ;
// all : toutes les sources affichées, pour garder la même échelle
const RISKS = { Temperature: [["gel (0 °C ou moins)", members => Math.min(...members) <= 0], ["plus de 30 °C", members => Math.max(...members) >= 30], ["plus de 35 °C", members => Math.max(...members) >= 35]] };
function scenarioChart(variable, rows, source, all) {
    const width = 420, height = 250, margin = { top: 14, right: 12, bottom: 28, left: 46 };
    const t0 = new Date(rows[0].heure.replace(" ", "T")).getTime();
    const seen = (rows.obs5 || []).map(o => [(o.t - t0) / 3600000 - 0.5, o[variable.key]]).filter(([i, value]) => Number.isFinite(value) && i >= -0.5 && i <= rows.length - 0.5);
    const curve = model => model.rows.map((row, i) => [i, row[variable.key]]).filter(([, value]) => Number.isFinite(value));
    const values = [...all.flatMap(item => [...item.points.flatMap(point => point.members), ...item.others.flatMap(model => curve(model).map(([, value]) => value))]), ...seen.map(([, value]) => value)];
    const { lo, hi, ticks } = niceScale(Math.min(...values), Math.max(...values), variable);
    const px = i => margin.left + (i + 0.5) / rows.length * (width - margin.left - margin.right);
    const py = v => margin.top + (1 - (v - lo) / (hi - lo)) * (height - margin.top - margin.bottom);
    const svg = svgEl("svg", { viewBox: `0 0 ${width} ${height}`, role: "img", "aria-label": `${variable.label} : scénarios de ${source.name}` });
    ticks.forEach(({ value: v, text }) => svg.append(svgEl("line", { x1: margin.left, x2: width - margin.right, y1: py(v), y2: py(v), stroke: "#3b4652", "stroke-width": 0.5 }),
        svgEl("text", { x: margin.left - 6, y: py(v) + 4, "text-anchor": "end", "font-size": 11, fill: "#b7c0ca" }, text)));
    rows.forEach((row, i) => { if (i % 3 === 0) svg.append(svgEl("text", { x: px(i), y: height - 8, "text-anchor": "middle", "font-size": 11, fill: "#b7c0ca" }, `${row.heure.slice(11, 13)} h`)); });
    const line = (points, attrs) => svg.append(svgEl("polyline", { points: points.map(([i, value]) => `${px(i)},${py(value)}`).join(" "), fill: "none", "stroke-linejoin": "round", ...attrs }));
    drawFan(svg, source.points.map(({ x, members }) => ({ x, ...spread(members) })), px, py, source.color);
    source.points[0].members.forEach((_, k) => line(source.points.map(({ x, members }) => [x, members[k]]), { stroke: source.light, "stroke-width": 0.6, opacity: 0.4 }));
    line(source.main, { stroke: "#252b33", "stroke-width": 5 });
    line(source.main, { stroke: source.color, "stroke-width": 3 });
    source.others.forEach(model => { line(curve(model), { stroke: "#252b33", "stroke-width": 4 }); line(curve(model), { stroke: model.color, "stroke-width": 2.2, "stroke-dasharray": model.dash }); });
    if (seen.length) { line(seen, { stroke: "#252b33", "stroke-width": 4 }); line(seen, { stroke: "#fff", "stroke-width": 1.8 }); }
    const card = el("article", undefined, "chart");
    const legend = el("div", undefined, "legend");
    [[source.title, source.color], ...source.others.map(model => [model.label, model.color]), ...(seen.length ? [["Observations", "#fff"]] : [])].forEach(([name, color]) => {
        const item = el("span", name, "legend-item");
        item.style.setProperty("--c", color);
        legend.append(item);
    });
    card.append(el("h3", `${variable.label} : ${source.points[0].members.length} scénarios de ${source.name} (${variable.unit})`), svg, legend);
    // une probabilité est affichée dès qu'un scénario d'une des sources atteint le seuil
    const share = (item, test) => { const count = item.points[0].members.length; return Array.from({ length: count }, (_, k) => item.points.map(point => point.members[k])).filter(test).length / count; };
    const risks = (RISKS[variable.key] || []).filter(([, test]) => all.some(item => share(item, test) > 0)).map(([label, test]) => `${label} ${Math.round(share(source, test) * 100)} %`);
    card.append(el("p", `${risks.length ? `Probabilité sur 24 h : ${risks.join(" · ")}. ` : ""}${source.note}`, "note"));
    return card;
}

// Sources de scénarios disponibles et non masquées
function scenarioSources(variable, rows) {
    const own = rows.scenarios && !hiddenModels.has("marge") ? rows.scenarios[variable.key] : null;
    const band = rows.ensemble && !hiddenModels.has(ENSEMBLE.key) ? rows.ensemble.bands[variable.key] || [] : [];
    return [...(own ? [{ name: "la V1.1", title: "Prévi V1.1", others: [], note: "Traits fins : les scénarios, tirés de ses erreurs passées.", color: FORECAST_COLOR, light: "#ffc38a", points: own.map((members, x) => ({ x, members })), main: rows.map((row, i) => [i, row[variable.key]]) }] : []),
        ...(band.length ? [{ name: "PE-AROME", title: "Médiane PE-AROME", others: rows.models.filter(model => !hiddenModels.has(model.key)), note: "Traits fins : les scénarios, un point toutes les 3 h.", color: ENSEMBLE.color, light: "#e6d0ff", points: band, main: band.map(point => [point.x, point.median]) }] : [])];
}

// Cumul à la fin de chaque heure ; le point H+24 ouvre l'heure suivante et n'ajoute rien, comme dans le bilan.
// Le cumul observé s'arrête à la première heure manquante.
function addRainTotals(rows) {
    const accumulate = (list, value, store) => {
        let total = 0;
        list.forEach((item, i) => {
            const rain = value(item);
            total = Number.isFinite(rain) && total !== null ? total + (i < RAIN_HOURS ? rain : 0) : null;
            store(item, total === null ? null : Math.round(total * 10) / 10);
        });
    };
    accumulate(rows, row => row.Rain, (row, total) => { row.RainTotal = total; });
    rows.models.forEach(model => accumulate(model.rows, row => row.Rain, (row, total) => { row.RainTotal = total; }));
    accumulate(rows, row => row.obs ? row.obs.Rain : null, (row, total) => { if (row.obs) row.obs = { ...row.obs, RainTotal: total }; });
}

function rainTotalChart(rows) {
    const card = chart(RAIN_TOTAL, rows);
    const text = value => `${value.toFixed(1).replace(".", ",")} mm`;
    const seen = rows.filter(row => row.obs && Number.isFinite(row.obs.RainTotal));
    const totals = [`V1.1 ${text(rows[rows.length - 1].RainTotal)}`, ...rows.models.filter(model => !hiddenModels.has(model.key)).map(model => `${model.label} ${text(model.rows[model.rows.length - 1].RainTotal)}`)];
    if (seen.length) totals.push(`observé ${text(seen[seen.length - 1].obs.RainTotal)}${seen.length < rows.length ? ` en ${seen.length} h` : ""}`);
    card.append(el("p", `Total sur 24 h : ${totals.join(" · ")}`, "note"));
    return card;
}

// Marge d'erreur de la prévision (scripts/forecast.py, write_margins) ; absente pour les anciennes prévisions
async function loadMargins(path, rows) {
    try {
        const response = await fetch(`${FORECAST_ROOT}/marges/${path.replace(/\.csv$/, ".json")}`, { cache: "no-cache" });
        if (!response.ok) return null;
        const { variables, scenarios = {} } = await response.json();
        rows.scenarios = Object.fromEntries(Object.entries(scenarios).filter(([, hours]) => hours.length === rows.length));
        return Object.values(variables).every(({ bas, haut }) => bas.length === rows.length && haut.length === rows.length) ? variables : null;
    } catch { return null; }
}

// Prévisions AROME et ARPEGE de la même émission ; un fichier absent est simplement ignoré
async function loadModels(path, rows) {
    const found = await Promise.all(NWP.map(async model => {
        try {
            const response = await fetch(`${MODELS_ROOT}/${model.key}/${path}`, { cache: "no-cache" });
            if (!response.ok) return null;
            const data = parseCsv(await response.text());
            return data.length === rows.length ? { ...model, rows: data } : null;
        } catch { return null; }
    }));
    return found.filter(Boolean);
}

const hiddenModels = new Set();
function showSeries(rows, redraw) {
    const item = (label, color, style) => {
        const node = el("span", label, "legend-item");
        node.style.setProperty("--c", color);
        if (style) node.classList.add(style);
        return node;
    };
    const runText = text => { const [date, hour] = text.split(" "); return `${date.slice(8, 10)}/${date.slice(5, 7)} ${hour.slice(0, 2)} h UTC`; };
    const toggle = (key, label, color) => {
        const control = el("button");
        control.type = "button";
        control.setAttribute("aria-pressed", String(!hiddenModels.has(key)));
        control.append(item(label, color, key));
        control.addEventListener("click", () => {
            if (!hiddenModels.delete(key)) hiddenModels.add(key);
            control.setAttribute("aria-pressed", String(!hiddenModels.has(key)));
            redraw();
        });
        return control;
    };
    seriesEl.replaceChildren(
        item("Notre prévision", FORECAST_COLOR), item("Observations", "#fff"),
        ...(rows.margins ? [toggle("marge", "Marge d'erreur (8 cas sur 10)", FORECAST_COLOR)] : []),
        ...(rows.ensemble ? [toggle(ENSEMBLE.key, `PE-AROME, 25 scénarios (parti le ${rows.ensemble.depart.slice(8, 10)}/${rows.ensemble.depart.slice(5, 7)} à ${Number(rows.ensemble.depart.slice(11, 13))} h)`, ENSEMBLE.color)] : []),
        ...rows.models.map(model => toggle(model.key, `${model.label} (passage du ${runText(model.rows[0].passage)})`, model.color)));
    if (!rows.models.length) seriesEl.append(el("span", "AROME et ARPEGE ne sont pas disponibles pour cette prévision.", "note"));
}

let latestRequest = 0;
async function showForecast(path) {
    const request = ++latestRequest;
    const response = await fetch(`${FORECAST_ROOT}/${path}`, { cache: "no-cache" });
    if (!response.ok) throw new Error(`Prévision introuvable (${path}).`);
    const rows = parseCsv(await response.text());
    showSummary(rows);
    const [models, margins, ensemble] = await Promise.all([loadModels(path, rows), loadMargins(path, rows), loadEnsemble(rows), attachObservations(rows)]);
    if (request !== latestRequest) return; // une autre prévision a été choisie entre-temps
    rows.models = models;
    rows.margins = margins;
    rows.ensemble = ensemble;
    addRainTotals(rows);
    const shown = VARIABLES.filter(variable => hasVariable(rows, variable));
    const format = (v, value) => v.angle ? `${Math.round(value)}° ${compass(value)}` : value.toFixed(v.digits);
    const redraw = () => chartsEl.replaceChildren(...shown.flatMap(variable => variable.angle ? [directionChart(rows)] : [chart(variable, rows),
        ...scenarioSources(variable, rows).map((source, _, all) => scenarioChart(variable, rows, source, all)),
        ...(scenarioSources(variable, rows).length ? [boxChart(variable, rows, scenarioSources(variable, rows))] : [])]), rainTotalChart(rows));
    showSeries(rows, redraw);
    redraw();
    tableEl.replaceChildren(dataTable(
        ["Heure", ...shown.map(v => `${v.label} (${v.unit}) prévu / observé`)],
        rows.map(row => [row.heure.slice(5, 16).replace("-", "/").replace(" ", " à "), ...shown.map(v =>
            `${format(v, row[v.key])} / ${row.obs && Number.isFinite(row.obs[v.key]) ? format(v, row.obs[v.key]) : "—"}`)])
    ));
}

function showStats(stats) {
    statsEl.replaceChildren();
    statsEl.append(el("p", `${stats.forecasts} prévisions terminées (24 h observées), comparées aux observations. Erreur moyenne absolue : modèle / persistance (dernière heure observée prolongée).`, "note"));
    const rows = VARIABLES.filter(variable => stats.variables[variable.key]).map(variable => {
        const leads = stats.variables[variable.key].echeances;
        return [`${variable.label} (${variable.unit})`, ...STAT_LEADS.map(lead => {
            const item = leads.find(l => l.echeance === lead);
            return item && item.n ? `${item.mae.toFixed(2)} / ${item.mae_persistance.toFixed(2)}` : "—";
        })];
    });
    statsEl.append(dataTable(["Variable", ...STAT_LEADS.map(lead => `+${lead} h`)], rows));
}

// Bilan : pour chaque prévision entièrement observée, extrêmes et cumuls prévus / observés
function dayBalance(rows) {
    const stat = (key, pick) => {
        const predicted = rows.map(row => row[key]);
        const observed = rows.map(row => row.obs[key]);
        return [pick(predicted), pick(observed)];
    };
    const mean = values => values.reduce((a, b) => a + b, 0) / values.length;
    const sum = values => values.reduce((a, b) => a + b, 0);
    return {
        tmin: stat("Temperature", values => Math.min(...values)),
        tmax: stat("Temperature", values => Math.max(...values)),
        rain: stat("Rain", values => sum(values.slice(0, RAIN_HOURS))),
        humidity: stat("Humidity", mean),
        pressure: stat("Pressure", mean),
        wind: stat("WindStrength", mean),
        gust: stat("GustStrength", values => Math.max(...values))
    };
}

// Bilan limité aux émissions récentes : chaque prévision est un fichier à télécharger
const BALANCE_MAX = 80;

async function showBalance(paths) {
    const balances = [];
    for (const path of paths) {
        const response = await fetch(`${FORECAST_ROOT}/${path}`, { cache: "no-cache" });
        if (!response.ok) continue;
        const rows = parseCsv(await response.text());
        await attachObservations(rows);
        if (rows.length === 25 && rows.every(row => row.obs && ["Temperature", "Humidity", "Pressure", "WindStrength", "GustStrength", "Rain"].every(key => Number.isFinite(row.obs[key]) && Number.isFinite(row[key])))) {
            balances.push({ path, ...dayBalance(rows) });
        }
    }
    balanceEl.replaceChildren();
    if (!balances.length) {
        balanceEl.append(el("p", "Aucune prévision entièrement observée pour l'instant.", "note"));
        return;
    }
    const metrics = [
        { key: "tmin", label: "Température minimale", unit: "°C", digits: 1 },
        { key: "tmax", label: "Température maximale", unit: "°C", digits: 1 },
        { key: "rain", label: "Pluie cumulée sur 24 h", unit: "mm", digits: 1 },
        { key: "humidity", label: "Humidité moyenne", unit: "%", digits: 0 },
        { key: "pressure", label: "Pression moyenne", unit: "hPa", digits: 1 },
        { key: "wind", label: "Vent moyen", unit: "km/h", digits: 1 },
        { key: "gust", label: "Rafale maximale", unit: "km/h", digits: 1 }
    ];
    const average = values => values.reduce((a, b) => a + b, 0) / values.length;
    balanceEl.append(el("p", `${balances.length} prévisions de 24 h entièrement observées, parmi les ${BALANCE_MAX} dernières émissions. Erreur = prévu − observé.`, "note"));
    balanceEl.append(dataTable(
        ["Variable", "Prévu moyen", "Observé moyen", "Biais", "Erreur moyenne absolue", "Écart max."],
        metrics.map(metric => {
            const errors = balances.map(b => b[metric.key][0] - b[metric.key][1]);
            const fmt = value => `${value.toFixed(metric.digits === 0 ? 1 : metric.digits)} ${metric.unit}`;
            return [
                metric.label,
                fmt(average(balances.map(b => b[metric.key][0]))), fmt(average(balances.map(b => b[metric.key][1]))),
                `${average(errors) >= 0 ? "+" : ""}${fmt(average(errors))}`,
                fmt(average(errors.map(Math.abs))), fmt(Math.max(...errors.map(Math.abs)))
            ];
        })
    ));
    const wet = balances.filter(b => b.rain[1] >= 1);
    const rainDays = balances.filter(b => (b.rain[0] >= 1) === (b.rain[1] >= 1)).length;
    balanceEl.append(el("p", `Pluie ≥ 1 mm sur 24 h : bien prévue (présence ou absence) dans ${rainDays} cas sur ${balances.length} ; ${wet.length} prévisions ont été suivies d'au moins 1 mm.`, "note"));
    const detail = el("div", undefined, "table-wrap");
    detail.append(dataTable(
        ["Émission", ...["Tmin", "Tmax", "Pluie"].map(name => `${name} prévu / observé`)],
        [...balances].reverse().map(b => {
            const [date, hour] = b.path.split("/")[2].replace(".csv", "").split("_");
            const pair = (values, unit) => `${values[0].toFixed(1)} / ${values[1].toFixed(1)} ${unit}`;
            return [`${date.split("-").reverse().join("/")} ${hour} h`, pair(b.tmin, "°C"), pair(b.tmax, "°C"), pair(b.rain, "mm")];
        })
    ));
    balanceEl.append(detail);
}

// Une journée : toutes les émissions qui la couvrent, superposées aux observations
const RUN_COLORS = Array.from({ length: 16 }, (_, i) => `hsl(${Math.round(i * 22)}, 80%, 60%)`);

function dayChart(variable, runs, observed, day, obs5 = []) {
    if (variable.angle) {
        const angles = list => list.filter(p => Number.isFinite(p.angle)).map(p => ({ at: p.hour, angle: p.angle, title: `${p.hour} h` }));
        return arrowChart("Direction du vent", [
            { label: "Observé", color: "#ffffff", angles: angles(Object.entries(observed).map(([hour, o]) => ({ hour: Number(hour), angle: o.WindAngle }))), observed: true },
            ...runs.map((run, i) => ({ label: run.label, color: RUN_COLORS[i % RUN_COLORS.length], angles: angles(run.points.map(p => ({ hour: p.hour, angle: p.WindAngle }))) }))
        ], 24, [0, 3, 6, 9, 12, 15, 18, 21].map(hour => [hour, `${hour} h`]));
    }
    const width = 420;
    const height = 220;
    const margin = { top: 14, right: 12, bottom: 28, left: 46 };
    const dayStart = new Date(`${day}T00:00:00`).getTime();
    const five = fivePoints(variable, obs5, t => (t - dayStart) / 3600000 - 0.5);
    const all = [...runs.flatMap(run => run.points.map(p => p[variable.key])), ...Object.values(observed).map(o => o[variable.key]), ...(variable.angle ? [] : five.map(p => p.value))].filter(Number.isFinite);
    const card = el("article", undefined, "chart");
    card.append(el("h3", `${variable.label} (${variable.unit})`));
    if (!all.length) {
        card.append(el("p", "Pas de données.", "note"));
        return card;
    }
    const { lo, hi, ticks } = niceScale(variable.bars ? 0 : Math.min(...all), Math.max(...all), variable);
    const px = hour => margin.left + (hour + 0.5) / 24 * (width - margin.left - margin.right);
    const py = v => margin.top + (1 - (v - lo) / (hi - lo)) * (height - margin.top - margin.bottom);
    const svg = svgEl("svg", { viewBox: `0 0 ${width} ${height}`, role: "img", "aria-label": variable.label });
    ticks.forEach(({ value: v, text }) => {
        svg.append(svgEl("line", { x1: margin.left, x2: width - margin.right, y1: py(v), y2: py(v), stroke: "#3b4652", "stroke-width": 0.5 }));
        svg.append(svgEl("text", { x: margin.left - 6, y: py(v) + 4, "text-anchor": "end", "font-size": 10, fill: "#b7c0ca" }, text));
    });
    for (let hour = 0; hour < 24; hour += 3) {
        svg.append(svgEl("text", { x: px(hour), y: height - 8, "text-anchor": "middle", "font-size": 10, fill: "#b7c0ca" }, `${hour} h`));
    }
    runs.forEach((run, index) => {
        const color = RUN_COLORS[index % RUN_COLORS.length];
        const points = run.points.filter(p => Number.isFinite(p[variable.key]));
        if (variable.bars) {
            points.forEach(p => {
                const barWidth = (width - margin.left - margin.right) / 24 / (runs.length + 1);
                const x = px(p.hour) - (runs.length * barWidth) / 2 + index * barWidth;
                const bar = svgEl("rect", { x, y: py(p[variable.key]), width: barWidth * 0.9, height: Math.max(0, py(0) - py(p[variable.key])), fill: color });
                bar.append(svgEl("title", {}, `${run.label} — ${p.hour} h : ${p[variable.key]} mm`));
                svg.append(bar);
            });
        } else {
            svg.append(svgEl("polyline", { points: points.map(p => `${px(p.hour)},${py(p[variable.key])}`).join(" "), fill: "none", stroke: color, "stroke-width": 1.6 }));
        }
    });
    const observedHours = Object.entries(observed).filter(([, o]) => Number.isFinite(o[variable.key])).map(([hour, o]) => ({ hour: Number(hour), value: o[variable.key] }));
    if (variable.bars) {
        observedHours.forEach(({ hour, value }) => svg.append(svgEl("circle", { cx: px(hour), cy: py(value), r: 2.5, fill: "#fff" })));
    } else if (observedHours.length) {
        svg.append(svgEl("polyline", { points: observedHours.map(o => `${px(o.hour)},${py(o.value)}`).join(" "), fill: "none", stroke: "#fff", "stroke-width": 2.5 }));
    }
    addFiveMinutes(svg, variable, five, px, py);
    card.append(svg);
    return card;
}

async function showDay(day, index) {
    dayChartsEl.replaceChildren(el("p", "Chargement…", "note"));
    const start = new Date(`${day}T00:00:00`);
    const dayStart = start.getTime();
    const runs = [];
    for (const path of index) {
        const [, , file] = path.split("/");
        const [date, hourText] = file.replace(".csv", "").split("_");
        const emission = new Date(`${date}T${hourText}:00:00`).getTime();
        // une émission couvre de émission à émission + 24 h inclus
        if (emission >= dayStart + 86400000 || emission + 86400000 < dayStart) continue;
        const response = await fetch(`${FORECAST_ROOT}/${path}`, { cache: "no-cache" });
        if (!response.ok) continue;
        const points = parseCsv(await response.text())
            .filter(row => row.heure.slice(0, 10) === day)
            .map(row => ({ ...row, hour: Number(row.heure.slice(11, 13)) }));
        const dayOffset = Math.round((new Date(`${date}T00:00:00`).getTime() - dayStart) / 86400000);
        runs.push({ emission, label: `${dayOffset < 0 ? "veille " : ""}${hourText} h`, points });
    }
    runs.sort((a, b) => a.emission - b.emission);
    const observations = await loadObservations(day);
    const observed = Object.fromEntries(Object.entries(observations).map(([hour, o]) => [Number(hour.slice(11, 13)), o]));
    dayChartsEl.replaceChildren(...VARIABLES.map(variable => dayChart(variable, runs, observed, day, fiveCache[day] || [])));
    dayLegendEl.replaceChildren(...runs.map((run, i) => {
        const item = el("span", `Émission ${run.label}`, "legend-item");
        item.style.setProperty("--c", RUN_COLORS[i % RUN_COLORS.length]);
        return item;
    }));
    const obsItem = el("span", "Observations", "legend-item");
    obsItem.style.setProperty("--c", "#fff");
    const fiveItem = el("span", "Relevés toutes les 5 min", "legend-item");
    fiveItem.style.setProperty("--c", "#bbb");
    dayLegendEl.append(obsItem, fiveItem);
}

// Prévisions terminées (24 h observées), listées dans scores.json
async function loadFinished() {
    const response = await fetch(`${FORECAST_ROOT}/scores.json`, { cache: "no-cache" });
    if (!response.ok) return new Set();
    const { detail = [], terminees } = await response.json();
    if (terminees) return new Set(terminees);
    return new Set(detail.map(item => `${item.emission.slice(0, 10)} ${item.emission.slice(11, 13)}`));
}

const MONTHS = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"];
const LEVELS = {
    year: { label: "Année", text: value => value },
    month: { label: "Mois", text: value => MONTHS[Number(value) - 1] },
    day: { label: "Jour", text: value => String(Number(value)) },
    run: { label: "Réseau", text: value => `${value} h` }
};

// Menus en cascade : chaque menu ne propose que les valeurs existantes pour les choix précédents.
// « keys » : tableaux de valeurs ([année, mois, jour, …]) ; « onChange » reçoit la combinaison choisie.
function cascade(container, levels, keys, onChange) {
    const selects = levels.map(({ label }) => {
        const wrapper = el("label", label);
        const select = document.createElement("select");
        wrapper.append(select);
        container.append(wrapper);
        return select;
    });
    const fill = wanted => {
        let remaining = keys;
        selects.forEach((select, i) => {
            const values = [...new Set(remaining.map(key => key[i]))].sort();
            select.replaceChildren(...values.map(value => new Option(levels[i].text(value), value)));
            // garde le choix demandé s'il existe, sinon prend la valeur existante la plus proche
            const value = values.includes(wanted[i]) ? wanted[i]
                : values.reduce((a, b) => Math.abs(b - wanted[i]) < Math.abs(a - wanted[i]) ? b : a);
            select.value = value;
            remaining = remaining.filter(key => key[i] === value);
        });
    };
    const current = () => selects.map(select => select.value);
    selects.forEach(select => select.addEventListener("change", () => { fill(current()); onChange(current()); }));
    fill(keys[0]);
    return { current };
}

async function init() {
    const index = await (await fetch(`${FORECAST_ROOT}/index.json`, { cache: "no-cache" })).json();
    if (!index.length) {
        hourlyStatus.textContent = "Aucune prévision archivée pour l'instant.";
        return;
    }
    const sorted = [...index].sort().reverse();
    const finished = await loadFinished();
    const report = e => { hourlyStatus.textContent = e.message; };

    const parts = path => path.split("/")[2].replace(".csv", "").split(/[-_]/);
    const pathOf = ([year, month, day, run]) => `${year}/${month}/${year}-${month}-${day}_${run}.csv`;
    // Une prévision est valable tant que ses 24 h ne sont pas écoulées
    const valid = ([year, month, day, run]) => Date.now() <= new Date(`${year}-${month}-${day}T${run}:00:00`).getTime() + 24 * 3600000;
    const buttons = new Map();
    const show = async key => {
        const path = pathOf(key);
        const [year, month, day, run] = key;
        const name = `Prévision du ${day}/${month}/${year}, réseau de ${run} h`;
        buttons.forEach((button, item) => button.setAttribute("aria-pressed", String(item === path)));
        stateEl.textContent = valid(key) ? `${name} : en cours.`
            : finished.has(`${year}-${month}-${day} ${run}`) ? `${name} : terminée.`
                : `${name} : observations incomplètes, elle n'entre pas dans les scores.`;
        await showForecast(path);
    };

    // Prévisions en cours : un bouton par émission, la plus récente d'abord
    const all = sorted.map(parts);
    const active = all.filter(valid);
    activeEl.replaceChildren(...active.map(key => {
        const button = el("button", `${key[2]}/${key[1]} ${key[3]} h`);
        button.type = "button";
        button.addEventListener("click", () => show(key).catch(report));
        buttons.set(pathOf(key), button);
        return button;
    }));
    if (!active.length) activeEl.append(el("p", "Aucune prévision en cours.", "note"));

    // Archives : année > mois > jour > réseau (heure d'émission)
    const old = all.filter(key => !valid(key));
    if (old.length) {
        const archive = cascade(picker, [LEVELS.year, LEVELS.month, LEVELS.day, LEVELS.run], old, key => show(key).catch(report));
        archiveButton.addEventListener("click", () => show(archive.current()).catch(report));
    } else {
        archiveButton.hidden = true;
    }
    await show(all[0]);

    const days = [...new Set(sorted.map(path => path.split("/")[2].slice(0, 10)))];
    cascade(dayPicker, [LEVELS.year, LEVELS.month, LEVELS.day], days.map(day => day.split("-")),
        key => showDay(key.join("-"), index).catch(report));
    await showDay(days[0], index);
    hourlyStatus.textContent = "";
    const statsResponse = await fetch(`${FORECAST_ROOT}/stats.json`, { cache: "no-cache" });
    if (statsResponse.ok) showStats(await statsResponse.json());
    await showBalance(sorted.slice(0, BALANCE_MAX).reverse());
}

init().catch(error => { hourlyStatus.textContent = error.message; });
