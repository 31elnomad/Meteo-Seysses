// Prévisions heure par heure (data/previsions, générées par scripts/forecast.py à 0, 6, 12 et 18 h)
// Les scores des prévisions passées sont dans la page Scores.
const FORECAST_ROOT = "../data/previsions";
const MODELS_ROOT = "../data/modeles";
// Modèles de Météo-France superposés à notre prévision (scripts/modeles.py)
const NWP = [
    { key: "arome", label: "AROME", color: "#4da3ff", dash: "7 3" },
    { key: "arpege", label: "ARPEGE", color: "#40e0b0", dash: "2 3" }
];
const FORECAST_COLOR = "#ff8c1a"; // notre prévision, identique sur tous les graphiques
// V1.1.6, en parallèle de la V1.1.1 depuis le 01/01/2027 ; superposée comme un modèle. Ses valeurs sont calculées par
// scripts/forecast_v15.py, ses 25 scénarios sont calculés par scripts/membres_v117.py
const V15 = { key: "v15", label: "V1.1.6", color: "#ff5252", dash: "" };
// V1.2.2, 2e chaîne en double jusqu'au 31/01/2027 à 21 h (scripts/forecast_v121.py)
const V121 = { key: "v121", label: "V1.2.2", color: "#c6ff4a", dash: "" };
// V1.3.1, 3e chaîne en double : la V1.1.1 avec les METAR (scripts/forecast_v131.py et membres_v131.py)
const V131 = { key: "v131", label: "V1.3.1", color: "#00e5ff", dash: "" };
// V1.3.3, 4e chaîne en double : METAR et stations proches (scripts/forecast_v133.py et membres_v133.py)
const V133 = { key: "v133", label: "V1.3.3", color: "#ff4fd8", dash: "" };
// Nos versions ne prévoient pas les nuages, à la différence d'AROME et d'ARPEGE
const LIGHT = { [V15.key]: "#ffb3b3", [V121.key]: "#eaffb8", [V131.key]: "#b8f7ff", [V133.key]: "#ffc4f2" }; // teinte claire, pour la prévision au-dessus de ses scénarios
const ownVersion = model => [V15.key, V121.key, V131.key, V133.key].includes(model.key);
// Prévision immédiate de Météo-France (scripts/arome_pi.py) : 6 h, toutes les 15 min, un réseau par heure
const PI = { key: "pi", label: "AROME-PI", color: "#ff6fae", step: 900000 };
// Nos prévisions immédiates, avec la méthode de chaque version : 6 h, toutes les 15 min, un départ par heure.
// PI V1.1.1 : scripts/pi_station.py ; PI V1.1.6 et V1.2.2 (en double) : scripts/pi_doubles.py ; PI V1.3.1 : scripts/pi_v131.py
const OWN_PIS = [
    { key: "pi11", label: "PI V1.1.1", color: "#ffc53d", folder: "pi" },
    { key: "pi116", label: "PI V1.1.6", color: "#ff5252", folder: "pi/v1-1-6" },
    { key: "pi122", label: "PI V1.2.2", color: "#c6ff4a", folder: "pi/v1-2-2" },
    { key: "pi131", label: "PI V1.3.1", color: "#00e5ff", folder: "pi/v1-3-1" }, // avec les METAR
    { key: "pi133", label: "PI V1.3.3", color: "#ff4fd8", folder: "pi/v1-3-3" } // avec les METAR et les stations proches
];
const OWN_PI_SINCE = Date.UTC(2027, 0, 1);
const isNowcast = key => key === PI.key || OWN_PIS.some(own => own.key === key);
const VARIABLES = [
    { key: "Temperature", label: "Température", unit: "°C", digits: 1 },
    { key: "Humidity", label: "Humidité", unit: "%", digits: 0 },
    { key: "Pressure", label: "Pression", unit: "hPa", digits: 1 },
    { key: "WindStrength", label: "Vent moyen", unit: "km/h", digits: 1 },
    { key: "GustStrength", label: "Rafales (maximum horaire)", unit: "km/h", digits: 1 },
    { key: "WindAngle", label: "Direction du vent", unit: "°", digits: 0, angle: true },
    { key: "Rain", label: "Pluie horaire", unit: "mm", digits: 1, bars: true },
    { key: "CloudCover", label: "Couverture nuageuse", unit: "octas", digits: 0, cloud: true } // AROME et ARPEGE seulement
];
// Fichiers en %, affichage en octas : 0 = aucun nuage, 8 = entièrement couvert, 1 à 7 entre les deux (même faible trace ou petite trouée)
const okta = percent => percent < 0.5 ? 0 : percent >= 99.5 ? 8 : Math.min(7, Math.max(1, Math.round(percent / 12.5)));
// Octas en toutes lettres : « 5 octas »
const oktaText = percent => `${okta(percent)} octa${okta(percent) > 1 ? "s" : ""}`;
// de ciel clair (bleu nuit) à ciel couvert (blanc)
const cloudColor = value => { const mix = (a, b) => Math.round(a + (b - a) * okta(value) / 8); return `rgb(${mix(38, 245)}, ${mix(84, 247)}, ${mix(140, 250)})`; };
// Pluie cumulée depuis l'émission, calculée à partir de la pluie horaire (addRainTotals)
const RAIN_TOTAL = { key: "RainTotal", label: "Pluie cumulée depuis l'émission", unit: "mm", digits: 1, zero: true, end: true }; // end : valeur à la fin de l'heure
const CLOUD_SCALE = [[0, "0 clair"], [25, "2"], [50, "4"], [75, "6"], [100, "8 couvert"]].map(([value, label]) => [value, cloudColor(value), label]);
const COMPASS = ["N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE", "S", "SSO", "SO", "OSO", "O", "ONO", "NO", "NNO"];
const MIN_WIND_VECTOR = 2;
// Direction en degrés -> lettres : 270 -> « O »
const compass = degrees => COMPASS[Math.round((((degrees % 360) + 360) % 360) / 22.5) % 16];
// Direction en degrés et en lettres : « 270° (O) »
const angleText = degrees => `${Math.round(degrees)}° (${compass(degrees)})`;
// La prévision contient-elle cette variable ?
const hasVariable = (rows, variable) => rows.some(row => Number.isFinite(row[variable.key]));
const RAIN_HOURS = 24; // le point H+24 ouvre l'heure suivante : le cumul porte sur H … H+23
// Série horaire -> points [position, valeur] ; un cumul part de 0 et se place à la fin de chaque heure
const placed = (variable, list, value) => [...(variable.end ? [[-0.5, 0]] : []), ...list.slice(0, variable.end ? RAIN_HOURS : list.length).map((item, i) => [variable.end ? i + 0.5 : i, value(item)])]
    .filter(([, number]) => Number.isFinite(number));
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
const dayModelsEl = document.getElementById("day-models");
const dayNoteEl = document.getElementById("day-note");
const hourlyStatus = document.getElementById("hourly-status");

// Crée un élément HTML : balise, texte et classe CSS facultatifs
function el(tag, text, className) {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    if (className) node.className = className;
    return node;
}

// Crée un élément SVG (trait, texte, rectangle…) avec ses attributs
function svgEl(tag, attrs, text) {
    const node = document.createElementNS(SVG_NS, tag);
    for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, value);
    if (text !== undefined) node.textContent = text;
    return node;
}

// Transforme un fichier CSV en liste d'objets, une ligne = un objet ; les nombres sont convertis
function parseCsv(text) {
    const [head, ...lines] = text.trim().split(/\r?\n/);
    const headers = head.split(",");
    return lines.map(line => {
        const values = line.split(",");
        return Object.fromEntries(headers.map((h, i) => [h, values[i] === "" || isNaN(Number(values[i])) ? values[i] : Number(values[i])]));
    });
}

// Texte d'un fichier, ou null s'il n'existe pas ; un même fichier demandé par deux graphiques n'est téléchargé qu'une fois
const texts = new Map();
const once = url => {
    if (!texts.has(url)) {
        const loading = fetch(url, { cache: "no-cache" }).then(response => response.ok ? response.text() : null);
        texts.set(url, loading);
        // pas gardé s'il manque, s'il peut encore changer (index) ou si le réseau a coupé
        loading.then(text => { if (text === null || url.endsWith("index.json") || url.includes("/pi/")) texts.delete(url); }, () => texts.delete(url));
    }
    return texts.get(url);
};

// Observations horaires (data/AAAA/MM/AAAA-MM-JJ.csv) des jours couverts par une prévision
const observationCache = {};
const fiveCache = {}; // relevés toutes les 5 min d'un jour
// Relevés d'un jour : renvoie les moyennes horaires et garde les valeurs toutes les 5 min dans fiveCache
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
                    // Valeur d'une colonne, ou null si la case est vide
                    const number = key => row[key] === undefined || row[key] === "" ? null : Number(row[key]);
                    const sector = COMPASS.indexOf(row.WindAngle);
                    fiveCache[day].push({
                        t: PARIS.time(String(row.heure)),
                        Temperature: number("Temperature"), Humidity: number("Humidity"), Pressure: number("Pressure"),
                        WindStrength: number("WindStrength"), GustStrength: number("GustStrength"),
                        WindAngle: sector < 0 ? null : sector * 22.5,
                        Rain5: number("Rain"), Rain: number("Rain_1h") // cumul glissant sur 1 h, comparable aux barres horaires
                    });
                }
                // Moyenne d'une colonne ; null si elle est vide
                const mean = (rows, key) => {
                    const numbers = rows.map(r => r[key]).filter(value => value !== undefined && value !== "").map(Number).filter(Number.isFinite);
                    return numbers.length ? numbers.reduce((a, b) => a + b, 0) / numbers.length : null;
                };
                // Direction moyenne pondérée par la force du vent ; null si le vent est trop faible
                const vector = rows => {
                    const parts = rows.map(r => COMPASS.indexOf(r.WindAngle) < 0 ? null : [Number(r.WindStrength), COMPASS.indexOf(r.WindAngle) * Math.PI / 8])
                        .filter(p => p && Number.isFinite(p[0]));
                    if (!parts.length) return null;
                    const u = parts.reduce((a, [w, t]) => a + w * Math.sin(t), 0) / parts.length;
                    const v = parts.reduce((a, [w, t]) => a + w * Math.cos(t), 0) / parts.length;
                    return Math.hypot(u, v) >= MIN_WIND_VECTOR ? (Math.atan2(u, v) * 180 / Math.PI + 360) % 360 : null;
                };
                // Rafale maximale de l'heure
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

// Ajoute à chaque heure de la prévision l'observation correspondante, si elle existe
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

