// Un onglet par prévision : une version du site, AROME ou ARPEGE (?v=…), seule. Prochaines 24 h, et 6 dernières heures avec l'observé.
// Lecture des fichiers, pictogrammes et outils de dessin : pages/resume.js, chargé avant.
"use strict";
const ownNote = text => `${text} Rafales et vent : prévus pour la station, abritée.`, modelNote = text => `${text} Vent et rafales : en terrain dégagé, donc plus forts qu'à la station.`;
const SHEETS = {
    v111: { label: "V1.1.1", color: V11, load: () => loadOwn(), note: ownNote("Régression sur les relevés de la station. Elle ne prévoit pas les nuages."), more: "./methode.html#v1-1-1" },
    v116: { label: "V1.1.6", color: V15, load: () => loadSecond(), note: ownNote("La V1.1.1, avec le soleil, la saison et l'heure de départ. Elle ne prévoit pas les nuages."), more: "./methode.html#v1-1-6" },
    v122: { label: "V1.2.2", color: V121, load: () => loadThird(), note: ownNote("Moyenne de trois méthodes, sur les relevés de la station. Ses 25 pluies sont celles de la V1.1.6. Elle ne prévoit pas les nuages."), more: "./methode.html#v1-2-2" },
    v131: { label: "V1.3.1", color: V131, load: () => loadFourth(), note: ownNote("La V1.1.1, avec les aérodromes à moins de 300 km. Nuages prévus à Blagnac, à 15 km."), more: "./essai-v1-3.html" },
    v133: { label: "V1.3.3", color: V133, load: () => loadFifth(), note: ownNote("Trois méthodes, avec les aérodromes et 17 stations proches. Vent de la V1.2.2 ; pluie et nuages de la V1.3.1."), more: "./essai-v1-3.html?version=v133" },
    arome: { label: "AROME", color: AROME, load: () => loadArome(), note: modelNote("Modèle de Météo-France, maille de 2,5 km."), more: "./methode.html#arome" },
    arpege: { label: "ARPEGE", color: "#40e0b0", load: () => loadArome("arpege", 6, 4), note: modelNote("Modèle de Météo-France, maille de 11 km."), more: "./methode.html#arpege" }
};
const KEY = new URLSearchParams(location.search).get("v"), SHEET = SHEETS[KEY] || SHEETS.v111, byId = id => document.getElementById(id);
const OWN = { degage: { icon: "clear", text: "Dégagé" }, nuageux: { icon: "cloudy", text: "Nuageux" }, couvert: { icon: "overcast", text: "Couvert" } };

// Fait-il jour à Seysses ? Hauteur du soleil à un instant
function sunUp(t) {
    const date = new Date(t), rank = (t - Date.UTC(date.getUTCFullYear(), 0, 1)) / 86400000, tilt = -23.44 * Math.cos(2 * Math.PI * (rank + 10) / 365) * Math.PI / 180, place = 43.5 * Math.PI / 180;
    const angle = (date.getUTCHours() + date.getUTCMinutes() / 60 + 1.3 / 15 - 12) * Math.PI / 12;
    return Math.sin(place) * Math.sin(tilt) + Math.cos(place) * Math.cos(tilt) * Math.cos(angle) > -0.015;
}
// Temps d'une de nos versions : « couvert-pluie » -> pictogramme et texte
function ownState(name) {
    const [sky, event] = name.split("-");
    if (event === "pluie") return { icon: "rain", drops: 2, text: "Pluie possible" };
    if (event === "averses") return { icon: "rain", drops: 2, sun: true, text: "Averses possibles" };
    return OWN[sky];
}
// Toutes les sources, sous la même forme : { from, rows : une ligne par heure, members : grandeur -> [{ t, members }] }
function sheetOf(data) {
    if (data.hours) return { from: data.run, members: {}, rows: [...data.past, ...data.hours].map(h => ({ t: h.t, Temperature: h.temperature, Humidity: h.humidity, Pressure: h.pressure, WindStrength: h.wind, GustStrength: h.gust, Rain: h.rain, WindAngle: h.direction, cloud: h.cloud / 12.5, state: weather(h), day: h.day })) };
    const members = Object.fromEntries(Object.entries(data.scenarios).map(([name, hours]) => [name, data.rows.filter(row => hours[row.i]).map(row => ({ t: row.t, members: hours[row.i] }))]));
    const chances = new Map((members.Rain || []).map(cell => [cell.t, share(cell.members, atLeast(0.1))]));
    return { from: data.issue, members, width: data.width, rows: (data.all || [...data.past, ...data.rows]).map(row => ({ ...row, cloud: row.CloudOctas, chance: known(row.RainChance) ? row.RainChance : chances.get(row.t), state: row.temps ? ownState(row.temps) : null, day: sunUp(row.t + HOUR / 2) })) };
}

