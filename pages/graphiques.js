"use strict";

const DATA_ROOT = "../data";
const FIRST_DATA_YEAR = 2023;
const PERIODS = ["quotidien", "mensuel", "annuel", "personnalise"];
const MAX_RANGE_DAYS = 366;
const SERIES = [
    { title: "Température", unit: "°C", color: "#ffa63d", key: "Temperature", aggregate: "average", rangeColors: ["#3b82f6", "#f3f4f6", "#ef5350"] },
    { title: "Vent et rafales", unit: "km/h", color: "#8ecbff", key: "WindStrength", secondKey: "GustStrength", aggregate: "average", rangeColors: ["#ffffff", "#a9d8fa", "#1766b1"] },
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
const rangeStart = document.getElementById("range-start");
const rangeEnd = document.getElementById("range-end");
const status = document.getElementById("status");
const charts = document.getElementById("charts");

function pad(value) {
    return String(value).padStart(2, "0");
}

function todayParts() {
    const now = new Date();
    return {
        date: `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`,
        month: `${now.getFullYear()}-${pad(now.getMonth() + 1)}`,
        year: String(now.getFullYear())
    };
}

function setDefaultPeriod() {
    const requested = new URLSearchParams(location.search).get("periode");
    periodType.value = PERIODS.includes(requested) ? requested : "quotidien";
    updatePeriodInput(false);
}

function updatePeriodInput(resetValue) {
    const custom = periodType.value === "personnalise";
    document.getElementById("month-field").classList.toggle("hidden-field", !custom && periodType.value !== "annuel");
    if (resetValue) byMonth.checked = false;
    else if (new URLSearchParams(location.search).get("mois") === "1") byMonth.checked = true;
    periodValue.closest(".field").classList.toggle("hidden-field", custom);
    document.querySelectorAll(".range-field").forEach(field => field.classList.toggle("hidden-field", !custom));
    if (custom) {
        const query = new URLSearchParams(location.search);
        const today = todayParts().date;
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

function csvPath(date) {
    const year = date.slice(0, 4);
    const month = date.slice(5, 7);
    return `${DATA_ROOT}/${year}/${month}/${date}.csv`;
}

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

function normalizeRows(rows) {
    if (!rows.length || !("Date" in rows[0])) return rows;
    return rows.map(row => {
        const normalized = {};
        for (const [legacy, name] of Object.entries(LEGACY_COLUMNS)) normalized[name] = row[legacy];
        normalized.GustAngle = normalized.WindAngle;
        return normalized;
    });
}

async function loadDay(date) {
    const response = await fetch(csvPath(date));
    if (response.status === 404) return null;
    if (!response.ok) throw new Error(`Impossible de charger ${date} (HTTP ${response.status}).`);
    return normalizeRows(parseCsv(await response.text()));
}

async function loadPeriod(dates) {
    const results = new Array(dates.length);
    let nextIndex = 0;
    async function worker() {
        while (nextIndex < dates.length) {
            const index = nextIndex++;
            results[index] = await loadDay(dates[index]);
        }
    }
    await Promise.all(Array.from({ length: Math.min(12, dates.length) }, worker));
    return results;
}

function finiteValues(rows, key) {
    return rows.map(row => row[key]).filter(Number.isFinite);
}

function directionShares(rows, key) {
    const counts = DIRECTIONS.map(direction => rows.filter(row => row[key] === direction).length);
    const total = counts.reduce((sum, count) => sum + count, 0);
    return total ? counts.map(count => count / total) : null;
}

function maxStrengthByDirection(rows, angleKey, strengthKey) {
    return DIRECTIONS.map(direction => {
        const strengths = rows.filter(row => row[angleKey] === direction).map(row => row[strengthKey]).filter(Number.isFinite);
        return strengths.length ? Math.max(...strengths) : null;
    });
}

// 50 teintes, du violet (0 km/h) au rouge (70 km/h)
const GUST_SCALE_MAX = 70;
const COLOR_STEPS = 50;
function paletteColor(value, scaleMax) {
    const step = Math.min(COLOR_STEPS - 1, Math.floor(Math.max(0, value) / scaleMax * COLOR_STEPS));
    return `hsl(${Math.round(270 * (1 - step / (COLOR_STEPS - 1)))}, 85%, 55%)`;
}
const gustColor = strength => paletteColor(strength, GUST_SCALE_MAX);
// Mensuel / annuel : même palette pour la part des rafales, de 0 à 60 %
const SHARE_SCALE_MAX = 0.6;

function aggregateDay(rows) {
    const values = {};
    const rainSamples = finiteValues(rows, "Rain");
    values.Rain = rainSamples.length ? rainSamples.reduce((sum, value) => sum + value, 0) : null;
    for (const series of SERIES) {
        const samples = finiteValues(rows, series.key);
        if (samples.length) {
            values[series.key] = samples.reduce((sum, value) => sum + value, 0) / samples.length;
            values[`${series.key}Min`] = samples.reduce((min, value) => Math.min(min, value));
            values[`${series.key}Max`] = samples.reduce((max, value) => Math.max(max, value));
        } else {
            values[series.key] = null;
            values[`${series.key}Min`] = null;
            values[`${series.key}Max`] = null;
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

function buildPoints(period, dates, dailyRows) {
    if (period === "quotidien") {
        return (dailyRows[0] || []).map((row, index) => ({
            label: row.heure ? row.heure.slice(11, 16) : String(index),
            values: row
        }));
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

function element(name, attributes = {}, text = null) {
    const node = document.createElementNS(SVG_NS, name);
    for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
    if (text !== null) node.textContent = text;
    return node;
}

function createChart(series, points, period) {
    const width = 900;
    const height = 270;
    const margin = { top: 16, right: 20, bottom: 42, left: 58 };
    const plotWidth = width - margin.left - margin.right;
    const plotHeight = height - margin.top - margin.bottom;
    const dailyTemperatureChart = series.key === "Temperature" && period === "quotidien";
    const rangeChart = period === "mensuel" || period === "annuel";
    const interval = period === "mensuel" ? "quotidienne" : "mensuelle";
    const lines = dailyTemperatureChart
        ? [
            { key: "Temperature", label: "Température", color: series.color },
            { key: "Dew_point", label: "Point de rosée", color: "#62d6c6" }
        ]
        : [
            { key: series.key, label: series.title, color: series.color },
            ...(series.secondKey ? [{ key: series.secondKey, label: rangeChart ? "Rafale maximale" : "Rafales", color: "#ff7188" }] : [])
        ];
    const allValues = points.flatMap(point => [
        ...lines.map(line => point.values[line.key]),
        ...(rangeChart ? [point.values[`${series.key}Min`], point.values[`${series.key}Max`]] : [])
    ].filter(Number.isFinite));
    const card = document.createElement("article");
    card.className = "chart-card";
    const heading = document.createElement("h2");
    heading.textContent = rangeChart
        ? `${series.title} — moyenne ${interval} et amplitude (${series.unit})`
        : dailyTemperatureChart ? "Température et point de rosée (°C)" : `${series.title} (${series.unit})`;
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
    const axisStep = { Temperature: 5, WindStrength: 10, Pressure: 10 }[series.key];
    const fixedAxis = Boolean(axisStep) || series.key === "Humidity";
    if (series.key === "Humidity") {
        minimum = 0;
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
    const y = value => margin.top + (maximum - value) / (maximum - minimum) * plotHeight;
    const x = index => margin.left + (points.length <= 1 ? plotWidth / 2 : index / (points.length - 1) * plotWidth);
    const chartTitle = dailyTemperatureChart ? "Température et point de rosée" : series.title;
    const svg = element("svg", { viewBox: `0 0 ${width} ${height}`, role: "img", "aria-label": `${chartTitle} en fonction du temps` });

    if (rangeChart) {
        const defs = element("defs");
        const stepWidth = points.length > 1 ? plotWidth / (points.length - 1) : plotWidth;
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

    const stepCount = axisStep ? Math.round((maximum - minimum) / axisStep) : 5;
    const tickCount = !fixedAxis ? 4 : series.key === "Temperature" || stepCount <= 8 ? stepCount : 4;
    for (let tick = 0; tick <= tickCount; tick++) {
        const value = maximum - (maximum - minimum) * tick / tickCount;
        const yPos = margin.top + plotHeight * tick / tickCount;
        svg.append(element("line", { x1: margin.left, y1: yPos, x2: width - margin.right, y2: yPos, class: "grid-line" }));
        svg.append(element("text", { x: margin.left - 8, y: yPos + 4, "text-anchor": "end", class: "axis-label" }, value.toFixed(1)));
    }

    const labelEvery = Math.max(1, Math.ceil(points.length / (period === "quotidien" ? 6 : 8)));
    points.forEach((point, index) => {
        if (index % labelEvery === 0 || index === points.length - 1) {
            svg.append(element("text", { x: x(index), y: height - 12, "text-anchor": "middle", class: "axis-label" }, point.label));
        }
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

function createRainChart(points, period) {
    const width = 900;
    const height = 300;
    const margin = { top: 20, right: 68, bottom: 42, left: 58 };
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
    const integerAxisMax = value => Math.max(1, Math.ceil(Math.round(value / 4 / axisUnit * 1e6) / 1e6)) * axisUnit * 4;
    const rainAxisMax = integerAxisMax(maxRain);
    const cumulativeAxisMax = integerAxisMax(maxCumulative);
    const rainY = value => margin.top + (1 - value / rainAxisMax) * plotHeight;
    const cumulativeY = value => margin.top + (1 - value / cumulativeAxisMax) * plotHeight;
    const x = index => margin.left + (index + 0.5) * plotWidth / points.length;
    const barWidth = Math.max(1, (plotWidth / points.length) * 0.72);
    const svg = element("svg", {
        viewBox: `0 0 ${width} ${height}`,
        role: "img",
        "aria-label": "Précipitations en histogramme et cumul sur l’axe de droite"
    });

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
        }, rainTick.toFixed(axisUnit < 1 ? 1 : 0)));
        svg.append(element("text", {
            x: width - margin.right + 8, y: yPos + 4, "text-anchor": "start", class: "axis-label"
        }, cumulativeTick.toFixed(axisUnit < 1 ? 1 : 0)));
    }
    svg.append(element("text", {
        x: 14, y: margin.top + plotHeight / 2, "text-anchor": "middle",
        class: "axis-label", transform: `rotate(-90 14 ${margin.top + plotHeight / 2})`
    }, "Pluie (mm)"));
    svg.append(element("text", {
        x: width - 8, y: margin.top + plotHeight / 2, "text-anchor": "middle",
        class: "axis-label", transform: `rotate(90 ${width - 8} ${margin.top + plotHeight / 2})`
    }, "Cumul (mm)"));

    const labelEvery = Math.max(1, Math.ceil(points.length / (period === "quotidien" ? 6 : 8)));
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
        if (index % labelEvery === 0 || index === points.length - 1) {
            svg.append(element("text", {
                x: x(index), y: height - 12, "text-anchor": "middle", class: "axis-label"
            }, point.label));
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

function createDirectionChart(points, period) {
    const width = 900;
    const height = 300;
    const margin = { top: 20, right: 24, bottom: 42, left: 58 };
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
    const x = period === "quotidien"
        ? index => margin.left + (points.length <= 1 ? plotWidth / 2 : index / (points.length - 1) * plotWidth)
        : index => margin.left + (index + 0.5) * plotWidth / points.length;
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
        maxLabel.textContent = period === "mensuel" ? "Noir : maximum du jour" : "Noir : maximum du mois";
                const frame = document.createElement("span");
        frame.textContent = "Cadre blanc : direction dominante (trait blanc si les colonnes sont étroites)";
        legend.append(scale, value, maxLabel, frame);
        heading.after(legend);
    }

    const labelEvery = Math.max(1, Math.ceil(points.length / (period === "quotidien" ? 6 : 8)));
    points.forEach((point, index) => {
        if (index % labelEvery === 0 || index === points.length - 1) {
            svg.append(element("text", {
                x: x(index), y: height - 12, "text-anchor": "middle", class: "axis-label"
            }, point.label));
        }
    });

    if (period === "quotidien") {
        // Nuage de points des rafales : heure en X, direction en Y ; taille et couleur
        // (50 teintes, du violet à 0 km/h au rouge à 70 km/h) dépendent de la rafale
        const radius = strength => 2 + 6 * Math.min(1, Math.max(0, strength) / GUST_SCALE_MAX);
        points.forEach((point, index) => {
            const angle = point.values.GustAngle;
            const strength = point.values.GustStrength;
            if (!DIRECTIONS.includes(angle) || !Number.isFinite(strength)) return;
            const dot = element("circle", {
                cx: x(index), cy: y(angle), r: radius(strength), fill: gustColor(strength), opacity: "0.85"
            });
            dot.append(element("title", {}, `${point.label} — rafale ${strength} km/h, ${angle}`));
            svg.append(dot);
        });
    }

    card.append(svg);
    return card;
}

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

function formatCell(value, digits = 1) {
    if (Number.isFinite(value)) return value.toFixed(digits);
    return typeof value === "string" && value ? value : "—";
}

// Tableau des valeurs tracées dans un graphique : { headers, rows }
function chartData(kind, points, period) {
    const daily = period === "quotidien";
    const label = daily ? "Heure" : period === "mensuel" ? "Jour" : "Mois";
    if (kind.series) {
        const { series } = kind;
        const columns = [[series.title, series.key]];
        if (series.secondKey) columns.push([daily ? "Rafales" : "Rafale maximale", series.secondKey]);
        if (!daily) columns.push(["Minimum", `${series.key}Min`], ["Maximum", `${series.key}Max`]);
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

// Tableau complet des mesures de la période : un relevé par ligne (quotidien) ou une ligne par jour / par mois
function dataTable(points, period) {
    const daily = period === "quotidien";
    const label = daily ? "Heure" : period === "annuel" ? "Mois" : "Jour";
    const columns = daily
        ? [
            ["Température (°C)", "Temperature"], ["Point de rosée (°C)", "Dew_point"], ["Humidité (%)", "Humidity"],
            ["Pression (hPa)", "Pressure"], ["Pluie (mm)", "Rain"], ["Vent (km/h)", "WindStrength"],
            ["Rafales (km/h)", "GustStrength"], ["Direction des rafales", "GustAngle"]
        ]
        : [
            ["Température moy. (°C)", "Temperature"], ["Température min. (°C)", "TemperatureMin"], ["Température max. (°C)", "TemperatureMax"],
            ["Humidité moy. (%)", "Humidity"], ["Humidité min. (%)", "HumidityMin"], ["Humidité max. (%)", "HumidityMax"],
            ["Pression moy. (hPa)", "Pressure"], ["Pression min. (hPa)", "PressureMin"], ["Pression max. (hPa)", "PressureMax"],
            ["Pluie (mm)", "Rain"], ["Vent moy. (km/h)", "WindStrength"], ["Rafale max (km/h)", "GustStrength"]
        ];
    const headers = [label, ...columns.map(([name]) => name)];
    if (!daily) headers.push("Direction dominante des rafales");
    const rows = points.map(point => {
        const cells = [point.label, ...columns.map(([, key]) => formatCell(point.values[key]))];
        if (!daily) {
            const shares = point.values.GustShares;
            cells.push(shares ? `${DIRECTIONS[shares.indexOf(Math.max(...shares))]} (${Math.round(Math.max(...shares) * 100)} %)` : "—");
        }
        return cells;
    });
    return { headers, rows };
}

function renderDataTable(points, period) {
    const section = document.getElementById("tableau");
    const link = document.getElementById("table-link");
    const { headers, rows } = dataTable(points, period);
    const table = document.createElement("table");
    const head = table.createTHead().insertRow();
    for (const header of headers) {
        const th = document.createElement("th");
        th.textContent = header;
        head.append(th);
    }
    const body = table.createTBody();
    for (const row of rows) {
        const tr = body.insertRow();
        for (const cell of row) tr.insertCell().textContent = cell;
    }
    section.querySelector(".table-wrap").replaceChildren(table);
    section.hidden = link.hidden = !rows.length;
}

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
    const dismiss = () => {
        overlay.remove();
        document.body.classList.remove("modal-open");
        document.removeEventListener("keydown", onKey);
        card.focus();
    };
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

function makeEnlargeable(card, data) {
    if (!card.querySelector("svg")) return card;
    card.classList.add("chart-clickable");
    card.tabIndex = 0;
    card.setAttribute("role", "button");
    card.setAttribute("aria-label", `Agrandir : ${card.querySelector("h2").textContent}`);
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

let renderToken = 0;

async function render() {
    const token = ++renderToken;
    const custom = periodType.value === "personnalise";
    const monthly = byMonth.checked && (custom || periodType.value === "annuel");
    // « annuel » désigne ici l'agrégation par mois, « mensuel » l'agrégation par jour
    const period = custom || periodType.value === "annuel" ? (monthly ? "annuel" : "mensuel") : periodType.value;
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
        const dailyRows = await loadPeriod(dates);
        if (token !== renderToken) return;
        const points = buildPoints(period, dates, dailyRows);
        const measurementCount = dailyRows.reduce((total, rows) => total + (rows ? rows.length : 0), 0);
        charts.replaceChildren(
            ...SERIES.map(series => makeEnlargeable(createChart(series, points, period), chartData({ series }, points, period))),
            makeEnlargeable(createRainChart(points, period), chartData({ rain: true }, points, period)),
            makeEnlargeable(createDirectionChart(points, period), chartData({}, points, period))
        );
        renderDataTable(points, period);
        status.textContent = measurementCount
            ? `${measurementCount.toLocaleString("fr-FR")} relevés — ${description}`
            : `Aucun relevé disponible pour ${description}. Vous pouvez choisir une période ultérieure; les graphiques se rempliront lorsque les fichiers de mesures existeront.`;
        const params = custom
            ? new URLSearchParams({ periode: "personnalise", debut: rangeStart.value, fin: rangeEnd.value })
            : new URLSearchParams({ periode: periodType.value, date: selected });
        if (monthly) params.set("mois", "1");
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

setDefaultPeriod();
render();
