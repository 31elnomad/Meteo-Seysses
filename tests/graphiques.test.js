// Page Observations et heure de Paris, sans navigateur : une fausse page suffit aux calculs et aux graphiques.
// Lancer : node --test
"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

class Element {
    constructor(name) {
        this.name = name;
        this.children = [];
        this.attributes = {};
        this.dataset = {};
        this.style = { setProperty(name, value) { this[name] = value; } };
        this.classList = { add() {}, remove() {}, toggle() {}, contains: () => false };
        this.value = "";
    }

    append(...children) { this.children.push(...children); }
    prepend(...children) { this.children.unshift(...children); }
    replaceChildren(...children) { this.children = children; }
    addEventListener() {}
    closest() { return new Element("div"); }
    // Recherche par balise ; une classe écrite dans le HTML (« .table-wrap ») est créée à la demande
    querySelectorAll(name) { return find(this, name); }
    querySelector(name) { return find(this, name)[0] || (name.startsWith(".") ? this.add(name) : null); }
    remove() {}
    after() {}
    // Tableaux HTML
    createTHead() { return this.add("thead"); }
    createTBody() { return this.add("tbody"); }
    insertRow() { return this.add("tr"); }
    insertCell() { return this.add("td"); }
    add(name) { const child = new Element(name); this.append(child); return child; }
    removeAttribute(name) { delete this.attributes[name]; }
    setAttribute(name, value) { this.attributes[name] = String(value); }
}

const elements = new Map();
const document = {
    getElementById(id) {
        if (!elements.has(id)) elements.set(id, new Element(id));
        return elements.get(id);
    },
    querySelectorAll: () => [],
    createElement: name => new Element(name),
    createElementNS: (namespace, name) => new Element(name),
    createTextNode: text => ({ name: "#text", textContent: text })
};
const context = vm.createContext({
    document,
    location: { search: "", pathname: "/pages/graphiques.html" },
    history: { replaceState() {} },
    URLSearchParams,
    // les vrais fichiers de data/ ; 404 s'ils n'existent pas
    fetch: async url => {
        const file = path.join(__dirname, "../pages", url.split("?")[0]);
        const found = fs.existsSync(file);
        return { status: found ? 200 : 404, ok: found, text: async () => found ? fs.readFileSync(file, "utf8") : "" };
    }
});
const source = ["heure.js", "graphiques.js"].map(name => fs.readFileSync(path.join(__dirname, "../pages", name), "utf8")).join("\n");
vm.runInContext(source + "\nglobalThis.chartTest = { SERIES, PARIS, buildPoints, createChart, lowWindData, markAlerts, render, shownExtras, setAlerts: list => { sensorAlerts = list; } };", context);
const { PARIS, buildPoints, createChart, lowWindData, markAlerts, render, shownExtras, setAlerts } = context.chartTest;
const series = Object.fromEntries(context.chartTest.SERIES.map(item => [item.key, item]));
const BANDS = ["Temperature", "WindStrength", "Humidity", "Pressure"]; // graphiques avec bandes minimum → maximum

function find(node, name) {
    return [
        ...(node.name === name ? [node] : []),
        ...(node.children || []).flatMap(child => find(child, name))
    ];
}

test("les moyennes, extrêmes et rafales maximales sont calculés par jour et par mois", () => {
    const dates = ["2026-01-01", "2026-01-02", "2026-02-01"];
    const rows = [
        [
            { Temperature: 4, Humidity: 50, Pressure: 1000, WindStrength: 2, GustStrength: 3 },
            { Temperature: 10, Humidity: 80, Pressure: 1020, WindStrength: 8, GustStrength: 19 }
        ],
        [{ Temperature: 16, Humidity: 20, Pressure: 990, WindStrength: 5, GustStrength: 9 }],
        [{ Temperature: -2, Humidity: 0, Pressure: 1010, WindStrength: 0, GustStrength: 0 }]
    ];
    const daily = buildPoints("mensuel", dates, rows);
    assert.equal(daily[0].values.Temperature, 7);
    assert.equal(daily[0].values.TemperatureMin, 4);
    assert.equal(daily[0].values.TemperatureMax, 10);
    assert.equal(daily[0].values.GustStrength, 19);
    assert.equal(daily[2].values.HumidityMin, 0);
    assert.equal(daily[2].values.WindStrengthMax, 0);

    const monthly = buildPoints("annuel", dates, rows);
    assert.equal(monthly[0].values.Temperature, 10);
    assert.equal(monthly[0].values.TemperatureMin, 4);
    assert.equal(monthly[0].values.TemperatureMax, 16);
    assert.equal(monthly[0].values.Humidity, 50);
    assert.equal(monthly[0].values.HumidityMin, 20);
    assert.equal(monthly[0].values.HumidityMax, 80);
    assert.equal(monthly[0].values.PressureMin, 990);
    assert.equal(monthly[0].values.PressureMax, 1020);
    assert.equal(monthly[0].values.WindStrength, 5);
    assert.equal(monthly[0].values.WindStrengthMin, 2);
    assert.equal(monthly[0].values.WindStrengthMax, 8);
    assert.equal(monthly[0].values.GustStrength, 19);
    assert.equal(monthly[1].values.GustStrength, 0);
});