// Quatre chiffres clés, avec la fourchette qui contient 8 scénarios sur 10
function keyFigures({ rows, members }) {
    const next = rows.filter(row => row.t >= start), at = (name, how) => next.reduce((best, row) => how(row[name], best[name]) ? row : best), cold = at("Temperature", (a, b) => a < b), warm = at("Temperature", (a, b) => a > b), windy = at("GustStrength", (a, b) => a > b);
    const each = (name, fold) => members[name]?.length ? members[name][0].members.map((_, k) => fold(members[name].map(cell => cell.members[k]))) : null, sum = values => values.reduce((a, b) => a + b, 0);
    const range = (values, unit, digits = 0) => { if (!values) return null; const low = num(quantile(values, 0.1), digits), high = num(quantile(values, 0.9), digits); return low === high ? `8 cas sur 10 : ${low}${unit}` : `8 cas sur 10 : ${low} à ${high}${unit}`; };
    const drops = each("Rain", sum), cards = [["Minimum", `${num(cold.Temperature, 1)}°`, `vers ${hourText(cold.t)}`, range(each("Temperature", list => Math.min(...list)), "°")], ["Maximum", `${num(warm.Temperature, 1)}°`, `vers ${hourText(warm.t)}`, range(each("Temperature", list => Math.max(...list)), "°")],
        ["Pluie", `${num(sum(next.map(row => row.Rain)), 1)} mm`, drops ? `risque : ${share(drops, atLeast(0.1))} %, et ${share(drops, atLeast(5))} % pour 5 mm` : null, range(drops, " mm", 1)], ["Rafale", `${num(windy.GustStrength)} km/h`, `vers ${hourText(windy.t)}`, range(each("GustStrength", list => Math.max(...list)), " km/h")]];
    byId("cards").replaceChildren(...cards.map(([label, value, ...notes]) => { const card = el("div", undefined, "card"), strong = el("strong", value); strong.style.color = SHEET.color; card.append(el("span", label, "label"), strong, ...notes.filter(Boolean).map(text => el("span", text, "label"))); return card; }));
}

// Une case par heure ; en blanc, l'observé des heures passées
function strip({ rows }, seen) {
    const box = byId("hours"), wind = (direction, gust, color) => { const line = el("span", undefined, "wind"); if (known(direction)) line.append(arrow(direction, 15, color)); line.append(el("span", known(gust) ? num(gust) : "–")); return line; };
    const pictures = rows.some(row => row.state);
    let day = null;
    box.replaceChildren(...rows.map(row => {
        const tile = el("div", undefined, `hour${row.day ? "" : " night"}${row.t < start ? " past" : ""}`), date = new Date(row.t).toLocaleDateString("fr-FR", { weekday: "short", day: "numeric", timeZone: "Europe/Paris" }), rain = row.Rain >= 0.05, real = row.t < start && seen && seen.hours.get(row.t);
        tile.append(el("span", date === day ? "\u00a0" : date, "day"), el("span", hourText(row.t), "time"));
        day = date;
        if (pictures) tile.append(row.state ? pictogram(row.state, row.day) : el("span", "–"), el("span", row.state ? row.state.text : "", "state"));
        tile.append(el("strong", `${num(row.Temperature)}°`), el("span", rain ? `${num(row.Rain, 1)} mm` : "–", rain ? "wet" : "dry"));
        if (rows.some(one => known(one.chance))) tile.append(el("span", known(row.chance) ? `${Math.round(row.chance)} %` : "–", "risk"));
        tile.append(wind(row.WindAngle, row.GustStrength, SHEET.color));
        if (row.t < start) tile.append(seenValues(real));
        return tile;
    }));
    const now = box.children[Math.max(0, rows.findIndex(row => row.t >= start) - 1)];
    if (now) box.scrollLeft = now.offsetLeft - box.offsetLeft;
}

