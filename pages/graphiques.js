"use strict";

// Page Observations : charge les relevés (data/AAAA/MM/AAAA-MM-JJ.csv) de la période choisie,
// puis dessine les graphiques, les roses des vents, les comparaisons aux autres années et le tableau.
// Point de départ : render(), plus bas, appelée à l'ouverture et à chaque changement de période.

const DATA_ROOT = "../data";
const FIRST_DATA_YEAR = 2023;
const PERIODS = ["quotidien", "mensuel", "annuel", "personnalise"];
const MAX_RANGE_DAYS = 366;
const SERIES = [
    { title: "Température", unit: "°C", color: "#ffa63d", key: "Temperature", aggregate: "average", rangeColors: ["#3b82f6", "#f3f4f6", "#ef5350"] },
    {
        title: "Température, windchill et humidex", unit: "°C", color: "#ff7ac6", key: "Windchill", extraKeys: ["Humidex"], aggregate: "average", rangeColors: [],
        lines: [
            { key: "Temperature", label: "Température", color: "#ffa63d" },
            { key: "Windchill", label: "Windchill", color: "#5ab0ff" },
            { key: "Humidex", label: "Humidex", color: "#ef5350" }
        ],
        periodTitle: "Températures extrêmes, windchill min. et humidex max.",
        periodLines: [
            { key: "TemperatureMin", label: "Température min.", color: "#5ab0ff" },
            { key: "TemperatureMax", label: "Température max.", color: "#ef5350" },
            { key: "WindchillMin", label: "Windchill min.", color: "#b39ddb" },
            { key: "HumidexMax", label: "Humidex max.", color: "#ffa63d" }
        ]
    },
    { title: "Vent et rafales", label: "Vent moyen", unit: "km/h", color: "#8ecbff", key: "WindStrength", secondKey: "GustStrength", aggregate: "average", rangeColors: ["#ffffff", "#a9d8fa", "#1766b1"] },
    { title: "Humidité", unit: "%", color: "#c8f03c", key: "Humidity", aggregate: "average", rangeColors: ["#ffffff", "#b9e8c5", "#287a3e"] },
    { title: "Pression", unit: "hPa", color: "#d4b5ff", key: "Pressure", aggregate: "average", rangeColors: ["#ffffff", "#d9c6f4", "#7650a8"] }
];
const DIRECTIONS = ["N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE", "S", "SSO", "SO", "OSO", "O", "ONO", "NO", "NNO"];
const SVG_NS = "http://www.w3.org/2000/svg";
const form = document.getElementById("period-form");
const periodType = document.getElementById("period-type");
const periodValue = document.getElementById("period-value");
const periodLabel = document.getElementById("period-label");
const byMonth = document.getElementById("by-month");
const byHour = document.getElementById("by-hour");
let hourlyMode = false;
const rangeStart = document.getElementById("range-start");
const rangeEnd = document.getElementById("range-end");
const status = document.getElementById("status");
const charts = document.getElementById("charts");

// Nombre sur deux chiffres : 7 -> « 07 »
function pad(value) {
    return String(value).padStart(2, "0");
}

// Date, mois et année d'aujourd'hui, à Paris
function todayParts() {
    const date = PARIS.day(Date.now());
    return { date, month: date.slice(0, 7), year: date.slice(0, 4) };
}

// Période au chargement : celle de l'adresse de la page, sinon la journée en cours
function setDefaultPeriod() {
    const requested = new URLSearchParams(location.search).get("periode");
    periodType.value = PERIODS.includes(requested) ? requested : "quotidien";
    updatePeriodInput(false);
}

// Adapte le formulaire à la période choisie : jour, mois, année ou dates libres
function updatePeriodInput(resetValue) {
    const custom = periodType.value === "personnalise";
    document.getElementById("month-field").classList.toggle("hidden-field", !custom && periodType.value !== "annuel");
    document.getElementById("hour-field").classList.toggle("hidden-field", periodType.value !== "quotidien");
    if (resetValue) byMonth.checked = byHour.checked = false;
    else {
        const query = new URLSearchParams(location.search);
        if (query.get("mois") === "1") byMonth.checked = true;
        if (query.get("heures") === "1") byHour.checked = true;
    }
    periodValue.closest(".field").classList.toggle("hidden-field", custom);
    document.querySelectorAll(".range-field").forEach(field => field.classList.toggle("hidden-field", !custom));
    if (custom) {
        const query = new URLSearchParams(location.search);
        const today = todayParts().date;
        // La date est-elle bien écrite « AAAA-MM-JJ » ?
        const valid = value => /^\d{4}-\d{2}-\d{2}$/.test(value || "");
        rangeStart.min = rangeEnd.min = `${FIRST_DATA_YEAR}-01-01`;
        if (resetValue || !rangeEnd.value) {
            const end = valid(query.get("fin")) && !resetValue ? query.get("fin") : today;
            const start = valid(query.get("debut")) && !resetValue
                ? query.get("debut")
                : new Date(Date.parse(end) - 29 * 86400000).toISOString().slice(0, 10);
            rangeStart.value = start;
            rangeEnd.value = end;
        }
        return;
    }
    const unit = { quotidien: ["Jour", "jour"], mensuel: ["Mois", "mois"], annuel: ["Année", "année"] }[periodType.value];
    document.getElementById("period-prev").title = document.getElementById("period-prev").ariaLabel = `${unit[0]} précédent`;
    document.getElementById("period-next").title = document.getElementById("period-next").ariaLabel = `${unit[0]} suivant`;
    const previous = periodValue.value;
    const requested = new URLSearchParams(location.search).get("date") || "";
    const current = todayParts();
    if (periodType.value === "quotidien") {
        periodLabel.textContent = "Jour";
        periodValue.type = "date";
        periodValue.min = `${FIRST_DATA_YEAR}-01-01`;
        periodValue.removeAttribute("max");
        periodValue.value = resetValue ? current.date : /^\d{4}-\d{2}-\d{2}$/.test(requested) ? requested : previous || current.date;
    } else if (periodType.value === "mensuel") {
        periodLabel.textContent = "Mois";
        periodValue.type = "month";
        periodValue.min = `${FIRST_DATA_YEAR}-01`;
        periodValue.removeAttribute("max");
        periodValue.value = resetValue ? current.month : /^\d{4}-\d{2}$/.test(requested) ? requested : previous.slice(0, 7) || current.month;
    } else {
        periodLabel.textContent = "Année";
        periodValue.type = "number";
        periodValue.min = String(FIRST_DATA_YEAR);
        periodValue.max = "9999";
        periodValue.step = "1";
        periodValue.value = resetValue ? current.year : /^\d{4}$/.test(requested) ? requested : previous.slice(0, 4) || current.year;
    }
}

// Transforme un fichier CSV en liste d'objets, une ligne = un objet ; les nombres sont convertis
function parseCsv(text) {
    const lines = text.replace(/^\uFEFF/, "").trim().split(/\r?\n/).filter(Boolean);
    if (lines.length < 2) return [];
    const headers = lines[0].split(",").map(value => value.trim().replace(/^"|"$/g, ""));
    return lines.slice(1).map(line => {
        const values = line.split(",");
        const row = {};
        headers.forEach((header, index) => {
            const value = (values[index] || "").trim();
            const number = Number(value);
            row[header] = value !== "" && Number.isFinite(number) ? number : value;
        });
        return row;
    });
}

// Chemin du fichier d'un jour
function csvPath(date) {
    const year = date.slice(0, 4);
    const month = date.slice(5, 7);
    return `${DATA_ROOT}/${year}/${month}/${date}.csv`;
}

// Toutes les dates d'une période
function getDates(period, selected) {
    if (period === "quotidien") return [selected];
    let year;
    let firstMonth;
    let monthCount;
    if (period === "mensuel") {
        [year, firstMonth] = selected.split("-").map(Number);
        monthCount = 1;
    } else {
        year = Number(selected);
        firstMonth = 1;
        monthCount = 12;
    }

    const dates = [];
    for (let month = firstMonth; month < firstMonth + monthCount; month++) {
        const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
        for (let day = 1; day <= daysInMonth; day++) {
            dates.push(`${year}-${pad(month)}-${pad(day)}`);
        }
    }
    return dates;
}

// Anciens fichiers (2024-10 à 2025) : colonnes en français, une seule direction (celle du vent,
// utilisée aussi pour les rafales)
const LEGACY_COLUMNS = {
    "Date": "heure", "Température": "Temperature", "Humidité": "Humidity", "Point de rosée": "Dew_point",
    "Windchill": "Windchill", "Direction": "WindAngle", "Vent": "WindStrength", "Rafales": "GustStrength",
    "Pression": "Pressure", "Pluie 5min": "Rain", "Pluie 1h": "Rain_1h", "Pluie 3h": "Rain_3h",
    "Pluie 6h": "Rain_6h", "Pluie 12h": "Rain_12h", "Pluie 24h": "Rain_24h"
};

// Traduit les colonnes des anciens fichiers, écrites en français
function normalizeRows(rows) {
    if (!rows.length || !("Date" in rows[0])) return rows;
    return rows.map(row => {
        const normalized = {};
        for (const [legacy, name] of Object.entries(LEGACY_COLUMNS)) normalized[name] = row[legacy];
        normalized.GustAngle = normalized.WindAngle;
        return normalized;
    });
}

// Relevés d'un jour ; null si le fichier n'existe pas
async function loadDay(date) {
    const response = await fetch(csvPath(date));
    if (response.status === 404) return null;
    if (!response.ok) throw new Error(`Impossible de charger ${date} (HTTP ${response.status}).`);
    return addHumidex(normalizeRows(parseCsv(await response.text())));
}

// Humidex (Environnement Canada) calculé à partir de la température et du point de rosée
function addHumidex(rows) {
    for (const row of rows) {
        const dew = row.Dew_point;
        const vapour = Number.isFinite(dew) ? 6.11 * Math.exp(5417.753 * (1 / 273.16 - 1 / (273.15 + dew))) : null;
        row.Humidex = vapour !== null && Number.isFinite(row.Temperature) ? row.Temperature + 0.5555 * (vapour - 10) : null;
    }
    return rows;
}

// Charge tous les jours d'une période, 12 à la fois
async function loadPeriod(dates) {
    const results = new Array(dates.length);
    let nextIndex = 0;
    // Prend le prochain jour à charger, jusqu'au dernier
    async function worker() {
        while (nextIndex < dates.length) {
            const index = nextIndex++;
            results[index] = await loadDay(dates[index]);
        }
    }
    await Promise.all(Array.from({ length: Math.min(12, dates.length) }, worker));
    return results;
}

// Valeurs numériques d'une colonne, sans les trous
function finiteValues(rows, key) {
    return rows.map(row => row[key]).filter(Number.isFinite);
}

// Part de chaque direction parmi les relevés
function directionShares(rows, key) {
    const counts = DIRECTIONS.map(direction => rows.filter(row => row[key] === direction).length);
    const total = counts.reduce((sum, count) => sum + count, 0);
    return total ? counts.map(count => count / total) : null;
}

// Rafale maximale dans chaque direction
function maxStrengthByDirection(rows, angleKey, strengthKey) {
    return DIRECTIONS.map(direction => {
        const strengths = rows.filter(row => row[angleKey] === direction).map(row => row[strengthKey]).filter(Number.isFinite);
        return strengths.length ? Math.max(...strengths) : null;
    });
}

// 50 teintes, du violet (0 km/h) au rouge (70 km/h)
const GUST_SCALE_MAX = 70;
const COLOR_STEPS = 50;
// Couleur d'une valeur, du violet (0) au rouge (maximum)
function paletteColor(value, scaleMax) {
    const step = Math.min(COLOR_STEPS - 1, Math.floor(Math.max(0, value) / scaleMax * COLOR_STEPS));
    return `hsl(${Math.round(270 * (1 - step / (COLOR_STEPS - 1)))}, 85%, 55%)`;
}
// Mensuel / annuel : même palette pour la part des rafales, de 0 à 60 %
const SHARE_SCALE_MAX = 0.6;

// Résume des relevés : moyenne, minimum et maximum de chaque variable, pluie totale, directions
function aggregateDay(rows) {
    const values = {};
    const rainSamples = finiteValues(rows, "Rain");
    values.Rain = rainSamples.length ? rainSamples.reduce((sum, value) => sum + value, 0) : null;
    for (const series of SERIES) {
        for (const key of [series.key, ...(series.extraKeys || [])]) {
            const samples = finiteValues(rows, key);
            if (samples.length) {
                values[key] = samples.reduce((sum, value) => sum + value, 0) / samples.length;
                values[`${key}Min`] = samples.reduce((min, value) => Math.min(min, value));
                values[`${key}Max`] = samples.reduce((max, value) => Math.max(max, value));
            } else {
                values[key] = null;
                values[`${key}Min`] = null;
                values[`${key}Max`] = null;
            }
        }
        if (series.secondKey) {
            const gusts = finiteValues(rows, series.secondKey);
            values[series.secondKey] = gusts.length ? gusts.reduce((max, value) => Math.max(max, value)) : null;
        }
    }
    values.GustShares = directionShares(rows, "GustAngle");
    values.GustMaxByDirection = maxStrengthByDirection(rows, "GustAngle", "GustStrength");

    return values;
}