test("les bandes et la rafale maximale ne modifient pas les graphiques quotidiens", () => {
    const dates = ["2026-01-01", "2026-01-02"];
    const rows = [
        [{ Temperature: 2, Humidity: 30, Pressure: 1000, WindStrength: 1, GustStrength: 7 }],
        [{ Temperature: 8, Humidity: 90, Pressure: 1030, WindStrength: 6, GustStrength: 12 }]
    ];
    for (const period of ["mensuel", "annuel"]) {
        const periodDates = period === "annuel" ? ["2026-01-01", "2026-02-01"] : dates;
        const points = buildPoints(period, periodDates, rows);
        for (const key of BANDS) {
            const chart = createChart(series[key], points, period);
            assert.equal(find(chart, "rect").length, 2, `${period} ${key}`);
            assert.equal(find(chart, "linearGradient").length, 2, `${period} ${key}`);
            assert.ok(find(chart, "title").some(title => title.textContent.includes(series[key].unit)));
        }
        const wind = createChart(series.WindStrength, points, period);
        assert.ok(find(wind, "#text").some(text => text.textContent === "Rafale maximale"));
        assert.ok(find(wind, "title").some(title => title.textContent.startsWith("Rafale maximale")));
    }

    const points = rows.map((day, index) => ({ label: String(index), values: day[0] }));
    const dailyWind = createChart(series.WindStrength, points, "quotidien");
    assert.equal(find(dailyWind, "rect").length, 0);
    assert.ok(find(dailyWind, "#text").some(text => text.textContent === "Rafales (max. sur 30 min)"));
    // le point de rosée ne s'affiche que si son bouton est activé
    const showsDewPoint = () => find(createChart(series.Temperature, points, "quotidien"), "#text").some(text => text.textContent === "Point de rosée");
    assert.equal(find(createChart(series.Temperature, points, "quotidien"), "rect").length, 0);
    shownExtras.clear();
    assert.equal(showsDewPoint(), false);
    shownExtras.add("rosee");
    assert.equal(showsDewPoint(), true);
    shownExtras.clear();
});

test("les données absentes ne deviennent pas des valeurs zéro", () => {
    const points = buildPoints("mensuel", ["2026-01-01", "2026-01-02"], [
        [{ Temperature: 10, WindStrength: 0 }],
        [{ Temperature: "", WindStrength: "", GustStrength: "" }]
    ]);
    assert.equal(points[0].values.WindStrengthMin, 0);
    assert.equal(points[0].values.GustStrength, null);
    assert.equal(points[1].values.Temperature, null);
    assert.equal(points[1].values.TemperatureMin, null);
    assert.equal(find(createChart(series.Temperature, points, "mensuel"), "rect").length, 1);
});

test("les couleurs des bandes et leurs légendes correspondent à chaque mesure", () => {
    const points = [{
        label: "01",
        values: {
            Temperature: 10, TemperatureMin: 5, TemperatureMax: 15,
            WindStrength: 5, WindStrengthMin: 0, WindStrengthMax: 10,
            Humidity: 50, HumidityMin: 20, HumidityMax: 80,
            Pressure: 1010, PressureMin: 1000, PressureMax: 1020
        }
    }];
    const expected = {
        Temperature: ["#3b82f6", "#f3f4f6", "#ef5350"],
        WindStrength: ["#ffffff", "#a9d8fa", "#1766b1"],
        Humidity: ["#ffffff", "#b9e8c5", "#287a3e"],
        Pressure: ["#ffffff", "#d9c6f4", "#7650a8"]
    };
    for (const [key, colors] of Object.entries(expected)) {
        for (const period of ["mensuel", "annuel"]) {
            const chart = createChart(series[key], points, period);
            const stops = find(chart, "stop").map(stop => stop.attributes["stop-color"]);
            assert.deepEqual(stops, [...colors].reverse());
            const legend = find(chart, "i").find(item => item.className === "legend-range");
            assert.equal(legend.style.background, `linear-gradient(to top, ${colors.join(", ")})`);
        }
    }
});

