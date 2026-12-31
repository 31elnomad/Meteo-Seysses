// Prévisions heure par heure (data/previsions, générées par scripts/forecast.py toutes les 3 h)
// Les scores des prévisions passées sont dans la page Scores.
const FORECAST_ROOT = "../data/previsions";
const MODELS_ROOT = "../data/modeles";
// Modèles de Météo-France superposés à notre prévision (scripts/modeles.py)
const NWP = [
    { key: "arome", label: "AROME", color: "#4da3ff", dash: "7 3" },
    { key: "arpege", label: "ARPEGE", color: "#40e0b0", dash: "2 3" }
];
const FORECAST_COLOR = "#ff8c1a"; // notre prévision, identique sur tous les graphiques
// Prévision immédiate de Météo-France (scripts/arome_pi.py) : 6 h, toutes les 15 min, un réseau par heure
const PI = { color: "#ff6fae", step: 900000 };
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
const summaryEl = document.getElementById("forecast-summary");
const moreEl = document.getElementById("forecast-more");
const variableEl = document.getElementById("variable");
const dayPicker = document.getElementById("day-picker");
const dayBox = document.getElementById("day-box");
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
                        Rain5: number("Rain"), Rain: number("Rain_1h") // cumul glissant sur 1 h, comparable aux barres horaires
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
    const band = rows.ensemble && !variable.bars && !hiddenModels.has(ENSEMBLE.key) ? rows.ensemble.bands[variable.key] || [] : [];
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
    const tall = 46, height = top + sources.reduce((sum, source) => sum + (source.rays ? tall : row), 0) + 24, slot = (width - left - right) / columns, size = Math.min(slot * 0.92, row * 0.72, 15);
    const svg = svgEl("svg", { viewBox: `0 0 ${width} ${height}`, role: "img", "aria-label": `${title} : flèches heure par heure` });
    const px = at => left + (at + 0.5) * slot;
    hourLabels.forEach(([at, text]) => svg.append(svgEl("line", { x1: px(at), x2: px(at), y1: top, y2: height - 22, stroke: "#3b4652", "stroke-width": 0.5 }),
        svgEl("text", { x: px(at), y: height - 7, "text-anchor": "middle", "font-size": 11, fill: "#b7c0ca" }, text)));
    let next = top;
    sources.forEach(({ label, color, angles, observed, rays }) => {
        const y = next + (rays ? tall : row) / 2;
        next += rays ? tall : row;
        if (observed) svg.prepend(svgEl("rect", { x: 0, y: y - row / 2, width, height: row, fill: "#3a434d" }));
        svg.append(svgEl("text", { x: 4, y: y + 4, "font-size": sources.length > 6 ? 11 : 13, fill: color }, label));
        angles.forEach(({ at, angle, title: text, opacity = 1 }) => {
            // dessin pour un vent de nord (vers le bas), puis rotation
            const h = rays ? 20 : size / 2, arrow = svgEl("path", { d: rays ? `M0 0 L0 ${h}` : `M0 ${-h} L0 ${h} M${-h * 0.5} ${h * 0.35} L0 ${h} L${h * 0.5} ${h * 0.35}`, transform: `translate(${px(at)} ${y}) rotate(${angle})`,
                fill: "none", stroke: color, "stroke-width": rays ? 2.2 : 1.8, opacity, "stroke-linecap": "round", "stroke-linejoin": "round" });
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
    // PE-AROME : un trait transparent par scénario, du centre vers où va le vent
    const band = rows.ensemble && !hiddenModels.has(ENSEMBLE.key) ? rows.ensemble.bands.WindAngle || [] : [];
    const members = { label: "PE-AR.", color: ENSEMBLE.color, angles: band.filter(({ x }) => Number.isInteger(x + 0.5) && x + 0.5 < rows.length)
        .flatMap(({ x, heure, members: list }) => list.map(angle => ({ at: x + 0.5, angle, title: heure, opacity: 0.35 }))), rays: true };
    const card = arrowChart("Direction du vent", [{ label: "Observé", color: "#ffffff", angles: observed, observed: true }, ...forecasts, ...(members.angles.length ? [members] : [])], rows.length,
        rows.map((row, i) => [i, `${row.heure.slice(11, 13)} h`]).filter(([i]) => i % 3 === 0));
    const gaps = forecasts.map(source => [source.label, meanGap(source.angles, observed)]).filter(([, gap]) => gap !== null);
    if (members.angles.length) card.append(el("p", `PE-AROME : les ${band[0].members.length} scénarios toutes les 3 h, un trait par scénario, du centre vers où va le vent. Éventail large : direction incertaine.`, "note"));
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
    const build = ([label, value, detail]) => {
        const card = el("div", undefined, "card");
        card.append(el("span", label, "label"), el("strong", value));
        if (detail) card.append(el("span", detail, "label"));
        return card;
    };
    const first = ["Température minimale", "Température maximale", "Pluie cumulée sur 24 h", "Rafale maximale"];
    summaryEl.replaceChildren(...first.map(label => cards.find(card => card[0] === label)).filter(Boolean).map(build));
    moreEl.replaceChildren(...cards.filter(([label]) => !first.includes(label)).map(build));
    summaryEl.previousElementSibling.textContent = `Du ${rows[0].heure.slice(8, 10)}/${rows[0].heure.slice(5, 7)} à ${hour(rows[0])} au ${rows[rows.length - 1].heure.slice(8, 10)}/${rows[rows.length - 1].heure.slice(5, 7)} à ${hour(rows[rows.length - 1])}`;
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
        return { depart: data.depart, run: run[1].slice(-8, -5), bands };
    } catch { return null; }
}

// Boîtes à moustaches des scénarios, sur un axe de temps exact : boîte du 1er au 3e quartile, trait à la médiane,
// moustaches jusqu'aux scénarios extrêmes. La V1.1 a une boîte par heure (moyenne de H à H+1, au milieu de l'heure),
// PE-AROME une toutes les 3 h (valeur à l'instant H, sur le trait de l'heure). Observations toutes les 5 min.
// sources : voir scenarioChart
// Réseaux d'AROME-PI sur 24 h. Prévision en cours : des 18 dernières heures à la fin du dernier réseau ; archive : ses 24 h.
async function loadNowcast(rows) {
    try {
        const hour = 3600000, issue = new Date(rows[0].heure.replace(" ", "T")).getTime(), live = Date.now() < issue + 24 * hour;
        const from = live ? Date.now() - 24 * hour : issue, to = live ? Date.now() + 6 * hour : issue + 24 * hour;
        const month = t => new Date(t).toISOString().slice(0, 7).replace("-", "/"); // dossiers rangés en UTC
        const lists = await Promise.all([...new Set([month(from - 6 * hour), month(to)])].map(folder =>
            fetch(`${MODELS_ROOT}/arome-pi/${folder}/index.json`, { cache: "no-cache" }).then(response => response.ok ? response.json() : [])
                .then(names => names.map(name => ({ file: `${folder}/${name}.csv`, t: Date.parse(`${name.slice(0, 10)}T${name.slice(11, 13)}:00:00Z`) }))).catch(() => [])));
        const wanted = lists.flat().filter(({ t }) => t > from - 6 * hour && t < to).sort((a, b) => a.t - b.t);
        const loaded = await Promise.all(wanted.map(({ file, t }) => fetch(`${MODELS_ROOT}/arome-pi/${file}`).then(response => response.ok ? response.text() : "")
            .then(text => text && { t, points: parseCsv(text).map((row, i) => ({ ...row, t: t + i * PI.step })) }).catch(() => null)));
        const all = loaded.filter(Boolean);
        if (!all.length) return null;
        const end = live ? all[all.length - 1].t + 6 * hour : to, start = end - 24 * hour;
        const runs = all.filter(run => run.t + 6 * hour > start && run.t < end);
        const day = t => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
        const days = [...new Set([day(start), day(end)])];
        await Promise.all(days.map(loadObservations));
        return runs.length ? { runs, start, end, obs5: days.flatMap(name => fiveCache[name] || []) } : null;
    } catch { return null; }
}

// Tous les réseaux d'AROME-PI superposés : le plus récent en gras, les anciens plus pâles
function nowcastChart(variable, rows, { runs, start, end, obs5 }) {
    if (!runs.some(run => run.points.some(point => Number.isFinite(point[variable.key])))) return null;
    const hour = 3600000, two = value => String(value).padStart(2, "0"), clock = t => `${new Date(t).getHours()} h ${two(new Date(t).getMinutes())}`, short = t => `${new Date(t).getHours()} h`;
    const name = variable.label.replace(" (maximum horaire)", "").replace(" horaire", "").toLowerCase(), title = `AROME-PI sur 24 h : ${name}`;
    const last = runs[runs.length - 1], inside = t => t >= start && t <= end;
    const count = `${runs.length} réseau${runs.length > 1 ? "x" : ""}, un par heure quand tout est reçu ; le dernier est parti à ${short(last.t)}.`;
    if (variable.angle) {
        const at = t => (t - start) / hour;
        const observed = Array.from({ length: 25 }, (_, i) => obs5.filter(o => Math.abs(o.t - start - i * hour) <= 300000 && Number.isFinite(o.WindAngle) && o.WindStrength >= MIN_WIND_VECTOR)[0])
            .map((o, i) => o && { at: i, angle: o.WindAngle, title: clock(o.t) }).filter(Boolean);
        const card = arrowChart(title, [{ label: "Observé", color: "#ffffff", angles: observed, observed: true },
            ...runs.map(run => ({ label: `de ${short(run.t)}`, color: PI.color, angles: run.points.filter((p, i) => i % 4 === 0 && inside(p.t)).map(p => ({ at: at(p.t), angle: p.WindAngle, title: clock(p.t) })) }))],
        25, Array.from({ length: 9 }, (_, i) => [i * 3, short(start + i * 3 * hour)]));
        card.append(el("p", `Une ligne par réseau. ${count}`, "note"));
        return card;
    }
    const width = 420, bars = variable.bars, line = 13, margin = { top: 14, right: 10, bottom: 28, left: bars ? 52 : 36 }, height = bars ? margin.top + (runs.length + 1) * line + 4 + margin.bottom : 280;
    const svg = svgEl("svg", { viewBox: `0 0 ${width} ${height}`, role: "img", "aria-label": title }), px = t => margin.left + (t - start) / (end - start) * (width - margin.left - margin.right);
    const card = el("article", undefined, "chart"), legend = el("div", undefined, "legend");
    const add = (label, color) => { const item = el("span", label, "legend-item"); item.style.setProperty("--c", color); legend.append(item); };
    const grid = () => {
        for (let t = start; t <= end; t += 3 * hour) svg.append(svgEl("line", { x1: px(t), x2: px(t), y1: margin.top, y2: height - margin.bottom, stroke: "#3b4652", "stroke-width": 0.5 }),
            svgEl("text", { x: px(t), y: height - 8, "text-anchor": t === end ? "end" : "middle", "font-size": 11, fill: "#b7c0ca" }, short(t)));
        if (Date.now() > start && Date.now() < end) svg.append(svgEl("line", { x1: px(Date.now()), x2: px(Date.now()), y1: margin.top, y2: height - margin.bottom, stroke: "#8ecbff", "stroke-dasharray": "3 3" }));
    };
    if (bars) {
        // une ligne par réseau, une case par quart d'heure : une averse bien prévue reste à la même place d'une ligne à l'autre
        const scale = [[0.05, "#4a4f8f", "0,1"], [0.2, "#4da3ff", "0,2"], [0.5, "#40e0b0", "0,5"], [1, "#ffd54f", "1"], [2, "#ff5252", "2 mm et plus"]];
        const color = value => scale.filter(([low]) => value >= low).pop()?.[1];
        const row = (y, label, cells, observed) => {
            svg.append(svgEl("rect", { x: observed ? margin.left : px(Math.max(start, cells.from)), width: observed ? width - margin.left - margin.right : px(Math.min(end, cells.to)) - px(Math.max(start, cells.from)), y: y + 1, height: line - 2, fill: "#3a434d" }),
                svgEl("text", { x: 4, y: y + line - 3, "font-size": 10.5, fill: observed ? "#fff" : PI.color }, label));
            cells.list.filter(p => p.t > start && p.t <= end && color(p.value)).forEach(p => {
                const cell = svgEl("rect", { x: px(p.t - PI.step), width: px(p.t) - px(p.t - PI.step), y: y + 1, height: line - 2, fill: color(p.value) });
                cell.append(svgEl("title", {}, `${clock(p.t)}, ${label} : ${p.value.toFixed(1).replace(".", ",")} mm en 15 min`));
                svg.append(cell);
            });
        };
        const seen = {};
        obs5.filter(o => inside(o.t) && Number.isFinite(o.Rain5)).forEach(o => { const t = start + Math.ceil((o.t - start) / PI.step) * PI.step; seen[t] = (seen[t] || 0) + o.Rain5; });
        row(margin.top, "Observé", { list: Object.entries(seen).map(([t, value]) => ({ t: Number(t), value })) }, true);
        runs.forEach((run, i) => row(margin.top + 4 + (i + 1) * line, `de ${short(run.t)}`, { from: run.t, to: run.t + 6 * hour, list: run.points.map(p => ({ t: p.t, value: p.Rain })) }));
        grid();
        scale.forEach(([, shade, label]) => add(label, shade));
        const total = last.points.slice(1).reduce((sum, p) => sum + (p.Rain || 0), 0);
        card.append(el("h3", `${title} (mm en 15 min)`), svg, legend, el("p", `Une ligne par réseau : si une averse reste à la même place d'une ligne à l'autre, la prévision est stable. ${count} Il prévoit ${total.toFixed(1).replace(".", ",")} mm en 6 h.`, "note"));
        return card;
    }
    // V1.1 : moyenne (ou maximum) de l'heure, placée au milieu de l'heure
    const ours = rows.map(row => ({ t: new Date(row.heure.replace(" ", "T")).getTime() + hour / 2, value: row[variable.key] })).filter(p => inside(p.t) && Number.isFinite(p.value));
    const seen = obs5.map(o => ({ t: o.t, value: o[variable.key] })).filter(p => inside(p.t) && Number.isFinite(p.value));
    const curves = runs.map(run => ({ t: run.t, list: run.points.map(p => ({ t: p.t, value: p[variable.key] })).filter(p => inside(p.t) && Number.isFinite(p.value)) })).filter(run => run.list.length);
    const values = [...curves.flatMap(run => run.list), ...ours, ...seen].map(p => p.value);
    const { lo, hi, ticks } = niceScale(Math.min(...values), Math.max(...values), variable), py = v => margin.top + (1 - (v - lo) / (hi - lo)) * (height - margin.top - margin.bottom);
    ticks.forEach(({ value: v, text }) => svg.append(svgEl("line", { x1: margin.left, x2: width - margin.right, y1: py(v), y2: py(v), stroke: "#3b4652", "stroke-width": 0.5 }),
        svgEl("text", { x: margin.left - 6, y: py(v) + 4, "text-anchor": "end", "font-size": 11, fill: "#b7c0ca" }, text)));
    grid();
    const draw = (list, attrs, label) => { const node = svgEl("polyline", { points: list.map(p => `${px(p.t)},${py(p.value)}`).join(" "), fill: "none", "stroke-linejoin": "round", ...attrs }); if (label) node.append(svgEl("title", {}, label)); svg.append(node); };
    curves.slice(0, -1).forEach((run, i) => draw(run.list, { stroke: PI.color, "stroke-width": 1.3, opacity: 0.45 + 0.35 * i / Math.max(1, curves.length - 1) }, `Réseau de ${short(run.t)}`));
    if (ours.length) draw(ours, { stroke: FORECAST_COLOR, "stroke-width": 2 }, "V1.1");
    if (seen.length) { draw(seen, { stroke: "#252b33", "stroke-width": 4 }); draw(seen, { stroke: "#fff", "stroke-width": 1.8 }); }
    const latest = curves[curves.length - 1];
    draw(latest.list, { stroke: "#252b33", "stroke-width": 5 });
    draw(latest.list, { stroke: PI.color, "stroke-width": 2.8 }, `Réseau de ${short(latest.t)}`);
    add(`Dernier réseau (${short(latest.t)})`, PI.color);
    if (curves.length > 1) add("Réseaux précédents", "#b35583");
    if (ours.length) add("V1.1", FORECAST_COLOR);
    if (seen.length) add("Observations", "#fff");
    card.append(el("h3", `${title} (${variable.unit})`), svg, legend, el("p", `Chaque réseau prévoit 6 h. ${count}${variable.key === "GustStrength" ? " Rafales : maximum en 15 min pour AROME-PI, maximum de l'heure pour la V1.1." : ""}`, "note"));
    return card;
}

function boxChart(variable, rows, sources) {
    const quantile = (sorted, q) => { const at = q * (sorted.length - 1), low = Math.floor(at); return sorted[low] + (at - low) * ((sorted[low + 1] ?? sorted[low]) - sorted[low]); };
    const boxes = sources.flatMap(source => source.points.map(({ x, members }) => {
        const sorted = [...members].sort((a, b) => a - b);
        return { x, source, values: [0, 0.25, 0.5, 0.75, 1].map(q => quantile(sorted, q)) };
    }));
    const models = rows.models.filter(model => !hiddenModels.has(model.key));
    const start = new Date(rows[0].heure.replace(" ", "T")).getTime();
    const seen = (rows.obs5 || []).map(o => [(o.t - start) / 3600000 - 0.5, o[variable.key]]).filter(([x, value]) => Number.isFinite(value) && x >= -0.5 && x <= rows.length - 0.5);
    const width = 420, height = 300, margin = { top: 14, right: 8, bottom: 28, left: 36 };
    const values = [...boxes.flatMap(box => box.values), ...models.flatMap(model => model.rows.map(row => row[variable.key])), ...seen.map(([, value]) => value)].filter(Number.isFinite);
    const { lo, hi, ticks } = niceScale(Math.min(...values), Math.max(...values), variable);
    const step = (width - margin.left - margin.right) / rows.length;
    const px = x => margin.left + (x + 0.5) * step, py = v => margin.top + (1 - (v - lo) / (hi - lo)) * (height - margin.top - margin.bottom);
    const svg = svgEl("svg", { viewBox: `0 0 ${width} ${height}`, role: "img", "aria-label": `${variable.label} : boîtes à moustaches des scénarios, heure par heure` });
    ticks.forEach(({ value: v, text }) => svg.append(svgEl("line", { x1: margin.left, x2: width - margin.right, y1: py(v), y2: py(v), stroke: "#3b4652", "stroke-width": 0.5 }),
        svgEl("text", { x: margin.left - 6, y: py(v) + 4, "text-anchor": "end", "font-size": 11, fill: "#b7c0ca" }, text)));
    rows.forEach((row, i) => {
        if (i % 3) return;
        svg.append(svgEl("line", { x1: px(i - 0.5), x2: px(i - 0.5), y1: margin.top, y2: height - margin.bottom, stroke: "#3b4652", "stroke-width": 0.5 }),
            svgEl("text", { x: px(i - 0.5), y: height - 8, "text-anchor": i ? "middle" : "start", "font-size": 11, fill: "#b7c0ca" }, `${Number(row.heure.slice(11, 13))} h`));
    });
    const text = value => value.toFixed(variable.digits);
    const line = (points, attrs) => svg.append(svgEl("polyline", { points: points.map(([x, value]) => `${px(x)},${py(value)}`).join(" "), fill: "none", "stroke-linejoin": "round", ...attrs }));
    boxes.forEach(({ x, source, values: [low, q1, median, q3, high] }) => {
        const at = px(x), half = step * (source.name === ENSEMBLE.label ? 0.24 : 0.23), group = svgEl("g", { stroke: source.color, "stroke-width": 1 });
        const stroke = (x1, y1, x2, y2, attrs = {}) => group.append(svgEl("line", { x1, y1, x2, y2, ...attrs }));
        const when = new Date(start + (x + (source.name === ENSEMBLE.label ? 0.5 : 0)) * 3600000).getHours();
        group.append(svgEl("title", {}, `${when} h, ${source.title} : médiane ${text(median)} ${variable.unit}, moitié des scénarios de ${text(q1)} à ${text(q3)}, tous de ${text(low)} à ${text(high)}`));
        stroke(at, py(q3), at, py(high)); stroke(at, py(q1), at, py(low));
        stroke(at - half * 0.6, py(high), at + half * 0.6, py(high)); stroke(at - half * 0.6, py(low), at + half * 0.6, py(low));
        group.append(svgEl("rect", { x: at - half, width: 2 * half, y: py(q3), height: Math.max(1, py(q1) - py(q3)), fill: source.color, "fill-opacity": 0.4 }));
        stroke(at - half, py(median), at + half, py(median), { "stroke-width": 2.4 });
        svg.append(group);
    });
    models.forEach(model => line(model.rows.map((row, i) => [i, row[variable.key]]).filter(([, value]) => Number.isFinite(value)), { stroke: model.color, "stroke-width": 1.4, "stroke-dasharray": model.dash }));
    if (seen.length) { line(seen, { stroke: "#252b33", "stroke-width": 4 }); line(seen, { stroke: "#fff", "stroke-width": 1.8 }); }
    const card = el("article", undefined, "chart"), legend = el("div", undefined, "legend");
    [...sources.map(source => [source.name === ENSEMBLE.label ? source.name : "V1.1", source.color]), ...models.map(model => [model.label, model.color]), ...(seen.length ? [["Observations", "#fff"]] : [])].forEach(([name, color]) => {
        const item = el("span", name, "legend-item");
        item.style.setProperty("--c", color);
        legend.append(item);
    });
    card.append(el("h3", `${variable.label} : boîtes à moustaches, heure par heure (${variable.unit})`), svg, legend,
        el("p", `Boîte : la moitié des scénarios. Trait : la médiane. Moustaches : du scénario le plus bas au plus haut.${sources.some(source => source.name === ENSEMBLE.label) ? " PE-AROME : une boîte toutes les 3 h." : ""}`, "note"));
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
    const band = rows.ensemble && !variable.bars && !hiddenModels.has(ENSEMBLE.key) ? rows.ensemble.bands[variable.key] || [] : [];
    return [...(own ? [{ name: "la V1.1", title: "Prévi V1.1", others: [], note: "Traits fins : les scénarios, tirés de ses erreurs passées.", color: FORECAST_COLOR, light: "#ffc38a", points: own.map((members, x) => ({ x, members })), main: rows.map((row, i) => [i, row[variable.key]]) }] : []),
        ...(band.length ? [{ name: "PE-AROME", title: "Médiane PE-AROME", others: rows.models.filter(model => !hiddenModels.has(model.key)), note: `Traits fins : les scénarios, un point toutes les 3 h.${variable.key === "WindStrength" ? " Les modèles prévoient le vent à 10 m, en terrain dégagé : il est plus fort que celui de la station." : ""}`, color: ENSEMBLE.color, light: "#e6d0ff", points: band, main: band.map(point => [point.x, point.median]) }] : [])];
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

// Pluie de PE-AROME par tranches de 3 h : boîtes à moustaches et part des scénarios où il pleut
const WET = 0.2; // mm en 3 h
function rainEnsembleChart(rows) {
    const band = rows.ensemble && !hiddenModels.has(ENSEMBLE.key) ? (rows.ensemble.bands.Rain || []).filter(({ x }) => x >= 2.5) : []; // tranche entière
    if (!band.length) return null;
    const count = band[0].members.length, french = value => value.toFixed(1).replace(".", ",");
    const quantile = (list, q) => { const sorted = [...list].sort((a, b) => a - b), at = q * (sorted.length - 1), low = Math.floor(at); return sorted[low] + (at - low) * ((sorted[low + 1] ?? sorted[low]) - sorted[low]); };
    // cumul d'une série horaire sur les 3 h qui précèdent l'échéance
    const sum = (x, value) => { const parts = [3, 2, 1].map(back => value(x + 0.5 - back)); return parts.every(Number.isFinite) ? parts.reduce((a, b) => a + b, 0) : null; };
    const lines = [{ label: "V1.1", color: FORECAST_COLOR, value: i => rows[i]?.Rain }, ...rows.models.filter(model => !hiddenModels.has(model.key)).map(model => ({ label: model.label, color: model.color, value: i => model.rows[i]?.Rain })),
        { label: "Observations", color: "#fff", value: i => rows[i]?.obs?.Rain }].map(line => ({ ...line, points: band.map(({ x }) => ({ x, value: sum(x, line.value) })).filter(p => p.value !== null) })).filter(line => line.points.length);
    const width = 420, height = 270, margin = { top: 34, right: 8, bottom: 28, left: 36 };
    const { hi, ticks } = niceScale(0, Math.max(...band.flatMap(p => p.members), ...lines.flatMap(line => line.points.map(p => p.value))), { bars: true });
    const step = (width - margin.left - margin.right) / rows.length, px = x => margin.left + (x + 0.5) * step, py = v => margin.top + (1 - v / hi) * (height - margin.top - margin.bottom);
    const svg = svgEl("svg", { viewBox: `0 0 ${width} ${height}`, role: "img", "aria-label": "Pluie par tranches de 3 h : scénarios de PE-AROME" });
    ticks.forEach(({ value: v, text }) => svg.append(svgEl("line", { x1: margin.left, x2: width - margin.right, y1: py(v), y2: py(v), stroke: "#3b4652", "stroke-width": 0.5 }),
        svgEl("text", { x: margin.left - 6, y: py(v) + 4, "text-anchor": "end", "font-size": 11, fill: "#b7c0ca" }, text)));
    [band[0].x - 3, ...band.map(p => p.x)].forEach(x => svg.append(svgEl("line", { x1: px(x), x2: px(x), y1: margin.top, y2: height - margin.bottom, stroke: "#3b4652", "stroke-width": 0.5 }),
        svgEl("text", { x: px(x), y: height - 8, "text-anchor": x >= rows.length - 1 ? "end" : "middle", "font-size": 11, fill: "#b7c0ca" }, `${new Date(new Date(rows[0].heure.replace(" ", "T")).getTime() + (x + 0.5) * 3600000).getHours()} h`)));
    band.forEach(({ x, members }) => {
        const [low, q1, median, q3, high] = [0, 0.25, 0.5, 0.75, 1].map(q => quantile(members, q)), at = px(x - 1.5), half = step * 1.1;
        const chance = Math.round(members.filter(value => value >= WET).length / count * 100);
        const group = svgEl("g", { stroke: ENSEMBLE.color, "stroke-width": 1 }), stroke = (x1, y1, x2, y2, w = 1) => group.append(svgEl("line", { x1, y1, x2, y2, "stroke-width": w }));
        group.append(svgEl("title", {}, `3 h : pluie dans ${chance} % des scénarios, médiane ${french(median)} mm, moitié des scénarios de ${french(q1)} à ${french(q3)}, tous de ${french(low)} à ${french(high)}`));
        stroke(at, py(q3), at, py(high)); stroke(at - half * 0.5, py(high), at + half * 0.5, py(high));
        stroke(at, py(q1), at, py(low));
        group.append(svgEl("rect", { x: at - half, width: 2 * half, y: py(q3), height: Math.max(1, py(q1) - py(q3)), fill: ENSEMBLE.color, "fill-opacity": 0.4 }));
        stroke(at - half, py(median), at + half, py(median), 2.4);
        svg.append(group, svgEl("text", { x: at, y: 24, "text-anchor": "middle", "font-size": 13, "font-weight": 600, fill: ENSEMBLE.color }, `${chance} %`));
    });
    lines.forEach(({ label, color, points }, k) => points.forEach(({ x, value }) => {
        const dot = svgEl("circle", { cx: px(x - 1.5) + (k - (lines.length - 1) / 2) * step * 0.6, cy: py(value), r: 3.4, fill: color, stroke: "#252b33", "stroke-width": 1 });
        dot.append(svgEl("title", {}, `${label} : ${french(value)} mm en 3 h`));
        svg.append(dot);
    }));
    const card = el("article", undefined, "chart"), legend = el("div", undefined, "legend");
    [["PE-AROME", ENSEMBLE.color], ...lines.map(line => [line.label, line.color])].forEach(([name, color]) => {
        const item = el("span", name, "legend-item");
        item.style.setProperty("--c", color);
        legend.append(item);
    });
    const totals = Array.from({ length: count }, (_, k) => band.reduce((total, p) => total + p.members[k], 0));
    card.append(el("h3", "Pluie par tranches de 3 h : 25 scénarios (mm)".replace("25", count)), svg, legend,
        el("p", `En haut : part des scénarios avec au moins ${french(WET)} mm. Total sur ${band.length * 3} h : médiane ${french(quantile(totals, 0.5))} mm, 8 scénarios sur 10 entre ${french(quantile(totals, 0.1))} et ${french(quantile(totals, 0.9))} mm.`, "note"));
    return card;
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
const scenarioKnown = rows => Boolean(rows.scenarios && rows.scenarios[chosen().key]);
function showSeries(rows, redraw) {
    const item = (label, color, style) => {
        const node = el("span", label, "legend-item");
        node.style.setProperty("--c", color);
        if (style) node.classList.add(style);
        return node;
    };
    const runText = text => `${text.slice(11, 13)}Z`; // réseau, en UTC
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
        item("Prévi V1.1", FORECAST_COLOR), item("Observations", "#fff"),
        ...(rows.margins && rows.margins[chosen().key] ? [toggle("marge", scenarioKnown(rows) ? "Scénarios V1.1" : "Marge d'erreur (8 cas sur 10)", FORECAST_COLOR)] : []),
        ...(rows.ensemble && rows.ensemble.bands[chosen().key] ? [toggle(ENSEMBLE.key, `PE-AROME ${rows.ensemble.run}`, ENSEMBLE.color)] : []),
        ...rows.models.map(model => toggle(model.key, `${model.label} ${runText(model.rows[0].passage)}`, model.color)));
    if (!rows.models.length) seriesEl.append(el("span", "AROME et ARPEGE ne sont pas disponibles pour cette prévision.", "note"));
}

// Tout ce qui dépend de la variable choisie dans le menu : graphiques et tableau
let currentRows = null;
const chosen = () => VARIABLES.find(variable => variable.key === variableEl.value) || VARIABLES[0];
function drawVariable() {
    const rows = currentRows;
    if (!rows) return;
    const variable = chosen();
    const draw = () => {
        const sources = scenarioSources(variable, rows), nowcast = rows.nowcast && nowcastChart(variable, rows, rows.nowcast);
        chartsEl.replaceChildren(...(nowcast ? [nowcast] : []), ...(!hasVariable(rows, variable) ? [el("p", "Cette prévision ne contient pas cette variable.", "note")]
            : variable.angle ? [directionChart(rows)]
                : [chart(variable, rows), ...(variable.bars ? [rainEnsembleChart(rows), rainTotalChart(rows)].filter(Boolean) : []), ...sources.map((source, _, all) => scenarioChart(variable, rows, source, all)),
                    ...(sources.length ? [boxChart(variable, rows, sources)] : [])]));
    };
    showSeries(rows, draw);
    draw();
    const format = value => !Number.isFinite(value) ? "—" : variable.angle ? `${Math.round(value)}° ${compass(value)}` : value.toFixed(variable.digits);
    tableEl.replaceChildren(dataTable(["Heure", "V1.1", ...rows.models.map(model => model.label), "Observé"],
        rows.map((row, i) => [`${row.heure.slice(8, 10)}/${row.heure.slice(5, 7)} ${Number(row.heure.slice(11, 13))} h`, format(row[variable.key]),
            ...rows.models.map(model => format(model.rows[i][variable.key])), format(row.obs ? row.obs[variable.key] : null)])));
}

let latestRequest = 0;
async function showForecast(path) {
    const request = ++latestRequest;
    const response = await fetch(`${FORECAST_ROOT}/${path}`, { cache: "no-cache" });
    if (!response.ok) throw new Error(`Prévision introuvable (${path}).`);
    const rows = parseCsv(await response.text());
    showSummary(rows);
    const [models, margins, ensemble, nowcast] = await Promise.all([loadModels(path, rows), loadMargins(path, rows), loadEnsemble(rows), loadNowcast(rows), attachObservations(rows)]);
    if (request !== latestRequest) return; // une autre prévision a été choisie entre-temps
    rows.models = models;
    rows.margins = margins;
    rows.ensemble = ensemble;
    rows.nowcast = nowcast;
    addRainTotals(rows);
    currentRows = rows;
    drawVariable();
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

let drawDay = () => {};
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
    drawDay = () => dayChartsEl.replaceChildren(dayChart(chosen(), runs, observed, day, fiveCache[day] || []));
    drawDay();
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
    variableEl.append(...VARIABLES.map(variable => new Option(variable.label.replace(" (maximum horaire)", ""), variable.key)));
    variableEl.addEventListener("change", () => { drawVariable(); drawDay(); });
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
        archiveButton.addEventListener("click", () => show(archive.current()).then(() => stateEl.scrollIntoView({ behavior: "smooth", block: "center" })).catch(report));
    } else {
        archiveButton.hidden = true;
    }
    await show(all[0]);
    hourlyStatus.textContent = "";

    const days = [...new Set(sorted.map(path => path.split("/")[2].slice(0, 10)))];
    cascade(dayPicker, [LEVELS.year, LEVELS.month, LEVELS.day], days.map(day => day.split("-")),
        key => showDay(key.join("-"), index).catch(report));
    // ces prévisions ne sont téléchargées qu'à l'ouverture de la section
    dayBox.addEventListener("toggle", () => { if (dayBox.open && !dayChartsEl.childElementCount) showDay(days[0], index).catch(report); });
}

init().catch(error => { hourlyStatus.textContent = error.message; });