// Points à tracer : un par relevé, par heure, par jour ou par mois selon la période
function buildPoints(period, dates, dailyRows) {
    if (period === "quotidien") {
        return (dailyRows[0] || []).map((row, index) => ({
            label: row.heure ? row.heure.slice(11, 16) : String(index),
            values: row
        }));
    }
    if (hourlyMode) {
        const hours = [];
        dailyRows.forEach((rows, dateIndex) => {
            const groups = new Map();
            for (const row of rows || []) {
                const hour = String(row.heure || "").slice(11, 13);
                if (!/^\d{2}$/.test(hour)) continue;
                if (!groups.has(hour)) groups.set(hour, []);
                groups.get(hour).push(row);
            }
            for (const [hour, hourRows] of [...groups].sort(([a], [b]) => a.localeCompare(b))) {
                const date = dates[dateIndex];
                hours.push({ label: dates.length === 1 ? `${hour} h` : `${date.slice(8, 10)}/${date.slice(5, 7)} ${hour}h`, values: aggregateDay(hourRows) });
            }
        });
        return hours;
    }
    if (period === "annuel") {
        const months = [...new Set(dates.map(date => date.slice(0, 7)))];
        const multiYear = dates[0].slice(0, 4) !== dates[dates.length - 1].slice(0, 4);
        return months.map(month => {
            const monthRows = dailyRows.flatMap((rows, dateIndex) => dates[dateIndex].slice(0, 7) === month && rows ? rows : []);
            const [year, number] = month.split("-").map(Number);
            const label = new Date(Date.UTC(year, number - 1, 1))
                .toLocaleDateString("fr-FR", { month: "short", ...(multiYear ? { year: "2-digit" } : {}), timeZone: "UTC" });
            return { label, values: monthRows.length ? aggregateDay(monthRows) : {} };
        });
    }
    const sameMonth = dates[0].slice(0, 7) === dates[dates.length - 1].slice(0, 7);
    return dates.map((date, index) => {
        const rows = dailyRows[index];
        return {
            label: sameMonth ? date.slice(8, 10) : `${date.slice(8, 10)}/${date.slice(5, 7)}`,
            values: rows && rows.length ? aggregateDay(rows) : {}
        };
    });
}

// Crée un élément avec ses attributs ou son texte
function element(name, attributes = {}, text = null) {
    const node = document.createElementNS(SVG_NS, name);
    for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
    if (text !== null) node.textContent = text;
    return node;
}

// Sur un petit écran, le dessin est moins large : une fois mis à l'échelle, les textes gardent une taille lisible
const NARROW_SCREEN = 600;
// L'écran est-il étroit (téléphone) ?
const isNarrow = () => typeof window !== "undefined" && window.innerWidth < NARROW_SCREEN;
const chartWidth = (wide = 560) => isNarrow() ? 360 : wide;
// Nombre écrit sur un axe, à la française
const axisNumber = value => (Math.round(value * 100) / 100).toLocaleString("fr-FR", { useGrouping: false });

// Étiquettes de l'axe horizontal : heures rondes pour un jour de relevés, sinon une étiquette régulière sans chevauchement
function axisLabels(points, period, plotWidth) {
    const room = Math.max(2, Math.min(8, Math.floor(plotWidth / (Math.max(0, ...points.map(point => point.label.length)) * 7 + 12))));
    if (period === "quotidien" && points.length > 1 && points.every(point => /^\d{2}:\d{2}$/.test(point.label))) {
        // Heure d'un point
        const hourOf = point => Number(point.label.slice(0, 2));
        const first = hourOf(points[0]);
        const last = hourOf(points[points.length - 1]);
        const step = [1, 2, 3, 6].find(value => (last - first) / value < room) || 6;
        const labels = [];
        for (let hour = Math.ceil(first / step) * step; hour <= last; hour += step) {
            const index = points.findIndex(point => hourOf(point) === hour);
            if (index >= 0) labels.push({ index, text: `${hour} h` });
        }
        if (labels.length > 1) return labels;
    }
    const every = Math.max(1, Math.ceil(points.length / room));
    return points.map((point, index) => ({ index, text: point.label })).filter(({ index }) => index % every === 0);
}

// Courbes à ajouter au graphique de température, avec des boutons
const EXTRA_LINES = {
    quotidien: [
        { group: "rosee", key: "Dew_point", label: "Point de rosée", color: "#62d6c6" },
        { group: "windchill", key: "Windchill", label: "Windchill", color: "#5ab0ff" },
        { group: "humidex", key: "Humidex", label: "Humidex", color: "#ef5350" }
    ],
    periode: [
        { group: "windchill", key: "WindchillMin", label: "Windchill min.", color: "#b39ddb" },
        { group: "humidex", key: "HumidexMax", label: "Humidex max.", color: "#ff7ac6" }
    ]
};
const shownExtras = new Set(["rosee"]);

// Carte de température, avec les boutons point de rosée, windchill et humidex
function temperatureCard(points, period, dates) {
    const series = SERIES[0], daily = period === "quotidien", choices = EXTRA_LINES[daily ? "quotidien" : "periode"];
    const table = {
        headers: ["", "Température (°C)", ...(daily ? [] : ["Minimum (°C)", "Maximum (°C)"]), ...choices.map(line => `${line.label} (°C)`)],
        rows: points.map(point => [point.label, ...["Temperature", ...(daily ? [] : ["TemperatureMin", "TemperatureMax"]), ...choices.map(line => line.key)].map(key => formatCell(point.values[key]))])
    };
    const card = makeEnlargeable(markAlerts(createChart(series, points, period), SERIES_SENSORS.Temperature, dates, period), table);
    const buttons = document.createElement("div");
    buttons.className = "extras";
    choices.forEach(({ group, label }) => {
        const button = document.createElement("button");
        button.type = "button";
        button.textContent = label;
        button.setAttribute("aria-pressed", String(shownExtras.has(group)));
        button.addEventListener("click", event => {
            event.stopPropagation(); // ne pas agrandir le graphique
            if (!shownExtras.delete(group)) shownExtras.add(group);
            card.replaceWith(temperatureCard(points, period, dates));
        });
        button.addEventListener("keydown", event => event.stopPropagation());
        buttons.append(button);
    });
    card.querySelector("h2").after(buttons);
    return card;
}

// Vent d'une journée par tranches de 30 min : moyenne du vent, maximum des rafales
function halfHours(points) {
    const slots = new Map();
    points.forEach(point => {
        const match = /^(\d{2}):(\d{2})$/.exec(point.label);
        if (!match) return;
        const label = `${match[1]}:${match[2] < "30" ? "00" : "30"}`;
        if (!slots.has(label)) slots.set(label, []);
        slots.get(label).push(point.values);
    });
    return [...slots].map(([label, rows]) => {
        const wind = finiteValues(rows, "WindStrength"), gusts = finiteValues(rows, "GustStrength");
        return { label, values: { WindStrength: wind.length ? wind.reduce((a, b) => a + b, 0) / wind.length : null, GustStrength: gusts.length ? Math.max(...gusts) : null } };
    });
}

// Graphique d'une variable : courbes pour une journée, moyenne et amplitude pour un mois ou une année
function createChart(series, points, period) {
    const width = chartWidth();
    const height = 270;
    const margin = isNarrow() ? { top: 16, right: 14, bottom: 36, left: 42 } : { top: 16, right: 20, bottom: 42, left: 58 };
    const plotWidth = width - margin.left - margin.right;
    const plotHeight = height - margin.top - margin.bottom;
    const dailyTemperatureChart = series.key === "Temperature" && period === "quotidien";
    const seriesLines = period === "quotidien" ? series.lines : series.periodLines;
    const rangeChart = (period === "mensuel" || period === "annuel") && !seriesLines;
    const interval = period === "mensuel" ? (hourlyMode ? "horaire" : "quotidienne") : "mensuelle";
    const extras = series.key === "Temperature" ? EXTRA_LINES[period === "quotidien" ? "quotidien" : "periode"].filter(line => shownExtras.has(line.group)) : [];
    const lines = seriesLines || (dailyTemperatureChart
        ? [{ key: "Temperature", label: "Température", color: series.color }, ...extras]
        : [
            { key: series.key, label: series.label || series.title, color: series.color },
            ...(series.secondKey ? [{ key: series.secondKey, label: rangeChart ? "Rafale maximale" : "Rafales (max. sur 30 min)", color: "#ff7188" }] : []),
            ...extras
        ]);
    const allValues = points.flatMap(point => [
        ...lines.map(line => point.values[line.key]),
        ...(rangeChart ? [point.values[`${series.key}Min`], point.values[`${series.key}Max`]] : [])
    ].filter(Number.isFinite));
    const card = document.createElement("article");
    card.className = "chart-card";
    const heading = document.createElement("h2");
    heading.textContent = rangeChart
        ? `${series.title} — moyenne ${interval} et amplitude (${series.unit})`
        : `${seriesLines && period !== "quotidien" ? series.periodTitle : series.title} (${series.unit})`;
    card.append(heading);
    if (rangeChart) {
        const legend = document.createElement("div");
        legend.className = "legend";
        const range = document.createElement("span");
        const rangeSwatch = document.createElement("i");
        rangeSwatch.className = "legend-range";
        rangeSwatch.style.background = `linear-gradient(to top, ${series.rangeColors.join(", ")})`;
        range.append(rangeSwatch, document.createTextNode("Minimum → maximum"));
        const average = document.createElement("span");
        const averageSwatch = document.createElement("i");
        averageSwatch.style.backgroundColor = series.color;
        average.append(averageSwatch, document.createTextNode(`Moyenne ${interval}`));
        legend.append(range, average);
        if (series.secondKey) {
            const gust = document.createElement("span");
            const gustSwatch = document.createElement("i");
            gustSwatch.style.backgroundColor = "#ff7188";
            gust.append(gustSwatch, document.createTextNode("Rafale maximale"));
            legend.append(gust);
        }
        extras.forEach(line => {
            const item = document.createElement("span"), swatch = document.createElement("i");
            swatch.style.backgroundColor = line.color;
            item.append(swatch, document.createTextNode(line.label));
            legend.append(item);
        });
        card.append(legend);
    } else if (lines.length > 1) {
        const legend = document.createElement("div");
        legend.className = "legend";
        for (const line of lines) {
            const item = document.createElement("span");
            const swatch = document.createElement("i");
            swatch.style.backgroundColor = line.color;
            item.append(swatch, document.createTextNode(line.label));
            legend.append(item);
        }
        card.append(legend);
    }
    if (!allValues.length) {
        const empty = document.createElement("p");
        empty.className = "empty";
        empty.textContent = "Aucun relevé disponible pour cette période.";
        card.append(empty);
        return card;
    }

    let minimum = Math.min(...allValues);
    let maximum = Math.max(...allValues);
    if (minimum === maximum) {
        minimum -= 1;
        maximum += 1;
    }
    // Bornes arrondies : température au multiple de 5, vent de 0 à la dizaine au-dessus,
    // humidité de 0 à 100, pression à la dizaine en dessous/au-dessus
    const axisStep = { Temperature: 5, Windchill: 5, WindStrength: 10, Pressure: 10 }[series.key];
    const fixedAxis = Boolean(axisStep) || series.key === "Humidity";
    if (series.key === "Humidity") {
        // axe resserré sur les valeurs, avec des graduations rondes
        const step = minimum >= 40 ? 10 : 20;
        minimum = Math.min(80, Math.floor(minimum / step) * step);
        maximum = 100;
    } else if (axisStep) {
        minimum = series.key === "WindStrength" ? 0 : Math.floor(minimum / axisStep) * axisStep;
        maximum = Math.ceil(maximum / axisStep) * axisStep;
        if (minimum === maximum) maximum += axisStep;
    } else {
        const padding = (maximum - minimum) * 0.1;
        minimum -= padding;
        maximum += padding;
    }
    // Position verticale d'une valeur
    const y = value => margin.top + (maximum - value) / (maximum - minimum) * plotHeight;
    // Les barres sont centrées dans leur case, pour ne pas déborder sur l'axe
    const x = index => margin.left + (rangeChart ? (index + 0.5) * plotWidth / points.length
        : points.length <= 1 ? plotWidth / 2 : index / (points.length - 1) * plotWidth);
    const chartTitle = series.title;
    const svg = element("svg", { viewBox: `0 0 ${width} ${height}`, role: "img", "aria-label": `${chartTitle} en fonction du temps` });
    svg.plot = { left: margin.left, top: margin.top, width: plotWidth, height: plotHeight };

    if (rangeChart) {
        const defs = element("defs");
        const stepWidth = plotWidth / points.length;
        points.forEach((point, index) => {
            const low = point.values[`${series.key}Min`];
            const average = point.values[series.key];
            const high = point.values[`${series.key}Max`];
            if (![low, average, high].every(Number.isFinite)) return;
            const gradientId = `${series.key}-range-${index}`;
            const averageOffset = high === low ? 0.5 : (high - average) / (high - low);
            const gradient = element("linearGradient", {
                id: gradientId,
                x1: "0", y1: "0", x2: "0", y2: "1"
            });
            gradient.append(
                element("stop", { offset: "0%", "stop-color": series.rangeColors[2] }),
                element("stop", { offset: `${(averageOffset * 100).toFixed(2)}%`, "stop-color": series.rangeColors[1] }),
                element("stop", { offset: "100%", "stop-color": series.rangeColors[0] })
            );
            defs.append(gradient);
        });
        svg.append(defs);
        points.forEach((point, index) => {
            const low = point.values[`${series.key}Min`];
            const average = point.values[series.key];
            const high = point.values[`${series.key}Max`];
            if (![low, average, high].every(Number.isFinite)) return;
            const band = element("rect", {
                x: x(index) - stepWidth * 0.36,
                y: y(high),
                width: stepWidth * 0.72,
                height: Math.max(1, y(low) - y(high)),
                fill: `url(#${series.key}-range-${index})`,
                opacity: "0.8"
            });
            band.append(element("title", {}, `${point.label} — minimum : ${low.toFixed(1)} ${series.unit}; moyenne : ${average.toFixed(1)} ${series.unit}; maximum : ${high.toFixed(1)} ${series.unit}`));
            svg.append(band);
        });
    }

    const stepCount = axisStep ? Math.round((maximum - minimum) / axisStep) : Math.round((maximum - minimum) / (minimum >= 40 ? 10 : 20));
    const tickCount = !fixedAxis ? 4 : series.key === "Temperature" || series.key === "Windchill" || stepCount <= 8 ? stepCount : 4;
    for (let tick = 0; tick <= tickCount; tick++) {
        const value = maximum - (maximum - minimum) * tick / tickCount;
        const yPos = margin.top + plotHeight * tick / tickCount;
        svg.append(element("line", { x1: margin.left, y1: yPos, x2: width - margin.right, y2: yPos, class: "grid-line" }));
        svg.append(element("text", { x: margin.left - 8, y: yPos + 4, "text-anchor": "end", class: "axis-label" }, axisNumber(value)));
    }

    axisLabels(points, period, plotWidth).forEach(({ index, text }) => {
        svg.append(element("text", { x: x(index), y: height - 12, "text-anchor": "middle", class: "axis-label" }, text));
    });
    for (const lineSeries of lines) {
        for (let index = 1; index < points.length; index++) {
            const previous = points[index - 1];
            const current = points[index];
            const previousValue = previous.values[lineSeries.key];
            const currentValue = current.values[lineSeries.key];
            if (!Number.isFinite(previousValue) || !Number.isFinite(currentValue)) continue;
            const line = element("path", {
                d: `M ${x(index - 1)} ${y(previousValue)} L ${x(index)} ${y(currentValue)}`,
                class: "series-line",
                stroke: lineSeries.color
            });
            line.append(element("title", {}, `${lineSeries.label} — ${previous.label} : ${previousValue.toFixed(1)} ${series.unit}; ${current.label} : ${currentValue.toFixed(1)} ${series.unit}`));
            svg.append(line);
        }
    }
    card.append(svg);
    return card;
}

