// Résumé des prochaines 24 h. Temps, pluie, vent : dernier réseau AROME archivé (scripts/archive_modeles.py).
// Observations : relevés de la station toutes les 5 min (data/AAAA/MM/AAAA-MM-JJ.csv), affichés avec les 6 dernières heures.
// Risques : part des 25 scénarios de PE-AROME, et de ceux de la V1.1.1 pour la température.
const DATA = "../data", HOUR = 3600000, SPAN = 24, PAST = 6; // heures à venir, et heures passées affichées avec les observations
const AROME = "#4da3ff", V11 = "#ff8c1a", V15 = "#ff5252", SEEN = "#ffffff", PE = "#c792ff", SVG_NS = "http://www.w3.org/2000/svg";
const now = Date.now(), start = Math.floor(now / HOUR) * HOUR, end = start + SPAN * HOUR, before = start - PAST * HOUR;

// Crée un élément HTML : balise, texte et classe CSS facultatifs
const el = (tag, text, className) => { const node = document.createElement(tag); if (text !== undefined) node.textContent = text; if (className) node.className = className; return node; };
// Crée un élément SVG (trait, texte, rectangle…) avec ses attributs
const svgEl = (tag, attrs, text) => { const node = document.createElementNS(SVG_NS, tag); Object.entries(attrs).forEach(([k, v]) => node.setAttribute(k, v)); if (text !== undefined) node.textContent = text; return node; };
const num = (value, digits = 0) => value.toFixed(digits).replace(".", ",").replace(/^-(0(?:,0+)?)$/, "$1").replace("-", "−");
// Nombre sur deux chiffres : 7 -> « 07 »
const two = value => String(value).padStart(2, "0");
// Date « AAAA-MM-JJ HH:MM » -> instant en millisecondes
const local = text => PARIS.time(text);
// Heure en clair : « 15 h »
const hourText = t => `${PARIS.hour(t)} h`;
const known = Number.isFinite;
// Transforme un fichier CSV en liste d'objets, une ligne = un objet ; les nombres sont convertis
const parseCsv = text => {
    const [head, ...lines] = text.trim().split(/\r?\n/), names = head.split(",");
    return lines.map(line => Object.fromEntries(line.split(",").map((v, i) => [names[i], v === "" || isNaN(Number(v)) ? v : Number(v)])));
};
// Télécharge un fichier du dossier data ; erreur s'il n'existe pas
const get = async path => { const response = await fetch(`${DATA}/${path}`, { cache: "no-cache" }); if (!response.ok) throw new Error(path); return response; };
// Quantile q (0 à 1) d'une liste : 0,5 donne la médiane
const quantile = (list, q) => { const s = [...list].sort((a, b) => a - b), at = q * (s.length - 1), i = Math.floor(at); return s[i] + (at - i) * ((s[i + 1] ?? s[i]) - s[i]); };

// Bandes emboîtées, de tous les scénarios au cœur de l'ensemble : [quantile bas, quantile haut, opacité], comme sur la page Détail
const FAN = [[0, 1, 0.16], [0.1, 0.9, 0.14], [0.2, 0.8, 0.16], [0.3, 0.7, 0.18], [0.4, 0.6, 0.22]];

// --- données ---
// Valeurs d'AROME pour une heure ; table : instant -> ligne du réseau
function aromeHour(at, t) {
    const a = at.get(t), b = at.get(t + HOUR); // pluie et rafales : heure qui suit
    return a && b && { t, temperature: a.temperature_2m, direction: a.wind_direction_10m, wind: a.wind_speed_10m, cloud: a.cloud_cover, low: Math.max(a.cloud_cover_low || 0, a.cloud_cover_mid || 0),
        rain: b.precipitation, snow: b.snowfall, code: b.weather_code, gust: b.wind_gusts_10m, day: b.shortwave_radiation > 2 || a.shortwave_radiation > 2 };
}
async function loadArome() {
    // on essaie les réseaux du plus récent au plus ancien, jusqu'à 24 h en arrière
    const read = async run => {
        const iso = new Date(run).toISOString(), response = await get(`modeles/passages/arome/${iso.slice(0, 4)}/${iso.slice(5, 7)}/${iso.slice(0, 10)}_${iso.slice(11, 13)}Z.csv.gz`);
        const table = parseCsv(await new Response(response.body.pipeThrough(new DecompressionStream("gzip"))).text());
        return new Map(table.map(row => [Date.parse(`${row.time.replace(" ", "T")}:00Z`), row]));
    };
    for (let run = Math.floor((now - 3 * HOUR) / (3 * HOUR)) * 3 * HOUR; run > now - 24 * HOUR; run -= 3 * HOUR) {
        try {
            const at = await read(run);
            const hours = Array.from({ length: SPAN }, (_, i) => aromeHour(at, start + i * HOUR)).filter(Boolean);
            if (hours.length < SPAN - 1) continue;
            // heures passées : ce réseau, et un réseau plus ancien pour celles d'avant son départ
            const older = await read(run - 6 * HOUR).catch(() => new Map());
            return { run, hours, past: Array.from({ length: PAST }, (_, i) => aromeHour(at, before + i * HOUR) || aromeHour(older, before + i * HOUR)).filter(Boolean) };
        } catch { /* réseau absent : on essaie le précédent */ }
    }
    return null;
}
// Scénarios PE-AROME, du dernier réseau qui couvre la période
async function loadEnsemble() {
    try {
        const index = await (await get("modeles/pe-arome/index.json")).json();
        for (const [leave, path] of index.reverse().slice(0, 3)) {
            const data = await (await get(`modeles/pe-arome/${path}`)).json(), times = data.heures.map(local);
            if (!data.Rain || times[times.length - 1] < end - 6 * HOUR) continue;
            // Scénarios d'une variable, avec leur heure
            const pick = name => times.map((t, i) => ({ t, members: data[name][i] }));
            const within = name => data[name] ? pick(name).filter(p => p.t >= start && p.t <= end) : []; // vent et rafales arrivent après la pluie
            return { run: local(leave), temperature: within("Temperature"), direction: within("WindAngle"), gust: within("GustStrength"), // rafale : maximum de l'heure qui précède t
                rain: pick("Rain").filter(p => p.t - 1.5 * HOUR >= start && p.t <= end) }; // cumul des 3 h qui précèdent t
        }
    } catch { /* sans ensemble : la page reste utile */ }
    return null;
}
// Dernière prévision V1.1.1, avec ses 25 scénarios
async function loadOwn() {
    try {
        const index = await (await get("previsions/index.json")).json(), path = index[index.length - 1];
        const read = async name => parseCsv(await (await get(`previsions/${name}`)).text()).map((row, i) => ({ ...row, i, t: local(row.heure) }));
        const whole = await read(path), rows = whole.filter(row => row.t >= start && row.t < end);
        // heures passées : cette prévision, et la prévision d'il y a deux départs pour celles d'avant
        const older = index.length > 2 ? await read(index[index.length - 3]).catch(() => []) : [], byTime = new Map([...older, ...whole].map(row => [row.t, row]));
        const past = Array.from({ length: PAST }, (_, i) => byTime.get(before + i * HOUR)).filter(Boolean);
        const margins = await get(`previsions/marges/${path.replace(".csv", ".json")}`).then(r => r.json()).catch(() => ({}));
        // Scénarios d'une variable pour les heures à venir ; null s'il n'y en a pas
        const pick = name => margins.scenarios && margins.scenarios[name] ? rows.map(row => margins.scenarios[name][row.i]).filter(Boolean) : null;
        return rows.length ? { issue: local(`${path.slice(8, 18)} ${path.slice(19, 21)}:00`), rows, past, members: pick("Temperature"), rain: pick("Rain"), gust: pick("GustStrength"), direction: pick("WindAngle") } : null;
    } catch { return null; }
}