// Un graphique : dégradé des 25 scénarios, prévision, observé en blanc. lines : [{ points : [[instant, valeur]], color, dash }]
function chart(title, { fan = [], lines = [], bars = [], floor, most, digits = 0 }) {
    const width = 420, height = 200, left = 36, right = 10, top = 10, bottom = 24, px = t => left + (t - before) / (end - before) * (width - left - right);
    const values = [...fan.flatMap(cell => cell.members), ...[...lines, ...bars].flatMap(({ points }) => points.map(([, value]) => value))].filter(known);
    if (!values.length) return null;
    const least = floor ?? Math.min(...values), top0 = Math.min(most ?? Infinity, Math.max(...values, (floor ?? -Infinity) + 1)), step = [0.5, 1, 2, 5, 10, 20, 50].find(size => Math.ceil(top0 / size) - Math.floor(least / size) <= 5) || 100;
    const low = Math.floor(least / step) * step, high = Math.max(low + step, Math.ceil(top0 / step) * step), py = value => top + (1 - (value - low) / (high - low)) * (height - top - bottom);
    const svg = svgEl("svg", { viewBox: `0 0 ${width} ${height}`, role: "img", "aria-label": `${title} : 6 dernières heures et 24 h à venir` }), small = { "font-size": 11, fill: "#b7c0ca" };
    for (let value = low; value <= high + 1e-9; value += step) svg.append(svgEl("line", { x1: left, x2: width - right, y1: py(value), y2: py(value), stroke: "#3b4652", "stroke-width": 0.5 }), svgEl("text", { x: left - 5, y: py(value) + 4, "text-anchor": "end", ...small }, num(value, step < 1 ? 1 : 0)));
    for (let t = before; t <= end; t += HOUR) { const hour = PARIS.hour(t); if (hour % 6 === 0) svg.append(svgEl("line", { x1: px(t), x2: px(t), y1: top, y2: height - bottom, stroke: hour ? "#3b4652" : "#8a96a3", "stroke-width": hour ? 0.5 : 1 }), svgEl("text", { x: px(t), y: height - 7, "text-anchor": "middle", ...small }, `${hour} h`)); }
    if (fan.length > 1) FAN.forEach(([from, to, opacity]) => { const edge = q => fan.map(({ t, members }) => `${px(t)},${py(quantile(members, q))}`); svg.append(svgEl("polygon", { points: [...edge(to), ...edge(from).reverse()].join(" "), fill: SHEET.color, opacity })); });
    const slot = px(before + HOUR) - px(before);
    bars.forEach(({ points, color, thin }) => points.filter(([, value]) => value >= 0.05).forEach(([t, value]) => { const bar = svgEl("rect", { x: px(t) + slot * (thin ? 0.32 : 0.1), width: slot * (thin ? 0.36 : 0.8), y: py(value), height: py(0) - py(value), fill: color }); bar.append(svgEl("title", {}, `${hourText(t)} : ${num(value, 1)} mm`)); svg.append(bar); }));
    lines.forEach(({ points, color, dash }) => svg.append(svgEl("polyline", { points: points.filter(([, value]) => known(value)).map(([t, value]) => `${px(t)},${py(value)}`).join(" "), fill: "none", stroke: color, "stroke-width": 2.2, "stroke-linejoin": "round", ...(dash ? { "stroke-dasharray": "5 3" } : {}) })));
    svg.append(svgEl("line", { x1: px(now), x2: px(now), y1: top, y2: height - bottom, stroke: "#8ecbff", "stroke-dasharray": "3 3" }));
    // toucher : la valeur de l'heure, et celle observée
    const card = el("figure", undefined, "chart"), reader = el("p", "\u00a0", "reading"), cursor = svgEl("line", { y1: top, y2: height - bottom, stroke: "#fff", visibility: "hidden" }), near = (points, t) => { const found = points.filter(([, value]) => known(value)).reduce((best, point) => !best || Math.abs(point[0] - t) < Math.abs(best[0] - t) ? point : best, null); return found && Math.abs(found[0] - t) <= HOUR / 2 ? found[1] : null; };
    const read = event => {
        const box = svg.getBoundingClientRect(), t = Math.round((before + ((event.clientX - box.left) / box.width * width - left) / (width - left - right) * (end - before)) / HOUR) * HOUR;
        cursor.setAttribute("x1", px(t)); cursor.setAttribute("x2", px(t)); cursor.setAttribute("visibility", "visible");
        const cell = fan.find(item => item.t === t), parts = [...lines, ...bars].map(({ points, name }) => [name, near(points, t)]).filter(([, value]) => value !== null).map(([name, value]) => `${name} ${num(value, digits)}`);
        reader.textContent = `${hourText(t)} : ${parts.join(", ") || "–"}${cell ? ` (8 cas sur 10 : ${num(quantile(cell.members, 0.1), digits)} à ${num(quantile(cell.members, 0.9), digits)})` : ""}`;
    };
    ["pointerdown", "pointermove"].forEach(name => svg.addEventListener(name, read));
    svg.append(cursor);
    card.append(el("h3", title), svg, reader);
    return card;
}

