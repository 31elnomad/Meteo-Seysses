// Page de la V1.3.1, de la V1.3.2 (?version=v132) et de la V1.3.3 (?version=v133) : prévision immédiate (scripts/pi_v131.py), prévision sur 24 h (forecast_v131.py), 25 scénarios
// (membres_v131.py) et scores du rejeu de 2026
"use strict";

const SKIES = { degage: ["☀️", "dégagé"], nuageux: ["⛅", "nuageux"], couvert: ["☁️", "couvert"] };
const PAGES = {
    v131: { folder: "v1-3-1", title: "V1.3.1 : avec les METAR" },
    v132: { folder: "v1-3-2", title: "V1.3.2 : la V1.2.2 et les METAR" },
    v133: { folder: "v1-3-3", title: "V1.3.3 : METAR et stations proches" }
};
const ASKED = typeof location !== "undefined" ? new URLSearchParams(location.search).get("version") : null, CHOSEN = PAGES[ASKED] ? ASKED : "v131";
const NEW = { v131: {}, v132: { v132: "V1.3.2" }, v133: { v132: "V1.3.2", v133: "V1.3.3" } }[CHOSEN];
// la V1.1.6 laisse sa place à la V1.3.3 : six colonnes ne tiennent pas sur un téléphone
const OLD = CHOSEN === "v133" ? {} : { v116: "V1.1.6" };
const VERSIONS = { v111: "V1.1.1", ...OLD, v122: "V1.2.2", v131: "V1.3.1", ...NEW };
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

const parisNow = () => new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Paris", dateStyle: "short", timeStyle: "short" }).format(new Date());

// Une case : heure, image, temps, température (et sa fourchette), pluie et nuages
function hourCard(row, label, past, range) {
    const item = document.createElement("li"), icon = cell("span", ""), { icon: image, text } = describe(row.temps, row.heure);
    icon.className = "icon";
    icon.textContent = image;
    icon.setAttribute("aria-hidden", "true");
    if (past) item.className = "past";
    item.append(label, icon, text, document.createElement("br"), cell("strong", `${french(row.Temperature, 1)} °C`), document.createElement("br"));
    if (range) item.append(range, document.createElement("br"));
    item.append(`pluie ${row.RainChance} %`, document.createElement("br"), `nuages ${Math.round(row.CloudOctas)}/8`);
    return item;
}

// Valeur sous laquelle se trouvent `share` des scénarios (interpolée)
function quantile(values, share) {
    const sorted = [...values].sort((a, b) => a - b), place = share * (sorted.length - 1), low = Math.floor(place);
    return sorted[low] + (place - low) * ((sorted[low + 1] ?? sorted[low]) - sorted[low]);
}

// Part des scénarios (%) dont la pluie sur 24 h atteint chaque seuil
function rainRisks(rain) {
    const totals = rain[0].map((_, k) => rain.slice(0, 24).reduce((sum, hour) => sum + hour[k], 0));
    return [0.1, 1, 5].map(limit => Math.round(100 * totals.filter(total => total >= limit - 1e-6).length / totals.length));
}

function showPi(data) {
    const now = parisNow(), [, last] = [data.lignes[0], data.lignes[data.lignes.length - 1]];
    const old = last.heure < now;
    document.getElementById("pi-status").textContent = old ? "La dernière prévision immédiate est trop ancienne." : `Départ de ${Number(data.lignes[0].heure.slice(11, 13))} h, une case par demi-heure. Le risque de pluie porte sur 15 minutes : il est donc plus faible que celui d'une heure entière.`;
    if (!old) document.getElementById("pi-hours").replaceChildren(...data.lignes.filter((_, i) => i && i % 2 === 0).map(row => hourCard(row, row.heure.slice(11).replace(":", " h "), row.heure < now)));
}

const SVG = "http://www.w3.org/2000/svg";
function shape(name, attributes, text) {
    const node = document.createElementNS(SVG, name);
    Object.entries(attributes).forEach(([key, value]) => node.setAttribute(key, value));
    if (text !== undefined) node.textContent = text;
    return node;
}