// Dernière prévision V1.1.7 : ses valeurs sont celles de la V1.1.6 (scripts/forecast_v15.py) ; elle arrive quelques minutes après la V1.1.1, d'où l'essai de la précédente
async function loadSecond() {
    const index = await (await get("previsions/index.json")).json();
    for (const path of index.slice(-2).reverse()) {
        try {
            const whole = parseCsv(await (await get(`previsions/v1-5/${path}`)).text()).map((row, i) => ({ ...row, i, t: local(row.heure) })), rows = whole.filter(row => row.t >= start && row.t < end);
            // ses 25 scénarios (scripts/membres_v117.py), s'ils sont déjà calculés
            const { scenarios = {} } = await get(`previsions/v1-6/membres/${path.replace(".csv", ".json")}`).then(r => r.json()).catch(() => ({}));
            const pick = name => scenarios[name] ? rows.map(row => scenarios[name][row.i]).filter(Boolean) : null;
            return { all: whole.filter(row => row.t >= before && row.t < end), rows, members: pick("Temperature"), rain: pick("Rain"), gust: pick("GustStrength"), direction: pick("WindAngle") };
        } catch { /* pas encore calculée */ }
    }
    return null;
}
// Dernière V1.1.7 (scripts/forecast_v16.py) : risque de dépasser 0,1, 1 et 5 mm sur les 24 h après son émission
async function loadRisk() {
    const index = await (await get("previsions/index.json")).json();
    for (const path of index.slice(-2).reverse()) {
        try { return await (await get(`previsions/v1-6/${path.replace(/\.csv$/, ".json")}`)).json(); } catch { /* pas encore calculée */ }
    }
    return null;
}
const mmText = limit => `${String(limit).replace(".", ",")} mm`;
// Risque de pluie sur 24 h : V1.1.7 en grand, V1.1.1 (part de ses scénarios) en petit
function rainRisk(risk) {
    const box = document.getElementById("rain-risk");
    box.hidden = !risk;
    if (!risk) return;
    document.getElementById("rain-risk-note").textContent = `De ${hourText(local(risk.emission))} à ${hourText(local(risk.fin))}${PARIS.day(local(risk.fin)) === PARIS.day(now) ? " aujourd'hui" : " demain"}, selon la V1.1.7 (station seule).`;
    document.getElementById("rain-risk-tiles").replaceChildren(...risk.seuils.map((limit, k) => {
        const tile = el("div", undefined, "card tile"), track = el("span", undefined, "track"), fill = el("span");
        fill.style.cssText = `width:${risk.v16[k]}%;background:${V15}`;
        track.append(fill);
        tile.append(el("span", `${mmText(limit)} ou plus`, "label"), el("strong", risk.v16[k] > 99 ? "> 99 %" : risk.v16[k] < 1 ? "< 1 %" : `${risk.v16[k]} %`), track);
        if (risk.v11) tile.append(el("span", `V1.1.1 : ${risk.v11[k]} %`, "label own"));
        return tile;
    }));
}
// Relevés de la station depuis 0 h, et au moins sur les heures passées affichées : { five : relevés toutes les 5 min, hours : instant -> valeurs de l'heure, last, today }
const COMPASS = ["N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE", "S", "SSO", "SO", "OSO", "O", "ONO", "NO", "NNO"];
async function loadSeen() {
    const today = PARIS.day(now), days = [...new Set([PARIS.day(before), today])];
    const files = await Promise.all(days.map(day => get(`${day.slice(0, 4)}/${day.slice(5, 7)}/${day}.csv`).then(r => r.text()).catch(() => "")));
    const five = files.flatMap(text => text ? parseCsv(text) : []).map(row => ({ ...row, t: local(String(row.heure)), direction: COMPASS.indexOf(row.WindAngle) * 22.5 })).filter(row => known(row.Temperature));
    if (!five.length) return null;
    const groups = new Map(), hours = new Map();
    five.forEach(row => { const t = Math.floor(row.t / HOUR) * HOUR; groups.set(t, [...(groups.get(t) || []), row]); });
    groups.forEach((rows, t) => {
        if (rows.length < 6 || t >= start) return; // heure incomplète, comme dans les scores
        // direction moyenne pondérée par la force du vent ; aucune si le vent est trop faible
        const wind = rows.filter(r => r.direction >= 0 && known(r.WindStrength)), sum = f => wind.reduce((total, r) => total + r.WindStrength * f(r.direction * Math.PI / 180), 0) / wind.length, u = sum(Math.sin), v = sum(Math.cos);
        const gusts = rows.map(r => r.GustStrength).filter(known);
        hours.set(t, { t, temperature: rows.reduce((total, r) => total + r.Temperature, 0) / rows.length, rain: rows.reduce((total, r) => total + (Number(r.Rain) || 0), 0),
            gust: gusts.length ? Math.max(...gusts) : null, direction: wind.length && Math.hypot(u, v) >= 2 ? (Math.atan2(u, v) * 180 / Math.PI + 360) % 360 : null });
    });
    const midnight = PARIS.time(today);
    return { five: five.filter(row => row.t >= before), hours, last: five[five.length - 1], today: five.filter(row => row.t >= midnight) };
}
// Dernier relevé, et minimum, maximum et pluie depuis 0 h
function showSeen(seen) {
    const box = document.getElementById("seen");
    box.hidden = !seen;
    if (!seen) return;
    const { last, today } = seen, temps = today.map(row => row.Temperature), rain = today.reduce((total, row) => total + (Number(row.Rain) || 0), 0), gusts = today.map(row => row.GustStrength).filter(known);
    box.replaceChildren(el("strong", `Observé à ${hourText(last.t)} ${PARIS.minute(last.t)} : ${num(last.Temperature, 1)} °C`),
        el("span", [known(last.Humidity) && `humidité ${num(last.Humidity)} %`, known(last.WindStrength) && `vent ${num(last.WindStrength)} km/h`, known(last.GustStrength) && `rafale ${num(last.GustStrength)} km/h`].filter(Boolean).join(", ")));
    if (temps.length) box.append(el("span", `Depuis 0 h : de ${num(Math.min(...temps), 1)} à ${num(Math.max(...temps), 1)} °C, pluie ${num(rain, 1)} mm${gusts.length ? `, rafale maximale ${num(Math.max(...gusts))} km/h` : ""}`));
}

