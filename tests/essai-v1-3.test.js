// Page Essai V1.3.1. Lancer : node --test tests/essai-v1-3.test.js
"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { cumulate, daylight, describe, quantile, rainRisks } = require("../pages/essai-v1-3.js");

test("jour et nuit, en hiver et en été", () => {
    assert.deepEqual(["2027-01-02 08:00", "2027-01-02 10:00", "2027-01-02 17:00", "2027-01-02 19:00"].map(daylight), [false, true, true, false]);
    assert.deepEqual(["2027-06-21 05:00", "2027-06-21 07:00", "2027-06-21 21:00", "2027-06-21 23:00"].map(daylight), [false, true, true, false]);
});

test("image et texte du temps", () => {
    assert.deepEqual(describe("degage", "2027-01-02 12:00"), { icon: "☀️", text: "dégagé" });
    assert.equal(describe("degage", "2027-01-02 22:00").icon, "🌙");
    assert.deepEqual(describe("couvert-pluie", "2027-01-02 12:00"), { icon: "🌧️", text: "couvert, pluie possible" });
    assert.equal(describe("nuageux-averses", "2027-01-02 12:00").text, "nuageux, averses possibles");
});

test("scénarios : fourchette, risques de pluie et cumul", () => {
    assert.equal(quantile([3, 1, 2, 4, 5], 0.5), 3);
    assert.equal(quantile([0, 10], 0.1), 1);
    const rain = Array.from({ length: 25 }, (_, hour) => [0, hour === 3 ? 0.1 : 0, hour < 10 ? 0.1 : 0, hour === 24 ? 9 : 0.25]);
    assert.deepEqual(rainRisks(rain), [75, 50, 25]); // la 25e heure ne compte pas
    assert.deepEqual(cumulate([[1, 0], [2, 1], [5, 5]]), [[0, 0], [1, 0], [3, 1]]);
});
