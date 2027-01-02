// Pages Cours et Méthode, sans navigateur. Lancer : node --test tests/cours.test.js
"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const ROOT = path.join(__dirname, "..");
const { DEMOS, lineError, rainScores, read } = require("../pages/cours.js");
const { search } = require("../pages/methode.js");
const page = name => fs.readFileSync(path.join(ROOT, "pages", name), "utf8");
const data = JSON.parse(fs.readFileSync(path.join(ROOT, "data/cours.json"), "utf8"));

test("chaque essai se dessine, à toutes les positions des curseurs", () => {
    const used = [...page("cours.html").matchAll(/data-demo="(\w+)"/g)].map(m => m[1]);
    assert.deepEqual(used.sort(), Object.keys(DEMOS).sort());
    used.forEach(name => {
        const demo = DEMOS[name](data);
        (demo.buttons || [[undefined]]).forEach(([which]) => {
            const places = demo.sliders.length ? [...Array(demo.sliders[0].max + 1).keys()] : [0];
            places.forEach(at => {
                const [picture, text] = demo.draw([at, ...demo.sliders.slice(1).map(s => s.value)], which);
                assert.ok(picture.startsWith("<svg") && !/NaN|undefined/.test(picture + text), `${name} ${at}`);
            });
        });
    });
});

test("chaque chiffre du texte et chaque lien entre cours existent", () => {
    const html = page("cours.html"), ids = new Set([...html.matchAll(/\bid="([\w-]+)"/g)].map(m => m[1]));
    [...html.matchAll(/data-value="([\w.]+)"/g)].filter(m => m[1] !== "arbres.meilleur").forEach(m => assert.equal(typeof read(data, m[1]), "number", m[1]));
    [...html.matchAll(/href="#([\w-]+)"/g), ...page("methode.html").matchAll(/cours\.html#([\w-]+)/g)].forEach(m => assert.ok(ids.has(m[1]), m[1]));
});

test("scores des essais", () => {
    assert.equal(lineError([[0, 1], [1, 2]], 1, 1), 0);
    assert.deepEqual(rainScores([6, 2, 2]), { pod: 0.75, far: 0.25, csi: 0.6 });
    assert.equal(rainScores([0, 5, 0]).far, 0);
});

test("recherche : sans accents, titres d'abord, un résultat par endroit", () => {
    const blocks = [{ title: "Scores", target: "a", text: "La pénalité des rafales" }, { title: "Rafales", target: "b", text: "Un maximum" }, { title: "Scores", target: "a", text: "Encore les rafales" }];
    assert.deepEqual(search(blocks, "Rafales").map(r => r.target), ["b", "a"]);
    assert.deepEqual(search(blocks, "penalite").map(r => r.target), ["a"]);
    assert.deepEqual(search(blocks, "r"), []);
});