// --- temps sensible ---
function weather({ cloud, low, rain, snow, code, day }) {
    const sky = cloud < 19 ? "clear" : cloud < 56 ? "few" : low < 40 ? "veil" : cloud < 88 ? "cloudy" : "overcast";
    if (code >= 95 && rain >= 0.1) return { icon: "storm", sky, text: "Orage" };
    if (snow > 0) return { icon: "snow", sky, text: "Neige" };
    if (rain >= 0.1) {
        const drops = rain < 1 ? 1 : rain < 4 ? 2 : 3, shower = sky !== "overcast" && sky !== "cloudy";
        return { icon: "rain", sky, drops, sun: shower, text: shower ? ["Averse faible", "Averse", "Forte averse"][drops - 1] : ["Pluie faible", "Pluie", "Pluie forte"][drops - 1] };
    }
    if (code === 45 || code === 48) return { icon: "fog", sky, text: "Brouillard" };
    return { icon: sky, sky, text: { clear: day ? "Soleil" : "Ciel clair", few: "Peu nuageux", veil: "Voilé", cloudy: "Nuageux", overcast: "Couvert" }[sky] };
}
// Dessine le pictogramme : soleil ou lune, nuages, puis gouttes, flocons ou éclair
function pictogram(state, day) {
    const svg = svgEl("svg", { viewBox: "0 0 48 48", role: "img", "aria-label": state.text }), add = (tag, attrs) => svg.append(svgEl(tag, attrs));
    // Soleil le jour, croissant de lune la nuit
    const star = (x, y, r) => {
        if (day) {
            for (let k = 0; k < 8; k++) { const a = k * Math.PI / 4; add("line", { x1: x + Math.cos(a) * (r + 2.5), y1: y + Math.sin(a) * (r + 2.5), x2: x + Math.cos(a) * (r + 6), y2: y + Math.sin(a) * (r + 6), stroke: "#ffc845", "stroke-width": 2.2, "stroke-linecap": "round" }); }
            add("circle", { cx: x, cy: y, r, fill: "#ffc845" });
        } else add("path", { d: `M${x + r * 0.35} ${y - r} A${r} ${r} 0 1 0 ${x + r} ${y + r * 0.35} A${r * 0.85} ${r * 0.85} 0 0 1 ${x + r * 0.35} ${y - r}Z`, fill: "#dfe6f2" });
    };
    // Nuage de taille k, posé au point (x, y)
    const cloud = (x, y, k, fill) => add("path", { d: `M${x} ${y} h${22 * k} a${6 * k} ${6 * k} 0 0 0 ${0.5 * k} ${-12 * k} a${9 * k} ${9 * k} 0 0 0 ${-17 * k} ${-3 * k} a${7.5 * k} ${7.5 * k} 0 0 0 ${-5.5 * k} ${15 * k}Z`, fill });
    const wet = ["rain", "snow", "storm"].includes(state.icon), base = wet ? 30 : 36;
    if (state.icon === "clear") star(24, 24, 10);
    else if (state.icon === "veil") { star(24, 21, 9); [31, 36, 41].forEach((y, i) => add("line", { x1: 9 + i * 3, x2: 39 - i * 2, y1: y, y2: y, stroke: "#b8c4d2", "stroke-width": 2.6, "stroke-linecap": "round", opacity: 0.85 })); }
    else if (state.icon === "fog") [16, 23, 30, 37].forEach((y, i) => add("line", { x1: 8 + (i % 2) * 4, x2: 36 + (i % 2) * 4, y1: y, y2: y, stroke: "#b8c4d2", "stroke-width": 3, "stroke-linecap": "round" }));
    else {
        if (state.icon === "few" || state.sun) star(31, wet ? 15.5 : 17, wet ? 7 : 8);
        else if (state.icon === "cloudy") star(33, 14, 6.5);
        const dark = state.icon === "overcast" || (wet && !state.sun);
        if (state.icon === "overcast") cloud(18, base - 6, 0.85, "#7f8b99");
        cloud(11, base, state.icon === "few" ? 0.85 : 1.05, dark ? "#a9b4c1" : "#dbe2ea");
        if (state.icon === "rain") (state.drops === 1 ? [23] : state.drops === 2 ? [18, 28] : [14, 23, 32]).forEach(x => add("line", { x1: x + 1.5, y1: 34, x2: x - 1.5, y2: 42, stroke: AROME, "stroke-width": 3, "stroke-linecap": "round" }));
        if (state.icon === "snow") [16, 24, 32].forEach((x, i) => add("circle", { cx: x, cy: 36 + (i % 2) * 5, r: 2.4, fill: "#fff" }));
        if (state.icon === "storm") add("path", { d: "M25 31 L18 40 H23 L20 47 L30 37 H25 L28 31Z", fill: "#ffc845" });
    }
    return svg;
}
// Petite flèche de vent seule, pour les cases
const arrow = (direction, size, color) => { const svg = svgEl("svg", { viewBox: "-8 -8 16 16", width: size, height: size, "aria-hidden": "true" }); svg.append(arrowPath(0, 0, 6.5, direction, color)); return svg; };
// Flèche de vent dans un dessin ; elle montre où va le vent
const arrowPath = (x, y, h, direction, color) => svgEl("path", { d: `M0 ${-h} L0 ${h} M${-h * 0.55} ${h * 0.35} L0 ${h} L${h * 0.55} ${h * 0.35}`, transform: `translate(${x} ${y}) rotate(${direction})`, stroke: color, "stroke-width": 1.8, fill: "none", "stroke-linecap": "round", "stroke-linejoin": "round" });