const THRESHOLDS = [
    { label: "Tn ≤ -10", test: day => day.tmin <= -10, color: "#7e57c2" },
    { label: "Tn ≤ -5", test: day => day.tmin <= -5, color: "#3f51b5" },
    { label: "Tn ≤ 0", test: day => day.tmin <= 0, color: "#42a5f5" },
    { label: "Tn ≥ 20", test: day => day.tmin >= 20, color: "#ffb300" },
    { label: "Tx ≤ 0", test: day => day.tmax <= 0, color: "#29b6f6" },
    { label: "Tx ≥ 25", test: day => day.tmax >= 25, color: "#ff9800" },
    { label: "Tx ≥ 30", test: day => day.tmax >= 30, color: "#f4511e" },
    { label: "Tx ≥ 35", test: day => day.tmax >= 35, color: "#d32f2f" },
    { label: "Tx ≥ 40", test: day => day.tmax >= 40, color: "#8d2a1f" },
    { label: "Pluie > 0", test: day => day.rain > 0, color: "#80deea" },
    { label: "Pluie ≥ 1", test: day => day.rain >= 1, color: "#26c6da" },
    { label: "Pluie ≥ 5", test: day => day.rain >= 5, color: "#00acc1" },
    { label: "Pluie ≥ 10", test: day => day.rain >= 10, color: "#1e88e5" },
    { label: "Pluie ≥ 25", test: day => day.rain >= 25, color: "#3949ab" },
    { label: "Pluie ≥ 50", test: day => day.rain >= 50, color: "#6a1b9a" }
];

// Compte, mois par mois, les jours qui remplissent chaque condition (Tn < 0 °C, pluie…)
function thresholdCounts(dates, dailyRows) {
    const months = [...new Set(dates.map(date => date.slice(0, 7)))];
    const perMonth = months.map(() => THRESHOLDS.map(() => 0));
    dailyRows.forEach((rows, index) => {
        if (!rows || !rows.length) return;
        const values = aggregateDay(rows);
        const day = { tmin: values.TemperatureMin, tmax: values.TemperatureMax, rain: values.Rain };
        const month = months.indexOf(dates[index].slice(0, 7));
        THRESHOLDS.forEach((threshold, i) => {
            const known = threshold.label.startsWith("Tn") ? day.tmin : threshold.label.startsWith("Tx") ? day.tmax : day.rain;
            if (Number.isFinite(known) && threshold.test(day)) perMonth[month][i]++;
        });
    });
    return { months, perMonth, totals: THRESHOLDS.map((_, i) => perMonth.reduce((sum, row) => sum + row[i], 0)) };
}

// Mois abrégé : « juil. 26 »
function monthLabel(month) {
    const [year, number] = month.split("-").map(Number);
    return new Date(Date.UTC(year, number - 1, 1)).toLocaleDateString("fr-FR", { month: "short", year: "2-digit", timeZone: "UTC" });
}

// Barres du nombre de jours par seuil et par mois, avec le cumul
function createThresholdChart(title, indices, dates, dailyRows) {
    const width = chartWidth();
    const height = 300;
    const margin = isNarrow() ? { top: 16, right: 46, bottom: 42, left: 44 } : { top: 16, right: 58, bottom: 42, left: 58 };
    const plotWidth = width - margin.left - margin.right;
    const plotHeight = height - margin.top - margin.bottom;
    const card = document.createElement("article");
    card.className = "chart-card";
    const heading = document.createElement("h2");
    heading.textContent = title;
    card.append(heading);
    const legend = document.createElement("div");
    legend.className = "legend";
    for (const index of indices) {
        const item = document.createElement("span");
        const swatch = document.createElement("i");
        swatch.style.backgroundColor = THRESHOLDS[index].color;
        item.append(swatch, document.createTextNode(THRESHOLDS[index].label));
        legend.append(item);
    }
    const cumulLegend = document.createElement("span");
    const cumulSwatch = document.createElement("i");
    cumulSwatch.className = "legend-line";
    cumulSwatch.style.backgroundColor = "#e6edf3";
    cumulLegend.append(cumulSwatch, document.createTextNode("Cumul (échelle de droite)"));
    legend.append(cumulLegend);
    card.append(legend);
    const { months, perMonth } = thresholdCounts(dates, dailyRows);
    const highest = Math.max(0, ...perMonth.flatMap(row => indices.map(index => row[index])));
    if (!dailyRows.some(rows => rows && rows.length) || !highest) {
        const empty = document.createElement("p");
        empty.className = "empty";
        empty.textContent = "Aucun dépassement de seuil sur cette période.";
        card.append(empty);
        return card;
    }
    const step = highest <= 10 ? 2 : highest <= 20 ? 5 : 10;
    const maximum = Math.ceil(highest / step) * step;
    // Position verticale d'une valeur
    const y = value => margin.top + (maximum - value) / maximum * plotHeight;
    const cumulative = indices.map(index => perMonth.reduce((list, row) => [...list, (list[list.length - 1] || 0) + row[index]], []));
    const cumulStep = Math.max(1, Math.ceil(Math.max(...cumulative.map(list => list[list.length - 1])) / 5));
    const cumulMax = cumulStep * 5;
    // Position verticale sur l'axe du cumul, à droite
    const yCumul = value => margin.top + (cumulMax - value) / cumulMax * plotHeight;
    const slot = plotWidth / months.length;
    const barWidth = slot * 0.84 / indices.length;
    const svg = element("svg", { viewBox: `0 0 ${width} ${height}`, role: "img", "aria-label": title });
    for (let value = 0; value <= maximum; value += step) {
        svg.append(element("line", { x1: margin.left, x2: width - margin.right, y1: y(value), y2: y(value), class: "grid-line" }));
        svg.append(element("text", { x: margin.left - 6, y: y(value) + 4, "text-anchor": "end", fill: "#aab4bf", "font-size": 11 }, String(value)));
    }
    svg.append(element("text", { x: 14, y: margin.top + plotHeight / 2, "text-anchor": "middle", fill: "#aab4bf", "font-size": 11, transform: `rotate(-90 14 ${margin.top + plotHeight / 2})` }, "Jours"));
    for (let tick = 0; tick <= 5; tick++) {
        svg.append(element("text", { x: width - margin.right + 6, y: yCumul(tick * cumulStep) + 4, fill: "#aab4bf", "font-size": 11 }, String(tick * cumulStep)));
    }
    svg.append(element("text", { x: width - 12, y: margin.top + plotHeight / 2, "text-anchor": "middle", fill: "#aab4bf", "font-size": 11, transform: `rotate(90 ${width - 12} ${margin.top + plotHeight / 2})` }, "Cumul (jours)"));
    months.forEach((month, monthIndex) => {
        const x0 = margin.left + monthIndex * slot + slot * 0.08;
        indices.forEach((index, position) => {
            const count = perMonth[monthIndex][index];
            const bar = element("rect", { x: x0 + position * barWidth, y: y(count), width: Math.max(1, barWidth - 0.5), height: plotHeight - (y(count) - margin.top), fill: THRESHOLDS[index].color });
            bar.append(element("title", {}, `${monthLabel(month)} — ${THRESHOLDS[index].label} : ${count} jour${count > 1 ? "s" : ""}`));
            svg.append(bar);
        });
        if (monthIndex % Math.ceil(52 / slot) === 0) svg.append(element("text", { x: margin.left + (monthIndex + 0.5) * slot, y: height - margin.bottom + 18, "text-anchor": "middle", fill: "#aab4bf", "font-size": 11 }, monthLabel(month)));
    });
    indices.forEach((index, position) => {
        for (let monthIndex = 1; monthIndex < months.length; monthIndex++) {
            const line = element("path", {
                d: `M ${margin.left + (monthIndex - 0.5) * slot} ${yCumul(cumulative[position][monthIndex - 1])} L ${margin.left + (monthIndex + 0.5) * slot} ${yCumul(cumulative[position][monthIndex])}`,
                class: "series-line",
                stroke: THRESHOLDS[index].color
            });
            line.append(element("title", {}, `${THRESHOLDS[index].label} — cumul à fin ${monthLabel(months[monthIndex])} : ${cumulative[position][monthIndex]} jours`));
            svg.append(line);
        }
    });
    card.append(svg);
    return card;
}

// Mêmes chiffres, en tableau
function thresholdTable(indices, dates, dailyRows) {
    const { months, perMonth } = thresholdCounts(dates, dailyRows);
    const totals = indices.map(index => perMonth.reduce((sum, row) => sum + row[index], 0));
    const running = indices.map(() => 0);
    return {
        headers: ["Mois", ...indices.map(index => `${THRESHOLDS[index].label} (jours)`), ...indices.map(index => `${THRESHOLDS[index].label} (cumul)`)],
        rows: [
            ...months.map((month, row) => [monthLabel(month), ...indices.map(index => perMonth[row][index]), ...indices.map((index, i) => running[i] += perMonth[row][index])]),
            ["Total", ...totals, ...totals]
        ]
    };
}

// Pluie en barres et cumul en courbe, sur deux axes
function createRainChart(points, period) {
    const width = chartWidth();
    const height = 300;
    const margin = isNarrow() ? { top: 20, right: 50, bottom: 36, left: 50 } : { top: 20, right: 68, bottom: 42, left: 58 };
    const plotWidth = width - margin.left - margin.right;
    const plotHeight = height - margin.top - margin.bottom;
    const rainValues = points.map(point => point.values.Rain).filter(Number.isFinite);
    const card = document.createElement("article");
    card.className = "chart-card";
    const heading = document.createElement("h2");
    heading.textContent = "Précipitations et cumul";
    card.append(heading);
    const legend = document.createElement("div");
    legend.className = "legend";
    for (const [label, color, shape] of [
        ["Précipitations", "#62d6c6", "bar"],
        ["Cumul", "#ffa63d", "line"]
    ]) {
        const item = document.createElement("span");
        const swatch = document.createElement("i");
        swatch.className = shape === "bar" ? "legend-bar" : "legend-line";
        swatch.style.backgroundColor = color;
        item.append(swatch, document.createTextNode(label));
        legend.append(item);
    }
    card.append(legend);
    if (!rainValues.length) {
        const empty = document.createElement("p");
        empty.className = "empty";
        empty.textContent = "Aucun relevé de pluie disponible pour cette période.";
        card.append(empty);
        return card;
    }

    const maxRain = Math.max(...rainValues, 0);
    const maxCumulative = rainValues.reduce((sum, value) => sum + value, 0);
    // Graduations entières : 4 intervalles d'un nombre entier de mm
    // (quotidien : multiples de 0,1 mm)
    const axisUnit = period === "quotidien" ? 0.1 : 1;
    // Haut de l'axe, choisi pour des graduations rondes
    const integerAxisMax = value => Math.max(1, Math.ceil(Math.round(value / 4 / axisUnit * 1e6) / 1e6)) * axisUnit * 4;
    const rainAxisMax = integerAxisMax(maxRain);
    const cumulativeAxisMax = integerAxisMax(maxCumulative);
    // Position verticale sur l'axe de la pluie
    const rainY = value => margin.top + (1 - value / rainAxisMax) * plotHeight;
    // Position verticale sur l'axe du cumul
    const cumulativeY = value => margin.top + (1 - value / cumulativeAxisMax) * plotHeight;
    // Position horizontale d'un point
    const x = index => margin.left + (index + 0.5) * plotWidth / points.length;
    const barWidth = Math.max(1, (plotWidth / points.length) * 0.72);
    const svg = element("svg", {
        viewBox: `0 0 ${width} ${height}`,
        role: "img",
        "aria-label": "Précipitations en histogramme et cumul sur l’axe de droite"
    });
    svg.plot = { left: margin.left, top: margin.top, width: plotWidth, height: plotHeight };

    for (let tick = 0; tick <= 4; tick++) {
        const ratio = tick / 4;
        const yPos = margin.top + ratio * plotHeight;
        const rainTick = rainAxisMax * (1 - ratio);
        const cumulativeTick = cumulativeAxisMax * (1 - ratio);
        svg.append(element("line", {
            x1: margin.left, y1: yPos, x2: width - margin.right, y2: yPos, class: "grid-line"
        }));
        svg.append(element("text", {
            x: margin.left - 8, y: yPos + 4, "text-anchor": "end", class: "axis-label"
        }, axisNumber(rainTick)));
        svg.append(element("text", {
            x: width - margin.right + 8, y: yPos + 4, "text-anchor": "start", class: "axis-label"
        }, axisNumber(cumulativeTick)));
    }
    svg.append(element("text", {
        x: 14, y: margin.top + plotHeight / 2, "text-anchor": "middle",
        class: "axis-label", transform: `rotate(-90 14 ${margin.top + plotHeight / 2})`
    }, "Pluie (mm)"));
    svg.append(element("text", {
        x: width - 8, y: margin.top + plotHeight / 2, "text-anchor": "middle",
        class: "axis-label", transform: `rotate(90 ${width - 8} ${margin.top + plotHeight / 2})`
    }, "Cumul (mm)"));

    axisLabels(points, period, plotWidth).forEach(({ index, text }) => {
        svg.append(element("text", { x: x(index), y: height - 12, "text-anchor": "middle", class: "axis-label" }, text));
    });
    let cumulative = 0;
    const cumulativePoints = [];
    points.forEach((point, index) => {
        const rain = point.values.Rain;
        if (Number.isFinite(rain)) {
            cumulative += rain;
            const barTop = rainY(rain);
            const bar = element("rect", {
                x: x(index) - barWidth / 2,
                y: barTop,
                width: barWidth,
                height: margin.top + plotHeight - barTop,
                fill: "#62d6c6",
                class: "rain-bar"
            });
            bar.append(element("title", {}, `${point.label} — ${rain.toFixed(1)} mm de pluie`));
            svg.append(bar);
            cumulativePoints.push({ index, value: cumulative, label: point.label });
        }
    });

    for (let index = 1; index < cumulativePoints.length; index++) {
        const previous = cumulativePoints[index - 1];
        const current = cumulativePoints[index];
        const line = element("path", {
            d: `M ${x(previous.index)} ${cumulativeY(previous.value)} L ${x(current.index)} ${cumulativeY(current.value)}`,
            class: "series-line",
            stroke: "#ffa63d"
        });
        line.append(element("title", {}, `Cumul — ${current.label} : ${current.value.toFixed(1)} mm`));
        svg.append(line);
    }
    card.append(svg);
    return card;
}