test("les ruptures d'un capteur sont placées au bon jour, sur son graphique seulement", () => {
    const dates = Array.from({ length: 10 }, (_, i) => `2026-01-${String(i + 1).padStart(2, "0")}`);
    const points = buildPoints("mensuel", dates, dates.map((_, i) => [{ Temperature: i, Humidity: 50 + i }]));
    setAlerts([{ cle: "T", etat: "rupture", debut: "2026-01-08", fin: "2026-01-20", rupture: "2026-01-06" }]);
    const marks = (key, sensor) => {
        const card = markAlerts(createChart(series[key], points, "mensuel"), [sensor], dates, "mensuel"), { left, width } = find(card, "svg")[0].plot;
        return ["line", "rect"].flatMap(name => find(card, name)).filter(node => node.attributes.class === "sensor-alert")
            .map(node => (Number(node.attributes.x1 ?? node.attributes.x) - left) / width * dates.length);
    };
    assert.deepEqual(marks("Temperature", "T").map(Math.round), [5, 7]); // début du 6e jour, puis du 8e
    assert.deepEqual(marks("Humidity", "H"), []);
    setAlerts([]);
});

test("le vent faible est compté par jour, par semaine ou par mois", () => {
    const day = [{ WindStrength: 0 }, { WindStrength: 1 }, { WindStrength: 2 }, { WindStrength: "" }];
    const days = count => Array.from({ length: count }, (_, i) => new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10));
    const calm = new Map([["2026-01-01", 40], ["2026-01-02", 20]]);
    const month = lowWindData(days(31), [day, null, ...Array(29).fill(day)], calm, "mensuel");
    assert.equal(month.length, 31);
    assert.deepEqual([Math.round(month[0].low), month[0].calm, month[1].low, month[2].calm], [67, 40, null, null]);
    const weeks = lowWindData(days(90), Array(90).fill(day), calm, "mensuel");
    assert.deepEqual([weeks.length, weeks[0].calm, weeks[12].to], [13, 30, 89]);
    assert.deepEqual(Array.from(lowWindData(days(90), Array(90).fill(day), calm, "annuel"), bin => [bin.from, bin.to]).join("|"), "0,30|31,58|59,89");
});

test("la page entière se dessine avec de vrais relevés, pour chaque période", async () => {
    const value = (id, text) => { document.getElementById(id).value = text; };
    for (const [period, date] of [["quotidien", "2026-01-15"], ["mensuel", "2026-01"], ["annuel", "2025"], ["personnalise", ""]]) {
        value("period-type", period);
        value("period-value", date);
        value("range-start", "2026-01-10");
        value("range-end", "2026-01-20");
        await render();
        // en cas d'erreur, la page vide les graphiques et écrit le message ici
        assert.match(document.getElementById("status").textContent, /^\d.* relevés — /, period);
        assert.ok(find(document.getElementById("charts"), "svg").length >= 6, period);
    }
});

test("l'heure de Paris est juste, changements d'heure compris", () => {
    assert.equal(PARIS.time("2026-01-15 12:00"), Date.UTC(2026, 0, 15, 11));
    assert.equal(PARIS.time("2026-07-15 12:00"), Date.UTC(2026, 6, 15, 10));
    assert.equal(PARIS.day(Date.UTC(2026, 11, 31, 23, 30)), "2027-01-01");
    // 29 mars 2026 : de 1 h 59 on passe à 3 h ; 25 octobre 2026 : 2 h revient deux fois
    assert.deepEqual([0, 1].map(hour => PARIS.hour(Date.UTC(2026, 2, 29, hour))), [1, 3]);
    assert.deepEqual([0, 1, 2].map(hour => PARIS.hour(Date.UTC(2026, 9, 25, hour))), [2, 2, 3]);
    assert.equal(PARIS.time("2026-10-25 02:00"), Date.UTC(2026, 9, 25, 0));
});