// --- affichage ---
function hourStrip({ hours: next, past }, own, seen) {
    const hours = [...past, ...next], mine = new Map([...(own ? own.past : []).map(row => [row.t, row]), ...(own ? own.rows : []).map((row, k) => [row.t, { ...row, members: own.rain && own.rain[k] }])]); // V1.1.1 : elle peut s'arrêter avant la dernière case
    const strip = document.getElementById("hours");
    let day = null;
    strip.replaceChildren(...hours.map(hour => {
        const state = weather(hour), tile = el("div", undefined, `hour${hour.day ? "" : " night"}${hour.t < start ? " past" : ""}`), date = new Date(hour.t).toLocaleDateString("fr-FR", { weekday: "short", day: "numeric", timeZone: "Europe/Paris" });
        tile.append(el("span", date === day ? "\u00a0" : date, "day"), el("span", hourText(hour.t), "time"), pictogram(state, hour.day), el("span", state.text, "state"), el("strong", `${num(hour.temperature)}°`));
        day = date;
        tile.append(el("span", hour.rain >= 0.1 ? `${num(hour.rain, 1)} mm` : "–", hour.rain >= 0.1 ? "wet" : "dry"));
        const wind = el("span", undefined, "wind");
        wind.append(arrow(hour.direction, 15, "#cbd5df"), el("span", num(hour.gust)));
        tile.append(wind);
        if (own) tile.append(ownValues(mine.get(hour.t)));
        if (hour.t < start) tile.append(seenValues(seen && seen.hours.get(hour.t)));
        return tile;
    }));
    // on arrive sur l'heure actuelle, avec les deux dernières heures observées à gauche
    const current = strip.children[Math.max(0, hours.findIndex(hour => hour.t >= start) - 2)];
    if (current) strip.scrollLeft = current.offsetLeft - strip.offsetLeft;
}

// Valeurs observées d'une heure passée, en blanc
function seenValues(hour) {
    const box = el("span", undefined, "mine seen"), wind = el("span", undefined, "wind");
    box.append(el("span", "Observé"), el("strong", hour ? `${num(hour.temperature)}°` : "–"), el("span", hour && hour.rain >= 0.05 ? `${num(hour.rain, 1)} mm` : "–"));
    if (hour && known(hour.direction)) wind.append(arrow(hour.direction, 15, SEEN));
    wind.append(el("span", hour && known(hour.gust) ? num(hour.gust) : "–"));
    box.append(wind);
    return box;
}

// Valeurs de la V1.1.1 pour une heure, en orange sous celles d'AROME
function ownValues(row) {
    const box = el("span", undefined, "mine"), wind = el("span", undefined, "wind"), gust = row && Number.isFinite(row.GustStrength);
    box.append(el("strong", row ? `${num(row.Temperature)}°` : "–"), el("span", row && row.Rain >= 0.1 ? `${num(row.Rain, 1)} mm` : "–"));
    // risque : part des 25 scénarios avec au moins 0,1 mm dans l'heure
    box.append(el("span", row && row.members ? `${Math.round(row.members.filter(v => v >= 0.1).length / row.members.length * 100)} %` : "–"));
    if (gust && Number.isFinite(row.WindAngle)) wind.append(arrow(row.WindAngle, 15, V11));
    wind.append(el("span", gust ? num(row.GustStrength) : "–"));
    box.append(wind);
    return box;
}

// Valeurs de la V1.1.1 pour une période ; on précise l'heure de fin si elle s'arrête avant
function ownPeriod(own, from, to) {
    const rows = own.rows.map((row, k) => ({ ...row, members: own.rain && own.rain[k] })).filter(row => row.t >= from && row.t < to);
    if (!rows.length) return "";
    const box = el("span", undefined, "mine"), temps = rows.map(row => row.Temperature), low = num(Math.min(...temps)), high = num(Math.max(...temps));
    const rain = rows.reduce((sum, row) => sum + (row.Rain || 0), 0), gusts = rows.map(row => row.GustStrength).filter(Number.isFinite), last = rows[rows.length - 1].t + HOUR;
    box.append(el("span", last < to ? `V1.1.1 (jusqu'à ${hourText(last)})` : "V1.1.1"), el("strong", low === high ? `${low}°` : `${low} à ${high}°`),
        el("span", rain >= 0.1 ? `Pluie ${num(rain, 1)} mm` : "Sec"));
    if (rows.every(row => row.members)) {
        // comme pour PE-AROME : la plus forte part de scénarios avec au moins 0,2 mm en 3 h
        const shares = rows.filter((_, i) => i % 3 === 0).map((first, k) => {
            const totals = first.members.map((_, m) => rows.slice(3 * k, 3 * k + 3).reduce((sum, row) => sum + row.members[m], 0));
            return totals.filter(v => v >= 0.2 - 1e-9).length / totals.length;
        });
        box.append(el("span", `Risque de pluie : ${Math.round(Math.max(...shares) * 100)} %`, "chance"));
    }
    if (gusts.length) box.append(el("span", `Rafales ${num(Math.max(...gusts))} km/h`));
    return box;
}

// Nuit, matin, après-midi, soirée : le temps dominant de chaque période
let vigilance = null; // vigilance de Météo-France (pages/vigilance.js)
function periods({ hours }, ensemble, own, second) {
    // Moment de la journée d'une heure donnée
    const part = t => { const h = PARIS.hour(t); return h < 6 || h >= 22 ? "Nuit" : h < 12 ? "Matin" : h < 18 ? "Après-midi" : "Soirée"; };
    const groups = [];
    hours.forEach(hour => { const name = part(hour.t), last = groups[groups.length - 1]; if (last && last.name === name) last.hours.push(hour); else groups.push({ name, hours: [hour] }); });
    // un bout de période d'une ou deux heures n'a pas sa case : il rejoint sa voisine
    if (groups.length > 4 && groups[0].hours.length < 3) groups[1].hours.unshift(...groups.shift().hours);
    if (groups.length > 4 && groups[groups.length - 1].hours.length < 3) groups[groups.length - 2].hours.push(...groups.pop().hours);
    const midnight = PARIS.time(PARIS.day(start)) + 24 * HOUR;
    document.getElementById("periods").replaceChildren(...groups.map(({ name, hours: list }) => {
        const wet = list.filter(h => h.rain >= 0.1), rain = list.reduce((sum, h) => sum + h.rain, 0), from = list[0].t, to = list[list.length - 1].t + HOUR;
        const states = list.map(h => ({ h, state: weather(h) })), count = {};
        states.forEach(({ state }) => { count[state.text] = (count[state.text] || 0) + 1; });
        const common = (rain >= 0.3 || wet.length * 2 >= list.length) && wet.length
            ? states.reduce((a, b) => b.h.rain > a.h.rain ? b : a) : states.reduce((a, b) => count[b.state.text] > count[a.state.text] ? b : a);
        const text = wet.length && common.h.rain >= 0.1 && wet.length * 2 < list.length ? `${common.state.text} par moments` : common.state.text;
        const temps = list.map(h => h.temperature), low = num(Math.min(...temps)), high = num(Math.max(...temps));
        const chances = (ensemble ? ensemble.rain : []).filter(p => p.t - 1.5 * HOUR >= from && p.t - 1.5 * HOUR < to).map(p => p.members.filter(v => v >= 0.2).length / p.members.length);
        const card = el("div", undefined, "period"), title = name === "Nuit" ? "Nuit" : `${name}${from >= midnight ? " (demain)" : ""}`;
        card.append(el("strong", title), el("span", `${hourText(from)} à ${hourText(to)}`, "span"), pictogram(common.state, common.h.day), el("span", text, "state"), el("b", low === high ? `${low}°` : `${low} à ${high}°`),
            el("span", rain >= 0.1 ? `Pluie ${num(rain, 1)} mm` : "Sec selon AROME", rain >= 0.1 ? "wet" : "dry"));
        if (chances.length) card.append(el("span", `Risque de pluie : ${Math.round(Math.max(...chances) * 100)} %`, "chance"));
        card.append(el("span", `Rafales ${num(Math.max(...list.map(h => h.gust)))} km/h`));
        card.append(...VIGILANCE.chips(vigilance, from, to));
        if (own) card.append(ownPeriod(own, from, to));
        const rows = (second ? second.all : []).filter(row => row.t >= from && row.t < to);
        if (rows.length) {
            const values = rows.map(row => row.Temperature), [a, b] = [Math.min(...values), Math.max(...values)].map(value => num(value));
            card.append(el("span", `V1.1.7 : ${a === b ? a : `${a} à ${b}`}°, pluie ${Math.max(...rows.map(row => row.RainChance))} %`, "second"));
        }
        return card;
    }));
}