const ROSE_CLASSES = [
    { label: "< 5", min: 0, color: "#b3e5fc" },
    { label: "5–10", min: 5, color: "#4fc3f7" },
    { label: "10–15", min: 10, color: "#1e88e5" },
    { label: "15–20", min: 15, color: "#43a047" },
    { label: "20–30", min: 20, color: "#ffd23f" },
    { label: "30–40", min: 30, color: "#ff8c1a" },
    { label: "40–50", min: 40, color: "#e53935" },
    { label: "> 50", min: 50, color: "#7b1fa2" }
];

// Compte les rafales par direction et par classe de force
function windRoseData(dailyRows) {
    const counts = DIRECTIONS.map(() => ROSE_CLASSES.map(() => 0));
    let total = 0;
    for (const rows of dailyRows) {
        for (const row of rows || []) {
            const direction = DIRECTIONS.indexOf(row.GustAngle);
            if (direction < 0 || !Number.isFinite(row.GustStrength)) continue;
            let index = 0;
            ROSE_CLASSES.forEach((rose, i) => { if (row.GustStrength >= rose.min) index = i; });
            counts[direction][index]++;
            total++;
        }
    }
    return { counts, total };
}

// Dessine les pétales d'une rose des vents, une couleur par classe de force
function addPetals(svg, counts, total, cx, cy, r) {
    // Angle et distance au centre -> position dans le dessin
    const point = (angle, length) => [cx + length * Math.sin(angle), cy - length * Math.cos(angle)];
    DIRECTIONS.forEach((direction, index) => {
        const angle = index * Math.PI / 8;
        let inner = 0;
        counts[index].forEach((count, classIndex) => {
            if (!count) return;
            const outer = inner + count / total * 100;
            const half = Math.PI / 16 * 0.85;
            const [ax, ay] = point(angle - half, r(inner));
            const [bx, by] = point(angle - half, r(outer));
            const [ex, ey] = point(angle + half, r(outer));
            const [fx, fy] = point(angle + half, r(inner));
            const path = `M ${ax} ${ay} L ${bx} ${by} A ${r(outer)} ${r(outer)} 0 0 1 ${ex} ${ey} L ${fx} ${fy} A ${r(inner)} ${r(inner)} 0 0 0 ${ax} ${ay} Z`;
            const petal = element("path", { d: path, fill: ROSE_CLASSES[classIndex].color, stroke: "#252b33", "stroke-width": 0.5 });
            petal.append(element("title", {}, `${direction} — ${ROSE_CLASSES[classIndex].label} km/h : ${(count / total * 100).toFixed(1)} % des rafales`));
            svg.append(petal);
            inner = outer;
        });
    });
}

// Une petite rose par mois : on voit les saisons, ce que montrait mal une colonne par jour
function createMonthlyRoses(dates, dailyRows) {
    const card = document.createElement("article"), heading = document.createElement("h2"), legend = document.createElement("div");
    card.className = "chart-card";
    heading.textContent = "Direction des rafales, mois par mois";
    legend.className = "legend";
    ROSE_CLASSES.forEach(rose => {
        const item = document.createElement("span"), swatch = document.createElement("i");
        swatch.style.cssText = `width:10px;height:10px;background:${rose.color}`;
        item.append(swatch, document.createTextNode(`${rose.label}`));
        legend.append(item);
    });
    legend.append(document.createTextNode("km/h"));
    card.append(heading, legend);
    const months = [...new Set(dates.map(date => date.slice(0, 7)))].map(month => ({ month, ...windRoseData(dailyRows.filter((_, i) => dates[i].slice(0, 7) === month)) }));
    const known = months.filter(({ total }) => total);
    if (!known.length) {
        const empty = document.createElement("p");
        empty.className = "empty";
        empty.textContent = "Aucune direction de vent disponible pour cette période.";
        card.append(empty);
        return card;
    }
    const columns = isNarrow() ? 3 : 4, size = 120, tall = 156, radius = 46;
    const svg = element("svg", { viewBox: `0 0 ${columns * size} ${Math.ceil(months.length / columns) * tall}`, role: "img", "aria-label": heading.textContent });
    months.forEach(({ month, counts, total }, index) => {
        const cx = (index % columns + 0.5) * size, cy = Math.floor(index / columns) * tall + 96;
        // chaque rose a sa propre échelle : la direction dominante touche presque le cercle
        const shares = counts.map(row => total ? row.reduce((a, b) => a + b, 0) / total * 100 : 0), top = Math.max(...shares), r = percent => percent / top * radius * 0.96;
        svg.append(element("text", { x: cx, y: cy - 80, "text-anchor": "middle", fill: "#e6edf3", "font-size": 13, "font-weight": 700 }, monthLabel(month)),
            element("circle", { cx, cy, r: radius, fill: "none", class: "grid-line" }), element("circle", { cx, cy, r: radius / 2, fill: "none", class: "grid-line" }));
        [["N", 0, -1], ["E", 1, 0], ["S", 0, 1], ["O", -1, 0]].forEach(([name, dx, dy]) => svg.append(element("text", { x: cx + dx * (radius + 7), y: cy + dy * (radius + 7) + 3.5, "text-anchor": "middle", fill: "#aab4bf", "font-size": 10 }, name)));
        if (total) {
            svg.append(element("text", { x: cx, y: cy - 65, "text-anchor": "middle", fill: "#8ecbff", "font-size": 11 }, `${DIRECTIONS[shares.indexOf(top)]} : ${Math.round(top)} %`));
            addPetals(svg, counts, total, cx, cy, r);
        }
        else svg.append(element("text", { x: cx, y: cy + 4, "text-anchor": "middle", fill: "#aab4bf", "font-size": 11 }, "pas de relevé"));
    });
    const note = document.createElement("p");
    note.className = "chart-note";
    note.textContent = "Le pétale montre d'où vient le vent. En bleu : la direction la plus fréquente et sa part des rafales du mois. Chaque rose a sa propre échelle.";
    card.append(svg, note);
    return card;
}

// Données des roses mensuelles, en tableau
function monthlyRosesTable(dates, dailyRows) {
    const months = [...new Set(dates.map(date => date.slice(0, 7)))].map(month => ({ month, ...windRoseData(dailyRows.filter((_, i) => dates[i].slice(0, 7) === month)) }));
    return { headers: ["Mois", ...DIRECTIONS.map(direction => `${direction} (%)`)], rows: months.map(({ month, counts, total }) => [monthLabel(month), ...counts.map(row => total ? (row.reduce((a, b) => a + b, 0) / total * 100).toFixed(1) : "—")]) };
}

// Rose des vents de toute la période
function createWindRoseChart(dailyRows) {
    const card = document.createElement("article");
    card.className = "chart-card";
    const heading = document.createElement("h2");
    heading.textContent = "Rose des vents (rafales)";
    card.append(heading);
    const { counts, total } = windRoseData(dailyRows);
    if (!total) {
        const empty = document.createElement("p");
        empty.className = "empty";
        empty.textContent = "Aucune direction de vent disponible pour cette période.";
        card.append(empty);
        return card;
    }
    const size = 460;
    const cx = 230;
    const cy = 230;
    const radius = 170;
    const totals = counts.map(row => row.reduce((a, b) => a + b, 0) / total * 100);
    const maxPercent = Math.max(5, Math.ceil(Math.max(...totals) / 5) * 5);
    // Pourcentage -> distance au centre
    const r = percent => percent / maxPercent * radius;
    const svg = element("svg", { viewBox: `0 0 ${size} ${size + 40}`, role: "img", "aria-label": "Rose des vents des rafales" });
    // Angle et distance au centre -> position dans le dessin
    const point = (angle, length) => [cx + length * Math.sin(angle), cy - length * Math.cos(angle)];
    for (let percent = maxPercent / 5; percent <= maxPercent; percent += maxPercent / 5) {
        svg.append(element("circle", { cx, cy, r: r(percent), fill: "none", class: "grid-line" }));
        svg.append(element("text", { x: cx + 3, y: cy - r(percent) - 2, fill: "#aab4bf", "font-size": 11 }, `${Number.isInteger(percent) ? percent : percent.toFixed(1)} %`));
    }
    DIRECTIONS.forEach((direction, index) => {
        const angle = index * Math.PI / 8;
        const [x2, y2] = point(angle, radius);
        svg.append(element("line", { x1: cx, y1: cy, x2, y2, class: "grid-line" }));
        const [lx, ly] = point(angle, radius + 16);
        svg.append(element("text", { x: lx, y: ly + 4, "text-anchor": "middle", fill: "#e6edf3", "font-size": index % 2 ? 11 : 14, "font-weight": index % 2 ? 400 : 700 }, direction));
    });
    addPetals(svg, counts, total, cx, cy, r);
    ROSE_CLASSES.forEach((rose, index) => {
        const x = 12 + index * 56;
        svg.append(element("rect", { x, y: size + 12, width: 12, height: 12, fill: rose.color }));
        svg.append(element("text", { x: x + 16, y: size + 22, fill: "#e6edf3", "font-size": 10 }, rose.label));
    });
    svg.append(element("text", { x: 12, y: size + 38, fill: "#aab4bf", "font-size": 10 }, "Rafales en km/h"));
    card.append(svg);
    return card;
}

// Données de la rose des vents, en tableau
function windRoseTable(dailyRows) {
    const { counts, total } = windRoseData(dailyRows);
    return {
        headers: ["Direction", ...ROSE_CLASSES.map(rose => `${rose.label} km/h (%)`), "Total (%)"],
        rows: DIRECTIONS.map((direction, index) => [direction, ...counts[index].map(count => total ? (count / total * 100).toFixed(1) : "—"), total ? (counts[index].reduce((a, b) => a + b, 0) / total * 100).toFixed(1) : "—"])
    };
}

