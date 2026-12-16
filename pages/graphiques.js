"use strict";

const DATA_ROOT = "../data";
const FIRST_DATA_YEAR = 2023;
const PERIODS = ["quotidien", "mensuel", "annuel"];
const SERIES = [
    { title: "Température", unit: "°C", color: "#ffa63d", key: "Temperature", aggregate: "average" },
    { title: "Vent et rafales", unit: "km/h", color: "#8ecbff", key: "WindStrength", secondKey: "GustStrength", aggregate: "average" },
    { title: "Pluie", unit: "mm", color: "#62d6c6", key: "Rain", aggregate: "sum" },
    { title: "Humidité", unit: "%", color: "#c8f03c", key: "Humidity", aggregate: "average" },
    { title: "Pression", unit: "hPa", color: "#d4b5ff", key: "Pressure", aggregate: "average" }
];
const SVG_NS = "http://www.w3.org/2000/svg";
const form = document.getElementById("period-form");
const periodType = document.getElementById("period-type");
const periodValue = document.getElementById("period-value");
const periodLabel = document.getElementById("period-label");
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

async function loadDay(date) {
    const response = await fetch(csvPath(date));
    if (response.status === 404) return null;
    if (!response.ok) throw new Error(`Impossible de charger ${date} (HTTP ${response.status}).`);
    return parseCsv(await response.text());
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

function aggregateDay(rows) {
    const values = {};
    for (const series of SERIES) {
        for (const key of [series.key, series.secondKey].filter(Boolean)) {
            const samples = finiteValues(rows, key);
            values[key] = series.aggregate === "sum"
                ? samples.length ? samples.reduce((sum, value) => sum + value, 0) : null
                : samples.length ? samples.reduce((sum, value) => sum + value, 0) / samples.length : null;
        }
    }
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
        const year = dates[0].slice(0, 4);
        return Array.from({ length: 12 }, (_, index) => {
            const month = pad(index + 1);
            const monthRows = dailyRows.flatMap((rows, dateIndex) =>
                dates[dateIndex].slice(5, 7) === month && rows ? rows : []
            );
            const label = new Date(Date.UTC(Number(year), index, 1))
                .toLocaleDateString("fr-FR", { month: "short", timeZone: "UTC" });
            return { label, values: monthRows.length ? aggregateDay(monthRows) : {} };
        });
    }
    return dates.map((date, index) => {
        const rows = dailyRows[index];
        return {
            label: date.slice(8, 10),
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
    const keys = [series.key, series.secondKey].filter(Boolean);
    const allValues = points.flatMap(point => keys.map(key => point.values[key]).filter(Number.isFinite));
    const card = document.createElement("article");
    card.className = "chart-card";
    const heading = document.createElement("h2");
    heading.textContent = `${series.title} (${series.unit})`;
    card.append(heading);
    if (series.secondKey) {
        const legend = document.createElement("div");
        legend.className = "legend";
        for (const [key, label, color] of [
            [series.key, "Vent moyen", series.color],
            [series.secondKey, "Rafales", "#ff7188"]
        ]) {
            const item = document.createElement("span");
            const swatch = document.createElement("i");
            swatch.style.backgroundColor = color;
            item.append(swatch, document.createTextNode(label));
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
    const padding = (maximum - minimum) * 0.1;
    minimum -= padding;
    maximum += padding;
    const y = value => margin.top + (maximum - value) / (maximum - minimum) * plotHeight;
    const x = index => margin.left + (points.length <= 1 ? plotWidth / 2 : index / (points.length - 1) * plotWidth);
    const svg = element("svg", { viewBox: `0 0 ${width} ${height}`, role: "img", "aria-label": `${series.title} en fonction du temps` });

    for (let tick = 0; tick <= 4; tick++) {
        const value = maximum - (maximum - minimum) * tick / 4;
        const yPos = margin.top + plotHeight * tick / 4;
        svg.append(element("line", { x1: margin.left, y1: yPos, x2: width - margin.right, y2: yPos, class: "grid-line" }));
        svg.append(element("text", { x: margin.left - 8, y: yPos + 4, "text-anchor": "end", class: "axis-label" }, value.toFixed(1)));
    }

    const labelEvery = Math.max(1, Math.ceil(points.length / (period === "quotidien" ? 6 : 8)));
    points.forEach((point, index) => {
        if (index % labelEvery === 0 || index === points.length - 1) {
            svg.append(element("text", { x: x(index), y: height - 12, "text-anchor": "middle", class: "axis-label" }, point.label));
        }
    });
    for (const [key, color] of [[series.key, series.color], [series.secondKey, "#ff7188"]].filter(item => item[0])) {
        let segment = [];
        const flush = () => {
            if (segment.length > 1) {
                svg.append(element("polyline", {
                    points: segment.map(point => `${point.x},${point.y}`).join(" "),
                    class: "series-line",
                    stroke: color
                }));
            }
            for (const point of segment) {
                svg.append(element("circle", { cx: point.x, cy: point.y, r: points.length > 100 ? 1.8 : 3.2, fill: color, class: "series-point" }));
            }
            segment = [];
        };
        points.forEach((point, index) => {
            const value = point.values[key];
            if (Number.isFinite(value)) segment.push({ x: x(index), y: y(value) });
            else flush();
        });
        flush();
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

async function render() {
    const period = periodType.value;
    const selected = periodValue.value;
    charts.replaceChildren();
    if (!selected || (period === "annuel" && (!/^\d{4}$/.test(selected) || Number(selected) < FIRST_DATA_YEAR || Number(selected) > 9999))) {
        status.textContent = "Choisissez une période valide.";
        return;
    }
    const dates = getDates(period, selected);
    status.textContent = `Chargement des relevés — ${formatPeriod(period, selected)}…`;
    try {
        const dailyRows = await loadPeriod(dates);
        const points = buildPoints(period, dates, dailyRows);
        const measurementCount = dailyRows.reduce((total, rows) => total + (rows ? rows.length : 0), 0);
        charts.replaceChildren(...SERIES.map(series => createChart(series, points, period)));
        status.textContent = measurementCount
            ? `${measurementCount.toLocaleString("fr-FR")} relevés — ${formatPeriod(period, selected)}`
            : `Aucun relevé disponible pour ${formatPeriod(period, selected)}. Vous pouvez choisir une période ultérieure; les graphiques se rempliront lorsque les fichiers de mesures existeront.`;
        const params = new URLSearchParams({ periode: period, date: selected });
        history.replaceState(null, "", `${location.pathname}?${params}`);
    } catch (error) {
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

setDefaultPeriod();
render();