function charts({ rows, members, width }, seen) {
    const measured = seen ? [...seen.hours.values()].filter(hour => hour.t >= before) : [];
    const mine = name => ({ points: rows.map(row => [row.t, row[name]]), color: SHEET.color, name: "prévu" }), real = name => ({ points: (seen ? seen.five : []).map(row => [row.t, row[name]]), color: SEEN, name: "observé" }), fan = name => members[name] || [];
    const list = [chart("Température (°C)", { fan: fan("Temperature"), lines: [mine("Temperature"), real("Temperature")], digits: 1 }),
        chart("Pluie par heure (mm)", { bars: [mine("Rain"), { points: measured.map(hour => [hour.t, hour.rain]), color: SEEN, name: "observé", thin: true }], floor: 0, digits: 1 }),
        chart("Rafales (km/h)", { fan: fan("GustStrength"), lines: [mine("GustStrength"), { points: measured.map(hour => [hour.t, hour.gust]), color: SEEN, name: "observé" }], floor: 0 }),
        chart("Vent moyen (km/h)", { fan: fan("WindStrength"), lines: [mine("WindStrength"), real("WindStrength")], floor: 0 }),
        chart("Humidité (%)", { fan: fan("Humidity"), lines: [mine("Humidity"), real("Humidity")], most: 100 }),
        chart("Pression (hPa)", { fan: fan("Pressure"), lines: [mine("Pressure"), real("Pressure")], digits: 1 }),
        chart("Couverture nuageuse (huitièmes)", { fan: fan("CloudOctas"), lines: [mine("cloud")].filter(({ points }) => points.some(([, value]) => known(value))), floor: 0, most: 8 })];
    byId("charts").replaceChildren(...list.filter(Boolean));
    byId("legend").replaceChildren(...[["Prévu", SHEET.color], ["Observé", SEEN]].map(([text, color]) => { const item = el("span", text); item.style.setProperty("--c", color); return item; }));
    byId("fan-note").hidden = !Object.keys(members).length;
    // V1.3.3 : incertitude du jour, par rapport aux 60 derniers jours (scripts/dispersion.py)
    const names = { Humidity: "humidité", Pressure: "pression", WindStrength: "vent", GustStrength: "rafales" };
    const said = Object.entries(width || {}).map(([name, ratio]) => { const gap = Math.round(100 * (ratio - 1)); return `${names[name]} ${Math.abs(gap) < 10 ? "comme d'habitude" : `${gap > 0 ? "+" : "−"}${Math.abs(gap)} %`}`; });
    byId("width-note").hidden = !said.length;
    byId("width-note").textContent = `Incertitude de cette prévision, face aux 60 derniers jours : ${said.join(", ")}.`;
}

async function show() {
    document.title = `${SHEET.label} : prochaines 24 h | Météo Seysses`;
    byId("title").textContent = `${SHEET.label} : les prochaines 24 h`;
    byId("about").textContent = SHEET.note;
    byId("more").href = SHEET.more;
    byId("more").textContent = `En savoir plus sur ${SHEET.label.startsWith("V") ? "la " : ""}${SHEET.label}`;
    const [data, seen] = await Promise.all([SHEET.load().catch(() => null), loadSeen().catch(() => null)]);
    if (!data) { byId("state").textContent = "Aucune prévision récente."; return; }
    const sheet = sheetOf(data), last = sheet.rows[sheet.rows.length - 1];
    if (last.t < start) { byId("state").textContent = "La dernière prévision est trop ancienne."; return; }
    byId("state").textContent = `Départ du ${new Date(sheet.from).toLocaleDateString("fr-FR", { day: "numeric", month: "long", timeZone: "Europe/Paris" })} à ${hourText(sheet.from)}, jusqu'à ${hourText(last.t)}${PARIS.day(last.t) === PARIS.day(start) ? "" : " demain"}.`;
    keyFigures(sheet);
    strip(sheet, seen);
    charts(sheet, seen);
    byId("content").hidden = false;
    const box = byId("hours"), at = [...box.children].findIndex(tile => !tile.classList.contains("past"));
    if (at > 0) box.scrollLeft = box.children[at - 1].offsetLeft - box.offsetLeft;
}
show().catch(error => { byId("state").textContent = `Erreur : ${error.message}`; });