// Direction des rafales : un point par relevé pour une journée, des cases colorées sinon
function createDirectionChart(points, period) {
    const width = chartWidth(period === "quotidien" ? 560 : 900); // 900 : les valeurs tiennent dans les cases
    const height = 300;
    const margin = isNarrow() ? { top: 14, right: 14, bottom: 36, left: 46 } : { top: 20, right: 24, bottom: 42, left: 58 };
    const plotWidth = width - margin.left - margin.right;
    const plotHeight = height - margin.top - margin.bottom;
    const card = document.createElement("article");
    card.className = "chart-card";
    const heading = document.createElement("h2");
    heading.textContent = "Direction des rafales";
    card.append(heading);
    const angleKey = "GustAngle";
    if (!points.some(point => period === "quotidien" ? DIRECTIONS.includes(point.values[angleKey]) : point.values.GustShares)) {
        const empty = document.createElement("p");
        empty.className = "empty";
        empty.textContent = "Aucune direction de vent disponible pour cette période.";
        card.append(empty);
        return card;
    }

    const svg = element("svg", {
        viewBox: `0 0 ${width} ${height}`,
        role: "img",
        "aria-label": `Direction des rafales ${period === "quotidien" ? "à chaque relevé" : "par période"}`
    });
    svg.plot = { left: margin.left, top: margin.top, width: plotWidth, height: plotHeight };
    const x = period === "quotidien"
        ? index => margin.left + (points.length <= 1 ? plotWidth / 2 : index / (points.length - 1) * plotWidth)
        : index => margin.left + (index + 0.5) * plotWidth / points.length;
    // Position verticale d'une valeur
    const y = direction => margin.top + (DIRECTIONS.indexOf(direction) + 0.5) * plotHeight / DIRECTIONS.length;

    DIRECTIONS.forEach((direction, index) => {
        const yPos = margin.top + (index + 0.5) * plotHeight / DIRECTIONS.length;
        svg.append(element("line", {
            x1: margin.left, y1: yPos, x2: width - margin.right, y2: yPos, class: "grid-line"
        }));
        svg.append(element("text", {
            x: margin.left - 10, y: yPos + 4, "text-anchor": "end", class: "axis-label"
        }, direction));
    });

    // Mensuel / annuel : histogramme des directions de chaque jour (ou mois) ;
    // la couleur d'une case est la part des rafales dans cette direction (0 à 60 %),
    // la valeur écrite est la rafale maximale dans cette direction (en jaune pour la rafale
    // maximale du jour/mois) et la direction dominante est encadrée en blanc
    if (period !== "quotidien") {
        const columnWidth = plotWidth / points.length;
        const cellHeight = plotHeight / DIRECTIONS.length;
        const narrow = columnWidth < 10;
        points.forEach((point, index) => {
            const shares = point.values.GustShares;
            if (!shares) return;
            const maxGusts = point.values.GustMaxByDirection;
            const periodMax = Math.max(...maxGusts.filter(Number.isFinite));
            const dominant = shares.indexOf(Math.max(...shares));
            shares.forEach((share, directionIndex) => {
                const gust = maxGusts[directionIndex];
                const isMax = gust === periodMax;
                const isDominant = share > 0 && directionIndex === dominant;
                // colonnes étroites (vue annuelle par jour) : pas de cadre qui masquerait la couleur,
                // la direction dominante est marquée par un trait blanc au centre de la case
                const cell = element("rect", {
                    x: margin.left + index * columnWidth + (narrow ? 0 : columnWidth * 0.1),
                    y: margin.top + directionIndex * cellHeight + 1,
                    width: narrow ? columnWidth : columnWidth * 0.8,
                    height: cellHeight - 2,
                    fill: paletteColor(share, SHARE_SCALE_MAX),
                    ...(isDominant && !narrow ? { stroke: "#ffffff", "stroke-width": 1.5 } : {})
                });
                cell.append(element("title", {}, `${point.label} — ${DIRECTIONS[directionIndex]} : ${(share * 100).toFixed(0)} % des rafales${Number.isFinite(gust) ? `, rafale maximale ${gust} km/h` : ""}${isDominant ? " (direction dominante)" : ""}${isMax ? " — maximum de la période" : ""}`));
                svg.append(cell);
                if (isDominant && narrow) {
                    svg.append(element("rect", {
                        x: margin.left + index * columnWidth,
                        y: margin.top + (directionIndex + 0.5) * cellHeight - 0.5,
                        width: columnWidth, height: 1.2, fill: "#ffffff", "pointer-events": "none"
                    }));
                }
                if (Number.isFinite(gust) && columnWidth * 0.8 >= 14) {
                    const cx = margin.left + (index + 0.5) * columnWidth;
                    const cy = margin.top + (directionIndex + 0.5) * cellHeight;
                    svg.append(element("text", {
                        x: cx, y: cy + 3,
                        "text-anchor": "middle", "font-size": 9, "font-weight": isMax ? "bold" : "normal",
                        fill: isMax ? "#000" : "#fff",
                        stroke: isMax ? "#fff" : "#000", "stroke-width": isMax ? 2.5 : 2, "paint-order": "stroke",
                        "pointer-events": "none"
                    }, String(Math.round(gust))));
                }
            });
        });
        const legend = document.createElement("div");
        legend.className = "legend";
        const gradient = Array.from({ length: COLOR_STEPS }, (_, i) => paletteColor((i + 0.5) / COLOR_STEPS * SHARE_SCALE_MAX, SHARE_SCALE_MAX));
        const scale = document.createElement("span");
        const bar = document.createElement("i");
        bar.style.cssText = `width:90px;height:10px;background:linear-gradient(to right,${gradient.join(",")})`;
        scale.append(document.createTextNode("Part des rafales 0 %"), bar, document.createTextNode("60 % et plus"));
        const value = document.createElement("span");
        value.textContent = "Valeur : rafale max (km/h)";
        const maxLabel = document.createElement("span");
        maxLabel.textContent = period === "mensuel" ? (hourlyMode ? "Noir : maximum de l'heure" : "Noir : maximum du jour") : "Noir : maximum du mois";
                const frame = document.createElement("span");
        frame.textContent = "Cadre blanc : direction dominante (trait blanc si les colonnes sont étroites)";
        legend.append(scale, value, maxLabel, frame);
        heading.after(legend);
    }

    axisLabels(points, period, plotWidth).forEach(({ index, text }) => {
        svg.append(element("text", { x: x(index), y: height - 12, "text-anchor": "middle", class: "axis-label" }, text));
    });

    if (period === "quotidien") {
        // Nuage de points des rafales : heure en X, direction en Y ; taille et couleur
        // (mêmes classes que la rose des vents) dépendent de la rafale
        const legend = document.createElement("div");
        legend.className = "legend";
        ROSE_CLASSES.forEach(rose => {
            const item = document.createElement("span");
            const swatch = document.createElement("i");
            swatch.style.cssText = `width:10px;height:10px;border-radius:50%;background:${rose.color}`;
            item.append(swatch, document.createTextNode(`${rose.label} km/h`));
            legend.append(item);
        });
        heading.after(legend);
        // Couleur de la classe de force
        const roseColor = strength => ROSE_CLASSES.reduce((color, rose) => strength >= rose.min ? rose.color : color, ROSE_CLASSES[0].color);
        // Taille du point : plus la rafale est forte, plus il est gros
        const radius = strength => 2 + 6 * Math.min(1, Math.max(0, strength) / GUST_SCALE_MAX);
        points.forEach((point, index) => {
            const angle = point.values.GustAngle;
            const strength = point.values.GustStrength;
            if (!DIRECTIONS.includes(angle) || !Number.isFinite(strength)) return;
            const dot = element("circle", {
                cx: x(index), cy: y(angle), r: radius(strength), fill: roseColor(strength), stroke: "#252b33", "stroke-width": 0.5, opacity: "0.85"
            });
            dot.append(element("title", {}, `${point.label} — rafale ${strength} km/h, ${angle}`));
            svg.append(dot);
        });
    }

    card.append(svg);
    return card;
}

// Nom de la période en toutes lettres
function formatPeriod(period, value) {
    if (period === "quotidien") {
        const [year, month, day] = value.split("-").map(Number);
        return new Date(year, month - 1, day).toLocaleDateString("fr-FR", { dateStyle: "long" });
    }
    if (period === "mensuel") {
        const [year, month] = value.split("-").map(Number);
        return new Date(year, month - 1, 1).toLocaleDateString("fr-FR", { month: "long", year: "numeric" });
    }
    return value;
}

// Valeur d'une case de tableau, « — » si elle manque
function formatCell(value, digits = 1) {
    if (Number.isFinite(value)) return value.toFixed(digits);
    return typeof value === "string" && value ? value : "—";
}

// Tableau des valeurs tracées dans un graphique : { headers, rows }
function chartData(kind, points, period) {
    const daily = period === "quotidien";
    const label = daily || hourlyMode ? "Heure" : period === "mensuel" ? "Jour" : "Mois";
    if (kind.series) {
        const { series } = kind;
        const seriesLines = daily ? series.lines : series.periodLines;
        const columns = seriesLines ? seriesLines.map(line => [line.label, line.key]) : [[series.label || series.title, series.key]];
        if (series.secondKey) columns.push([daily ? "Rafales" : "Rafale maximale", series.secondKey]);
        if (!daily && !seriesLines) columns.push(["Minimum", `${series.key}Min`], ["Maximum", `${series.key}Max`]);
        return {
            headers: [label, ...columns.map(([name]) => `${name} (${series.unit})`)],
            rows: points.map(point => [point.label, ...columns.map(([, key]) => formatCell(point.values[key]))])
        };
    }
    if (kind.rain) {
        return {
            headers: [label, "Pluie (mm)"],
            rows: points.map(point => [point.label, formatCell(point.values.Rain)])
        };
    }
    if (daily) {
        return {
            headers: [label, "Direction des rafales", "Rafale (km/h)"],
            rows: points.map(point => [point.label, formatCell(point.values.GustAngle), formatCell(point.values.GustStrength, 0)])
        };
    }
    return {
        headers: [label, ...DIRECTIONS.map(direction => `${direction} (km/h, %)`)],
        rows: points.map(point => [point.label, ...DIRECTIONS.map((direction, index) => {
            const gust = point.values.GustMaxByDirection?.[index];
            const share = point.values.GustShares?.[index];
            return Number.isFinite(gust) ? `${Math.round(gust)} km/h, ${Math.round(share * 100)} %` : "—";
        })])
    };
}

// Tableau récapitulatif coloré : une ligne par relevé (quotidien), par jour ou par mois, avec ligne « Bilan »
const COLOR_STOPS = {
    temperature: [[-10, 285, 100, 62], [0, 215, 100, 62], [10, 165, 100, 62], [18, 100, 90, 60], [25, 55, 100, 58], [32, 25, 100, 55], [38, 0, 85, 45], [45, 5, 65, 24]],
    wind: [[0, 0, 0, 98], [10, 0, 0, 85], [30, 0, 0, 74], [60, 0, 0, 62]],
    rain: [[0, 190, 100, 75], [2, 215, 100, 62], [8, 245, 100, 40], [20, 275, 90, 35], [40, 295, 80, 20]],
    humidity: [[30, 140, 30, 96], [60, 140, 40, 85], [100, 140, 45, 62]],
    pressure: [[980, 270, 40, 96], [1010, 270, 45, 85], [1040, 270, 45, 65]]
};

// Couleur de fond d'une case du tableau, selon la grandeur et la valeur
function scaleColor(kind, value) {
    if (!Number.isFinite(value)) return null;
    const stops = COLOR_STOPS[kind];
    const clamped = Math.min(Math.max(value, stops[0][0]), stops[stops.length - 1][0]);
    let index = 0;
    while (index < stops.length - 2 && clamped > stops[index + 1][0]) index++;
    const [v0, ...c0] = stops[index];
    const [v1, ...c1] = stops[index + 1];
    const ratio = (clamped - v0) / (v1 - v0);
    const [h, sat, light] = c0.map((component, i) => component + (c1[i] - component) * ratio);
    return { bg: `hsl(${h.toFixed(0)} ${sat.toFixed(0)}% ${light.toFixed(0)}%)`, dark: light < 45 };
}

// Moyenne des valeurs connues
const mean = values => {
    const numbers = values.filter(Number.isFinite);
    return numbers.length ? numbers.reduce((sum, value) => sum + value, 0) / numbers.length : null;
};
const unit = (value, suffix, digits = 1) => Number.isFinite(value) ? `${value.toFixed(digits)} ${suffix}` : "—";
// Direction la plus fréquente
const dominantDirection = rows => {
    const shares = directionShares(rows, "GustAngle");
    return shares ? DIRECTIONS[shares.indexOf(Math.max(...shares))] : "—";
};
const cell = (text, kind = null, value = null, extra = {}) => ({ text, color: kind ? scaleColor(kind, value) : null, ...extra });

// Tableau d'une journée : une ligne par relevé
function dailyReadingsTable(rows) {
    const groups = [
        ["Température", ["Température", "Point de rosée"]], ["Humidité", ["Humidité"]], ["Pression", ["Pression"]],
        ["Vent", ["Vent moyen", "Rafales", "Direction des rafales"]], ["Pluie", ["Sur 5 min", "Sur 24 h"]]
    ];
    return {
        firstHeader: "Heure",
        groups,
        rows: rows.map((row, index) => [
            cell(row.heure ? row.heure.slice(11, 16) : String(index)),
            cell(unit(row.Temperature, "°C"), "temperature", row.Temperature),
            cell(unit(row.Dew_point, "°C"), "temperature", row.Dew_point),
            cell(unit(row.Humidity, "%", 0), "humidity", row.Humidity),
            cell(unit(row.Pressure, "hPa"), "pressure", row.Pressure),
            cell(unit(row.WindStrength, "km/h", 0), "wind", row.WindStrength),
            cell(unit(row.GustStrength, "km/h", 0), "wind", row.GustStrength),
            cell(DIRECTIONS.includes(row.GustAngle) ? row.GustAngle : "—", null, null, { bg: "hsl(120 80% 85%)" }),
            cell(unit(row.Rain, "mm"), "rain", row.Rain),
            cell(unit(row.Rain_24h, "mm"), "rain", row.Rain_24h)
        ])
    };
}

