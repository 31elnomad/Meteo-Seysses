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
        this.style = {};
        this.value = "";
    }

    append(...children) { this.children.push(...children); }
    replaceChildren(...children) { this.children = children; }
    addEventListener() {}
    removeAttribute(name) { delete this.attributes[name]; }
    setAttribute(name, value) { this.attributes[name] = String(value); }
}

const elements = new Map();
const document = {
    getElementById(id) {
        if (!elements.has(id)) elements.set(id, new Element(id));
        return elements.get(id);
    },
    createElement: name => new Element(name),
    createElementNS: (namespace, name) => new Element(name),
    createTextNode: text => ({ name: "#text", textContent: text })
};
const context = vm.createContext({
    document,
    location: { search: "", pathname: "/pages/graphiques.html" },
    history: { replaceState() {} },
    URLSearchParams,
    fetch: async () => ({ status: 404, ok: false })
});
const source = fs.readFileSync(path.join(__dirname, "../pages/graphiques.js"), "utf8");
vm.runInContext(source + "\nglobalThis.chartTest = { SERIES, buildPoints, createChart };", context);
const { SERIES, buildPoints, createChart } = context.chartTest;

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
        for (const series of SERIES) {
            const chart = createChart(series, points, period);
            assert.equal(find(chart, "rect").length, 2, `${period} ${series.key}`);
            assert.equal(find(chart, "linearGradient").length, 2, `${period} ${series.key}`);
            assert.ok(find(chart, "title").some(title => title.textContent.includes(series.unit)));
        }
        const wind = createChart(SERIES[1], points, period);
        assert.ok(find(wind, "#text").some(text => text.textContent === "Rafale maximale"));
        assert.ok(find(wind, "title").some(title => title.textContent.startsWith("Rafale maximale")));
    }

    const points = rows.map((day, index) => ({ label: String(index), values: day[0] }));
    const dailyWind = createChart(SERIES[1], points, "quotidien");
    assert.equal(find(dailyWind, "rect").length, 0);
    assert.ok(find(dailyWind, "#text").some(text => text.textContent === "Rafales"));
    const dailyTemperature = createChart(SERIES[0], points, "quotidien");
    assert.equal(find(dailyTemperature, "rect").length, 0);
    assert.ok(find(dailyTemperature, "#text").some(text => text.textContent === "Point de rosée"));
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
    assert.equal(find(createChart(SERIES[0], points, "mensuel"), "rect").length, 1);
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
    const expected = [
        ["#3b82f6", "#f3f4f6", "#ef5350"],
        ["#ffffff", "#a9d8fa", "#1766b1"],
        ["#ffffff", "#b9e8c5", "#287a3e"],
        ["#ffffff", "#d9c6f4", "#7650a8"]
    ];
    for (const [index, series] of SERIES.entries()) {
        for (const period of ["mensuel", "annuel"]) {
            const chart = createChart(series, points, period);
            const stops = find(chart, "stop").map(stop => stop.attributes["stop-color"]);
            assert.deepEqual(stops, [...expected[index]].reverse());
            const legend = find(chart, "i").find(item => item.className === "legend-range");
            assert.equal(legend.style.background, `linear-gradient(to top, ${expected[index].join(", ")})`);
        }
    }
});