// Les quatre chiffres clés : minimum, maximum, pluie, rafale maximale
function cards(arome, ensemble, own, risk) {
    const { hours } = arome, by = (key, best) => hours.reduce((a, b) => best(b[key], a[key]) ? b : a), low = by("temperature", (a, b) => a < b), high = by("temperature", (a, b) => a > b), gust = by("gust", (a, b) => a > b);
    const rain = hours.reduce((sum, hour) => sum + hour.rain, 0), list = [["Minimum", `${num(low.temperature)} °C`, `vers ${hourText(low.t)}`], ["Maximum", `${num(high.temperature)} °C`, `vers ${hourText(high.t)}`]];
    const totals = ensemble && ensemble.rain.length ? ensemble.rain[0].members.map((_, k) => ensemble.rain.reduce((sum, p) => sum + p.members[k], 0)) : null;
    // la quantité de la V1.1.1 est peu fiable : on donne plutôt le risque de la V1.1.7, sauf s'il manque
    const mine = risk ? `V1.1.7 : ${Math.min(99, risk.v16[1])} % de risque d'avoir ${mmText(risk.seuils[1])} ou plus` : own && own.rows.length ? `V1.1.1 : ${num(own.rows.reduce((sum, row) => sum + row.Rain, 0), 1)} mm${own.rows.length < SPAN ? ` sur ${own.rows.length} h` : ""}` : null;
    list.push(["Pluie", `${num(rain, 1)} mm`, totals ? `scénarios : ${num(quantile(totals, 0.1))} à ${num(quantile(totals, 0.9))} mm` : "sur 24 h", mine], ["Rafale maximale", `${num(gust.gust)} km/h`, `vers ${hourText(gust.t)}, en terrain dégagé`]);
    document.getElementById("cards").replaceChildren(...list.map(([label, value, note, extra]) => { const card = el("div", undefined, "card"); card.append(el("span", label, "label"), el("strong", value), el("span", note, "label"));
        if (extra) card.append(el("span", extra, risk ? "label third" : "label own")); return card; }));
}