// Tableau d'une période : une ligne par heure, jour ou mois, puis la ligne « Bilan »
function summaryTable(period, dates, dailyRows, hourly = false) {
    const monthly = period === "annuel";
    const multiYear = dates[0].slice(0, 4) !== dates[dates.length - 1].slice(0, 4);
    const days = hourly
        ? [...(dailyRows[0] || []).reduce((groups, row) => {
            const hour = String(row.heure || "").slice(11, 13);
            if (/^\d{2}$/.test(hour)) groups.set(hour, [...(groups.get(hour) || []), row]);
            return groups;
        }, new Map())].sort(([a], [b]) => a.localeCompare(b)).map(([hour, rows]) => ({ date: hour, rows, agg: aggregateDay(rows) }))
        : dates.map((date, index) => {
            const rows = dailyRows[index] || [];
            return { date, rows, agg: rows.length ? aggregateDay(rows) : null };
        });
    const keys = [...new Set(days.map(day => monthly ? day.date.slice(0, 7) : day.date))];
    const entries = keys.map(key => {
        const members = days.filter(day => (monthly ? day.date.slice(0, 7) : day.date) === key && day.agg);
        const rows = members.flatMap(day => day.rows);
        let label = hourly ? `${key} h` : `${key.slice(8, 10)}/${key.slice(5, 7)}/${key.slice(0, 4)}`;
        if (monthly) {
            const [year, month] = key.split("-").map(Number);
            label = new Date(Date.UTC(year, month - 1, 1)).toLocaleDateString("fr-FR", { month: "long", ...(multiYear ? { year: "numeric" } : {}), timeZone: "UTC" });
        }
        return { label, members, rows };
    });
    // Jour où une grandeur est la plus haute ou la plus basse
    const extreme = (members, key, pick) => {
        const found = members.filter(day => Number.isFinite(day.agg[key]));
        if (!found.length) return null;
        return found.reduce((best, day) => pick(day.agg[key], best.agg[key]) ? day : best);
    };
    // Tous les chiffres d'une ligne du tableau
    const stats = ({ members, rows }) => {
        const low = extreme(members, "TemperatureMin", (a, b) => a < b);
        const high = extreme(members, "TemperatureMax", (a, b) => a > b);
        const warmestLow = extreme(members, "TemperatureMin", (a, b) => a > b);
        const coldestHigh = extreme(members, "TemperatureMax", (a, b) => a < b);
        const gust = extreme(members, "GustStrength", (a, b) => a > b);
        const rain24 = finiteValues(rows, "Rain_24h");
        return {
            low: low && low.agg.TemperatureMin, lowDay: low && low.date,
            lowMean: mean(members.map(day => day.agg.TemperatureMin)),
            lowMax: warmestLow && warmestLow.agg.TemperatureMin, lowMaxDay: warmestLow && warmestLow.date,
            highMin: coldestHigh && coldestHigh.agg.TemperatureMax, highMinDay: coldestHigh && coldestHigh.date,
            mean: mean(rows.map(row => row.Temperature)),
            highMean: mean(members.map(day => day.agg.TemperatureMax)),
            high: high && high.agg.TemperatureMax, highDay: high && high.date,
            humidityMin: members.length ? Math.min(...finiteValues(rows, "Humidity")) : null,
            humidity: mean(rows.map(row => row.Humidity)),
            humidityMax: members.length ? Math.max(...finiteValues(rows, "Humidity")) : null,
            pressureMin: members.length ? Math.min(...finiteValues(rows, "Pressure")) : null,
            pressure: mean(rows.map(row => row.Pressure)),
            pressureMax: members.length ? Math.max(...finiteValues(rows, "Pressure")) : null,
            wind: mean(rows.map(row => row.WindStrength)),
            direction: dominantDirection(rows),
            gust: gust && gust.agg.GustStrength, gustDay: gust && gust.date,
            rain24: rain24.length ? Math.max(...rain24) : null,
            rain: members.length ? members.reduce((sum, day) => sum + (day.agg.Rain || 0), 0) : null
        };
    };
    // Garde seulement les nombres
    const finite = values => values.filter(Number.isFinite);
    // Applique une fonction aux valeurs connues, ou null s'il n'y en a pas
    const safe = (fn, values) => finite(values).length ? fn(...finite(values)) : null;
    const at = (value, suffix, day, digits = 1) => Number.isFinite(value) ? `${unit(value, suffix, digits)}${monthly && day ? ` le ${day.slice(8, 10)}` : ""}` : "—";
    let running = 0;
    const rows = entries.map(entry => {
        const st = stats(entry);
        running += st.rain || 0;
        return { entry, st, cumulative: entry.members.length ? running : null };
    });
    const build = (label, st, cumulative, bilan = false) => [
        cell(label, null, null, bilan ? { bg: "hsl(55 90% 65%)", bold: true } : {}),
        cell(at(st.low, "°C", st.lowDay), "temperature", st.low),
        ...(monthly ? [cell(unit(st.lowMean, "°C"), "temperature", st.lowMean), cell(at(st.lowMax, "°C", st.lowMaxDay), "temperature", st.lowMax)] : []),
        cell(unit(st.mean, "°C"), "temperature", st.mean),
        ...(monthly ? [cell(at(st.highMin, "°C", st.highMinDay), "temperature", st.highMin), cell(unit(st.highMean, "°C"), "temperature", st.highMean)] : []),
        cell(at(st.high, "°C", st.highDay), "temperature", st.high),
        cell(unit(st.humidityMin, "%", 0), "humidity", st.humidityMin),
        cell(unit(st.humidity, "%", 0), "humidity", st.humidity),
        cell(unit(st.humidityMax, "%", 0), "humidity", st.humidityMax),
        cell(unit(st.pressureMin, "hPa"), "pressure", st.pressureMin),
        cell(unit(st.pressure, "hPa"), "pressure", st.pressure),
        cell(unit(st.pressureMax, "hPa"), "pressure", st.pressureMax),
        cell(unit(st.wind, "km/h"), "wind", st.wind),
        cell(st.direction, null, null, { bg: "hsl(120 80% 85%)" }),
        cell(at(st.gust, "km/h", st.gustDay), "wind", st.gust),
        cell(unit(st.rain24, "mm"), "rain", st.rain24),
        cell(unit(st.rain, "mm"), "rain", st.rain),
        cell(unit(cumulative, "mm"), null, null, { bg: "hsl(58 100% 83%)" })
    ];
    const tableRows = rows.map(({ entry, st, cumulative }) => build(entry.label, st, cumulative));
    const all = rows.filter(row => row.entry.members.length);
    if (all.length) {
        const allMembers = all.flatMap(row => row.entry.members);
        const allRows = allMembers.flatMap(day => day.rows);
        const total = stats({ members: allMembers, rows: allRows });
        const mins = rows.map(row => row.st);
        total.lowMean = mean(mins.map(st => st.lowMean));
        tableRows.push(build("Bilan", { ...total, rain: safe(Math.max, mins.map(st => st.rain)) }, all[all.length - 1].cumulative, true));
    }
    const temperature = monthly ? ["Tn absolue", "Tn moyenne", "Tn maximale", "moyenne", "Tx minimale", "Tx moyenne", "Tx absolue"] : ["minimale", "moyenne", "maximale"];
    return {
        firstHeader: monthly ? "Mois" : hourly ? "Heure" : "Jour",
        groups: [
            ["Température à 2 m", temperature], ["Humidité", ["min.", "moyenne", "max."]], ["Pression", ["min.", "moyenne", "max."]],
            ["Vent à 2 m", ["Moyen", "Direction", "Rafales"]], ["Pluie", ["max en 24h", monthly ? "mensuelle" : hourly ? "horaire" : "journalière", "cumulée"]]
        ],
        rows: tableRows
    };
}

// Affiche le tableau coloré sous les graphiques
function renderDataTable(period, dates, dailyRows, hourly = false) {
    const section = document.getElementById("tableau");
    const link = document.getElementById("table-link");
    const { firstHeader, groups, rows } = period === "quotidien" && !hourly ? dailyReadingsTable(dailyRows[0] || []) : summaryTable(period, dates, dailyRows, hourly);
    const table = document.createElement("table");
    const head = table.createTHead();
    const top = head.insertRow();
    const first = document.createElement("th");
    first.textContent = firstHeader;
    first.rowSpan = 2;
    top.append(first);
    const sub = head.insertRow();
    for (const [title, columns] of groups) {
        const th = document.createElement("th");
        th.textContent = title;
        th.colSpan = columns.length;
        top.append(th);
        for (const column of columns) {
            const subTh = document.createElement("th");
            subTh.textContent = column;
            sub.append(subTh);
        }
    }
    const body = table.createTBody();
    for (const row of rows) {
        const tr = body.insertRow();
        for (const item of row) {
            const td = tr.insertCell();
            td.textContent = item.text;
            const background = item.bg || (item.color && item.color.bg);
            if (background) {
                td.style.background = background;
                td.style.color = item.color && item.color.dark ? "#fff" : "#111";
            }
            if (item.bold) td.style.fontWeight = "bold";
        }
    }
    section.querySelector(".table-wrap").replaceChildren(table);
    section.hidden = link.hidden = !rows.length;
}

// Ouvre un graphique en grand, avec ses données
function openChartModal(card, data) {
    const overlay = document.createElement("div");
    overlay.className = "chart-modal";
    overlay.setAttribute("role", "dialog");
    overlay.setAttribute("aria-modal", "true");
    const panel = document.createElement("div");
    panel.className = "chart-modal-panel";
    const close = document.createElement("button");
    close.type = "button";
    close.className = "chart-modal-close";
    close.textContent = "Fermer ✕";
    const enlarged = card.cloneNode(true);
    enlarged.classList.add("chart-enlarged");
    enlarged.querySelector(".extras")?.remove();
    enlarged.removeAttribute("tabindex");
    enlarged.removeAttribute("role");
    const toggle = document.createElement("a");
    toggle.href = "#";
    toggle.className = "chart-data-link";
    toggle.textContent = "Voir les données";
    const wrapper = document.createElement("div");
    wrapper.className = "chart-data";
    wrapper.hidden = true;
    const table = document.createElement("table");
    const head = table.createTHead().insertRow();
    for (const header of data.headers) {
        const th = document.createElement("th");
        th.textContent = header;
        head.append(th);
    }
    const body = table.createTBody();
    for (const row of data.rows) {
        const tr = body.insertRow();
        for (const value of row) tr.insertCell().textContent = value;
    }
    wrapper.append(table);
    toggle.addEventListener("click", event => {
        event.preventDefault();
        wrapper.hidden = !wrapper.hidden;
        toggle.textContent = wrapper.hidden ? "Voir les données" : "Masquer les données";
        if (!wrapper.hidden) wrapper.scrollIntoView({ block: "nearest", behavior: "smooth" });
    });
    // Ferme la fenêtre
    const dismiss = () => {
        overlay.remove();
        document.body.classList.remove("modal-open");
        document.removeEventListener("keydown", onKey);
        card.focus();
    };
    // Échap ferme la fenêtre
    const onKey = event => { if (event.key === "Escape") dismiss(); };
    close.addEventListener("click", dismiss);
    overlay.addEventListener("click", event => { if (event.target === overlay) dismiss(); });
    document.addEventListener("keydown", onKey);
    panel.append(close, enlarged, toggle, wrapper);
    overlay.append(panel);
    document.body.classList.add("modal-open");
    document.body.append(overlay);
    close.focus();
}

let sensorAlerts = []; // épisodes où un capteur ne suivait plus AROME (data/controle.json), de la période affichée
let alertsPromise = null;
// Épisodes d'alerte de tous les capteurs, chargés une seule fois ; `ongoing` : encore signalé au dernier contrôle, à 5 jours près
const loadAlerts = () => alertsPromise ||= fetch(`${DATA_ROOT}/controle.json`, { cache: "no-cache" }).then(response => response.ok ? response.text() : "{}").then(text => {
    const { jour, alertes = [] } = JSON.parse(text);
    return alertes.map(alert => Date.parse(jour) - Date.parse(alert.fin) <= 5 * 86400000 ? { ...alert, ongoing: true, fin: PARIS.day(Date.now()) } : alert);
}).catch(() => []);
const ALERT_COLOR = "#ff8c1a";
const SENSOR_NAMES = { T: "Température", A: "Température de l'après-midi", N: "Température de la nuit", C: "Vent faible", S: "Humidité par air saturé", H: "Humidité", P: "Pression", W: "Vent moyen", G: "Rafales", D: "Direction du vent", R: "Pluie" };
const SERIES_SENSORS = { Temperature: ["T", "A", "N"], Humidity: ["H", "S"], Pressure: ["P"], WindStrength: ["W", "C", "G"] };

let calmPromise = null;
// Part des heures calmes de chaque jour selon AROME (data/calme.csv), chargée une seule fois : date -> %
const loadCalm = () => calmPromise ||= fetch(`${DATA_ROOT}/calme.csv`, { cache: "no-cache" }).then(response => response.ok ? response.text() : "").then(text => new Map(parseCsv(text).map(row => [row.date, row.calme]))).catch(() => new Map());

// Regroupe les jours affichés : un par un, par semaine au-delà de deux mois, ou par mois ; indices du premier et du dernier jour
function lowWindBins(dates, period) {
    if (period !== "annuel") {
        const size = dates.length > 62 ? 7 : 1;
        return Array.from({ length: Math.ceil(dates.length / size) }, (_, i) => [i * size, Math.min(dates.length, (i + 1) * size) - 1]);
    }
    return [...new Set(dates.map(date => date.slice(0, 7)))].map(month => [dates.findIndex(date => date.startsWith(month)), dates.findLastIndex(date => date.startsWith(month))]);
}

// Vent faible : part des relevés à 0 ou 1 km/h (barres), et part des heures calmes selon AROME (points)
function lowWindData(dates, dailyRows, calm, period) {
    return lowWindBins(dates, period).map(([from, to]) => {
        const wind = dailyRows.slice(from, to + 1).flatMap(rows => finiteValues(rows || [], "WindStrength"));
        const still = dates.slice(from, to + 1).map(date => calm.get(date)).filter(Number.isFinite);
        const full = date => date.split("-").reverse().join("/");
        return {
            from, to, label: period === "annuel" ? monthLabel(dates[from].slice(0, 7)) : from === to ? full(dates[from]) : `${full(dates[from])} au ${full(dates[to])}`,
            low: wind.length ? wind.filter(value => value <= 1).length / wind.length * 100 : null,
            calm: still.length ? still.reduce((sum, value) => sum + value, 0) / still.length : null
        };
    });
}

