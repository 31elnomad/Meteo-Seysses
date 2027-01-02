// Page Essai V1.3.1 : dernière prévision avec le temps de chaque heure, et scores du rejeu de 2026 (scripts/forecast_v131.py)
"use strict";

const SKIES = { degage: ["☀️", "dégagé"], nuageux: ["⛅", "nuageux"], couvert: ["☁️", "couvert"] };
const VERSIONS = { v111: "V1.1.1", v116: "V1.1.6", v122: "V1.2.2", v131: "V1.3.1" };
const VARIABLES = { Temperature: "Température (°C)", Humidity: "Humidité (%)", Pressure: "Pression (hPa)", WindStrength: "Vent (km/h)", GustStrength: "Rafales (km/h)", Rain: "Pluie (mm)" };
const WEATHERS = { couvert: "Couvert", pluie: "Pluie", averses: "Nuages d'averses (CB, TCU)" };
const SPANS = { "1-3": "1 à 3 h", "4-6": "4 à 6 h", "7-12": "7 à 12 h", "13-24": "13 à 24 h" };
const french = (value, digits) => value.toFixed(digits).replace(".", ",");

// Fait-il jour à Seysses ? Hauteur du soleil, à partir du jour de l'année et de l'heure de Paris « AAAA-MM-JJ HH:MM »
function daylight(text) {
    const [year, month, day, hour] = text.split(/[- :]/).map(Number);
    const summer = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Paris", hour: "2-digit", hourCycle: "h23" }).format(new Date(Date.UTC(year, month - 1, day, 12))) === "14";
    const rank = (Date.UTC(year, month - 1, day) - Date.UTC(year, 0, 1)) / 86400000;
    const tilt = -23.44 * Math.cos(2 * Math.PI * (rank + 10) / 365) * Math.PI / 180, place = 43.5 * Math.PI / 180;
    const angle = (hour - (summer ? 2 : 1) + 1.31 / 15 - 12) * Math.PI / 12;
    return Math.sin(place) * Math.sin(tilt) + Math.cos(place) * Math.cos(tilt) * Math.cos(angle) > -0.015;
}

// Image et texte d'un temps : « couvert-pluie » -> nuage de pluie, « couvert, pluie possible »
function describe(weather, hour) {
    const [sky, event] = weather.split("-");
    let [icon, text] = SKIES[sky];
    if (sky === "degage" && !daylight(hour)) icon = "🌙";
    if (sky === "nuageux" && !daylight(hour)) icon = "☁️";
    if (event === "pluie") [icon, text] = ["🌧️", `${text}, pluie possible`];
    if (event === "averses") [icon, text] = ["🌦️", `${text}, averses possibles`];
    return { icon, text };
}

function cell(name, text, best = false) {
    const node = document.createElement(name);
    node.textContent = text;
    if (best) node.className = "best";
    return node;
}

function fill(table, head, rows) {
    const line = (name, cells) => { const row = document.createElement("tr"); row.append(...cells.map((value, i) => value instanceof Node ? value : cell(i && name === "td" ? "td" : "th", value))); return row; };
    const top = document.createElement("thead"), body = document.createElement("tbody");
    top.append(line("th", head));
    body.append(...rows.map(cells => line("td", cells)));
    table.replaceChildren(top, body);
}

function showForecast(data) {
    const now = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Paris", dateStyle: "short", timeStyle: "short" }).format(new Date());
    const [day, hour] = data.emission.split(" ");
    document.getElementById("status").textContent = `Prévision du ${day.split("-").reverse().join("/")} à ${Number(hour.slice(0, 2))} h`;
    document.getElementById("hours").replaceChildren(...data.lignes.map(row => {
        const item = document.createElement("li"), icon = cell("span", ""), { icon: image, text } = describe(row.temps, row.heure);
        icon.className = "icon";
        icon.textContent = image;
        icon.setAttribute("aria-hidden", "true");
        if (row.heure.slice(0, 13) < now.slice(0, 13)) item.className = "past";
        item.append(`${Number(row.heure.slice(11, 13))} h`, icon, text, document.createElement("br"), cell("strong", `${french(row.Temperature, 1)} °C`), document.createElement("br"), `pluie ${row.RainChance} %`, document.createElement("br"), `nuages ${Math.round(row.CloudCover)}/8`);
        return item;
    }));
}

function showReplay(data) {
    fill(document.getElementById("weather"), ["", ...Object.values(SPANS)], Object.entries(WEATHERS).map(([key, name]) => [name, ...Object.keys(SPANS).map(span => {
        const { v131, persistance } = data.temps[key][span];
        return `${v131[0]} % (${persistance[0]})`;
    })]));
    const select = document.getElementById("group");
    const draw = () => fill(document.getElementById("errors"), ["", ...Object.values(VERSIONS)], Object.entries(VARIABLES).map(([key, name]) => {
        const scores = data.variables[key][select.value], best = Math.min(...Object.values(scores));
        return [name, ...Object.keys(VERSIONS).map(version => cell("td", french(scores[version], 2), scores[version] === best))];
    }));
    select.addEventListener("change", draw);
    draw();
    document.getElementById("replay").hidden = false;
}

async function load(path) {
    const answer = await fetch(path, { cache: "no-cache" });
    return answer.ok ? answer.json() : null;
}

async function init() {
    const [forecast, replay] = await Promise.all(["v1-3-1/derniere.json", "essai-v1-3-1.json"].map(name => load(`../data/previsions/${name}`).catch(() => null)));
    if (forecast) showForecast(forecast);
    else document.getElementById("status").textContent = "Pas encore de prévision : la première arrive au prochain départ (0, 6, 12 ou 18 h).";
    if (replay) showReplay(replay);
}

if (typeof document !== "undefined") init();
if (typeof module !== "undefined") module.exports = { daylight, describe };