let showOwn = true, showSecond = true;
// Graphique d'évolution : température, pluie, rafales et direction, sur le même axe des heures
function meteogram(arome, ensemble, ownData, seen, secondData) {
    const red = showSecond ? secondData : null, second = red ? red.all : [];
    const { hours } = arome, all = [...arome.past, ...hours], own = showOwn ? ownData : null, truth = seen ? [...seen.hours.values()].filter(h => h.t >= before) : [];
    const width = 420, left = 34, right = 8, px = t => left + (t - before) / (end - before) * (width - left - right), slot = (width - left - right) / (SPAN + PAST);
    // V1.1.1 et V1.1.7 : scénarios de chaque heure, [position, valeurs] ; vide si la prévision n'en a pas
    const fanOf = (data, name) => data && data[name] ? data[name].map((members, k) => [px(data.rows[k].t + HOUR / 2), members]) : [], ownFan = name => fanOf(own, name), redFan = name => fanOf(red, name);
    // et pluie par tranches de 3 h entières, comme pour PE-AROME
    const slotsOf = data => data && data.rain ? Array.from({ length: Math.floor(data.rain.length / 3) }, (_, k) => ({ t: data.rows[3 * k].t + 3 * HOUR, members: data.rain[3 * k].map((_, m) => data.rain[3 * k][m] + data.rain[3 * k + 1][m] + data.rain[3 * k + 2][m]) })) : [];
    const sources = [[ensemble ? ensemble.rain : [], PE, "PE-AROME"], [slotsOf(own), V11, "V1.1.1"], [slotsOf(red), V15, "V1.1.7"]].filter(([list]) => list.length);
    const turns = data => data && data.direction ? data.direction.map((members, k) => ({ t: data.rows[k].t + HOUR / 2, members })).filter((_, k) => k % 3 === 1) : [];
    const fans = [[turns(own), V11], [turns(red), V15], [ensemble ? ensemble.direction : [], PE]].filter(([list]) => list.length);
    const more = 16 * Math.max(0, sources.length - 1); // place pour une ligne de risques par source
    const panels = { t: [22, 120], rain: [186 + more, 80], gust: [302 + more, 90], dir: [428 + more, (own ? 44 : 22) + (truth.length ? 22 : 0) + 28 * fans.length] }, lines = Math.max(1, VIGILANCE.active(vigilance, before, end).length), height = panels.dir[0] + panels.dir[1] + 26 + 14 * lines;
    const svg = svgEl("svg", { viewBox: `0 0 ${width} ${height}`, role: "img", "aria-label": "Évolution : 6 dernières heures observées et 24 h prévues, température, pluie, rafales et direction du vent" });
    const text = (x, y, value, attrs = {}) => svg.append(svgEl("text", { x, y, "font-size": 11, fill: "#b7c0ca", ...attrs }, value));
    all.filter(hour => !hour.day).forEach(hour => Object.values(panels).forEach(([y, h]) => svg.append(svgEl("rect", { x: px(hour.t), y, width: slot + 0.4, height: h, fill: "#1f252c" }))));
    // Échelle d'une partie du graphique : dessine les graduations et renvoie la fonction de position verticale
    const scale = (values, [y, h], steps, floor) => { // échelle et graduations
        const min = floor ?? Math.min(...values), max = Math.max(...values), step = steps.find(s => Math.ceil(max / s) - Math.floor(min / s) <= 4) || steps[steps.length - 1];
        const lo = Math.floor(min / step) * step, hi = Math.max(lo + step, Math.ceil(max / step) * step), py = v => y + (1 - (v - lo) / (hi - lo)) * h;
        for (let v = lo; v <= hi + 1e-9; v += step) { svg.append(svgEl("line", { x1: left, x2: width - right, y1: py(v), y2: py(v), stroke: v === 0 && lo < 0 ? "#8ecbff" : "#3b4652", "stroke-width": v === 0 && lo < 0 ? 1 : 0.5 })); text(left - 5, py(v) + 4, num(v, step < 1 ? 1 : 0), { "text-anchor": "end" }); }
        return py;
    };
    const line = (points, color, attrs = {}) => svg.append(svgEl("polyline", { points: points.map(([x, y]) => `${x},${y}`).join(" "), fill: "none", stroke: color, "stroke-width": 2.2, "stroke-linejoin": "round", ...attrs }));
    // Titre au-dessus d'une partie du graphique
    const title = (y, value) => text(left, y - 8, value, { "font-size": 13, "font-weight": 600, fill: "#e6e6e6" });
    const ownRows = own ? [...own.past, ...own.rows] : [], middle = t => px(t + HOUR / 2);

    // Dégradé des scénarios : du plus bas au plus haut, plus foncé vers le centre
    const shade = (list, py, color) => { if (list.length > 1) FAN.forEach(([low, high, opacity]) => {
        const edge = q => list.map(([x, members]) => `${x},${py(quantile(members, q))}`);
        svg.append(svgEl("polygon", { points: [...edge(high), ...edge(low).reverse()].join(" "), fill: color, opacity }));
    }); };

    title(panels.t[0], "Température (°C)");
    const warmth = ensemble ? ensemble.temperature.map(p => [px(p.t), p.members]) : [];
    const pt = scale([...all.map(h => h.temperature), ...(seen ? seen.five.map(r => r.Temperature) : []), ...[...ownRows, ...second].map(r => r.Temperature), ...[...warmth, ...ownFan("members"), ...redFan("members")].flatMap(([, members]) => members)], panels.t, [1, 2, 5, 10]);
    shade(warmth, pt, PE);
    shade(ownFan("members"), pt, V11);
    shade(redFan("members"), pt, V15);
    line(ownRows.map(r => [middle(r.t), pt(r.Temperature)]), V11, { "stroke-dasharray": "5 3", "stroke-width": 1.8 });
    line(second.map(r => [middle(r.t), pt(r.Temperature)]), V15, { "stroke-width": 1.8 });
    line(all.map(h => [px(h.t), pt(h.temperature)]), AROME);
    if (seen) line(seen.five.map(r => [px(r.t), pt(r.Temperature)]), SEEN);
    [hours.reduce((a, b) => b.temperature < a.temperature ? b : a), hours.reduce((a, b) => b.temperature > a.temperature ? b : a)].forEach((h, i) => {
        svg.append(svgEl("circle", { cx: px(h.t), cy: pt(h.temperature), r: 3.5, fill: AROME }));
        text(Math.min(width - right - 12, Math.max(left + 12, px(h.t))), pt(h.temperature) + (i ? -8 : 17), `${num(h.temperature)}°`, { "text-anchor": "middle", fill: "#fff", "font-size": 13, "font-weight": 700 });
    });

    title(panels.rain[0] - 14 - more, "Pluie (mm/h) et risque de pluie par tranche de 3 h");
    // scénarios : intensité moyenne de chaque tranche de 3 h, en bandes emboîtées, et médiane
    const pr = scale([1, ...sources.flatMap(([list]) => list.flatMap(p => p.members.map(v => v / 3))), ...[...all, ...truth].map(h => h.rain), ...[...ownRows, ...second].map(r => r.Rain)], panels.rain, [0.5, 1, 2, 5, 10, 20], 0);
    sources.forEach(([list, color, name]) => list.filter(({ members }) => Math.max(...members) > 0).forEach(({ t, members }) => {
        const x0 = Math.max(left, px(t - 3 * HOUR)), at = q => quantile(members, q) / 3, group = svgEl("g", {});
        group.append(svgEl("title", {}, `${name}, de ${hourText(t - 3 * HOUR)} à ${hourText(t)} : de ${num(at(0) * 3, 1)} à ${num(at(1) * 3, 1)} mm en 3 h, médiane ${num(at(0.5) * 3, 1)} mm`));
        FAN.forEach(([low, high, opacity]) => { if (at(high) > 0) group.append(svgEl("rect", { x: x0, width: px(t) - x0, y: pr(at(high)), height: pr(at(low)) - pr(at(high)), fill: color, opacity })); });
        group.append(svgEl("line", { x1: x0, x2: px(t), y1: pr(at(0.5)), y2: pr(at(0.5)), stroke: color, "stroke-width": 1.5 }));
        svg.append(group);
    }));
    all.filter(h => h.rain > 0).forEach(h => { const bar = svgEl("rect", { x: px(h.t) + slot * 0.12, width: slot * 0.76, y: pr(h.rain), height: pr(0) - pr(h.rain), fill: AROME }); bar.append(svgEl("title", {}, `${hourText(h.t)} : ${num(h.rain, 1)} mm`)); svg.append(bar); });
    sources.forEach(([list, color], k) => list.forEach(({ t, members }) => {
        const chance = Math.round(members.filter(v => v >= 0.2 - 1e-9).length / members.length * 100), x0 = Math.max(left, px(t - 3 * HOUR)), x1 = px(t), y = panels.rain[0] - 16 * (sources.length - k);
        svg.append(svgEl("rect", { x: x0 + 1, y, width: x1 - x0 - 2, height: 14, rx: 2, fill: color, opacity: 0.12 + 0.6 * chance / 100 }));
        text((x0 + x1) / 2, y + 11, `${chance} %`, { "text-anchor": "middle", fill: "#fff", "font-size": 10.5 });
    }));

    line(ownRows.map(r => [middle(r.t), pr(r.Rain)]), V11, { "stroke-dasharray": "5 3", "stroke-width": 1.8 });
    line(second.map(r => [middle(r.t), pr(r.Rain)]), V15, { "stroke-width": 1.8 });

    // pluie observée : barres blanches plus étroites, devant celles d'AROME
    truth.filter(h => h.rain > 0.05).forEach(h => { const bar = svgEl("rect", { x: px(h.t) + slot * 0.3, width: slot * 0.4, y: pr(h.rain), height: pr(0) - pr(h.rain), fill: SEEN }); bar.append(svgEl("title", {}, `${hourText(h.t)}, observé : ${num(h.rain, 1)} mm`)); svg.append(bar); });

    title(panels.gust[0], "Rafales (km/h)");
    const gusts = ensemble ? ensemble.gust.map(p => [Math.max(left, px(p.t - HOUR / 2)), p.members]) : [];
    const pg = scale([20, ...[...gusts, ...ownFan("gust"), ...redFan("gust")].flatMap(([, members]) => members), ...[...all, ...truth].map(h => h.gust).filter(known), ...[...ownRows, ...second].map(r => r.GustStrength)], panels.gust, [10, 20, 50], 0);
    shade(gusts, pg, PE);
    shade(ownFan("gust"), pg, V11);
    shade(redFan("gust"), pg, V15);
    line(ownRows.map(r => [middle(r.t), pg(r.GustStrength)]), V11, { "stroke-dasharray": "5 3", "stroke-width": 1.8 });
    line(second.map(r => [middle(r.t), pg(r.GustStrength)]), V15, { "stroke-width": 1.8 });
    line(all.map(h => [middle(h.t), pg(h.gust)]), AROME);
    line(truth.filter(h => known(h.gust)).map(h => [middle(h.t), pg(h.gust)]), SEEN);
    const strong = hours.reduce((a, b) => b.gust > a.gust ? b : a);
    svg.append(svgEl("circle", { cx: middle(strong.t), cy: pg(strong.gust), r: 3.5, fill: AROME }));
    text(Math.min(width - right - 12, Math.max(left + 12, middle(strong.t))), Math.min(panels.gust[0] + panels.gust[1] - 4, pg(strong.gust) + 17), num(strong.gust), { "text-anchor": "middle", fill: "#fff", "font-size": 13, "font-weight": 700 });

    title(panels.dir[0], "Direction (où va le vent)");
    all.filter((_, i) => i % 2 === 0).forEach(h => svg.append(arrowPath(px(h.t) + slot, panels.dir[0] + 11, 7, h.direction, AROME)));
    ownRows.filter((_, i) => i % 2 === 0).forEach(r => svg.append(arrowPath(middle(r.t) + slot / 2, panels.dir[0] + 33, 7, r.WindAngle, V11)));
    truth.filter(h => known(h.direction) && Math.round((h.t - before) / HOUR) % 2 === 0).forEach(h => svg.append(arrowPath(px(h.t) + slot, panels.dir[0] + (own ? 55 : 33), 7, h.direction, SEEN)));
    // un trait par scénario, du centre vers où va le vent
    fans.forEach(([list, color], k) => list.forEach(({ t, members }) => members.forEach(angle => svg.append(svgEl("line", { x1: 0, y1: 0, x2: 0, y2: 12,
        transform: `translate(${Math.min(width - right - 6, Math.max(left + 6, px(t)))} ${panels.dir[0] + panels.dir[1] - 14 - 28 * (fans.length - 1 - k)}) rotate(${angle})`, stroke: color, "stroke-width": 1.6, "stroke-linecap": "round", opacity: 0.35 })))));

    // heure actuelle : à gauche, le passé observé
    svg.append(svgEl("line", { x1: px(now), x2: px(now), y1: panels.t[0], y2: panels.dir[0] + panels.dir[1], stroke: "#8ecbff", "stroke-width": 1.2, "stroke-dasharray": "3 3" }));
    text(px(now) + 4, panels.t[0] + 11, "maintenant", { fill: "#8ecbff" });
    Array.from({ length: PAST + SPAN }, (_, i) => ({ t: before + i * HOUR })).forEach(({ t }) => {
        const h = PARIS.hour(t);
        if (h % 3 === 0) { Object.values(panels).forEach(([y, tall]) => svg.append(svgEl("line", { x1: px(t), x2: px(t), y1: y, y2: y + tall, stroke: h ? "#3b4652" : "#8a96a3", "stroke-width": h ? 0.5 : 1 }))); text(px(t), height - 8, `${h} h`, { "text-anchor": "middle" }); }
    });
    VIGILANCE.rows(svg, vigilance, before, end, px, panels.dir[0] + panels.dir[1] + 4);
    // toucher ou survoler : les valeurs de l'heure s'écrivent au-dessus du graphique
    const cursor = svgEl("line", { y1: panels.t[0], y2: panels.dir[0] + panels.dir[1], stroke: "#fff", "stroke-width": 1, visibility: "hidden" }), reader = document.getElementById("reader");
    svg.append(cursor);
    // Affiche les valeurs de l'heure touchée ou survolée
    const read = event => {
        const box = svg.getBoundingClientRect(), t = before + ((event.clientX - box.left) / box.width * width - left) / (width - left - right) * (end - before);
        const hour = all.reduce((a, b) => Math.abs(b.t + HOUR / 2 - t) < Math.abs(a.t + HOUR / 2 - t) ? b : a), real = truth.find(h => h.t === hour.t), mine = ownRows.find(row => row.t === hour.t);
        cursor.setAttribute("x1", middle(hour.t)); cursor.setAttribute("x2", middle(hour.t)); cursor.setAttribute("visibility", "visible");
        reader.replaceChildren(el("strong", `${hourText(hour.t)} : ${weather(hour).text}, ${num(hour.temperature)}°, ${num(hour.rain, 1)} mm, rafales ${num(hour.gust)} km/h`));
        if (real) reader.append(el("span", `Observé : ${num(real.temperature, 1)}°, ${num(real.rain, 1)} mm${known(real.gust) ? `, raf. ${num(real.gust)} km/h` : ""}`, "real"));
        // scénarios : du plus bas au plus haut ; pour PE-AROME, à l'échéance la plus proche
        const k = own ? own.rows.indexOf(mine) : -1;
        const near = (list, at) => (list || []).reduce((best, p) => Math.abs(at(p) - hour.t) <= 1.5 * HOUR && (!best || Math.abs(at(p) - hour.t) < Math.abs(at(best) - hour.t)) ? p : best, null);
        const span = (p, digits = 0) => { const low = num(Math.min(...p.members), digits), high = num(Math.max(...p.members), digits); return low === high ? low : `${low} à ${high}`; };
        const range = (table, at = k) => table && table[at] ? ` (${span({ members: table[at] })})` : ""; // entre parenthèses : les scénarios de la version
        if (mine) reader.append(el("span", `V1.1.1 : ${num(mine.Temperature)}°${range(own.members)}, ${num(mine.Rain, 1)} mm, raf. ${num(mine.GustStrength)}${range(own.gust)} km/h`, "own"));
        const next = second.find(row => row.t === hour.t);
        const at = red ? red.rows.findIndex(row => row.t === hour.t) : -1;
        if (next) reader.append(el("span", `V1.1.7 : ${num(next.Temperature)}°${range(red.members, at)}, ${num(next.Rain, 1)} mm (risque ${next.RainChance} %), raf. ${num(next.GustStrength)}${range(red.gust, at)} km/h`, "second"));
        const warm = ensemble && near(ensemble.temperature, p => p.t), wet = ensemble && ensemble.rain.find(p => hour.t >= p.t - 3 * HOUR && hour.t < p.t), blow = ensemble && near(ensemble.gust, p => p.t - HOUR);
        const parts = [warm && `${span(warm)}°`, wet && `${span(wet, 1)} mm/3 h`, blow && `raf. ${span(blow)} km/h`].filter(Boolean);
        if (parts.length) reader.append(el("span", `PE-AROME : ${parts.join(", ")}`, "pe"));
    };
    ["pointerdown", "pointermove"].forEach(name => svg.addEventListener(name, read));
    document.getElementById("meteogram").replaceChildren(svg);
    const button = document.getElementById("own-toggle");
    button.setAttribute("aria-pressed", String(showOwn));
    button.onclick = () => { showOwn = !showOwn; meteogram(arome, ensemble, ownData, seen, secondData); };
    const other = document.getElementById("second-toggle");
    other.hidden = !secondData;
    other.setAttribute("aria-pressed", String(showSecond));
    other.onclick = () => { showSecond = !showSecond; meteogram(arome, ensemble, ownData, seen, secondData); };
}