// Dessine ce graphique ; les barres vides sous des points hauts signalent un anémomètre à vérifier
function createLowWindChart(dates, data, period) {
    const width = chartWidth(), height = 230, margin = isNarrow() ? { top: 16, right: 14, bottom: 36, left: 42 } : { top: 16, right: 20, bottom: 42, left: 58 };
    const plotWidth = width - margin.left - margin.right, plotHeight = height - margin.top - margin.bottom;
    const card = document.createElement("article"), heading = document.createElement("h2"), legend = document.createElement("div");
    card.className = "chart-card";
    heading.textContent = "Vent faible (% du temps)";
    legend.className = "legend";
    for (const [label, color, dot] of [["Station : relevés à 0 ou 1 km/h", "#4d8fc4", false], ["AROME : heures sous 5 km/h", "#ffffff", true]].slice(0, data.some(bin => Number.isFinite(bin.calm)) ? 2 : 1)) {
        const item = document.createElement("span"), swatch = document.createElement("i");
        swatch.style.cssText = dot ? `width:9px;height:9px;border-radius:50%;background:${color}` : `width:10px;height:12px;background:${color}`;
        item.append(swatch, document.createTextNode(label));
        legend.append(item);
    }
    card.append(heading, legend);
    const values = data.flatMap(bin => [bin.low, bin.calm]).filter(Number.isFinite);
    if (!data.some(bin => Number.isFinite(bin.low))) {
        const empty = document.createElement("p");
        empty.className = "empty";
        empty.textContent = "Aucun relevé de vent disponible pour cette période.";
        card.append(empty);
        return card;
    }
    const maximum = Math.max(20, Math.ceil(Math.max(...values) / 20) * 20), days = dates.length;
    // Position verticale d'un pourcentage
    const y = value => margin.top + (1 - value / maximum) * plotHeight;
    // Bords gauche et droit d'une barre ; en vue par mois, toutes les cases ont la même largeur
    const edges = (bin, i) => (period === "annuel" ? [i / data.length, (i + 1) / data.length] : [bin.from / days, (bin.to + 1) / days]).map(share => margin.left + share * plotWidth);
    const svg = element("svg", { viewBox: `0 0 ${width} ${height}`, role: "img", "aria-label": "Part du temps avec un vent faible, à la station et selon AROME" });
    svg.plot = { left: margin.left, top: margin.top, width: plotWidth, height: plotHeight };
    for (let tick = 0; tick <= maximum; tick += maximum > 60 ? 20 : 10) {
        svg.append(element("line", { x1: margin.left, y1: y(tick), x2: width - margin.right, y2: y(tick), class: "grid-line" }), element("text", { x: margin.left - 8, y: y(tick) + 4, "text-anchor": "end", class: "axis-label" }, String(tick)));
    }
    const short = data.map(bin => ({ label: period === "annuel" ? bin.label : dates[0].slice(0, 7) === dates[days - 1].slice(0, 7) ? dates[bin.from].slice(8) : `${dates[bin.from].slice(8)}/${dates[bin.from].slice(5, 7)}` }));
    axisLabels(short, period, plotWidth).forEach(({ index, text }) => {
        const [left, right] = edges(data[index], index);
        svg.append(element("text", { x: (left + right) / 2, y: height - 12, "text-anchor": "middle", class: "axis-label" }, text));
    });
    data.forEach((bin, i) => {
        const [left, right] = edges(bin, i), gap = (right - left) * 0.12, title = `${bin.label} — station : ${formatCell(bin.low, 0)} % ; AROME : ${formatCell(bin.calm, 0)} %`;
        if (Number.isFinite(bin.low)) {
            const bar = element("rect", { x: left + gap, y: Math.min(y(bin.low), y(0) - 1), width: right - left - 2 * gap, height: Math.max(1, y(0) - y(bin.low)), fill: "#4d8fc4" });
            bar.append(element("title", {}, title));
            svg.append(bar);
        }
        if (Number.isFinite(bin.calm)) {
            const dot = element("circle", { cx: (left + right) / 2, cy: y(bin.calm), r: Math.min(3.8, Math.max(2.2, (right - left) / 3)), fill: "#ffffff", stroke: "#1b1f24", "stroke-width": 1 });
            dot.append(element("title", {}, title));
            svg.append(dot);
        }
    });
    const note = document.createElement("p");
    note.className = "chart-note";
    note.textContent = !data.some(bin => Number.isFinite(bin.calm)) ? "Pas de valeurs d'AROME pour cette période : elles commencent fin 2023." : "Des points hauts sans barres pendant des semaines : l'anémomètre ne voit plus le calme, il est à vérifier.";
    card.append(svg, note);
    return card;
}

// Ajoute à un graphique les alertes de ses capteurs : trait pointillé au jour estimé de la rupture,
// bande orange pendant l'alerte, et une phrase dessous. `dates` : jours affichés ; `period` : comme pour le graphique
function markAlerts(card, sensors, dates, period) {
    const svg = card.querySelector("svg"), first = dates[0], last = dates[dates.length - 1];
    const found = sensorAlerts.filter(alert => sensors.includes(alert.cle) && (alert.rupture || alert.debut) <= last && alert.fin >= first);
    if (!svg || !found.length) return card;
    const { left, top, width, height } = svg.plot, months = [...new Set(dates.map(date => date.slice(0, 7)))];
    // Début d'un jour -> position ; en vue par mois, on se place à l'intérieur de la case du mois
    const place = date => {
        if (date <= first) return left;
        if (date > last) return left + width;
        if (period !== "annuel") return left + dates.indexOf(date) / dates.length * width;
        const [year, month, day] = date.split("-").map(Number);
        return left + (months.indexOf(date.slice(0, 7)) + (day - 1) / new Date(Date.UTC(year, month, 0)).getUTCDate()) / months.length * width;
    };
    // Lendemain d'une date
    const next = date => new Date(Date.parse(date) + 86400000).toISOString().slice(0, 10);
    const full = date => date.split("-").reverse().join("/");
    const notes = new Map(); // une phrase par capteur et par sorte d'alerte
    found.forEach(alert => {
        const when = alert.ongoing ? `depuis le ${full(alert.debut)}` : `du ${full(alert.debut)} au ${full(alert.fin)}`;
        const title = `${SENSOR_NAMES[alert.cle]} : ${{ rupture: "rupture", accord: "ne suit pas AROME", plancher: "ne descend pas à 0 ou 1 km/h", plafond: "ne monte pas assez" }[alert.etat]}`;
        const detail = alert.rupture ? `vers le ${full(alert.rupture)} (signalée ${when})` : when;
        notes.set(title, [...(notes.get(title) || []), detail]);
        const text = `${title} ${detail}`;
        if (alert.fin >= first && alert.debut <= last) {
            const from = place(alert.debut), band = element("rect", { x: from, y: top - 7, width: Math.max(2, place(next(alert.fin)) - from), height: 5, fill: ALERT_COLOR, class: "sensor-alert" });
            band.append(element("title", {}, text));
            svg.append(band);
        }
        if (alert.rupture >= first && alert.rupture <= last && dates.length > 1) {
            const x = place(alert.rupture), line = element("line", { x1: x, x2: x, y1: top - 7, y2: top + height, stroke: ALERT_COLOR, "stroke-width": 1.5, "stroke-dasharray": "5 4", class: "sensor-alert" });
            line.append(element("title", {}, text));
            svg.append(line);
        }
    });
    const note = document.createElement("p"), link = document.createElement("a");
    note.className = "chart-note";
    note.style.color = "#ffb066";
    link.href = "./capteurs.html";
    link.textContent = "Voir les capteurs";
    link.style.color = "#8ecbff";
    link.addEventListener("click", event => event.stopPropagation()); // ne pas agrandir le graphique
    note.append(document.createTextNode(`⚠️ ${[...notes].map(([title, details]) => `${title} ${details.join(", ")}`).join(" ; ")}. `), link);
    card.append(note);
    return card;
}

// Rend un graphique cliquable pour l'agrandir
function makeEnlargeable(card, data) {
    if (!card.querySelector("svg")) return card;
    card.classList.add("chart-clickable");
    card.tabIndex = 0;
    card.setAttribute("role", "button");
    card.setAttribute("aria-label", `Agrandir : ${card.querySelector("h2").textContent}`);
    // Ouvre ce graphique en grand
    const open = () => openChartModal(card, data);
    card.addEventListener("click", open);
    card.addEventListener("keydown", event => {
        if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            open();
        }
    });
    return card;
}

// Dates de la période personnalisée, ou un message si elles ne conviennent pas
function customDates() {
    const start = rangeStart.value;
    const end = rangeEnd.value;
    if (!start || !end) return { error: "Choisissez une date de début et une date de fin." };
    if (start > end) return { error: "La date de début doit précéder la date de fin." };
    if (start < `${FIRST_DATA_YEAR}-01-01`) return { error: `Les relevés commencent en ${FIRST_DATA_YEAR}.` };
    const dates = [];
    for (let time = Date.parse(start); time <= Date.parse(end); time += 86400000) {
        dates.push(new Date(time).toISOString().slice(0, 10));
        if (dates.length > MAX_RANGE_DAYS) return { error: `La période ne peut pas dépasser ${MAX_RANGE_DAYS} jours.` };
    }
    return { dates };
}

// --- Résumé de la période et comparaison aux autres années (data/journaliers.csv, scripts/bilans.py) ---
let historyPromise = null;
// Bilans journaliers de toutes les années, chargés une seule fois
const loadHistory = () => historyPromise ||= fetch(`${DATA_ROOT}/journaliers.csv`, { cache: "no-cache" }).then(response => response.ok ? response.text() : "").then(parseCsv).catch(() => []);
const french = (value, digits = 1) => value.toLocaleString("fr-FR", { minimumFractionDigits: digits, maximumFractionDigits: digits }).replace("-", "−");
const signed = (value, digits = 1) => `${value > 0 ? "+" : ""}${french(value, digits)}`;
// Date en clair : « 6 janvier »
const dayName = date => new Date(`${date}T12:00:00`).toLocaleDateString("fr-FR", { day: "numeric", month: "long" });
const plural = (count, one, many = `${one}s`) => `${count} ${count > 1 ? many : one}`;

// Minimum, moyenne, maximum, pluie et rafale de chaque jour de la période
function dailyTotals(dates, dailyRows) {
    return dates.map((date, i) => {
        const rows = dailyRows[i];
        if (!rows || !rows.length) return null;
        const values = aggregateDay(rows), gust = rows.reduce((best, row) => Number.isFinite(row.GustStrength) && (!best || row.GustStrength > best.GustStrength) ? row : best, null);
        return { date, tmin: values.TemperatureMin, tmoy: values.Temperature, tmax: values.TemperatureMax, pluie: values.Rain, rafale: gust ? gust.GustStrength : null, direction: gust ? gust.GustAngle : null };
    }).filter(day => day && Number.isFinite(day.tmoy));
}

// Autres années : { "MM-JJ": [jours des autres années, à ±7 jours] } réduit à une moyenne
const dayIndex = date => Math.round((Date.UTC(2001, Number(date.slice(5, 7)) - 1, Number(date.slice(8, 10))) - Date.UTC(2001, 0, 1)) / 86400000); // le 29 février compte comme le 1er mars
// Température habituelle de chaque jour : moyenne des autres années, à ±7 jours
function reference(history, years) {
    const others = history.filter(day => !years.has(day.date.slice(0, 4)) && Number.isFinite(day.tmoy)), sums = Array.from({ length: 365 }, () => [0, 0]);
    others.forEach(day => { for (let shift = -7; shift <= 7; shift++) { const slot = sums[(dayIndex(day.date) + shift + 365) % 365]; slot[0] += day.tmoy; slot[1]++; } });
    return { mean: date => { const [sum, count] = sums[dayIndex(date) % 365]; return count ? sum / count : null; }, years: [...new Set(others.map(day => day.date.slice(0, 4)))] };
}
// « 2023 à 2025 »
const yearsText = years => years.length > 1 ? `${years[0]} à ${years[years.length - 1]}` : years[0];

// Cases de résumé en haut de la page
function createSummary(dates, dailyRows, days, history) {
    const box = document.createElement("div");
    box.className = "summary";
    if (!days.length) return box;
    // Ajoute une case : nom, valeur, notes
    const add = (label, value, ...notes) => {
        const card = document.createElement("div"), title = document.createElement("span"), strong = document.createElement("strong");
        card.className = "summary-card";
        title.textContent = label;
        strong.textContent = value;
        card.append(title, strong, ...notes.filter(Boolean).map(text => { const note = document.createElement("span"); note.className = "detail"; note.textContent = text; return note; }));
        box.append(card);
    };
    // Élément où une grandeur est la meilleure, selon le critère donné
    const best = (list, key, better) => list.reduce((a, b) => !Number.isFinite(b[key]) ? a : !a || better(b[key], a[key]) ? b : a, null), more = (a, b) => a > b, less = (a, b) => a < b;
    const ref = reference(history, new Set(dates.map(date => date.slice(0, 4))));
    const gaps = days.map(day => { const usual = ref.mean(day.date); return usual === null ? null : day.tmoy - usual; }).filter(Number.isFinite);
    const gap = gaps.length ? gaps.reduce((a, b) => a + b, 0) / gaps.length : null, average = days.reduce((sum, day) => sum + day.tmoy, 0) / days.length;
    const rain = days.reduce((sum, day) => sum + (day.pluie || 0), 0);
    const comparison = gap === null ? null : `${signed(gap)} °C / moyenne ${yearsText(ref.years)}`;
    if (dates.length === 1) {
        const rows = dailyRows[0], at = row => row.heure ? `à ${Number(row.heure.slice(11, 13))} h ${row.heure.slice(14, 16)}` : "";
        const low = best(rows, "Temperature", less), high = best(rows, "Temperature", more), gust = best(rows, "GustStrength", more), last = rows[rows.length - 1];
        const partial = last.heure && last.heure.slice(11, 13) < "23";
        add("Minimum", `${french(low.Temperature)} °C`, at(low));
        add("Maximum", `${french(high.Temperature)} °C`, at(high));
        add("Moyenne", `${french(average)} °C`, partial ? "journée en cours" : comparison);
        add("Pluie", `${french(rain)} mm`, (() => { const wet = new Set(rows.filter(row => row.Rain > 0 && row.heure).map(row => row.heure.slice(11, 13))).size; return wet ? `pluie pendant ${plural(wet, "heure")}` : "aucune pluie"; })());
        if (gust) add("Rafale maximale", `${french(gust.GustStrength, 0)} km/h`, `${gust.GustAngle || ""} ${at(gust)}`.trim());
        const humidity = finiteValues(rows, "Humidity");
        if (humidity.length) add("Humidité", `${french(Math.min(...humidity), 0)} à ${french(Math.max(...humidity), 0)} %`, `pression : ${french(last.Pressure ?? NaN, 0)} hPa au dernier relevé`);
        return box;
    }
    const low = best(days, "tmin", less), high = best(days, "tmax", more), wettest = best(days, "pluie", more), gust = best(days, "rafale", more), count = test => days.filter(test).length;
    add("Température moyenne", `${french(average)} °C`, comparison);
    add("Minimum", `${french(low.tmin)} °C`, `le ${dayName(low.date)}`, plural(count(day => day.tmin <= 0), "jour de gel", "jours de gel"));
    const hot = [[40, count(day => day.tmax >= 40)], [35, count(day => day.tmax >= 35)], [30, count(day => day.tmax >= 30)], [25, count(day => day.tmax >= 25)]].filter(([, n]) => n);
    add("Maximum", `${french(high.tmax)} °C`, `le ${dayName(high.date)}`, hot.length ? `${plural(count(day => day.tmax >= 30) || hot[hot.length - 1][1], "jour")} à ${count(day => day.tmax >= 30) ? 30 : 25} °C ou plus` : "aucun jour à 25 °C");
    add("Pluie", `${french(rain)} mm`, `${plural(count(day => day.pluie >= 1), "jour")} avec au moins 1 mm`, wettest && wettest.pluie > 0 ? `maximum ${french(wettest.pluie)} mm le ${dayName(wettest.date)}` : null);
    if (gust) add("Rafale maximale", `${french(gust.rafale, 0)} km/h`, `${gust.direction || ""} le ${dayName(gust.date)}`.trim());
    add("Nuits chaudes", plural(count(day => day.tmin >= 20), "nuit"), "minimum de 20 °C ou plus");
    if (days.length < dates.filter(date => date <= todayParts().date).length) add("Jours avec relevés", `${days.length}`, `sur ${dates.filter(date => date <= todayParts().date).length}`);
    return box;
}