// Relevés toutes les 5 min placés sur l'axe du graphique
function fivePoints(variable, obs5, toX) {
    return obs5.map(o => ({ x: toX(variable.bars ? o.t - 1800000 : o.t), value: o[variable.key], speed: o.WindStrength, label: `${String(PARIS.hour(o.t)).padStart(2, "0")}:${PARIS.minute(o.t)}` }))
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

// Trait de couleur sous un graphique quand la vigilance était jaune ou plus ; px : position d'une case horaire
function vigilanceStrip(svg, rows, px, y) {
    const t0 = PARIS.time(rows[0].heure);
    VIGILANCE.all().then(data => VIGILANCE.strip(svg, data, t0, t0 + rows.length * 3600000, t => px((t - t0) / 3600000 - 0.5), y, 4));
}

// Graphique principal d'une variable : V1.1.1, AROME, ARPEGE, PE-AROME et observations
function chart(variable, rows) {
    const width = 420;
    const height = 190;
    const margin = { top: 14, right: 12, bottom: 28, left: 46 };
    const t0 = PARIS.time(rows[0].heure);
    // Instant -> position en heures sur l'axe, ou null hors du graphique
    const toX = t => { const i = (t - t0) / 3600000 - 0.5; return i >= -0.5 && i <= rows.length - 0.5 ? i : null; };
    const five = fivePoints(variable, rows.obs5 || [], toX);
    const models = (rows.models || []).filter(model => !hiddenModels.has(model.key));
    const band = rows.ensemble && !variable.bars && !hiddenModels.has(ENSEMBLE.key) ? rows.ensemble.bands[variable.key] || [] : [];
    const own = rows.scenarios ? rows.scenarios[variable.key] : null; // la dispersion a alors ses propres graphiques
    const margin80 = rows.margins && !own && !hiddenModels.has("marge") ? rows.margins[variable.key] : null;
    const values = rows.flatMap(row => [row[variable.key], row.obs ? row.obs[variable.key] : null])
        .concat(margin80 ? [...margin80.bas, ...margin80.haut] : [], band.map(point => point.median), variable.angle ? [] : five.map(p => p.value), models.flatMap(model => model.rows.map(row => row[variable.key]))).filter(Number.isFinite);
    const { lo, hi, ticks } = niceScale(variable.bars || variable.zero ? 0 : Math.min(...values), Math.max(...values), variable);
    // Position horizontale dans le dessin
    const px = i => margin.left + (i + 0.5) / rows.length * (width - margin.left - margin.right);
    // Position d'une heure ; un cumul est placé à la fin de l'heure
    const at = i => px(variable.end ? i + 0.5 : i);
    // Position verticale dans le dessin : les grandes valeurs sont en haut
    const py = v => margin.top + (1 - (v - lo) / (hi - lo)) * (height - margin.top - margin.bottom);
    const svg = svgEl("svg", { viewBox: `0 0 ${width} ${height}`, role: "img", "aria-label": variable.label });
    ticks.forEach(({ value: v, text }) => {
        svg.append(svgEl("line", { x1: margin.left, x2: width - margin.right, y1: py(v), y2: py(v), stroke: "#3b4652", "stroke-width": 0.5 }));
        svg.append(svgEl("text", { x: margin.left - 6, y: py(v) + 4, "text-anchor": "end", "font-size": 10, fill: "#b7c0ca" }, text));
    });
    rows.forEach((row, i) => {
        if (i % 3 === 0) {
            svg.append(svgEl("text", { x: px(i - 0.5), y: height - 8, "text-anchor": "middle", "font-size": 10, fill: "#b7c0ca" }, `${Number(row.heure.slice(11, 13))} h`));
        }
    });
    vigilanceStrip(svg, rows, px, height - margin.bottom + 2);
    if (margin80) {
        // Points d'un bord de la bande des marges
        const edge = list => list.map((value, i) => `${at(i)},${py(value)}`);
        svg.append(svgEl("polygon", { points: [...edge(margin80.haut), ...edge(margin80.bas).reverse()].join(" "), fill: FORECAST_COLOR, opacity: 0.2 }));
    }
    if (band.length) {
        // Points d'une valeur des scénarios (médiane, par exemple), heure par heure
        const edge = value => band.map(point => `${px(point.x)},${py(value(point))}`);
        svg.append(svgEl("polyline", { points: edge(point => point.median).join(" "), fill: "none", stroke: ENSEMBLE.color, "stroke-width": 2 }));
        band.forEach(point => {
            const dot = svgEl("circle", { cx: px(point.x), cy: py(point.median), r: 2.5, fill: ENSEMBLE.color });
            dot.append(svgEl("title", {}, `${point.heure} : PE-AROME ${point.median.toFixed(variable.digits).replace(".", ",").replace("-", "−")} ${variable.unit} (les 25 scénarios : ${point.fan[0].map(value => value.toFixed(variable.digits).replace(".", ",").replace("-", "−")).join(" à ")})`));
            svg.append(dot);
        });
    }
    const observedRows = rows.map((row, i) => ({ row, i })).filter(({ row }) => row.obs && Number.isFinite(row.obs[variable.key]));
    if (variable.bars) {
        const barWidth = (width - margin.left - margin.right) / rows.length * 0.7;
        rows.forEach((row, i) => {
            const bar = svgEl("rect", { x: at(i) - barWidth / 2, y: py(row.Rain), width: barWidth, height: Math.max(0, py(0) - py(row.Rain)), fill: FORECAST_COLOR });
            bar.append(svgEl("title", {}, `${row.heure} : ${row.Rain} mm`));
            svg.append(bar);
        });
        observedRows.forEach(({ row, i }) => {
            const obs = svgEl("rect", { x: at(i) - barWidth / 2, y: py(row.obs.Rain), width: barWidth, height: Math.max(0, py(0) - py(row.obs.Rain)), fill: "none", stroke: "#fff", "stroke-width": 1.5 });
            obs.append(svgEl("title", {}, `${row.heure} : observé ${row.obs.Rain.toFixed(1).replace(".", ",").replace("-", "−")} mm`));
            svg.append(obs);
        });
    } else {
        // une direction se représente par des points : la courbe ne doit pas relier 359° à 1°
        if (!variable.angle) svg.append(svgEl("polyline", { points: rows.map((row, i) => `${at(i)},${py(row[variable.key])}`).join(" "), fill: "none", stroke: FORECAST_COLOR, "stroke-width": 2 }));
        rows.forEach((row, i) => {
            const dot = svgEl("circle", { cx: at(i), cy: py(row[variable.key]), r: 2.5, fill: FORECAST_COLOR });
            dot.append(svgEl("title", {}, `${row.heure} : ${variable.angle ? angleText(row[variable.key]) : `${String(row[variable.key]).replace(".", ",")} ${variable.unit}`}`));
            svg.append(dot);
        });
        if (observedRows.length && variable.angle) {
            observedRows.forEach(({ row, i }) => {
                const dot = svgEl("circle", { cx: at(i), cy: py(row.obs[variable.key]), r: 3, fill: "none", stroke: "#ffffff", "stroke-width": 1.5 });
                dot.append(svgEl("title", {}, `${row.heure} : observé ${angleText(row.obs[variable.key])}`));
                svg.append(dot);
            });
        } else if (observedRows.length) {
            svg.append(svgEl("polyline", { points: observedRows.map(({ row, i }) => `${at(i)},${py(row.obs[variable.key])}`).join(" "), fill: "none", stroke: "#ffffff", "stroke-width": 2 }));
            observedRows.forEach(({ row, i }) => {
                const dot = svgEl("circle", { cx: at(i), cy: py(row.obs[variable.key]), r: 2.5, fill: "#ffffff" });
                dot.append(svgEl("title", {}, `${row.heure} : observé ${row.obs[variable.key].toFixed(variable.digits).replace(".", ",").replace("-", "−")} ${variable.unit}`));
                svg.append(dot);
            });
        }
    }
    addFiveMinutes(svg, variable, five, px, py);
    models.forEach(model => {
        const points = model.rows.map((row, i) => [at(i), row[variable.key], row]).filter(([, value]) => Number.isFinite(value));
        if (!variable.angle) svg.append(svgEl("polyline", { points: points.map(([x, value]) => `${x},${py(value)}`).join(" "), fill: "none", stroke: model.color, "stroke-width": 2, "stroke-dasharray": model.dash }));
        points.forEach(([x, value, row]) => {
            const dot = svgEl("circle", { cx: x, cy: py(value), r: variable.angle ? 2.5 : 1.5, fill: model.color });
            dot.append(svgEl("title", {}, `${row.heure} : ${model.label} ${variable.angle ? angleText(value) : `${String(value).replace(".", ",")} ${variable.unit}`}`));
            svg.append(dot);
        });
    });
    const card = el("article", undefined, "chart");
    card.append(el("h3", `${variable.label} (${variable.unit})`), svg);
    return card;
}

// Direction du vent : une ligne de flèches par source, sans superposition ni saut entre 360° et 0°.
// La flèche montre où va le vent : vers le bas = vent de nord. sources : [{ label, color, angles: [{ at, angle, title }] }]
function arrowChart(title, sources, columns, hourLabels, small = false) {
    const width = small ? 230 : 420, left = small ? 50 : 66, right = 6, top = 6, row = small ? 16 : sources.length > 6 ? 19 : 32;
    const tall = 46, height = top + sources.reduce((sum, source) => sum + (source.rays ? tall : row), 0) + 24, slot = (width - left - right) / columns, size = Math.min(slot * (small ? 2.6 : 0.92), row * 0.72, 15);
    const svg = svgEl("svg", { viewBox: `0 0 ${width} ${height}`, role: "img", "aria-label": `${title} : flèches heure par heure` });
    // Position horizontale dans le dessin
    const px = at => left + (at + 0.5) * slot;
    hourLabels.forEach(([at, text]) => svg.append(svgEl("line", { x1: px(at), x2: px(at), y1: top, y2: height - 22, stroke: "#3b4652", "stroke-width": 0.5 }),
        svgEl("text", { x: px(at), y: height - 7, "text-anchor": "middle", "font-size": 11, fill: "#b7c0ca" }, text)));
    let next = top;
    sources.forEach(({ label, color, angles, observed, rays }) => {
        const y = next + (rays ? tall : row) / 2;
        next += rays ? tall : row;
        if (observed) svg.prepend(svgEl("rect", { x: 0, y: y - row / 2, width, height: row, fill: "#3a434d" }));
        svg.append(svgEl("text", { x: 4, y: y + 4, "font-size": small || sources.length > 6 ? 11 : 13, fill: color }, small && observed ? "Obs." : label));
        if (small) angles = angles.filter(({ at }) => Math.floor(at) % 3 === 0); // une flèche toutes les 3 h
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

// Graphique des directions : une ligne de flèches par source, un éventail pour les scénarios
function directionChart(rows) {
    // Liste de flèches à dessiner, sans les directions manquantes
    const angles = (list, value) => list.map((item, at) => ({ at, angle: value(item), title: rows[at].heure })).filter(item => Number.isFinite(item.angle));
    const observed = angles(rows, row => row.obs ? row.obs.WindAngle : null);
    const forecasts = [{ label: "V1.1.1", color: FORECAST_COLOR, angles: angles(rows, row => row.WindAngle) },
        ...rows.models.filter(model => !hiddenModels.has(model.key)).map(model => ({ label: model.label, color: model.color, angles: angles(model.rows, row => row.WindAngle) }))];
    // PE-AROME : un trait transparent par scénario, du centre vers où va le vent
    const band = rows.ensemble && !hiddenModels.has(ENSEMBLE.key) ? rows.ensemble.bands.WindAngle || [] : [];
    const members = { label: "PE-AR.", color: ENSEMBLE.color, angles: band.filter(({ x }) => Number.isInteger(x + 0.5) && x + 0.5 < rows.length)
        .flatMap(({ x, heure, members: list }) => list.map(angle => ({ at: x + 0.5, angle, title: heure, opacity: 0.35 }))), rays: true };
    const own = rows.scenarios && !hiddenModels.has("marge") ? rows.scenarios.WindAngle : null;
    const mine = { label: "V1.1.1 × 25", color: FORECAST_COLOR, rays: true, angles: own ? own.flatMap((list, at) => at % 3 ? [] : list.map(angle => ({ at, angle, title: rows[at].heure, opacity: 0.35 }))) : [] };
    const others = doubleMembers(rows, "WindAngle").map(({ label, color, members: table }) => ({ label: `${label} × 25`, color, rays: true, angles: table.flatMap((list, at) => at % 3 ? [] : list.map(angle => ({ at, angle, title: rows[at].heure, opacity: 0.35 }))) }));
    const fans = [mine, ...others, members].filter(({ angles: list }) => list.length);
    const card = arrowChart("Direction du vent", [{ label: "Observé", color: "#ffffff", angles: observed, observed: true }, ...forecasts, ...fans], rows.length,
        rows.map((row, i) => [i, `${Number(row.heure.slice(11, 13))} h`]).filter(([i]) => i % 3 === 0));
    const gaps = forecasts.map(source => [source.label, meanGap(source.angles, observed)]).filter(([, gap]) => gap !== null);
    if (fans.length) card.append(el("p", `Éventails : les 25 scénarios de chaque source, toutes les 3 h, un trait par scénario, du centre vers où va le vent. Éventail large : direction incertaine.`, "note"));
    if (gaps.length) card.append(el("p", `Écart moyen avec les observations (${observed.length} h) : ${gaps.map(([label, gap]) => `${label} ${Math.round(gap)}°`).join(" · ")}`, "note"));
    return card;
}

// Construit un tableau HTML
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
    // Ligne où une grandeur est la plus forte ou la plus faible
    const at = (key, pick) => rows.reduce((best, row) => pick(row[key], best[key]) ? row : best);
    const coldest = at("Temperature", (a, b) => a < b);
    const warmest = at("Temperature", (a, b) => a > b);
    const windiest = at("WindStrength", (a, b) => a > b);
    const gustiest = rows.some(row => Number.isFinite(row.GustStrength)) ? at("GustStrength", (a, b) => a > b) : null;
    const rain = rows.slice(0, RAIN_HOURS).reduce((sum, row) => sum + row.Rain, 0);
    const rainHours = rows.slice(0, RAIN_HOURS).filter(row => row.Rain >= 0.1).length;
    // Moyenne d'une grandeur sur la prévision
    const mean = key => rows.reduce((sum, row) => sum + row[key], 0) / rows.length;
    // Heure d'une ligne : « 15 h »
    const hour = row => `${Number(row.heure.slice(11, 13))} h`;
    const cards = [
        ["Température minimale", `${coldest.Temperature.toFixed(1).replace(".", ",").replace("-", "−")} °C`, `vers ${hour(coldest)}`],
        ["Température maximale", `${warmest.Temperature.toFixed(1).replace(".", ",").replace("-", "−")} °C`, `vers ${hour(warmest)}`],
        ["Pluie cumulée sur 24 h", `${rain.toFixed(1).replace(".", ",").replace("-", "−")} mm`, `${rainHours} h avec pluie ≥ 0,1 mm`],
        ["Humidité moyenne", `${mean("Humidity").toFixed(0).replace(".", ",").replace("-", "−")} %`, ""],
        ["Pression en fin de période", `${rows[rows.length - 1].Pressure.toFixed(1).replace(".", ",").replace("-", "−")} hPa`, `${rows[0].Pressure.toFixed(1).replace(".", ",").replace("-", "−")} hPa au début`],
        ["Vent moyen", `${mean("WindStrength").toFixed(1).replace(".", ",").replace("-", "−")} km/h`, `maximum ${windiest.WindStrength.toFixed(1).replace(".", ",").replace("-", "−")} km/h vers ${hour(windiest)}`]
    ];
    if (gustiest) cards.push(["Rafale maximale", `${gustiest.GustStrength.toFixed(1).replace(".", ",").replace("-", "−")} km/h`, `vers ${hour(gustiest)}`]);
    if (rows.some(row => Number.isFinite(row.WindAngle))) {
        // direction dominante : moyenne vectorielle pondérée par la force du vent
        const u = rows.reduce((a, row) => a + row.WindStrength * Math.sin(row.WindAngle * Math.PI / 180), 0);
        const v = rows.reduce((a, row) => a + row.WindStrength * Math.cos(row.WindAngle * Math.PI / 180), 0);
        const dominant = (Math.atan2(u, v) * 180 / Math.PI + 360) % 360;
        cards.push(["Direction dominante du vent", angleText(dominant), `${angleText(rows[0].WindAngle)} au début, ${angleText(rows[rows.length - 1].WindAngle)} à la fin`]);
    }
    // Fabrique une case : nom, valeur, détail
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
    // Quantile q (0 à 1) d'une liste : 0,5 donne la médiane
    const quantile = q => {
        const at = Math.min(Math.max(q * sorted.length - 0.5, 0), sorted.length - 1), low = Math.floor(at);
        return sorted[low] + (at - low) * ((sorted[low + 1] ?? sorted[low]) - sorted[low]);
    };
    return { median: quantile(0.5), fan: FAN.map(([low, high]) => [quantile(low), quantile(high)]) };
}
// Dégradé des scénarios : une bande par intervalle (100 %, 80 %, 60 %…), plus foncée vers le centre
const drawFan = (svg, points, px, py, color) => FAN.forEach(([, , opacity], k) => {
    // Bord bas ou haut d'une bande
    const edge = side => points.map(point => `${px(point.x)},${py(point.fan[k][side])}`);
    svg.append(svgEl("polygon", { points: [...edge(1), ...edge(0).reverse()].join(" "), fill: color, opacity }));
});
let ensembleIndex;
// Scénarios PE-AROME du dernier réseau disponible à l'heure d'émission de la prévision affichée
async function loadEnsemble(rows) {
    try {
        ensembleIndex ??= fetch(`${MODELS_ROOT}/pe-arome/index.json`, { cache: "no-cache" }).then(response => response.ok ? response.json() : []).catch(() => []);
        // Heures écoulées entre le départ du réseau et l'émission affichée
        const age = depart => (PARIS.time(rows[0].heure) - PARIS.time(depart)) / 3600000;
        const run = (await ensembleIndex).filter(([depart]) => age(depart) >= ENSEMBLE.delay && age(depart) <= ENSEMBLE.oldest).pop();
        if (!run) return null;
        const response = await fetch(`${MODELS_ROOT}/pe-arome/${run[1]}`, { cache: "no-cache" });
        if (!response.ok) return null;
        const data = await response.json();
        const t0 = PARIS.time(rows[0].heure);
        const bands = {};
        VARIABLES.filter(variable => data[variable.key]).forEach(({ key }) => {
            bands[key] = data.heures.map((heure, i) => {
                // valeur à l'instant H : début de la case de l'heure H ; une rafale est le maximum de l'heure qui précède
                return { x: (PARIS.time(heure) - t0) / 3600000 - (key === "GustStrength" ? 1 : 0.5), heure, members: data[key][i], ...spread(data[key][i]) };
            }).filter(point => point.x >= -0.5 && point.x <= rows.length - 0.5);
        });
        return { depart: data.depart, run: run[1].slice(-8, -5), bands };
    } catch { return null; }
}

// Boîtes à moustaches des scénarios, sur un axe de temps exact : boîte du 1er au 3e quartile, trait à la médiane,
// moustaches jusqu'aux scénarios extrêmes. Une boîte toutes les 3 h et par source. V1.1.1 et V1.1.6 : moyenne de H à H+1,
// PE-AROME : valeur à l'instant H. Observations toutes les 5 min.
// sources : voir scenarioChart
// Départs d'une de nos PI entre deux instants : un fichier par journée UTC, 25 quarts d'heure par départ
async function loadOwnPi(folder, from, to) {
    const days = [];
    for (let t = Math.floor(Math.max(from, OWN_PI_SINCE) / 86400000) * 86400000; t <= Math.min(to, Date.now()); t += 86400000) days.push(new Date(t).toISOString().slice(0, 10));
    const texts = await Promise.all(days.map(day => once(`${FORECAST_ROOT}/${folder}/${day.slice(0, 4)}/${day.slice(5, 7)}/${day}.csv`).catch(() => null)));
    const runs = new Map();
    texts.forEach(text => text && parseCsv(text).forEach(row => {
        const t = Date.parse(`${row.depart.slice(0, 10)}T${row.depart.slice(11, 13)}:00:00Z`), run = runs.get(t) || { t, points: [] };
        run.points.push({ ...row, t: t + run.points.length * PI.step });
        runs.set(t, run);
    }));
    return [...runs.values()].filter(({ t }) => t > from && t < to).sort((a, b) => a.t - b.t);
}

// Réseaux d'AROME-PI et de nos PI sur 24 h. Prévision en cours : des 18 dernières heures à la fin du dernier réseau ; archive : ses 24 h.
async function loadNowcast(rows) {
    try {
        const hour = 3600000, issue = PARIS.time(rows[0].heure), live = Date.now() < issue + 24 * hour;
        const from = live ? Date.now() - 24 * hour : issue, to = live ? Date.now() + 6 * hour : issue + 24 * hour;
        // Dossier d'un réseau : « 2026/12 »
        const month = t => new Date(t).toISOString().slice(0, 7).replace("-", "/"); // dossiers rangés en UTC
        const lists = await Promise.all([...new Set([month(from - 6 * hour), month(to)])].map(folder =>
            fetch(`${MODELS_ROOT}/arome-pi/${folder}/index.json`, { cache: "no-cache" }).then(response => response.ok ? response.json() : [])
                .then(names => names.map(name => ({ file: `${folder}/${name}.csv`, t: Date.parse(`${name.slice(0, 10)}T${name.slice(11, 13)}:00:00Z`) }))).catch(() => [])));
        const wanted = lists.flat().filter(({ t }) => t > from - 6 * hour && t < to).sort((a, b) => a.t - b.t);
        const [own, loaded] = await Promise.all([Promise.all(OWN_PIS.map(({ folder }) => loadOwnPi(folder, from - 6 * hour, to))), Promise.all(wanted.map(({ file, t }) => once(`${MODELS_ROOT}/arome-pi/${file}`)
            .then(text => text && { t, points: parseCsv(text).map((row, i) => ({ ...row, t: t + i * PI.step })) }).catch(() => null)))]);
        const all = loaded.filter(Boolean);
        if (!all.length && !own.some(list => list.length)) return null;
        const end = live ? Math.max(...[...all, ...own.flat()].map(run => run.t)) + 6 * hour : to, start = end - 24 * hour;
        // Réseaux qui couvrent une partie de la fenêtre
        const inside = list => list.filter(run => run.t + 6 * hour > start && run.t < end);
        const runs = inside(all), ownRuns = OWN_PIS.map((source, k) => ({ ...source, runs: inside(own[k]) })).filter(source => source.runs.length);
        // Date « AAAA-MM-JJ » d'un instant
        const day = PARIS.day;
        const days = [...new Set([day(start), day(end)])];
        const [models] = await Promise.all([loadLatestModels(start, end), ...days.map(loadObservations)]);
        return runs.length || ownRuns.length ? { runs, own: ownRuns, models, start, end, obs5: days.flatMap(name => fiveCache[name] || []) } : null;
    } catch { return null; }
}

// V1.1.1, AROME et ARPEGE sur la même fenêtre : pour chaque heure, le dernier réseau disponible à ce moment-là
async function loadLatestModels(start, end) {
    // Nombre sur deux chiffres : 7 -> « 07 »
    const two = value => String(value).padStart(2, "0"), issues = [];
    for (let t = start - 6 * 3600000; t <= Math.min(end, Date.now()); t += 3600000) { // émissions à 0, 6, 12 et 18 h, heure de Paris
        const date = PARIS.day(t), run = PARIS.hour(t);
        if (run % 6 === 0) issues.push({ t, path: `${date.slice(0, 4)}/${date.slice(5, 7)}/${date}_${two(run)}.csv` });
    }
    const all = [{ key: "v11", label: "V1.1.1", color: FORECAST_COLOR, root: FORECAST_ROOT }, ...NWP.map(model => ({ ...model, root: `${MODELS_ROOT}/${model.key}` }))];
    const found = await Promise.all(all.map(async model => {
        const files = await Promise.all(issues.map(({ path }) => once(`${model.root}/${path}`).catch(() => null)));
        const hours = new Map(); // une émission plus récente remplace la précédente à partir de son heure
        files.forEach(text => text && parseCsv(text).forEach(row => { const from = PARIS.time(row.heure); hours.set(from, { ...row, from, t: from + 1800000 }); }));
        return { ...model, points: [...hours.values()].filter(p => p.t >= start && p.t <= end).sort((a, b) => a.t - b.t) };
    }));
    return found.filter(model => model.points.length);
}

// Tous les réseaux d'une prévision immédiate (AROME-PI ou la nôtre) superposés : le plus récent en gras, les anciens plus pâles
function nowcastChart(variable, rows, { models: known, start, end, obs5 }, source, runs) {
    if (!runs.some(run => run.points.some(point => Number.isFinite(point[variable.key])))) return null;
    const hour = 3600000, clock = t => `${PARIS.hour(t)} h ${PARIS.minute(t)}`, short = t => `${PARIS.hour(t)} h`;
    const name = variable.label.replace(" (maximum horaire)", "").replace(" horaire", "").toLowerCase(), title = `${source.label} sur 24 h : ${name}`;
    const last = runs[runs.length - 1], inside = t => t >= start && t <= end;
    // en courbes, la V1.1.1 est celle de la prévision affichée (« ours ») ; en lignes, son dernier réseau à chaque heure
    const models = known.filter(model => (model.key !== "v11" || variable.bars || variable.angle) && !hiddenModels.has(model.key) && model.points.some(p => Number.isFinite(p[variable.key])));
    const about = models.length ? ` ${models.map(model => model.label).join(", ").replace(/, ([^,]*)$/, " et $1")} : à chaque heure, le dernier réseau disponible.` : "";
    const count = `${runs.length} réseau${runs.length > 1 ? "x" : ""}, un par heure quand tout est reçu ; le dernier est parti à ${short(last.t)}.`;
    if (variable.angle) {
        // Instant -> position en heures depuis l'émission
        const at = t => (t - start) / hour;
        const observed = Array.from({ length: 25 }, (_, i) => obs5.filter(o => Math.abs(o.t - start - i * hour) <= 300000 && Number.isFinite(o.WindAngle) && o.WindStrength >= MIN_WIND_VECTOR)[0])
            .map((o, i) => o && { at: i, angle: o.WindAngle, title: clock(o.t) }).filter(Boolean);
        const card = arrowChart(title, [{ label: "Observé", color: "#ffffff", angles: observed, observed: true },
            ...models.map(model => ({ label: model.label, color: model.color, angles: model.points.map(p => ({ at: at(p.t), angle: p.WindAngle, title: clock(p.t) })) })),
            ...runs.map(run => ({ label: `de ${short(run.t)}`, color: source.color, angles: run.points.filter((p, i) => i % 4 === 0 && inside(p.t)).map(p => ({ at: at(p.t), angle: p.WindAngle, title: clock(p.t) })) }))],
        25, Array.from({ length: 9 }, (_, i) => [i * 3, short(start + i * 3 * hour)]));
        card.append(el("p", `Une ligne par réseau. ${count}${about}`, "note"));
        return card;
    }
    const width = 420, bars = variable.bars, line = 13, margin = { top: 14, right: 10, bottom: 28, left: bars ? 52 : 36 }, height = bars ? margin.top + (runs.length + models.length + 1) * line + 4 + margin.bottom : 280;
    const svg = svgEl("svg", { viewBox: `0 0 ${width} ${height}`, role: "img", "aria-label": title }), px = t => margin.left + (t - start) / (end - start) * (width - margin.left - margin.right);
    const card = el("article", undefined, "chart"), legend = el("div", undefined, "legend");
    // Ajoute une entrée à la légende
    const add = (label, color) => { const item = el("span", label, "legend-item"); item.style.setProperty("--c", color); legend.append(item); };
    // Quadrillage, étiquettes de l'axe et trait de l'heure actuelle
    const grid = () => {
        for (let t = start; t <= end; t += 3 * hour) svg.append(svgEl("line", { x1: px(t), x2: px(t), y1: margin.top, y2: height - margin.bottom, stroke: "#3b4652", "stroke-width": 0.5 }),
            svgEl("text", { x: px(t), y: height - 8, "text-anchor": t === end ? "end" : "middle", "font-size": 11, fill: "#b7c0ca" }, short(t)));
        if (Date.now() > start && Date.now() < end) svg.append(svgEl("line", { x1: px(Date.now()), x2: px(Date.now()), y1: margin.top, y2: height - margin.bottom, stroke: "#8ecbff", "stroke-dasharray": "3 3" }));
    };
    if (bars) {
        // une ligne par réseau, une case par quart d'heure : une averse bien prévue reste à la même place d'une ligne à l'autre
        const scale = [[0.01, "#44496b", "traces"], [0.05, "#5b62b8", "0,1"], [0.2, "#4da3ff", "0,2"], [0.5, "#40e0b0", "0,5"], [1, "#ffd54f", "1"], [2, "#ff5252", "2 mm et plus"]];
        // Couleur d'une intensité de pluie ; aucune sous le premier palier
        const color = value => scale.filter(([low]) => value >= low).pop()?.[1];
        const row = (y, label, cells, observed, tint = source.color, step = PI.step) => {
            svg.append(svgEl("rect", { x: observed ? margin.left : px(Math.max(start, cells.from)), width: observed ? width - margin.left - margin.right : px(Math.min(end, cells.to)) - px(Math.max(start, cells.from)), y: y + 1, height: line - 2, fill: "#343c45" }),
                svgEl("text", { x: 4, y: y + line - 3, "font-size": 10.5, fill: observed ? "#fff" : tint }, label));
            cells.list.filter(p => p.t > start && p.t <= end && color(p.value)).forEach(p => {
                const cell = svgEl("rect", { x: px(Math.max(start, p.t - step)), width: px(p.t) - px(Math.max(start, p.t - step)), y: y + 1, height: line - 2, fill: color(p.value) });
                cell.append(svgEl("title", {}, `${clock(p.t)}, ${label} : ${p.value.toFixed(2).replace(".", ",")} mm en 15 min`));
                svg.append(cell);
            });
        };
        const seen = {};
        obs5.filter(o => inside(o.t) && Number.isFinite(o.Rain5)).forEach(o => { const t = start + Math.ceil((o.t - start) / PI.step) * PI.step; seen[t] = (seen[t] || 0) + o.Rain5; });
        row(margin.top, "Observé", { list: Object.entries(seen).map(([t, value]) => ({ t: Number(t), value })) }, true);
        // AROME et ARPEGE : pluie horaire, ramenée à 15 min pour garder la même échelle de couleurs
        models.forEach((model, i) => row(margin.top + 4 + (i + 1) * line, model.label, { from: start, to: end, list: model.points.map(p => ({ t: p.from + hour, value: p.Rain / 4 })) }, false, model.color, hour));
        runs.forEach((run, i) => row(margin.top + 4 + (i + 1 + models.length) * line, `de ${short(run.t)}`, { from: run.t, to: run.t + 6 * hour, list: run.points.map(p => ({ t: p.t, value: p.Rain })) }));
        grid();
        scale.forEach(([, shade, label]) => add(label, shade));
        const total = last.points.slice(1).reduce((sum, p) => sum + (p.Rain || 0), 0);
        card.append(el("h3", `${title} (mm en 15 min)`), svg, legend, el("p", `Une ligne par réseau ; si une averse reste à la même place d'une ligne à l'autre, la prévision est stable. ${count} Il prévoit ${total.toFixed(1).replace(".", ",")} mm en 6 h.${about}${about ? " Leur pluie est horaire, répartie sur 4 quarts d'heure." : ""}`, "note"));
        return card;
    }
    // V1.1.1 : moyenne (ou maximum) de l'heure, placée au milieu de l'heure
    const ours = rows.map(row => ({ t: PARIS.time(row.heure) + hour / 2, value: row[variable.key] })).filter(p => inside(p.t) && Number.isFinite(p.value));
    const seen = obs5.map(o => ({ t: o.t, value: o[variable.key] })).filter(p => inside(p.t) && Number.isFinite(p.value));
    const curves = runs.map(run => ({ t: run.t, list: run.points.map(p => ({ t: p.t, value: p[variable.key] })).filter(p => inside(p.t) && Number.isFinite(p.value)) })).filter(run => run.list.length);
    const others = models.map(model => ({ ...model, list: model.points.map(p => ({ t: p.t, value: p[variable.key] })).filter(p => Number.isFinite(p.value)) }));
    const values = [...curves.flatMap(run => run.list), ...others.flatMap(model => model.list), ...ours, ...seen].map(p => p.value);
    const { lo, hi, ticks } = niceScale(Math.min(...values), Math.max(...values), variable), py = v => margin.top + (1 - (v - lo) / (hi - lo)) * (height - margin.top - margin.bottom);
    ticks.forEach(({ value: v, text }) => svg.append(svgEl("line", { x1: margin.left, x2: width - margin.right, y1: py(v), y2: py(v), stroke: "#3b4652", "stroke-width": 0.5 }),
        svgEl("text", { x: margin.left - 6, y: py(v) + 4, "text-anchor": "end", "font-size": 11, fill: "#b7c0ca" }, text)));
    grid();
    // Trace une courbe
    const draw = (list, attrs, label) => { const node = svgEl("polyline", { points: list.map(p => `${px(p.t)},${py(p.value)}`).join(" "), fill: "none", "stroke-linejoin": "round", ...attrs }); if (label) node.append(svgEl("title", {}, label)); svg.append(node); };
    curves.slice(0, -1).forEach((run, i) => draw(run.list, { stroke: source.color, "stroke-width": 1.3, opacity: 0.45 + 0.35 * i / Math.max(1, curves.length - 1) }, `Réseau de ${short(run.t)}`));
    others.forEach(model => draw(model.list, { stroke: model.color, "stroke-width": 1.8, "stroke-dasharray": model.dash }, model.label));
    if (ours.length) draw(ours, { stroke: FORECAST_COLOR, "stroke-width": 2 }, "V1.1.1");
    if (seen.length) { draw(seen, { stroke: "#252b33", "stroke-width": 4 }); draw(seen, { stroke: "#fff", "stroke-width": 1.8 }); }
    const latest = curves[curves.length - 1];
    draw(latest.list, { stroke: "#252b33", "stroke-width": 5 });
    draw(latest.list, { stroke: source.color, "stroke-width": 2.8 }, `Réseau de ${short(latest.t)}`);
    add(`Dernier réseau (${short(latest.t)})`, source.color);
    if (curves.length > 1) add("Réseaux précédents", "#8a8f96");
    others.forEach(model => add(model.label, model.color));
    if (ours.length) add("V1.1.1", FORECAST_COLOR);
    if (seen.length) add("Observations", "#fff");
    card.append(el("h3", `${title} (${variable.unit})`), svg, legend, el("p", `Chaque réseau prévoit 6 h. ${count}${about}${variable.key === "GustStrength" ? " Rafales : maximum en 15 min pour ${source.label}, maximum de l'heure pour la V1.1.1." : ""}`, "note"));
    return card;
}

// Réseaux de pluie de nos PI : une version à la fois, avec un bouton pour chacune
let ownPiKey = OWN_PIS[0].key;
function ownNowcastCards(variable, rows) {
    const list = rows.nowcast.own;
    if (!list.length) return [];
    const first = list.find(({ key }) => key === ownPiKey) || list[0], bar = el("div", undefined, "source");
    let card = nowcastChart(variable, rows, rows.nowcast, first, first.runs);
    if (!card) return [];
    bar.setAttribute("role", "group");
    bar.setAttribute("aria-label", "Version de la prévision immédiate");
    bar.append(...list.map(source => {
        const button = el("button", source.label);
        button.type = "button";
        button.style.setProperty("--c", source.color);
        button.setAttribute("aria-pressed", String(source === first));
        button.addEventListener("click", () => {
            ownPiKey = source.key;
            const next = nowcastChart(variable, rows, rows.nowcast, source, source.runs);
            card.replaceWith(next);
            card = next;
            [...bar.children].forEach(other => other.setAttribute("aria-pressed", String(other === button)));
        });
        return button;
    }));
    return [bar, card];
}

// Pluie cumulée depuis le début de la fenêtre des prévisions immédiates : observations et modèles
function nowcastTotals({ runs, own, models, start, end, obs5 }) {
    const hour = 3600000, french = value => value.toFixed(1).replace(".", ","), short = t => `${PARIS.hour(t)} h`;
    // cumul d'une liste { t : fin de la période, value } ; premier point à 0
    const accumulate = (list, from) => { let total = 0; return [{ t: from, value: 0 }, ...list.map(p => ({ t: p.t, value: total += p.value }))]; };
    // Prévision immédiate mise bout à bout : à chaque quart d'heure, le réseau le plus récent
    const join = list => {
        const quarters = new Map();
        list.forEach(run => run.points.slice(1).forEach(p => { if (p.t > start && p.t <= end && Number.isFinite(p.Rain)) quarters.set(p.t, p.Rain); }));
        return [...quarters].map(([t, value]) => ({ t, value })).sort((a, b) => a.t - b.t);
    };
    const joined = join(runs), ours = own.map(source => ({ ...source, list: join(source.runs) }));
    const seen = obs5.filter(o => o.t > start && o.t <= end && Number.isFinite(o.Rain5)).map(o => ({ t: o.t, value: o.Rain5 }));
    const lines = [
        ...models.filter(model => !hiddenModels.has(model.key)).map(model => {
            const list = model.points.filter(p => Number.isFinite(p.Rain)).map(p => ({ t: Math.min(end, p.from + hour), value: p.Rain * Math.min(1, (p.from + hour - start) / hour, (end - p.from) / hour) }));
            return { label: model.label, color: model.color, dash: model.dash, list };
        }),
        ...ours.map(({ label, color, list }) => ({ label, color, list, wide: 2.2 })), { label: "AROME-PI", color: PI.color, list: joined, wide: 2.6 }, { label: "Observé", color: "#fff", list: seen, wide: 2.4 }
    ].filter(line => line.list.length).map(line => ({ ...line, points: accumulate(line.list, start) }));
    if (!lines.length) return null;
    const width = 420, height = 270, margin = { top: 14, right: 12, bottom: 28, left: 36 };
    const { hi, ticks } = niceScale(0, Math.max(...lines.map(line => line.points[line.points.length - 1].value)), { bars: true });
    // Position horizontale dans le dessin
    const px = t => margin.left + (t - start) / (end - start) * (width - margin.left - margin.right), py = v => margin.top + (1 - v / hi) * (height - margin.top - margin.bottom);
    const svg = svgEl("svg", { viewBox: `0 0 ${width} ${height}`, role: "img", "aria-label": "Pluie cumulée sur 24 h" });
    ticks.forEach(({ value: v, text }) => svg.append(svgEl("line", { x1: margin.left, x2: width - margin.right, y1: py(v), y2: py(v), stroke: "#3b4652", "stroke-width": 0.5 }),
        svgEl("text", { x: margin.left - 6, y: py(v) + 4, "text-anchor": "end", "font-size": 11, fill: "#b7c0ca" }, text)));
    for (let t = start; t <= end; t += 3 * hour) svg.append(svgEl("line", { x1: px(t), x2: px(t), y1: margin.top, y2: height - margin.bottom, stroke: "#3b4652", "stroke-width": 0.5 }),
        svgEl("text", { x: px(t), y: height - 8, "text-anchor": t === end ? "end" : "middle", "font-size": 11, fill: "#b7c0ca" }, short(t)));
    const now = Date.now(), live = now > start && now < end;
    if (live) svg.append(svgEl("line", { x1: px(now), x2: px(now), y1: margin.top, y2: height - margin.bottom, stroke: "#8ecbff", "stroke-dasharray": "3 3" }));
    const card = el("article", undefined, "chart"), legend = el("div", undefined, "legend");
    lines.forEach(({ label, color, dash, points, wide = 2 }) => {
        const path = points.map(p => `${px(p.t)},${py(p.value)}`).join(" "), total = points[points.length - 1].value;
        svg.append(svgEl("polyline", { points: path, fill: "none", stroke: "#252b33", "stroke-width": wide + 2 }));
        const node = svgEl("polyline", { points: path, fill: "none", stroke: color, "stroke-width": wide, "stroke-linejoin": "round", ...(dash ? { "stroke-dasharray": dash } : {}) });
        node.append(svgEl("title", {}, `${label} : ${french(total)} mm`));
        svg.append(node);
        const item = el("span", `${label} ${french(total)} mm`, "legend-item");
        item.style.setProperty("--c", color);
        legend.append(item);
    });
    // cumuls au dernier relevé : la seule partie où l'on peut comparer
    const notes = [`Cumul depuis ${short(start)}. Dans la légende : total à la fin de la courbe.`], observed = lines.find(line => line.label === "Observé");
    if (observed) {
        const last = observed.points[observed.points.length - 1];
        // Cumul d'une source à l'heure du dernier relevé, interpolé entre deux points
        const at = points => { const after = points.findIndex(p => p.t >= last.t); if (after < 0) return points[points.length - 1].value; if (!after) return 0; const a = points[after - 1], b = points[after]; return a.value + (b.value - a.value) * (last.t - a.t) / (b.t - a.t); };
        if (live) notes.push(`À ${short(last.t)} ${PARIS.minute(last.t)} : observé ${french(last.value)} mm, ${lines.filter(line => line !== observed).map(line => `${line.label} ${french(at(line.points))}`).join(", ")}.`);
    }
    notes.push("Modèles : à chaque heure, le dernier réseau disponible.");
    [...ours, { label: PI.label, list: joined }].filter(({ list }) => list.length).forEach(({ label, list }) => {
        const missing = Math.round((list[list.length - 1].t - start) / PI.step) - list.length; // trous avant la fin du dernier réseau
        if (missing > 0) notes.push(`${label} : ${french(missing / 4)} h sans réseau, comptées sans pluie.`);
    });
    card.append(el("h3", "Prévisions immédiates sur 24 h : pluie cumulée (mm)"), svg, legend, el("p", notes.join(" "), "note"));
    return card;
}

// Boîtes à moustaches toutes les 3 h, une par source côte à côte, avec les modèles et les observations
function boxChart(variable, rows, sources) {
    // Quantile q (0 à 1) d'une liste : 0,5 donne la médiane
    const quantile = (sorted, q) => { const at = q * (sorted.length - 1), low = Math.floor(at); return sorted[low] + (at - low) * ((sorted[low + 1] ?? sorted[low]) - sorted[low]); };
    const isEnsemble = source => source.name === ENSEMBLE.label, pe = sources.find(isEnsemble);
    // Échéances de PE-AROME si on l'a, sinon toutes les 3 h ; nos versions : l'heure qui contient cette échéance
    const first = pe ? pe.points.find(({ x }) => !variable.end || x >= 0).x : variable.end ? 2.5 : 0, late = x => ((first - x) % 3 + 3) % 3;
    const gap = Math.min(0.92, 2.8 / sources.length); // largeur par source : les boîtes de 3 h ne se chevauchent pas
    const boxes = sources.flatMap((source, k) => source.points.filter(({ x }) => (!variable.end || x >= 0) && late(x) < 1).map(({ x, members }) => {
        const sorted = [...members].sort((a, b) => a - b);
        return { x, place: x + late(x) + (k - (sources.length - 1) / 2) * gap, source, values: [0, 0.25, 0.5, 0.75, 1].map(q => quantile(sorted, q)) };
    }));
    const models = rows.models.filter(model => !hiddenModels.has(model.key));
    const start = PARIS.time(rows[0].heure);
    const seen = ((variable.end ? rows.total5 : rows.obs5) || []).map(o => [(o.t - start) / 3600000 - 0.5, o[variable.key]]).filter(([x, value]) => Number.isFinite(value) && x >= -0.5 && x <= rows.length - 0.5);
    const width = 420, height = 300, margin = { top: 14, right: 8, bottom: 28, left: 36 };
    const values = [...boxes.flatMap(box => box.values), ...models.flatMap(model => placed(variable, model.rows, row => row[variable.key]).map(([, value]) => value)), ...seen.map(([, value]) => value)].filter(Number.isFinite);
    const { lo, hi, ticks } = niceScale(variable.zero ? 0 : Math.min(...values), Math.max(...values), variable);
    const from = Math.min(-0.5, ...boxes.map(box => box.place - 0.5)), to = Math.max(rows.length - 0.5, ...boxes.map(box => box.place + 0.5)), step = (width - margin.left - margin.right) / (to - from);
    // Position horizontale dans le dessin
    const px = x => margin.left + (x - from) * step, py = v => margin.top + (1 - (v - lo) / (hi - lo)) * (height - margin.top - margin.bottom);
    const svg = svgEl("svg", { viewBox: `0 0 ${width} ${height}`, role: "img", "aria-label": `${variable.label} : boîtes à moustaches des scénarios, toutes les 3 h` });
    ticks.forEach(({ value: v, text }) => svg.append(svgEl("line", { x1: margin.left, x2: width - margin.right, y1: py(v), y2: py(v), stroke: "#3b4652", "stroke-width": 0.5 }),
        svgEl("text", { x: margin.left - 6, y: py(v) + 4, "text-anchor": "end", "font-size": 11, fill: "#b7c0ca" }, text)));
    rows.forEach((row, i) => {
        if (i % 3) return;
        svg.append(svgEl("line", { x1: px(i - 0.5), x2: px(i - 0.5), y1: margin.top, y2: height - margin.bottom, stroke: "#3b4652", "stroke-width": 0.5 }),
            svgEl("text", { x: px(i - 0.5), y: height - 8, "text-anchor": i ? "middle" : "start", "font-size": 11, fill: "#b7c0ca" }, `${Number(row.heure.slice(11, 13))} h`));
    });
    vigilanceStrip(svg, rows, px, height - margin.bottom + 2);
    // Met une valeur en forme
    const text = value => value.toFixed(variable.digits).replace(".", ",").replace("-", "−");
    // Trace une courbe passant par une liste de points
    const line = (points, attrs) => svg.append(svgEl("polyline", { points: points.map(([x, value]) => `${px(x)},${py(value)}`).join(" "), fill: "none", "stroke-linejoin": "round", ...attrs }));
    boxes.forEach(({ x, place, source, values: [low, q1, median, q3, high] }) => {
        const at = px(place), half = step * gap * 0.43, group = svgEl("g", { stroke: source.color, "stroke-width": 1 });
        const stroke = (x1, y1, x2, y2, attrs = {}) => group.append(svgEl("line", { x1, y1, x2, y2, ...attrs }));
        const when = PARIS.hour(start + (x + (variable.end || isEnsemble(source) && variable.key !== "GustStrength" ? 0.5 : 0)) * 3600000);
        group.append(svgEl("title", {}, `${when} h, ${source.title} : médiane ${text(median)} ${variable.unit}, moitié des scénarios de ${text(q1)} à ${text(q3)}, tous de ${text(low)} à ${text(high)}`));
        stroke(at, py(q3), at, py(high)); stroke(at, py(q1), at, py(low));
        stroke(at - half * 0.6, py(high), at + half * 0.6, py(high)); stroke(at - half * 0.6, py(low), at + half * 0.6, py(low));
        group.append(svgEl("rect", { x: at - half, width: 2 * half, y: py(q3), height: Math.max(1, py(q1) - py(q3)), fill: source.color, "fill-opacity": 0.4 }));
        stroke(at - half, py(median), at + half, py(median), { "stroke-width": 2.4 });
        svg.append(group);
    });
    models.forEach(model => line(placed(variable, model.rows, row => row[variable.key]), { stroke: model.color, "stroke-width": 1.4, "stroke-dasharray": model.dash }));
    if (seen.length) { line(seen, { stroke: "#252b33", "stroke-width": 4 }); line(seen, { stroke: "#fff", "stroke-width": 1.8 }); }
    const card = el("article", undefined, "chart"), legend = el("div", undefined, "legend");
    [...sources.map(source => [source.label, source.color]), ...models.filter(model => !sources.some(source => source.label === model.label)).map(model => [model.label, model.color]), ...(seen.length ? [["Observations", "#fff"]] : [])].forEach(([name, color]) => {
        const item = el("span", name, "legend-item");
        item.style.setProperty("--c", color);
        legend.append(item);
    });
    card.append(el("h3", `${variable.label} : boîtes à moustaches toutes les 3 h (${variable.unit})`), svg, legend,
        el("p", `Boîte : la moitié des scénarios. Trait : la médiane. Moustaches : du scénario le plus bas au plus haut.${sources.length > 1 ? " Sources côte à côte, pour la même échéance." : ""}`, "note"));
    return card;
}

// Scénarios de la V1.1.1 (scripts/forecast.py, scenarios), de la V1.1.6 (scripts/membres_v117.py) ou de PE-AROME, avec les probabilités.
// source : { name, color, light, points: [{ x, members }], main: [[x, valeur]], others: modèles à superposer, note } ;
// all : toutes les sources affichées, pour garder la même échelle
const RISKS = { Temperature: [["gel (0 °C ou moins)", members => Math.min(...members) <= 0], ["plus de 30 °C", members => Math.max(...members) >= 30], ["plus de 35 °C", members => Math.max(...members) >= 35]] };
// Les 25 scénarios d'une source en traits fins, sur leur dégradé, avec les probabilités de seuils
function scenarioChart(variable, rows, source, all) {
    const width = 420, height = 250, margin = { top: 14, right: 12, bottom: 28, left: 46 };
    const t0 = PARIS.time(rows[0].heure);
    const seen = ((variable.end ? rows.total5 : rows.obs5) || []).map(o => [(o.t - t0) / 3600000 - 0.5, o[variable.key]]).filter(([i, value]) => Number.isFinite(value) && i >= -0.5 && i <= rows.length - 0.5);
    // Points [heure, valeur] d'un modèle, sans les valeurs manquantes
    const curve = model => placed(variable, model.rows, row => row[variable.key]);
    const values = [...all.flatMap(item => [...item.points.flatMap(point => point.members), ...item.others.flatMap(model => curve(model).map(([, value]) => value))]), ...seen.map(([, value]) => value)];
    const { lo, hi, ticks } = niceScale(variable.zero ? 0 : Math.min(...values), Math.max(...values), variable);
    // Position horizontale dans le dessin
    const px = i => margin.left + (i + 0.5) / rows.length * (width - margin.left - margin.right);
    // Position verticale dans le dessin : les grandes valeurs sont en haut
    const py = v => margin.top + (1 - (v - lo) / (hi - lo)) * (height - margin.top - margin.bottom);
    const svg = svgEl("svg", { viewBox: `0 0 ${width} ${height}`, role: "img", "aria-label": `${variable.label} : scénarios de ${source.name}` });
    ticks.forEach(({ value: v, text }) => svg.append(svgEl("line", { x1: margin.left, x2: width - margin.right, y1: py(v), y2: py(v), stroke: "#3b4652", "stroke-width": 0.5 }),
        svgEl("text", { x: margin.left - 6, y: py(v) + 4, "text-anchor": "end", "font-size": 11, fill: "#b7c0ca" }, text)));
    rows.forEach((row, i) => { if (i % 3 === 0) svg.append(svgEl("text", { x: px(i - 0.5), y: height - 8, "text-anchor": "middle", "font-size": 11, fill: "#b7c0ca" }, `${Number(row.heure.slice(11, 13))} h`)); });
    vigilanceStrip(svg, rows, px, height - margin.bottom + 2);
    // Trace une courbe passant par une liste de points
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

// Période couverte par le cumul de PE-AROME
const ensembleSpan = (rows, band) => {
    const hour = x => `${PARIS.hour(PARIS.time(rows[0].heure) + (x + 0.5) * 3600000)} h`;
    return ` Cumul sur ${band[band.length - 1].x - band[0].x} h à partir de ${hour(band[0].x)} : seules les tranches de 3 h entières comptent.`;
};
// Scénarios d'une variable pour les versions en double affichées (V1.1.6 et V1.2.2) : [{ key, label, color, members, rows }]
const doubleMembers = (rows, key) => rows.models.filter(model => ownVersion(model) && !hiddenModels.has(model.key) && rows.members[model.key] && rows.members[model.key][key]).map(model => ({ ...model, members: rows.members[model.key][key] }));
// Sources de scénarios disponibles et non masquées
function scenarioSources(variable, rows) {
    const own = rows.scenarios && !variable.bars && !hiddenModels.has("marge") ? rows.scenarios[variable.key] : null;
    const band = rows.ensemble && !variable.bars && !hiddenModels.has(ENSEMBLE.key) ? rows.ensemble.bands[variable.key] || [] : [];
    // Scénarios heure par heure d'une de nos versions ; pluie : cumul depuis l'émission
    const mine = (label, members, main, color, light, rain) => members ? [{ name: `la ${label}`, label, title: `Prévi ${label}`, others: [], color, light, note: `Traits fins : les scénarios, ${variable.end ? rain : "tirés de ses erreurs passées"}.`,
        points: variable.end ? [{ x: -0.5, members: members[0].map(() => 0) }, ...members.map((list, i) => ({ x: i + 0.5, members: list }))] : members.map((list, x) => ({ x, members: list })), main: placed(variable, main, row => row[variable.key]) }] : [];
    return [...mine("V1.1.1", own, rows, FORECAST_COLOR, "#ffc38a", "soit la pluie tombée lors de 25 journées passées où la V1.1.1 prévoyait une pluie semblable"),
        ...(variable.bars ? [] : doubleMembers(rows, variable.key)).flatMap(model => mine(model.label, model.members, model.rows, model.color, LIGHT[model.key], `soit la pluie tombée lors de 25 journées passées ; leur nombre au-dessus de 0,1, 1 et 5 mm suit le risque annoncé${model.key === V121.key ? ". Ce sont les mêmes que pour la V1.1.6" : model.key === V133.key ? ". Ce sont les mêmes que pour la V1.3.1" : ""}`)),
        ...(band.length ? [{ name: "PE-AROME", label: "PE-AROME", title: "Médiane PE-AROME", others: rows.models.filter(model => !hiddenModels.has(model.key)), note: `Traits fins : les scénarios, un point toutes les 3 h.${variable.end ? ensembleSpan(rows, band) : ""}${variable.key === "GustStrength" ? " Rafales : la plus forte de l'heure qui précède chaque point ; un pic entre deux points n'apparaît pas." : ""}${["WindStrength", "GustStrength"].includes(variable.key) ? " Les modèles prévoient le vent à 10 m, en terrain dégagé : il est plus fort que celui de la station." : ""}`, color: ENSEMBLE.color, light: "#e6d0ff", points: band, main: band.map(point => [point.x, point.median]) }] : [])];
}

// Cumul à la fin de chaque heure ; le point H+24 ouvre l'heure suivante et n'ajoute rien, comme dans le bilan.
// Le cumul observé s'arrête à la première heure manquante.
function addRainTotals(rows) {
    // Additionne la pluie heure après heure et range le cumul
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
    // scénarios : cumul de chaque membre
    [rows.scenarios, ...Object.values(rows.members)].filter(table => table && table.Rain).forEach(table => {
        const sums = table.Rain[0].map(() => 0);
        table.RainTotal = table.Rain.slice(0, RAIN_HOURS).map(members => members.map((rain, k) => sums[k] += rain));
    });
    const slots = rows.ensemble ? (rows.ensemble.bands.Rain || []).filter(({ x }) => x >= 2.5) : []; // tranches de 3 h entières
    if (slots.length) {
        const sums = slots[0].members.map(() => 0), zero = [...sums];
        rows.ensemble.bands.RainTotal = [{ x: slots[0].x - 3, heure: "début", members: zero, ...spread(zero) },
            ...slots.map(({ x, heure, members }) => { const total = members.map((rain, k) => sums[k] += rain); return { x, heure, members: total, ...spread(total) }; })];
    }
    // relevés toutes les 5 min : cumul depuis l'émission
    const t0 = PARIS.time(rows[0].heure);
    let fallen = 0;
    rows.total5 = (rows.obs5 || []).filter(o => o.t > t0 && o.t <= t0 + RAIN_HOURS * 3600000 && Number.isFinite(o.Rain5)).map(o => ({ t: o.t, RainTotal: fallen += o.Rain5 }));
    accumulate(rows, row => row.obs ? row.obs.Rain : null, (row, total) => { if (row.obs) row.obs = { ...row.obs, RainTotal: total }; });
}

// Pluie de PE-AROME par tranches de 3 h : boîtes à moustaches et part des scénarios où il pleut
const WET = 0.2; // mm en 3 h
// Pluie : les scénarios de chaque source (nos versions et PE-AROME), à la même échelle : { label, color, chart }
function rainScenarioCharts(rows) {
    const own = rows.scenarios && !hiddenModels.has("marge") ? rows.scenarios.Rain : null;
    // nos versions : une valeur par heure, regroupée par 3 h ; x : fin de la tranche, comme pour PE-AROME
    const slots = own => [0, 3, 6, 9, 12, 15, 18, 21].map(i => ({ x: i + 2.5, members: own[i].map((_, k) => own[i][k] + own[i + 1][k] + own[i + 2][k]) })), mine = own ? slots(own) : [], doubles = doubleMembers(rows, "Rain").map(({ key, label, color, members }) => ({ key, label, color, band: slots(members) }));
    const theirs = rows.ensemble && !hiddenModels.has(ENSEMBLE.key) ? (rows.ensemble.bands.Rain || []).filter(({ x }) => x >= 2.5) : []; // tranche entière
    const top = Math.max(0, ...[...mine, ...doubles.flatMap(({ band }) => band), ...theirs].flatMap(p => p.members)); // même échelle, pour comparer
    return [mine.length && { label: "V1.1.1", color: FORECAST_COLOR, chart: () => rainEnsembleChart(rows, mine, { name: "V1.1.1", color: FORECAST_COLOR, top, note: " Scénarios : la pluie réellement tombée lors de 25 journées passées où la V1.1.1 prévoyait une pluie semblable." }) },
        ...doubles.map(({ key, label, color, band }) => ({ label, color, chart: () => rainEnsembleChart(rows, band, { name: label, color, top, note: ` Scénarios : la pluie réellement tombée lors de 25 journées passées ; leur nombre au-dessus de 0,1, 1 et 5 mm sur 24 h suit le risque annoncé.${key === V121.key ? " Ce sont les mêmes que pour la V1.1.6." : key === V133.key ? " Ce sont les mêmes que pour la V1.3.1." : ""}` }) })),
        theirs.length && { label: "PE-AROME", color: ENSEMBLE.color, chart: () => rainEnsembleChart(rows, theirs, { name: "PE-AROME", color: ENSEMBLE.color, top, note: "" }) }].filter(Boolean);
}
// Boîtes à moustaches de pluie par tranches de 3 h, avec la part des scénarios où il pleut
function rainEnsembleChart(rows, band, { name: source, color: tint, top, note }) {
    const count = band[0].members.length, french = value => value.toFixed(1).replace(".", ",");
    // Quantile q (0 à 1) d'une liste : 0,5 donne la médiane
    const quantile = (list, q) => { const sorted = [...list].sort((a, b) => a - b), at = q * (sorted.length - 1), low = Math.floor(at); return sorted[low] + (at - low) * ((sorted[low + 1] ?? sorted[low]) - sorted[low]); };
    // cumul d'une série horaire sur les 3 h qui précèdent l'échéance
    const sum = (x, value) => { const parts = [3, 2, 1].map(back => value(x + 0.5 - back)); return parts.every(Number.isFinite) ? parts.reduce((a, b) => a + b, 0) : null; };
    const lines = [{ label: source === "V1.1.1" ? "Prévi V1.1.1" : "V1.1.1", color: source === "V1.1.1" ? "#ffe0b8" : FORECAST_COLOR, value: i => rows[i]?.Rain }, ...rows.models.filter(model => !hiddenModels.has(model.key)).map(model => ({ label: source === model.label ? `Prévi ${model.label}` : model.label, color: source === model.label ? LIGHT[model.key] : model.color, value: i => model.rows[i]?.Rain })),
        { label: "Observations", color: "#fff", value: i => rows[i]?.obs?.Rain }].map(line => ({ ...line, points: band.map(({ x }) => ({ x, value: sum(x, line.value) })).filter(p => p.value !== null) })).filter(line => line.points.length);
    const width = 420, height = 270, margin = { top: 34, right: 8, bottom: 28, left: 36 };
    const { hi, ticks } = niceScale(0, Math.max(top, ...band.flatMap(p => p.members), ...lines.flatMap(line => line.points.map(p => p.value))), { bars: true });
    const step = (width - margin.left - margin.right) / rows.length, px = x => margin.left + (x + 0.5) * step, py = v => margin.top + (1 - v / hi) * (height - margin.top - margin.bottom);
    const svg = svgEl("svg", { viewBox: `0 0 ${width} ${height}`, role: "img", "aria-label": "Pluie par tranches de 3 h : scénarios" });
    ticks.forEach(({ value: v, text }) => svg.append(svgEl("line", { x1: margin.left, x2: width - margin.right, y1: py(v), y2: py(v), stroke: "#3b4652", "stroke-width": 0.5 }),
        svgEl("text", { x: margin.left - 6, y: py(v) + 4, "text-anchor": "end", "font-size": 11, fill: "#b7c0ca" }, text)));
    [band[0].x - 3, ...band.map(p => p.x)].forEach(x => svg.append(svgEl("line", { x1: px(x), x2: px(x), y1: margin.top, y2: height - margin.bottom, stroke: "#3b4652", "stroke-width": 0.5 }),
        svgEl("text", { x: px(x), y: height - 8, "text-anchor": x >= rows.length - 1 ? "end" : "middle", "font-size": 11, fill: "#b7c0ca" }, `${PARIS.hour(PARIS.time(rows[0].heure) + (x + 0.5) * 3600000)} h`)));
    band.forEach(({ x, members }) => {
        const [low, q1, median, q3, high] = [0, 0.25, 0.5, 0.75, 1].map(q => quantile(members, q)), at = px(x - 1.5), half = step * 1.1;
        const chance = Math.round(members.filter(value => value >= WET).length / count * 100);
        const group = svgEl("g", { stroke: tint, "stroke-width": 1 }), stroke = (x1, y1, x2, y2, w = 1) => group.append(svgEl("line", { x1, y1, x2, y2, "stroke-width": w }));
        group.append(svgEl("title", {}, `3 h : pluie dans ${chance} % des scénarios, médiane ${french(median)} mm, moitié des scénarios de ${french(q1)} à ${french(q3)}, tous de ${french(low)} à ${french(high)}`));
        stroke(at, py(q3), at, py(high)); stroke(at - half * 0.5, py(high), at + half * 0.5, py(high));
        stroke(at, py(q1), at, py(low));
        group.append(svgEl("rect", { x: at - half, width: 2 * half, y: py(q3), height: Math.max(1, py(q1) - py(q3)), fill: tint, "fill-opacity": 0.4 }));
        stroke(at - half, py(median), at + half, py(median), 2.4);
        svg.append(group, svgEl("text", { x: at, y: 24, "text-anchor": "middle", "font-size": 13, "font-weight": 600, fill: tint }, `${chance} %`));
    });
    lines.forEach(({ label, color, points }, k) => points.forEach(({ x, value }) => {
        const dot = svgEl("circle", { cx: px(x - 1.5) + (k - (lines.length - 1) / 2) * step * 0.6, cy: py(value), r: 3.4, fill: color, stroke: "#252b33", "stroke-width": 1 });
        dot.append(svgEl("title", {}, `${label} : ${french(value)} mm en 3 h`));
        svg.append(dot);
    }));
    const card = el("article", undefined, "chart"), legend = el("div", undefined, "legend");
    [[`Scénarios ${source}`, tint], ...lines.map(line => [line.label, line.color])].forEach(([name, color]) => {
        const item = el("span", name, "legend-item");
        item.style.setProperty("--c", color);
        legend.append(item);
    });
    const totals = Array.from({ length: count }, (_, k) => band.reduce((total, p) => total + p.members[k], 0));
    card.append(el("h3", `Pluie par tranches de 3 h : ${count} scénarios de ${source === ENSEMBLE.label ? source : `la ${source}`} (mm)`), svg, legend,
        el("p", `En haut : part des scénarios avec au moins ${french(WET)} mm. Total sur ${band.length * 3} h : médiane ${french(quantile(totals, 0.5))} mm, les ${totals.length} scénarios vont de ${french(Math.min(...totals))} à ${french(Math.max(...totals))} mm.${note}`, "note"));
    return card;
}

// Probabilité de pluie dans l'heure (0,1 mm ou plus) : V1.1.6 (régression logistique), V1.2.2 et V1.1.1 (part de ses scénarios), face aux heures où il a plu
function chanceChart(rows) {
    const shown = rows.models.filter(model => ownVersion(model) && !hiddenModels.has(model.key));
    if (!shown.length) return [];
    // V1.1.1 : son risque est rangé avec la V1.1.6
    const first = rows.models.find(({ key }) => key === V15.key), lists = [...(first ? [[first, "RainChanceV11", FORECAST_COLOR, "V1.1.1"]] : []), ...shown.map(model => [model, "RainChance", model.color, model.label])], legend = el("div", undefined, "legend");
    const width = 420, height = 190, left = 46, right = 12, top = 14, bottom = 28, px = i => left + (i + 0.5) / rows.length * (width - left - right), py = v => top + (1 - v / 100) * (height - top - bottom);
    const svg = svgEl("svg", { viewBox: `0 0 ${width} ${height}`, role: "img", "aria-label": "Probabilité de pluie heure par heure" }), slot = (width - left - right) / rows.length;
    rows.forEach((row, i) => {
        if (row.obs && row.obs.Rain >= 0.05) { const wet = svgEl("rect", { x: px(i) - slot / 2, y: top, width: slot, height: height - top - bottom, fill: "#fff", opacity: 0.22 }); wet.append(svgEl("title", {}, `${row.heure} : observé ${row.obs.Rain.toFixed(1).replace(".", ",").replace("-", "−")} mm`)); svg.append(wet); }
        if (i % 3 === 0) svg.append(svgEl("text", { x: px(i - 0.5), y: height - 8, "text-anchor": "middle", "font-size": 10, fill: "#b7c0ca" }, `${Number(row.heure.slice(11, 13))} h`));
    });
    [0, 25, 50, 75, 100].forEach(v => svg.append(svgEl("line", { x1: left, x2: width - right, y1: py(v), y2: py(v), stroke: "#3b4652", "stroke-width": 0.5 }), svgEl("text", { x: left - 6, y: py(v) + 4, "text-anchor": "end", "font-size": 10, fill: "#b7c0ca" }, `${v} %`)));
    lists.forEach(([model, key, color, name]) => {
        const item = el("span", name, "legend-item");
        item.style.setProperty("--c", color);
        legend.append(item);
        const points = model.rows.map((row, i) => [px(i), row[key], row.heure]).filter(([, value]) => Number.isFinite(value));
        svg.append(svgEl("polyline", { points: points.map(([x, value]) => `${x},${py(value)}`).join(" "), fill: "none", stroke: color, "stroke-width": 2 }));
        points.forEach(([x, value, hour]) => { const dot = svgEl("circle", { cx: x, cy: py(value), r: 2.5, fill: color }); dot.append(svgEl("title", {}, `${hour}, ${name} : ${value} %`)); svg.append(dot); });
    });
    const card = el("article", undefined, "chart");
    card.append(el("h3", "Risque de pluie heure par heure (0,1 mm ou plus)"), svg, legend, el("p", `V1.1.1 : part de ses 25 scénarios. Bandes claires : heures où il a plu.${shown.length > 1 ? " V1.2.2 et V1.1.6 ne diffèrent que sur les deux premières heures." : ""}`, "note"));
    return [card];
}

// Pluie cumulée depuis l'émission
function rainTotalChart(rows) {
    const card = chart(RAIN_TOTAL, rows);
    // Met une valeur en forme
    const text = value => `${value.toFixed(1).replace(".", ",")} mm`;
    const seen = rows.filter(row => row.obs && Number.isFinite(row.obs.RainTotal));
    const totals = [`V1.1.1 ${text(rows[rows.length - 1].RainTotal)}`, ...rows.models.filter(model => !hiddenModels.has(model.key)).map(model => `${model.label} ${text(model.rows[model.rows.length - 1].RainTotal)}`)];
    const band = rows.ensemble && !hiddenModels.has(ENSEMBLE.key) ? rows.ensemble.bands.RainTotal : null;
    if (band) totals.push(`médiane PE-AROME ${text(band[band.length - 1].median)}`);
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

// Scénarios de la V1.1.6, de la V1.2.2, de la V1.3.1 et de la V1.3.3, même format ; absents avant 2027 et après 30 jours
async function loadDoubleMembers(path, rows) {
    const found = await Promise.all([[V15.key, "v1-6"], [V121.key, "v1-2-1"], [V131.key, "v1-3-1"], [V133.key, "v1-3-3"]].map(async ([key, folder]) => [key, await loadMembers(folder, path, rows)]));
    return Object.fromEntries(found.filter(([, table]) => table));
}
async function loadMembers(folder, path, rows) {
    try {
        const response = await fetch(`${FORECAST_ROOT}/${folder}/membres/${path.replace(/\.csv$/, ".json")}`, { cache: "no-cache" });
        if (!response.ok) return null;
        const { scenarios } = await response.json();
        return scenarios ? Object.fromEntries(Object.entries(scenarios).filter(([, hours]) => hours.length === rows.length)) : null;
    } catch { return null; }
}

// Prévisions V1.1.6, V1.2.2, V1.3.1, V1.3.3, AROME et ARPEGE de la même émission ; un fichier absent est simplement ignoré
async function loadModels(path, rows) {
    const found = await Promise.all([{ ...V15, root: `${FORECAST_ROOT}/v1-5` }, { ...V121, root: `${FORECAST_ROOT}/v1-2-1` }, { ...V131, root: `${FORECAST_ROOT}/v1-3-1` }, { ...V133, root: `${FORECAST_ROOT}/v1-3-3` }, ...NWP.map(model => ({ ...model, root: `${MODELS_ROOT}/${model.key}` }))].map(async model => {
        try {
            const text = await once(`${model.root}/${path}`);
            if (text === null) return null;
            const data = parseCsv(text);
            return data.length === rows.length ? { ...model, rows: data } : null;
        } catch { return null; }
    }));
    return found.filter(Boolean);
}

// Source des 25 membres affichée, commune avec la page Résumé
const MEMBER_KEYS = { "V1.1.6": "v117", "V1.2.2": "v121", "V1.3.1": "v131", "V1.3.3": "v133", "V1.1.1": "v11", "PE-AROME": "pe" };
let memberKey = null;
try { memberKey = localStorage.getItem("membres"); } catch { /* stockage refusé : V1.1.6 */ }
// Graphiques de chaque source : tranches de 3 h pour la pluie, puis les membres heure par heure
const memberItems = (shown, rows, sources, slots) => [...new Set([...sources, ...slots].map(({ label }) => label))].map(label => {
    const source = sources.find(item => item.label === label), slot = slots.find(item => item.label === label);
    return { label, color: (source || slot).color, cards: () => [slot && slot.chart(), source && scenarioChart(shown, rows, source, sources)].filter(Boolean) };
});
// Boutons, puis les graphiques de la source choisie ; items : [{ label, color, cards: [graphiques] }]
function memberCards(items) {
    const list = [...items].sort((a, b) => Object.keys(MEMBER_KEYS).indexOf(a.label) - Object.keys(MEMBER_KEYS).indexOf(b.label));
    if (!list.length) return [];
    const first = list.find(({ label }) => MEMBER_KEYS[label] === memberKey) || list[0], bar = el("div", undefined, "source");
    let shown = first.cards();
    bar.setAttribute("role", "group");
    bar.setAttribute("aria-label", "Source des 25 membres");
    bar.append(...list.map(({ label, color, cards }) => {
        const button = el("button", label);
        button.type = "button";
        button.style.setProperty("--c", color);
        button.setAttribute("aria-pressed", String(label === first.label));
        button.addEventListener("click", () => {
            memberKey = MEMBER_KEYS[label];
            try { localStorage.setItem("membres", memberKey); } catch { /* choix non gardé */ }
            // seuls ces graphiques changent : la page ne saute pas
            const old = shown;
            shown = cards();
            bar.after(...shown);
            old.forEach(card => card.remove());
            [...bar.children].forEach(other => other.setAttribute("aria-pressed", String(other === button)));
        });
        return button;
    }));
    return [bar, ...shown];
}

const hiddenModels = new Set();
// La V1.1.1 a-t-elle des scénarios pour la variable choisie ?
const scenarioKnown = rows => Boolean(rows.scenarios && rows.scenarios[chosen().key]);
// Légende du haut, avec les boutons qui masquent une source
function showSeries(rows, redraw) {
    // Une entrée de légende : couleur et nom
    const item = (label, color, style) => {
        const node = el("span", label, "legend-item");
        node.style.setProperty("--c", color);
        if (style) node.classList.add(style);
        return node;
    };
    // Heure du réseau, en UTC : « 09Z »
    const runText = text => `${text.slice(11, 13)}Z`; // réseau, en UTC
    // Bouton qui affiche ou masque une source, puis redessine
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
        ...(chosen().cloud ? [] : [item("Prévi V1.1.1", FORECAST_COLOR), item("Observations", "#fff")]),
        ...((rows.margins && rows.margins[chosen().key]) || scenarioKnown(rows) ? [toggle("marge", scenarioKnown(rows) ? "Scénarios V1.1.1" : "Marge d'erreur (8 cas sur 10)", FORECAST_COLOR)] : []),
        ...(rows.ensemble && rows.ensemble.bands[chosen().key] ? [toggle(ENSEMBLE.key, `PE-AROME ${rows.ensemble.run}`, ENSEMBLE.color)] : []),
        ...rows.models.filter(model => !chosen().cloud || !ownVersion(model)).map(model => toggle(model.key, model.rows[0].passage ? `${model.label} ${runText(model.rows[0].passage)}` : model.label, model.color)));
    if (rows.models.every(ownVersion)) seriesEl.append(el("span", "AROME et ARPEGE ne sont pas disponibles pour cette prévision.", "note"));
}

// Tout ce qui dépend de la variable choisie dans le menu : graphiques et tableau
let currentRows = null;
// Variable choisie dans le menu
const chosen = () => VARIABLES.find(variable => variable.key === variableEl.value) || VARIABLES[0];
// Tous les réseaux sur la fenêtre du graphique AROME-PI : un graphique par modèle, sur deux lignes (PE-AROME a ses propres graphiques)
function runStrip(variable, { runs, start, end, observed, obs5 }) {
    // Ce réseau a-t-il des valeurs dans la période affichée ?
    const has = run => run.points.some(p => p.t >= start && p.t <= end && Number.isFinite(p[variable.key]));
    const small = window.innerWidth < 700;
    const panels = DAY_MODELS.slice(1).filter(({ key }) => key !== "pe").map(model => ({ model, list: runs[model.key].filter(has) })).filter(({ list }) => list.length);
    if (!panels.length) return null;
    // Ce point est-il dans la période affichée ?
    const inside = p => p.t >= start && p.t <= end;
    const range = [...panels.flatMap(({ list }) => list.flatMap(run => run.points)), ...obs5].filter(inside).map(p => p[variable.key]).filter(Number.isFinite); // même échelle partout
    const strip = el("div", undefined, "strip"), name = variable.label.replace(" (maximum horaire)", "").replace(" horaire", "");
    panels.forEach(({ model, list }) => {
        const holder = el("div", undefined, "panel"), sources = list.map((run, i) => ({ ...run, color: runColor(i, list.length) }));
        let focus = null, opened = false;
        // Dessine les graphiques
        const draw = () => {
            const card = dayChart(variable, sources, { start, end, observed, obs5, focus, range: [Math.min(...range), Math.max(...range)], small, title: `${model.label} (${list.length})` });
            const legend = el("div", undefined, "legend runs");
            sources.forEach(({ label, color }) => {
                const node = el("button"), item = el("span", label, "legend-item");
                node.type = "button";
                node.setAttribute("aria-pressed", String(!focus || focus === label));
                item.style.setProperty("--c", color);
                node.append(item);
                node.addEventListener("click", () => { focus = focus === label ? null : label; draw(); });
                legend.append(node);
            });
            if (variable.angle) card.querySelector(".note")?.remove(); // expliqué une seule fois, sous la grille
            if (!variable.angle && !variable.bars && !variable.cloud) { // sinon, chaque ligne porte déjà le nom de son réseau
                if (isNowcast(model.key)) { // un réseau par heure : la liste est longue, on la déplie
                    const more = el("details"), title = el("summary", "Réseaux");
                    more.open = opened;
                    more.addEventListener("toggle", () => { opened = more.open; });
                    more.append(title, legend);
                    card.append(more);
                } else card.append(legend);
            }
            card.querySelector("h3").style.color = model.color;
            holder.replaceChildren(card);
        };
        draw();
        strip.append(holder);
    });
    const box = el("div", undefined, "strip-box");
    box.append(el("h3", `${name} : tous les réseaux, modèle par modèle`), strip,
        el("p", `${variable.angle ? "La flèche montre où va le vent : → vent d'ouest. " : ""}Entre parenthèses : le nombre de réseaux. Une couleur par réseau, du violet (le plus ancien) au rouge (le plus récent)${variable.cloud ? "" : " ; blanc : observations"}. ${variable.angle || variable.bars || variable.cloud ? "" : "Touche un réseau pour le mettre en avant. "}J-1 : parti la veille ; Z : heure UTC.`, "note"));
    return box;
}

// Nébulosité prévue par AROME et ARPEGE : selon l'altitude avec le total dessous, à défaut par étage (pas d'observation : la station n'en mesure pas)
const CLOUD_LEVELS = [["CloudHigh", "hauts"], ["CloudMid", "moyens"], ["CloudLow", "bas"], ["CloudCover", "Total"]];
// Graphiques de nuages : par altitude (à défaut par étage), puis nuages bas d'AROME-PI
function cloudCharts(variable, rows) {
    const start = localTime(rows[0].heure), end = start + 24 * HOUR;
    const models = rows.models.filter(model => !hiddenModels.has(model.key) && model.rows.some(row => Number.isFinite(row.CloudCover)));
    if (!models.length) return [el("p", "La couverture nuageuse n'est pas disponible pour cette prévision.", "note")];
    const options = { start, end, observed: [], obs5: [] }, points = (model, key) => model.rows.map(row => { const from = localTime(row.heure); return { t: from + HOUR / 2, from, to: from + HOUR, CloudCover: row[key] }; });
    // l'altitude demande le passage complet : chargé une fois, à la première demande
    if (!rows.profiles) {
        rows.profiles = {};
        Promise.all(models.map(async model => { rows.profiles[model.key] = await loadProfile(model, rows); })).then(() => { if (currentRows === rows && chosen().cloud) drawVariable(); });
    }
    const levels = models.map(model => {
        if (rows.profiles[model.key]) return profileChart(model, rows, rows.profiles[model.key]);
        const card = dayChart(variable, CLOUD_LEVELS.map(([key, label]) => ({ label, color: "#e6e6e6", points: points(model, key) })), { ...options, title: `${model.label} : nuages par étage` });
        card.querySelector("h3").style.color = model.color;
        return card;
    });
    if (models.some(model => rows.profiles[model.key])) levels[levels.length - 1].append(el("p", "Altitude au-dessus de la mer, à 10 niveaux seulement : un brouillard ou un plafond bas peut passer inaperçu. Ces valeurs semblent déduites de l'humidité à chaque niveau ; elles ne correspondent pas toujours au total.", "note"));
    const low = lowCloudChart(rows);
    return [...levels, ...(low ? [low] : [])];
}

// Nuages selon l'altitude : passage complet archivé (scripts/archive_modeles.py), compressé
const PRESSURES = [1000, 925, 850, 700, 600, 500, 400, 300, 250, 200];
// Lit le réseau complet archivé (fichier compressé) : nébulosité et altitude de chaque niveau de pression
async function loadProfile(model, rows) {
    try {
        const run = model.rows[0].passage, response = await fetch(`${MODELS_ROOT}/passages/${model.key}/${run.slice(0, 4)}/${run.slice(5, 7)}/${run.slice(0, 10)}_${run.slice(11, 13)}Z.csv.gz`);
        if (!response.ok) return null;
        const table = parseCsv(await new Response(response.body.pipeThrough(new DecompressionStream("gzip"))).text());
        const at = new Map(table.map(row => [Date.parse(`${row.time.replace(" ", "T")}:00Z`), row]));
        const pairs = rows.slice(0, 24).map(row => { const t = localTime(row.heure); return [at.get(t), at.get(t + HOUR)]; });
        const levels = PRESSURES.map(level => {
            // Moyenne sur l'heure : entre la valeur de début et celle de fin
            const mean = name => pairs.map(([a, b]) => a && b && Number.isFinite(a[name]) && Number.isFinite(b[name]) ? (a[name] + b[name]) / 2 : null);
            const heights = mean(`geopotential_height_${level}hPa`).filter(Number.isFinite);
            return { cover: mean(`cloud_cover_${level}hPa`), height: heights.reduce((sum, z) => sum + z, 0) / heights.length / 1000 };
        }).filter(({ cover, height }) => Number.isFinite(height) && cover.some(Number.isFinite));
        return levels.length > 3 ? levels : null;
    } catch { return null; }
}

// Une case par heure et par niveau ; dessous, la couverture totale
function profileChart(model, rows, levels) {
    const width = 420, top = 8, deep = 190, left = 46, right = 12, strip = 16, height = top + deep + 8 + strip + 28, ceiling = 12;
    const svg = svgEl("svg", { viewBox: `0 0 ${width} ${height}`, role: "img", "aria-label": `${model.label} : nuages selon l'altitude` });
    const slot = (width - left - right) / 24, py = z => top + (1 - Math.min(ceiling, Math.max(0, z)) / ceiling) * deep;
    // Une case colorée du graphique, avec son info-bulle
    const cell = (i, y, h, value, label) => {
        if (!Number.isFinite(value)) return;
        const node = svgEl("rect", { x: left + i * slot, y, width: slot + 0.3, height: h, fill: cloudColor(value) });
        node.append(svgEl("title", {}, `${Number(rows[i].heure.slice(11, 13))} h, ${label} : ${oktaText(value)}`));
        svg.append(node);
    };
    levels.forEach(({ cover, height: z }, k) => {
        const low = k ? (levels[k - 1].height + z) / 2 : 0, high = k < levels.length - 1 ? (levels[k + 1].height + z) / 2 : ceiling;
        cover.forEach((value, i) => cell(i, py(high), py(low) - py(high) + 0.3, value, `vers ${z.toFixed(1).replace(".", ",")} km`));
    });
    const text = (x, y, value, anchor = "end") => svg.append(svgEl("text", { x, y, "text-anchor": anchor, "font-size": 11, fill: "#b7c0ca" }, value));
    [0, 3, 6, 9, 12].forEach(z => text(left - 6, py(z) + 4, `${z} km`));
    const y = top + deep + 8;
    model.rows.slice(0, 24).forEach((row, i) => cell(i, y, strip, row.CloudCover, "total"));
    text(left - 6, y + 12, "Total");
    for (let i = 0; i <= 24; i += 3) text(left + i * slot, height - 8, `${Number(rows[i % rows.length].heure.slice(11, 13))} h`, i === 24 ? "end" : "middle");
    const at = (Date.now() - localTime(rows[0].heure)) / HOUR;
    if (at > 0 && at < 24) svg.append(svgEl("line", { x1: left + at * slot, x2: left + at * slot, y1: top, y2: y + strip, stroke: "#ff5252", "stroke-width": 1.5, "stroke-dasharray": "3 3" }));
    const card = el("article", undefined, "chart"), legend = el("div", undefined, "legend"), heading = el("h3", `${model.label} : nuages selon l'altitude (octas)`);
    heading.style.color = model.color;
    CLOUD_SCALE.forEach(([, color, label]) => { const item = el("span", label, "legend-item"); item.style.setProperty("--c", color); legend.append(item); });
    card.append(heading, svg, legend);
    return card;
}

// AROME-PI ne prévoit que les nuages bas : ses réseaux, avec AROME et ARPEGE pour comparer
function lowCloudChart(rows) {
    if (!rows.runs || !rows.nowcast) return null;
    const { runs, start, end } = rows.runs, low = { key: "CloudLow", label: "Nuages bas", unit: "octas", digits: 0, cloud: true };
    const pi = runs.pi.filter(run => run.points.some(p => p.t > start && p.t <= end && Number.isFinite(p.CloudLow)));
    if (!pi.length) return null;
    const others = rows.nowcast.models.filter(model => model.key !== "v11" && !hiddenModels.has(model.key)).map(model => ({ ...model, points: model.points.map(p => ({ ...p, to: p.from + HOUR })) }));
    const card = dayChart(low, [...others, ...pi.map(run => ({ ...run, color: PI.color }))], { start, end, observed: [], obs5: [], title: "AROME-PI : nuages bas" });
    card.querySelector("h3").style.color = PI.color;
    card.append(el("p", "Une ligne rose par réseau, toutes les 15 min. AROME-PI ne fournit que les nuages bas : ni le total, ni l'altitude. AROME et ARPEGE : leurs nuages bas, dernier réseau disponible à chaque heure.", "note"));
    return card;
}

// Redessine tout pour la variable choisie : graphiques, légende et tableau
function drawVariable() {
    const rows = currentRows;
    if (!rows) return;
    const variable = chosen();
    // Dessine les graphiques
    const draw = () => {
        const shown = variable.bars ? RAIN_TOTAL : variable; // pluie : les scénarios sont ceux du cumul
        const sources = scenarioSources(shown, rows), nowcast = rows.nowcast && variable.bars ? [...ownNowcastCards(variable, rows), nowcastChart(variable, rows, rows.nowcast, PI, rows.nowcast.runs)] : []; // autres variables : les réseaux sont dans la grille
        const strip = rows.runs && runStrip(variable, rows.runs);
        chartsEl.replaceChildren(...[...nowcast, variable.bars && rows.nowcast && nowcastTotals(rows.nowcast), strip].filter(Boolean), ...(variable.cloud ? cloudCharts(variable, rows) : !hasVariable(rows, variable) ? [el("p", "Cette prévision ne contient pas cette variable.", "note")]
            : variable.angle ? [directionChart(rows)]
                : [chart(variable, rows), ...(variable.bars ? [...chanceChart(rows), rainTotalChart(rows)] : []),
                    ...memberCards(memberItems(shown, rows, sources, variable.bars ? rainScenarioCharts(rows) : [])),
                    ...(sources.length ? [boxChart(shown, rows, sources)] : [])]));
    };
    showSeries(rows, draw);
    draw();
    // Valeur mise en forme pour le tableau
    const format = value => !Number.isFinite(value) ? "—" : variable.angle ? `${Math.round(value)}° ${compass(value)}` : value.toFixed(variable.digits).replace(".", ",").replace("-", "−");
    if (variable.cloud) {
        const sky = rows.models.filter(model => !ownVersion(model));
        tableEl.replaceChildren(dataTable(["Heure", ...sky.map(model => model.label)],
            rows.map((row, i) => [`${row.heure.slice(8, 10)}/${row.heure.slice(5, 7)} ${Number(row.heure.slice(11, 13))} h`, ...sky.map(model => Number.isFinite(model.rows[i].CloudCover) ? String(okta(model.rows[i].CloudCover)) : "—")])));
        return;
    }
    tableEl.replaceChildren(dataTable(["Heure", "V1.1.1", ...rows.models.map(model => model.label), "Observé"],
        rows.map((row, i) => [`${row.heure.slice(8, 10)}/${row.heure.slice(5, 7)} ${Number(row.heure.slice(11, 13))} h`, format(row[variable.key]),
            ...rows.models.map(model => format(model.rows[i][variable.key])), format(row.obs ? row.obs[variable.key] : null)])));
}

let latestRequest = 0;
let issueIndex; // liste de nos prévisions
// Affiche une prévision : elle, puis ses modèles, scénarios et observations
async function showForecast(path) {
    const request = ++latestRequest;
    const text = await once(`${FORECAST_ROOT}/${path}`);
    if (text === null) throw new Error(`Prévision introuvable (${path}).`);
    const rows = parseCsv(text);
    showSummary(rows);
    const [models, margins, members, ensemble, nowcast] = await Promise.all([loadModels(path, rows), loadMargins(path, rows), loadDoubleMembers(path, rows), loadEnsemble(rows), loadNowcast(rows), attachObservations(rows)]);
    if (request !== latestRequest) return; // une autre prévision a été choisie entre-temps
    rows.models = models;
    rows.margins = margins;
    rows.members = members;
    rows.ensemble = ensemble;
    rows.nowcast = nowcast;
    addRainTotals(rows);
    currentRows = rows;
    drawVariable();
    addRuns(rows, request, nowcast).catch(() => {}); // sans attendre : la page est déjà utilisable
}

// Tous les réseaux de la même fenêtre : beaucoup de petits fichiers, chargés quand on approche du bas des graphiques
async function addRuns(rows, request, nowcast) {
    await reachBottom();
    if (request !== latestRequest) return;
    const issue = localTime(rows[0].heure), start = nowcast ? nowcast.start : issue, end = start + 24 * HOUR;
    const [{ runs }, observed] = await Promise.all([loadRuns(start, end, await issueIndex), loadHours(start, end)]);
    if (request !== latestRequest) return;
    rows.runs = { runs, start, end, observed, obs5: nowcast ? nowcast.obs5 : rows.obs5 };
    drawVariable();
}

// Une journée : tous les réseaux de chaque modèle qui la couvrent, face aux observations
const HOUR = 3600000;
const DAY_MODELS = [
    { key: "tous", label: "Comparer", color: "#8ecbff" },
    { key: "v11", label: "V1.1.1", color: FORECAST_COLOR },
    ...NWP.map(({ key, label, color }) => ({ key, label, color })),
    { key: "pe", label: "PE-AROME", color: ENSEMBLE.color },
    ...OWN_PIS.map(({ key, label, color }) => ({ key, label, color })),
    { key: PI.key, label: PI.label, color: PI.color }
];
// Date « AAAA-MM-JJ HH:MM » -> instant en millisecondes
const localTime = text => PARIS.time(text);
// Moyenne de directions : entre 350° et 10°, elle vaut 0° et non 180°
const circularMean = angles => {
    const u = angles.reduce((sum, a) => sum + Math.sin(a * Math.PI / 180), 0), v = angles.reduce((sum, a) => sum + Math.cos(a * Math.PI / 180), 0);
    return (Math.atan2(u, v) * 180 / Math.PI + 360) % 360;
};

// Attend que le lecteur approche du bas des graphiques ; ensuite, plus d'attente pour les prévisions suivantes
let nearBottom;
const reachBottom = () => nearBottom ||= new Promise(resolve => {
    if (typeof IntersectionObserver === "undefined") { resolve(); return; }
    const watcher = new IntersectionObserver(entries => { if (entries.some(entry => entry.isIntersecting)) { watcher.disconnect(); resolve(); } }, { rootMargin: "900px" });
    watcher.observe(tableEl.closest("details"));
});

// { clé du modèle: [réseaux] } ; un point = { t, from, to, valeurs } avec [from, to] la période de la pluie
async function loadRuns(start, end, index) {
    // Contenu d'un fichier, ou null s'il n'existe pas
    const text = once;
    // En cas d'échec, renvoie null au lieu d'arrêter toute la page
    const safe = promise => promise.catch(() => null);
    // Ce réseau couvre-t-il une partie de la période ?
    const touches = run => run.points.some(p => p.t >= start && p.t <= end);
    // Heure UTC d'un réseau : « 09Z »
    const zulu = t => `${new Date(t).toISOString().slice(11, 13)}Z`;
    const midnight = PARIS.time(PARIS.day(end - 1)); // dernier jour de la fenêtre
    // « J-1 » ou « J-2 » devant un réseau parti la veille ou l'avant-veille
    const before = t => t < midnight - 24 * HOUR ? "J-2 " : t < midnight ? "J-1 " : "";
    // Ajoute à une ligne horaire ses instants de début, de milieu et de fin
    const hourly = row => { const from = localTime(row.heure); return { ...row, t: from + HOUR / 2, from, to: from + HOUR }; };
    const issues = index.map(path => ({ path, t: localTime(`${path.slice(8, 18)} ${path.slice(19, 21)}:00`) })).filter(({ t }) => t > start - 24 * HOUR && t < end).sort((a, b) => a.t - b.t);
    const first = (issues.find(({ t }) => t >= start) || {}).t; // émission de 0 h, ou la première de la journée
    const found = { v11: [], arome: [], arpege: [], pe: [], pi: [], ...Object.fromEntries(OWN_PIS.map(({ key }) => [key, []])) };
    const compared = {};
    // Réseaux d'une prévision immédiate, puis leur mise bout à bout : à chaque instant, le réseau le plus récent
    const addNowcast = (key, list) => {
        found[key] = list.map(({ t, label, points }) => ({ t, label, points: points.map((row, k) => ({ ...row, t: t + k * PI.step, from: t + (k - 1) * PI.step, to: t + k * PI.step })).slice(1) }));
        const joined = new Map();
        found[key].forEach(run => run.points.forEach(p => joined.set(p.t, p)));
        if (joined.size) compared[key] = { points: [...joined.values()].sort((a, b) => a.t - b.t) };
    };
    await Promise.all([
        (async () => {
            const files = await Promise.all(issues.map(({ path }) => safe(text(`${FORECAST_ROOT}/${path}`))));
            issues.forEach(({ t }, i) => {
                if (!files[i]) return;
                const run = { t, label: `${before(t)}${PARIS.hour(t)} h`, points: parseCsv(files[i]).map(hourly) };
                found.v11.push(run);
                if (t === first) compared.v11 = run;
            });
        })(),
        ...NWP.map(async ({ key }) => {
            const files = await Promise.all(issues.map(({ path }) => safe(text(`${MODELS_ROOT}/${key}/${path}`))));
            const runs = new Map(); // un même réseau peut servir à deux émissions
            issues.forEach(({ t }, i) => {
                if (!files[i]) return;
                const rows = parseCsv(files[i]), leave = Date.parse(`${rows[0].passage.slice(0, 10)}T${rows[0].passage.slice(11, 13)}:00:00Z`);
                const run = runs.get(leave) || { t: leave, label: `${before(leave)}${zulu(leave)}`, points: [] }, last = run.points.length ? run.points[run.points.length - 1].t : 0;
                run.points.push(...rows.map(hourly).filter(p => p.t > last));
                runs.set(leave, run);
                if (t === first) compared[key] = { ...run, points: rows.map(hourly) };
            });
            found[key] = [...runs.values()].sort((a, b) => a.t - b.t);
        }),
        safe((async () => {
            const list = JSON.parse(await text(`${MODELS_ROOT}/pe-arome/index.json`) || "[]").map(([leave, path]) => ({ t: localTime(leave), path })).filter(({ t }) => t < end && t + 36 * HOUR > start);
            const files = await Promise.all(list.map(({ path }) => safe(text(`${MODELS_ROOT}/pe-arome/${path}`))));
            list.forEach(({ t }, i) => {
                if (!files[i]) return;
                const data = JSON.parse(files[i]);
                const run = { t, label: `${before(t)}${zulu(t)}`, points: data.heures.map((heure, k) => {
                    const at = localTime(heure), point = { t: at, from: at - 3 * HOUR, to: at };
                    VARIABLES.filter(({ key }) => data[key]).forEach(({ key, angle }) => { point[key] = angle ? circularMean(data[key][k]) : spread(data[key][k]).median; });
                    return point;
                }) };
                found.pe.push(run);
                if (first && t <= first - ENSEMBLE.delay * HOUR && t >= first - ENSEMBLE.oldest * HOUR) compared.pe = run;
            });
        })()),
        safe((async () => {
            const folders = [...new Set([start - 6 * HOUR, end].map(t => new Date(t).toISOString().slice(0, 7).replace("-", "/")))];
            const names = (await Promise.all(folders.map(async folder => JSON.parse(await safe(text(`${MODELS_ROOT}/arome-pi/${folder}/index.json`)) || "[]").map(name => ({ path: `${folder}/${name}.csv`, t: Date.parse(`${name.slice(0, 10)}T${name.slice(11, 13)}:00:00Z`) }))))).flat()
                .filter(({ t }) => t > start - 6 * HOUR && t < end).sort((a, b) => a.t - b.t);
            const files = await Promise.all(names.map(({ path }) => safe(text(`${MODELS_ROOT}/arome-pi/${path}`))));
            addNowcast("pi", names.map(({ t }, i) => files[i] && { t, label: `${before(t)}${zulu(t)}`, points: parseCsv(files[i]) }).filter(Boolean));
        })()),
        ...OWN_PIS.map(({ key, folder }) => safe((async () => addNowcast(key, (await loadOwnPi(folder, start - 6 * HOUR, end)).map(run => ({ ...run, label: `${before(run.t)}${PARIS.hour(run.t)} h` }))))()))
    ]);
    Object.keys(found).forEach(key => { found[key] = found[key].filter(touches); });
    found.tous = DAY_MODELS.filter(({ key }) => compared[key] && touches(compared[key])).map(({ key, label, color }) => ({ key, label, color, points: compared[key].points }));
    return { runs: found, start, end, first };
}

// Une couleur par réseau : du violet (le plus ancien) au rouge (le plus récent)
const runColor = (i, count) => {
    const hue = count > 1 ? 285 * (1 - i / (count - 1)) : 0;
    return `hsl(${Math.round(hue)}, 85%, ${(hue > 215 && hue < 275 ? 72 : 60) + (i % 2 ? 8 : 0)}%)`; // bleus éclaircis : illisibles sur fond sombre
};

// Observations horaires d'une période : [{ from, to, valeurs }]
async function loadHours(start, end) {
    const list = [];
    for (let from = start; from < end; from += HOUR) {
        const day = PARIS.day(from);
        const o = (await loadObservations(day))[`${day} ${String(PARIS.hour(from)).padStart(2, "0")}:00`];
        if (o) list.push({ ...o, from, to: from + HOUR });
    }
    return list;
}

// Un graphique : les réseaux d'un modèle, ou un réseau de chaque modèle. « focus » : réseau mis en avant.
function dayChart(variable, sources, { start, end, observed, obs5, title, focus, range, small = false }) {
    const card = el("article", undefined, "chart"), inside = p => p.t >= start && p.t <= end;
    const hours = observed.map(o => ({ from: o.from, to: o.to, value: o[variable.key] })).filter(p => Number.isFinite(p.value));
    // Étiquette de l'axe des heures
    const clock = at => `${PARIS.hour(start + at * HOUR) || (at === 24 && PARIS.hour(start) === 0 ? 24 : 0)} h`;
    const known = sources.map(source => ({ ...source, points: source.points.filter(p => inside(p) && Number.isFinite(p[variable.key])) })).filter(source => source.points.length);
    if (!known.length) { card.append(el("h3", title), el("p", "Pas de données pour cette variable.", "note")); return card; }
    if (variable.angle) {
        // Position d'une valeur sur l'axe des heures
        const slot = p => (p.t - start) / HOUR - 0.5;
        // Garde une valeur par heure, pour que les flèches ne se chevauchent pas
        const every = source => source.points.filter((p, i, all) => i === 0 || p.t - all[0].t >= 0 && (p.t - all[0].t) % HOUR === 0); // prévisions immédiates : une flèche par heure
        return arrowChart(title, [{ label: "Observé", color: "#ffffff", observed: true, angles: hours.map(p => ({ at: (p.from - start) / HOUR, angle: p.value, title: clock((p.from - start) / HOUR) })) },
            ...known.map(source => ({ label: source.label.replace("AROME-PI", "AR.-PI").replace("PE-AROME", "PE-AR."), color: source.color, angles: every(source).map(p => ({ at: slot(p), angle: p.WindAngle, title: `${PARIS.hour(p.t)} h`, opacity: focus && focus !== source.label ? 0.25 : 1 })) }))],
        24, (small ? [0, 6, 12, 18] : [0, 3, 6, 9, 12, 15, 18, 21]).map(hour => [hour, clock(hour)]), small);
    }
    const width = small ? 230 : 420, bars = variable.bars || variable.cloud, line = 14, margin = { top: small ? 8 : 14, right: small ? 6 : 12, bottom: 28, left: bars ? (small ? 50 : 66) : small ? 32 : 40 };
    const height = bars ? margin.top + (known.length + (variable.cloud ? 0 : 1)) * line + 4 + margin.bottom : small ? 210 : 290;
    // Position horizontale dans le dessin
    const px = t => margin.left + (t - start) / (end - start) * (width - margin.left - margin.right);
    const svg = svgEl("svg", { viewBox: `0 0 ${width} ${height}`, role: "img", "aria-label": title });
    // Quadrillage, étiquettes de l'axe et trait de l'heure actuelle
    const grid = () => { for (let hour = 0; hour <= 24; hour += small ? 6 : 3) {
        const x = px(start + hour * HOUR);
        svg.append(svgEl("line", { x1: x, x2: x, y1: margin.top, y2: height - margin.bottom, stroke: "#3b4652", "stroke-width": 0.5 }), svgEl("text", { x, y: height - 8, "text-anchor": hour === 24 ? "end" : "middle", "font-size": 11, fill: "#b7c0ca" }, clock(hour)));
    }
        if (Date.now() > start && Date.now() < end) svg.append(svgEl("line", { x1: px(Date.now()), x2: px(Date.now()), y1: margin.top, y2: height - margin.bottom, stroke: "#8ecbff", "stroke-dasharray": "3 3" }));
    };
    if (bars) {
        const scale = [[0.05, "#4a4f8f", "0,1"], [0.3, "#4da3ff", "0,3"], [1, "#40e0b0", "1"], [2, "#ffd54f", "2"], [5, "#ff5252", "5 mm/h et plus"]];
        // Couleur d'une intensité de pluie ; aucune sous le premier palier
        const shade = value => scale.filter(([low]) => value >= low).pop()?.[1];
        // Une ligne du graphique de pluie : une case colorée par valeur
        const row = (y, label, color, cells, faded) => {
            const group = svgEl("g", { opacity: faded ? 0.3 : 1 });
            group.append(svgEl("text", { x: 4, y: y + line - 3, "font-size": 10.5, fill: color }, label));
            cells.forEach(({ from, to, value }) => {
                const left = px(Math.max(from, start)), wide = px(Math.min(to, end)) - left, rate = value / ((to - from) / HOUR);
                if (wide <= 0) return;
                const cell = svgEl("rect", { x: left, width: wide, y: y + 1, height: line - 2, fill: variable.cloud ? cloudColor(value) : shade(rate) || "#3a434d" });
                cell.append(svgEl("title", {}, variable.cloud ? `${label}, ${PARIS.hour(from)} h : ${oktaText(value)}` : `${label}, avant ${PARIS.hour(to)} h ${PARIS.minute(to)} : ${value.toFixed(1).replace(".", ",")} mm`));
                group.append(cell);
            });
            svg.append(group);
        };
        if (!variable.cloud) row(margin.top, "Observé", "#fff", hours);
        known.forEach((source, i) => row(margin.top + 4 + (i + (variable.cloud ? 0 : 1)) * line, source.label, source.color, source.points.map(p => ({ from: p.from, to: p.to, value: p[variable.key] })), focus && focus !== source.label));
        grid();
        const legend = el("div", undefined, "legend");
        (variable.cloud ? CLOUD_SCALE : scale).forEach(([, color, label]) => { const item = el("span", label, "legend-item"); item.style.setProperty("--c", color); legend.append(item); });
        card.append(el("h3", variable.cloud ? `${title} (octas)` : `${title} (mm/h)`), svg, legend);
        return card;
    }
    const seen = obs5.filter(o => inside(o) && Number.isFinite(o[variable.key]));
    const values = range || [...known.flatMap(source => source.points.map(p => p[variable.key])), ...seen.map(o => o[variable.key])];
    const { lo, hi, ticks } = niceScale(Math.min(...values), Math.max(...values), variable), py = v => margin.top + (1 - (v - lo) / (hi - lo)) * (height - margin.top - margin.bottom);
    ticks.forEach(({ value: v, text }) => svg.append(svgEl("line", { x1: margin.left, x2: width - margin.right, y1: py(v), y2: py(v), stroke: "#3b4652", "stroke-width": 0.5 }),
        svgEl("text", { x: margin.left - 6, y: py(v) + 4, "text-anchor": "end", "font-size": 11, fill: "#b7c0ca" }, text)));
    grid();
    // Trace une courbe
    const draw = (points, attrs, label) => {
        const node = svgEl("polyline", { points: points.map(p => `${px(p.t)},${py(p[variable.key])}`).join(" "), fill: "none", "stroke-linejoin": "round", ...attrs });
        if (label) node.append(svgEl("title", {}, label));
        svg.append(node);
    };
    known.filter(source => source.label !== focus).forEach(source => draw(source.points, { stroke: source.color, "stroke-width": 1.7, opacity: focus ? 0.2 : source.opacity ?? 1 }, source.label));
    if (seen.length) { draw(seen, { stroke: "#252b33", "stroke-width": 4 }); draw(seen, { stroke: "#fff", "stroke-width": 1.8 }, "Observations"); }
    known.filter(source => source.label === focus).forEach(source => { draw(source.points, { stroke: "#252b33", "stroke-width": 5.5 }); draw(source.points, { stroke: source.color, "stroke-width": 3 }, source.label); });
    card.append(el("h3", `${title} (${variable.unit})`), svg);
    return card;
}

// Redessine la section « Journée par journée » ; remplie par showDay une fois les données chargées
let drawDay = () => {};
let dayModel = "tous", dayRequest = 0;
// Section « Journée par journée » : charge et dessine la date choisie
async function showDay(day, index) {
    const request = ++dayRequest;
    dayChartsEl.replaceChildren(el("p", "Chargement…", "note"));
    const from = PARIS.time(day), to = from + 24 * HOUR;
    const [{ runs, start, end, first }, observed] = await Promise.all([loadRuns(from, to, index), loadHours(from, to)]);
    if (request !== dayRequest) return; // une autre journée a été choisie entre-temps
    let focus = null;
    // Bouton avec sa pastille de couleur
    const button = (label, pressed, color, action) => {
        const node = el("button"), item = el("span", label, "legend-item");
        node.type = "button";
        node.setAttribute("aria-pressed", String(pressed));
        item.style.setProperty("--c", color);
        node.append(item);
        node.addEventListener("click", () => { action(); drawDay(); });
        return node;
    };
    drawDay = () => {
        const variable = chosen(), model = DAY_MODELS.find(({ key }) => key === dayModel), all = dayModel === "tous";
        // Ce réseau a-t-il des valeurs dans la période affichée ?
        const has = run => run.points.some(p => p.t >= start && p.t <= end && Number.isFinite(p[variable.key]));
        const list = runs[dayModel].filter(has);
        const sources = all ? list : list.map((run, i) => ({ ...run, color: runColor(i, list.length) }));
        if (focus && !sources.some(({ label }) => label === focus)) focus = null;
        dayModelsEl.replaceChildren(...DAY_MODELS.map(({ key, label, color }) => button(key === "tous" ? label : `${label} (${runs[key].filter(has).length})`, key === dayModel, color, () => { dayModel = key; focus = null; })));
        const name = variable.label.replace(" (maximum horaire)", "").replace(" horaire", "");
        dayChartsEl.replaceChildren(dayChart(variable, sources, { start, end, observed, obs5: fiveCache[day] || [], focus, title: all ? `${name} : un réseau par modèle` : `${name} : ${sources.length} réseaux ${model.label}` }));
        dayLegendEl.replaceChildren(...sources.map(({ label, color }) => button(label, focus ? focus === label : true, color, () => { focus = focus === label ? null : label; })));
        const notes = [];
        if (all) {
            if (first) notes.push(`V1.1.1, AROME, ARPEGE et PE-AROME (médiane) : ce qui était disponible à l'émission de ${PARIS.hour(first)} h.`);
            if (sources.some(({ key }) => isNowcast(key))) notes.push("Mes PI et AROME-PI : à chaque instant, le réseau le plus récent ; elles sont donc avantagées.");
            // erreur sur les heures communes, pour les prévisions horaires seulement
            const hourly = sources.filter(({ key }) => ["v11", "arome", "arpege"].includes(key));
            if (!variable.angle && !variable.bars && !variable.cloud && hourly.length > 1) {
                const maps = hourly.map(source => new Map(source.points.map(p => [p.from, p[variable.key]])));
                const common = observed.map(o => [o.from, o[variable.key]]).filter(([t, value]) => Number.isFinite(value) && maps.every(map => Number.isFinite(map.get(t))));
                if (common.length) notes.push(`Erreur moyenne sur ${common.length} h : ${hourly.map(({ label }, i) => `${label} ${(common.reduce((sum, [t, value]) => sum + Math.abs(maps[i].get(t) - value), 0) / common.length).toFixed(1).replace(".", ",")}`).join(" · ")} ${variable.unit}.`);
            }
        } else if (sources.length > 1) notes.push("Une couleur par réseau, du violet (le plus ancien) au rouge (le plus récent).");
        if (sources.length > 1) notes.push("Touche un nom pour le mettre en avant.");
        dayNoteEl.textContent = notes.join(" ");
    };
    drawDay();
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
    run: { label: "Réseau", text: value => `${Number(value)} h` }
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
    // Remplit les menus année, mois, jour et réseau selon les dates disponibles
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
    // Valeurs choisies dans les menus
    const current = () => selects.map(select => select.value);
    selects.forEach(select => select.addEventListener("change", () => { fill(current()); onChange(current()); }));
    fill(keys[0]);
    return { current };
}

// Point de départ : remplit les menus et affiche la dernière prévision
async function init() {
    variableEl.append(...VARIABLES.map(variable => new Option(variable.label.replace(" (maximum horaire)", ""), variable.key)));
    variableEl.addEventListener("change", () => { drawVariable(); drawDay(); });
    issueIndex = fetch(`${FORECAST_ROOT}/index.json`, { cache: "no-cache" }).then(response => response.json());
    const index = await issueIndex;
    if (!index.length) {
        hourlyStatus.textContent = "Aucune prévision archivée pour l'instant.";
        return;
    }
    const sorted = [...index].sort().reverse();
    const finished = await loadFinished();
    // Affiche une erreur dans la page
    const report = e => { hourlyStatus.textContent = e.message; };

    // Chemin d'un fichier -> [année, mois, jour, heure]
    const parts = path => path.split("/")[2].replace(".csv", "").split(/[-_]/);
    // [année, mois, jour, heure] -> chemin du fichier
    const pathOf = ([year, month, day, run]) => `${year}/${month}/${year}-${month}-${day}_${run}.csv`;
    // Une prévision est valable tant que ses 24 h ne sont pas écoulées
    const valid = ([year, month, day, run]) => Date.now() <= PARIS.time(`${year}-${month}-${day} ${run}:00`) + 24 * 3600000;
    const buttons = new Map();
    // Affiche la prévision choisie
    const show = async key => {
        const path = pathOf(key);
        const [year, month, day, run] = key;
        const name = `Prévision du ${day}/${month}/${year}, réseau de ${Number(run)} h`;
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
        const button = el("button", `${key[2]}/${key[1]} ${Number(key[3])} h`);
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
    // ?emission=AAAA-MM-JJ_HH ouvre une prévision précise (lien de la page Vigilances), sinon la dernière
    const asked = new URLSearchParams(location.search).get("emission"), wanted = asked && all.find(([year, month, day, run]) => `${year}-${month}-${day}_${run}` === asked);
    await show(wanted || all[0]);
    if (wanted) stateEl.scrollIntoView({ block: "center" });
    hourlyStatus.textContent = "";

    const days = [...new Set(sorted.map(path => path.split("/")[2].slice(0, 10)))];
    cascade(dayPicker, [LEVELS.year, LEVELS.month, LEVELS.day], days.map(day => day.split("-")),
        key => showDay(key.join("-"), index).catch(report));
    // ces prévisions ne sont téléchargées qu'à l'ouverture de la section
    dayBox.addEventListener("toggle", () => { if (dayBox.open && !dayChartsEl.childElementCount) showDay(days[0], index).catch(report); });
}

init().catch(error => { hourlyStatus.textContent = error.message; });