let allRisks = false;
// Tableau des risques : part des scénarios qui dépassent chaque seuil
function risks(ensemble, own, second) {
    const totals = ensemble && ensemble.rain.length ? ensemble.rain[0].members.map((_, k) => ensemble.rain.reduce((sum, p) => sum + p.members[k], 0)) : null;
    // minimum et maximum de chaque scénario : liste d'heures × scénarios
    const extremes = table => table && table.length ? table[0].map((_, k) => { const values = table.map(row => row[k]); return [Math.min(...values), Math.max(...values)]; }) : null;
    const pe = extremes(ensemble && ensemble.temperature.map(p => p.members)), mine = extremes(own && own.members), red = extremes(second && second.members);
    const totalsOf = data => data && data.rain && data.rain.length ? data.rain[0].map((_, k) => data.rain.reduce((sum, hour) => sum + hour[k], 0)) : null, myTotals = totalsOf(own), redTotals = totalsOf(second);
    // Part, en %, des éléments d'une liste qui remplissent une condition
    const share = (list, test) => list ? Math.round(list.filter(test).length / list.length * 100) : null;
    const rain = [["Pluie (≥ 0,2 mm)", 0.2, true], ...[1, 5, 10, 20, 50].map(mm => [`Plus de ${mm} mm`, mm])].map(([label, mm, from]) => [label, [[share(totals, v => from ? v >= mm : v > mm), PE], [share(myTotals, v => from ? v >= mm : v > mm), V11], [share(redTotals, v => from ? v >= mm : v > mm), V15]]]);
    // Ligne de risque de température, pour PE-AROME, la V1.1.1 et la V1.1.7
    const heat = (label, test) => [label, [[share(pe, test), PE], [share(mine, test), V11], [share(red, test), V15]]];
    const groups = [["Pluie", "total sur la période", rain],
        ["Froid", "température", [heat("Gel (min < 0 °C)", ([a]) => a < 0), heat("Min < −5 °C", ([a]) => a < -5), heat("Min < −10 °C", ([a]) => a < -10), heat("Sans dégel (max < 0 °C)", ([, b]) => b < 0)]],
        ["Chaleur", "température", [heat("Min > 20 °C", ([a]) => a > 20), ...[25, 30, 35, 40].map(limit => heat(`Max > ${limit} °C`, ([, b]) => b > limit))]]];
    document.getElementById("risks").replaceChildren(...groups.map(([name, about, rows]) => {
        const card = el("article", undefined, "chart risk");
        card.append(el("h3", `${name} (${about})`));
        const useful = rows.filter(([, values]) => allRisks || values.some(([value]) => value > 0));
        if (!useful.length) card.append(el("p", rows.some(([, values]) => values.some(([value]) => value !== null)) ? "Aucun seuil dépassé par les scénarios." : "Non disponible.", "note"));
        useful.forEach(([label, values]) => {
            const line = el("div", undefined, "line"), bars = el("div", undefined, "bars");
            values.filter(([value]) => value !== null).forEach(([value, color]) => {
                const bar = el("div", undefined, "bar"), track = el("span", undefined, "track"), fill = el("span");
                fill.style.cssText = `width:${value}%;background:${color}`;
                track.append(fill);
                bar.append(track, el("b", `${value} %`, value ? "" : "zero"));
                bars.append(bar);
            });
            if (!bars.children.length) bars.append(el("span", "non disponible", "note"));
            line.append(el("span", label), bars);
            card.append(line);
        });
        return card;
    }));
    const button = document.getElementById("all-risks");
    button.textContent = allRisks ? "Masquer les risques nuls" : "Voir tous les seuils";
    button.onclick = () => { allRisks = !allRisks; risks(ensemble, own, second); };
    if (ensemble && ensemble.rain.length) {
        const { rain: slots } = ensemble;
        document.getElementById("risk-note").textContent = `Part des 25 scénarios qui dépassent le seuil : un seul scénario compte pour 4 %, et 0 % ne veut pas dire impossible. Pluie : de ${hourText(slots[0].t - 3 * HOUR)} à ${hourText(slots[slots.length - 1].t)} pour PE-AROME, jusqu'à la fin de la prévision pour la V1.1.1 et la V1.1.7. Température de PE-AROME : une valeur toutes les 3 h, donc un pic court peut être manqué.`;
    }
}