// Graphique simple à plusieurs courbes sur l'axe des dates choisies
function yearsCard(title, unit, dates, { curves, area, note, floor }) {
    const width = chartWidth(), height = 270, margin = isNarrow() ? { top: 14, right: 12, bottom: 36, left: 42 } : { top: 16, right: 20, bottom: 42, left: 58 };
    const card = document.createElement("article"), heading = document.createElement("h2"), legend = document.createElement("div");
    card.className = "chart-card";
    heading.textContent = `${title} (${unit})`;
    legend.className = "legend";
    curves.forEach(({ label, color }) => { const item = document.createElement("span"), swatch = document.createElement("i"); swatch.style.backgroundColor = color; item.append(swatch, document.createTextNode(label)); legend.append(item); });
    const values = curves.flatMap(curve => curve.values).filter(Number.isFinite);
    let low = floor ?? Math.min(...values), high = Math.max(...values);
    const step = [1, 2, 5, 10, 20, 50, 100, 200, 500].find(size => Math.ceil(high / size) - Math.floor(low / size) <= 6) || 1000;
    low = Math.floor(low / step) * step; high = Math.max(low + step, Math.ceil(high / step) * step);
    const plot = width - margin.left - margin.right, x = i => margin.left + (dates.length > 1 ? i / (dates.length - 1) : 0.5) * plot, y = value => margin.top + (high - value) / (high - low) * (height - margin.top - margin.bottom);
    const svg = element("svg", { viewBox: `0 0 ${width} ${height}`, role: "img", "aria-label": title });
    for (let value = low; value <= high + 1e-9; value += step) svg.append(element("line", { x1: margin.left, x2: width - margin.right, y1: y(value), y2: y(value), class: "grid-line" }), element("text", { x: margin.left - 8, y: y(value) + 4, "text-anchor": "end", class: "axis-label" }, axisNumber(value)));
    const firsts = dates.map((date, index) => ({ date, index })).filter(({ date }) => date.endsWith("-01")), long = dates.length > 62;
    (long ? firsts.filter((_, i) => i % (isNarrow() ? 2 : 1) === 0).map(({ date, index }) => ({ index, text: new Date(`${date}T12:00:00`).toLocaleDateString("fr-FR", { month: "short" }) }))
        : axisLabels(dates.map(date => ({ label: `${date.slice(8, 10)}/${date.slice(5, 7)}` })), "mensuel", plot))
        .forEach(({ index, text }) => svg.append(element("text", { x: x(index), y: height - 12, "text-anchor": "middle", class: "axis-label" }, text)));
    // écart à la référence : rouge au-dessus, bleu en dessous
    if (area) for (let i = 1; i < dates.length; i++) {
        const [a0, a1, b0, b1] = [area[0][i - 1], area[0][i], area[1][i - 1], area[1][i]];
        if ([a0, a1, b0, b1].every(Number.isFinite)) svg.append(element("path", { d: `M ${x(i - 1)} ${y(a0)} L ${x(i)} ${y(a1)} L ${x(i)} ${y(b1)} L ${x(i - 1)} ${y(b0)} Z`, fill: a0 + a1 > b0 + b1 ? "#ef5350" : "#3b82f6", opacity: 0.45 }));
    }
    curves.forEach(({ values: list, color, width: thick = 2.2, dash }) => {
        let path = "", open = false;
        list.forEach((value, i) => { if (!Number.isFinite(value)) { open = false; return; } path += `${open ? "L" : "M"} ${x(i).toFixed(1)} ${y(value).toFixed(1)} `; open = true; });
        svg.append(element("path", { d: path, fill: "none", stroke: color, "stroke-width": thick, "stroke-linejoin": "round", ...(dash ? { "stroke-dasharray": dash } : {}) }));
    });
    card.append(heading, legend, svg);
    if (note) { const text = document.createElement("p"); text.className = "chart-note"; text.textContent = note; card.append(text); }
    return makeEnlargeable(card, { headers: ["Date", ...curves.map(curve => `${curve.label} (${unit})`)], rows: dates.map((date, i) => [date, ...curves.map(curve => formatCell(curve.values[i]))]) });
}

// Graphiques « face aux autres années » : température et pluie cumulée
function yearCharts(dates, days, history) {
    const years = new Set(dates.map(date => date.slice(0, 4))), ref = reference(history, years);
    if (dates.length < 20 || years.size > 1 || !ref.years.length || !days.length) return [];
    const year = [...years][0], known = new Map(days.map(day => [day.date, day])), long = dates.length > 62;
    // Moyenne glissante sur 7 jours pour une longue période
    const smooth = list => !long ? list : list.map((value, i) => { const around = list.slice(Math.max(0, i - 3), i + 4).filter(Number.isFinite); return Number.isFinite(value) && around.length > 3 ? around.reduce((a, b) => a + b, 0) / around.length : null; });
    const now = smooth(dates.map(date => known.get(date)?.tmoy ?? null)), usual = dates.map(date => ref.mean(date));
    const label = yearsText(ref.years);
    // pluie : cumul depuis le début de la période, année par année, si l'année est complète sur la période
    const colors = ["#8b949e", "#b39ddb", "#62d6c6", "#ffb74d", "#f48fb1"], past = new Map(history.map(day => [day.date, day.pluie]));
    // Additionne la pluie jour après jour
    const cumulate = get => { let total = 0; return dates.map(date => { const value = get(date); if (value === null) return null; total += value; return total; }); };
    const others = ref.years.map((other, i) => {
        // Même jour d'une autre année ; null pour un 29 février
        const same = date => date.endsWith("-02-29") ? null : `${other}${date.slice(4)}`;
        if (dates.filter(date => same(date) && past.has(same(date))).length < dates.length * 0.95) return null;
        return { label: other, color: colors[i % colors.length], width: 1.8, values: cumulate(date => { const value = same(date) ? past.get(same(date)) : 0; return Number.isFinite(value) ? value : 0; }) };
    }).filter(Boolean);
    const lastDay = days[days.length - 1].date;
    const cards = [yearsCard("Température face aux autres années", "°C", dates, {
        curves: [{ label: `${year}${long ? " (moyenne sur 7 jours)" : ""}`, color: "#ffa63d", values: now }, { label: `Moyenne ${label}`, color: "#cbd5df", values: usual, width: 1.6, dash: "5 4" }],
        area: [now, usual], note: `Rouge : plus chaud que la moyenne ${label} ; bleu : plus froid. Quelques années seulement : c'est un repère, pas une normale climatique.`
    })];
    if (others.length) cards.push(yearsCard("Pluie cumulée face aux autres années", "mm", dates, {
        curves: [...others, { label: year, color: "#4da3ff", width: 3, values: cumulate(date => date > lastDay ? null : known.get(date)?.pluie ?? 0) }], floor: 0
    }));
    return cards;
}

let renderToken = 0;

// Charge la période choisie et redessine toute la page
async function render() {
    const token = ++renderToken;
    const custom = periodType.value === "personnalise";
    const monthly = byMonth.checked && (custom || periodType.value === "annuel");
    // « annuel » désigne ici l'agrégation par mois, « mensuel » l'agrégation par jour
    hourlyMode = byHour.checked && periodType.value === "quotidien";
    const period = custom || periodType.value === "annuel" ? (monthly ? "annuel" : "mensuel") : hourlyMode ? "mensuel" : periodType.value;
    const selected = custom ? `${rangeStart.value}/${rangeEnd.value}` : periodValue.value;
    charts.replaceChildren();
    document.getElementById("tableau").hidden = document.getElementById("table-link").hidden = true;
    let dates;
    let description;
    if (custom) {
        const range = customDates();
        if (range.error) {
            status.textContent = range.error;
            return;
        }
        dates = range.dates;
        description = `du ${formatPeriod("quotidien", rangeStart.value)} au ${formatPeriod("quotidien", rangeEnd.value)}`;
    }
    if (!custom && (!selected || (periodType.value === "annuel" && (!/^\d{4}$/.test(selected) || Number(selected) < FIRST_DATA_YEAR || Number(selected) > 9999)))) {
        status.textContent = "Choisissez une période valide.";
        return;
    }
    if (!custom) {
        dates = getDates(periodType.value, selected);
        description = formatPeriod(periodType.value, selected);
    }
    status.textContent = `Chargement des relevés — ${description}…`;
    try {
        const [dailyRows, past, alerts, calm] = await Promise.all([loadPeriod(dates), loadHistory(), loadAlerts(), loadCalm()]);
        if (token !== renderToken) return;
        sensorAlerts = alerts;
        const points = buildPoints(period, dates, dailyRows);
        const days = dailyTotals(dates, dailyRows);
        const measurementCount = dailyRows.reduce((total, rows) => total + (rows ? rows.length : 0), 0);
        charts.replaceChildren(
            createSummary(dates, dailyRows, days, past),
            ...(typeof VIGILANCE === "undefined" ? [] : [VIGILANCE.daysCard(dates)]), // la page marche aussi sans la vigilance
            temperatureCard(points, period, dates),
            ...yearCharts(dates, days, past),
            ...SERIES.filter(series => !["Temperature", "Windchill"].includes(series.key)).flatMap(series => {
                const shown = series.key === "WindStrength" && period === "quotidien" ? halfHours(points) : points;
                const card = sensors => makeEnlargeable(markAlerts(createChart(series, shown, period), sensors, dates, period), chartData({ series }, shown, period));
                if (series.key !== "WindStrength" || dates.length < 2) return [card(SERIES_SENSORS[series.key] || [])];
                // au-delà d'une journée, le vent faible a son propre graphique, avec ses alertes
                const low = lowWindData(dates, dailyRows, calm, period);
                return [card(["W", "G"]), makeEnlargeable(markAlerts(createLowWindChart(dates, low, period), ["C"], dates, period),
                    { headers: ["", "Station : 0 ou 1 km/h (%)", "AROME : sous 5 km/h (%)"], rows: low.map(bin => [bin.label, formatCell(bin.low, 0), formatCell(bin.calm, 0)]) })];
            }),
            makeEnlargeable(markAlerts(createRainChart(points, period), ["R"], dates, period), chartData({ rain: true }, points, period)),
            dates.length > 62 ? makeEnlargeable(createMonthlyRoses(dates, dailyRows), monthlyRosesTable(dates, dailyRows))
                : makeEnlargeable(markAlerts(createDirectionChart(points, period), ["D"], dates, period), chartData({}, points, period)),
            makeEnlargeable(createWindRoseChart(dailyRows), windRoseTable(dailyRows)),
            ...(period === "annuel" ? [
                ["Jours de gel et de chaleur par mois", THRESHOLDS.map((_, index) => index).filter(index => index < 9)],
                ["Jours de pluie par mois", THRESHOLDS.map((_, index) => index).filter(index => index >= 9)]
            ].map(([title, indices]) => makeEnlargeable(createThresholdChart(title, indices, dates, dailyRows), thresholdTable(indices, dates, dailyRows))) : [])
        );
        renderDataTable(periodType.value === "quotidien" ? "quotidien" : period, dates, dailyRows, hourlyMode);
        status.textContent = measurementCount
            ? `${measurementCount.toLocaleString("fr-FR")} relevés — ${description}`
            : `Aucun relevé disponible pour ${description}. Vous pouvez choisir une période ultérieure; les graphiques se rempliront lorsque les fichiers de mesures existeront.`;
        const params = custom
            ? new URLSearchParams({ periode: "personnalise", debut: rangeStart.value, fin: rangeEnd.value })
            : new URLSearchParams({ periode: periodType.value, date: selected });
        if (monthly) params.set("mois", "1");
        if (hourlyMode) params.set("heures", "1");
        history.replaceState(null, "", `${location.pathname}?${params}`);
    } catch (error) {
        if (token !== renderToken) return;
        status.textContent = error instanceof Error ? error.message : "Erreur lors du chargement des relevés.";
        charts.replaceChildren();
    }
}

periodType.addEventListener("change", () => {
    updatePeriodInput(true);
    render();
});
form.addEventListener("submit", event => {
    event.preventDefault();
    render();
});
periodValue.addEventListener("change", render);
rangeStart.addEventListener("change", render);
rangeEnd.addEventListener("change", render);
byMonth.addEventListener("change", render);
byHour.addEventListener("change", render);

// Passe à la période précédente (-1) ou suivante (+1)
function shiftPeriod(offset) {
    const now = todayParts();
    const current = periodValue.value || now[{ quotidien: "date", mensuel: "month", annuel: "year" }[periodType.value]];
    const [year, month = 1, day = 1] = current.split("-").map(Number);
    if (periodType.value === "quotidien") {
        periodValue.value = new Date(Date.UTC(year, month - 1, day + offset)).toISOString().slice(0, 10);
    } else if (periodType.value === "mensuel") {
        periodValue.value = new Date(Date.UTC(year, month - 1 + offset, 1)).toISOString().slice(0, 7);
    } else {
        periodValue.value = String(year + offset);
    }
    render();
}
document.getElementById("period-prev").addEventListener("click", () => shiftPeriod(-1));
document.getElementById("period-next").addEventListener("click", () => shiftPeriod(1));
document.getElementById("period-today").addEventListener("click", () => {
    const now = todayParts();
    periodValue.value = now[{ quotidien: "date", mensuel: "month", annuel: "year" }[periodType.value]];
    render();
});

// Redessine quand l'écran devient étroit ou large (rotation du téléphone, fenêtre redimensionnée)
if (typeof window !== "undefined") {
    let narrow = isNarrow();
    window.addEventListener("resize", () => {
        if (isNarrow() === narrow) return;
        narrow = isNarrow();
        render();
    });
}

setDefaultPeriod();
render();