// Un graphique de scénarios. members : [échéance][scénario] ; main : la prévision
function memberChart(title, hours, members, main, least, most) {
    const W = 380, H = 210, left = 34, right = 8, top = 8, bottom = 24, all = [...members.flat(), ...main];
    let low = least ?? Math.floor(Math.min(...all)), high = most ?? Math.max(Math.ceil(Math.max(...all)), low + 1);
    const step = [1, 2, 5, 10, 20, 50].find(size => (high - low) / size <= 6) || 100;
    low = Math.floor(low / step) * step;
    high = Math.ceil(high / step) * step;
    const x = i => left + i * (W - left - right) / (hours.length - 1), y = value => top + (high - value) * (H - top - bottom) / (high - low);
    const path = values => values.map((value, i) => `${i ? "L" : "M"}${x(i).toFixed(1)} ${y(value).toFixed(1)}`).join("");
    const figure = document.createElement("figure"), svg = shape("svg", { viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": `${title} : 25 scénarios et la prévision, sur 24 h` });
    figure.className = "chart";
    for (let value = low; value <= high + 1e-9; value += step) svg.append(shape("line", { x1: left, x2: W - right, y1: y(value), y2: y(value), stroke: "#3b4652" }), shape("text", { x: left - 5, y: y(value) + 4, "text-anchor": "end", "font-size": 11, fill: "#b7c0ca" }, String(value)));
    hours.forEach((hour, i) => { if (i % 6 === 0) svg.append(shape("text", { x: x(i), y: H - 7, "text-anchor": i ? i === hours.length - 1 ? "end" : "middle" : "start", "font-size": 11, fill: "#b7c0ca" }, `${Number(hour.slice(11, 13))} h`)); });
    members[0].forEach((_, k) => svg.append(shape("path", { d: path(members.map(hour => hour[k])), fill: "none", stroke: "#8ecbff", "stroke-opacity": 0.35, "stroke-width": 1 })));
    svg.append(shape("path", { d: path(main), fill: "none", stroke: "#ffc53d", "stroke-width": 2.5 }));
    figure.append(cell("h3", title), svg);
    return figure;
}

// Pluie cumulée : [échéance][scénario] -> cumul depuis le départ
const cumulate = rows => { const total = rows[0].map(() => 0); return [rows[0].map(() => 0), ...rows.slice(0, -1).map(row => row.map((value, k) => total[k] += value))]; };

function showMembers(data, forecast) {
    const hours = forecast.lignes.map(row => row.heure), { Temperature, Rain, CloudOctas } = data.scenarios, risks = rainRisks(Rain);
    document.getElementById("members-note").textContent = `Pluie sur 24 h : ${risks[0]} % de risque d'avoir 0,1 mm ou plus, ${risks[1]} % pour 1 mm, ${risks[2]} % pour 5 mm.`;
    document.getElementById("member-charts").replaceChildren(
        memberChart("Température (°C)", hours, Temperature, forecast.lignes.map(row => row.Temperature)),
        memberChart("Pluie cumulée (mm)", hours, cumulate(Rain), cumulate(forecast.lignes.map(row => [row.Rain])).map(row => row[0]), 0),
        memberChart("Nuages à Blagnac (huitièmes)", hours, CloudOctas, forecast.lignes.map(row => row.CloudOctas), 0, 8));
    document.getElementById("members").hidden = false;
}

const PI_BANDS = ["1re heure", "2 à 3 h", "4 à 6 h"], PI_VERSIONS = { ...VERSIONS, persistance: "Rien ne change" };
function showPiScores(data) {
    const parts = [["rejeu", CHOSEN !== "v131" ? "Octobre à décembre 2026, rejoués" : "Année 2026 rejouée"], ["direct", "En direct"]].filter(([key]) => data[key]), select = document.getElementById("pi-part");
    select.replaceChildren(...parts.map(([key, label]) => new Option(label, key)));
    const draw = () => {
        const { scores, departs } = data[select.value];
        document.getElementById("pi-note").textContent = `RMSE sur ${departs} départs, un par heure : plus petit est meilleur. En vert : la meilleure.${select.value === "direct" ? " Encore trop peu de départs pour conclure avant plusieurs semaines. Les premiers sont reconstitués." : ""}`;
        document.getElementById("pi-errors").replaceChildren(...PI_BANDS.map((band, k) => {
            const wrap = document.createElement("div"), table = document.createElement("table");
            wrap.className = "wrap";
            fill(table, [band, ...Object.values(PI_VERSIONS)], Object.entries(VARIABLES).filter(([key]) => scores[key]).map(([key, name]) => {
                const digits = key === "Rain" ? 3 : 2, values = Object.keys(PI_VERSIONS).map(version => scores[key][version][k]), best = Math.min(...values.filter(value => value !== null));
                return [name, ...values.map(value => cell("td", value === null ? "—" : french(value, digits), value === best))];
            }));
            wrap.append(table);
            return wrap;
        }));
    };
    select.addEventListener("change", draw);
    draw();
    document.getElementById("pi-replay").hidden = false;
}

function showMemberScores(data) {
    const labels = { v11: "V1.1.1", ...OLD, v121: "V1.2.2", v131: "V1.3.1", ...NEW }, names = Object.keys(labels), rows = [...Object.entries({ ...VARIABLES, WindAngle: "Direction (°)", RainTotal: "Pluie sur 24 h (mm)" }).map(([key, name]) => [name, data.erreur[key], key === "Rain" ? 3 : 2]),
        ["Risque de 0,1 mm sur 24 h", data.risques.pluie01, 3], ["Risque de 1 mm", data.risques.pluie1, 3], ["Risque de 5 mm", data.risques.pluie5, 3]];
    fill(document.getElementById("member-errors"), ["", ...names.map(name => labels[name])], rows.map(([name, scores, digits]) => [name, ...names.map(key => cell("td", french(scores[key], digits), scores[key] === Math.min(...names.map(other => scores[other]))))]));
    document.getElementById("member-spread").textContent = `La fourchette « 8 cas sur 10 » devrait contenir 80 % des observations. Elle en contient ${data.erreur.Temperature.dans} % pour la température${data.nuages ? ` et ${data.nuages.dans} % pour les nuages` : `, ${data.erreur.Pressure.dans} % pour la pression et ${data.erreur.WindStrength.dans} % pour le vent`}.${data.erreur.Temperature.dans < 78 ? " En dessous, les scénarios sont un peu trop serrés." : ""}`;
    document.getElementById("member-scores").hidden = false;
}

function showForecast(data, members) {
    const now = parisNow(), ranges = members && members.emission === data.emission ? members.scenarios.Temperature.map(values => `${Math.round(quantile(values, 0.1))} à ${Math.round(quantile(values, 0.9))} °C`) : [];
    const [day, hour] = data.emission.split(" ");
    document.getElementById("status").textContent = `Prévision du ${day.split("-").reverse().join("/")} à ${Number(hour.slice(0, 2))} h`;
    document.getElementById("hours").replaceChildren(...data.lignes.map((row, i) => hourCard(row, `${Number(row.heure.slice(11, 13))} h`, row.heure.slice(0, 13) < now.slice(0, 13), ranges[i])));
}

function showReplay(data) {
    if (data.temps) fill(document.getElementById("weather"), ["", ...Object.values(SPANS)], Object.entries(WEATHERS).map(([key, name]) => [name, ...Object.keys(SPANS).map(span => {
        const { v131, persistance } = data.temps[key][span];
        return `${v131[0]} % (${persistance[0]})`;
    })]));
    const select = document.getElementById("group");
    const draw = () => {
        const proven = gains => Object.entries(gains).filter(([, groups]) => groups[select.value][1] > 0).map(([key, groups]) => `${VARIABLES[key].replace(/ \(.*/, "").toLowerCase()} ${french(groups[select.value][0], 0)} %`).join(", ") || "aucun";
        if (data.gains) document.getElementById("gain-note").textContent = `Gains prouvés face à la V1.2.2 : ${proven(data.gains)}.${data.gains_v132 ? ` Face à la V1.3.2 : ${proven(data.gains_v132)}.` : ""}`;
        fill(document.getElementById("errors"), ["", ...Object.values(VERSIONS)], Object.entries(VARIABLES).map(([key, name]) => {
        const scores = data.variables[key][select.value], best = Math.min(...Object.keys(VERSIONS).map(version => scores[version]));
        return [name, ...Object.keys(VERSIONS).map(version => cell("td", french(scores[version], 2), scores[version] === best))];
        }));
    };
    select.addEventListener("change", draw);
    draw();
    document.getElementById("replay").hidden = false;
}

async function load(path) {
    const answer = await fetch(path, { cache: "no-cache" });
    return answer.ok ? answer.json() : null;
}

async function init() {
    const { folder, title } = PAGES[CHOSEN];
    document.getElementById("title").textContent = title;
    document.title = `${title} | Météo Seysses`;
    document.querySelectorAll("[data-only]").forEach(node => { node.hidden = !node.dataset.only.split(" ").includes(CHOSEN); });
    document.querySelectorAll("[data-version-choice]").forEach(button => {
        button.setAttribute("aria-pressed", String(button.dataset.versionChoice === CHOSEN));
        button.addEventListener("click", () => { location.search = button.dataset.versionChoice === "v131" ? "" : `?version=${button.dataset.versionChoice}`; });
    });
    const names = [`${folder}/derniere.json`, `essai-${folder}.json`, `${folder}/derniers-membres.json`, `${folder}/scores-membres.json`, `pi/${folder}/derniere.json`, `pi/${folder}/comparaison.json`];
    const [forecast, replay, members, memberScores, pi, piScores] = await Promise.all(names.map(name => load(`../data/previsions/${name}`).catch(() => null)));
    if (pi) showPi(pi);
    else document.getElementById("pi-status").textContent = "Pas encore de prévision immédiate.";
    if (forecast && members && members.emission === forecast.emission) showMembers(members, forecast);
    if (piScores) showPiScores(piScores);
    if (memberScores) showMemberScores(memberScores);
    if (forecast) showForecast(forecast, members);
    else document.getElementById("status").textContent = "Pas encore de prévision : la première arrive au prochain départ (0, 6, 12 ou 18 h).";
    if (replay) showReplay(replay);
}

if (typeof document !== "undefined") init();
if (typeof module !== "undefined") module.exports = { cumulate, daylight, describe, quantile, rainRisks };