// Point de départ : charge les trois sources en parallèle, puis remplit la page
async function init() {
    const status = document.getElementById("status"), [arome, ensemble, own, seen, second, risk] = await Promise.all([loadArome(), loadEnsemble(), loadOwn(), loadSeen().catch(() => null), loadSecond().catch(() => null), loadRisk().catch(() => null), VIGILANCE.current().then(card => { vigilance = card; })]);
    document.getElementById("period").textContent = `De ${hourText(start)} aujourd'hui à ${hourText(end)} demain, à Seysses.`;
    showSeen(seen);
    rainRisk(risk);
    if (arome) { periods(arome, ensemble, own, second); hourStrip(arome, own, seen); cards(arome, ensemble, own, risk); meteogram(arome, ensemble, own, seen, second); }
    risks(ensemble, own, second);
    // Heure UTC d'un réseau : « 09Z »
    const zulu = t => `${new Date(t).toISOString().slice(11, 13)}Z`;
    status.textContent = [arome ? `AROME ${zulu(arome.run)}` : "AROME indisponible", ensemble ? `PE-AROME ${zulu(ensemble.run)}` : "PE-AROME indisponible", own ? `V1.1.1 de ${hourText(own.issue)}` : "V1.1.1 indisponible"].join(" · ");
}
init().catch(error => { document.getElementById("status").textContent = `Erreur : ${error.message}`; });
