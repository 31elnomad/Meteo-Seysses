// Prévision statistique : régression ridge entraînée dans le navigateur sur l'historique
// de la station (journée J -> journée J+1).
const DATA_ROOT = "../data";
const FIRST_DATE = "2023-06-19";
const CACHE_KEY = "meteo-seysses-daily-v1";
const DIRECTIONS = ["N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE", "S", "SSO", "SO", "OSO", "O", "ONO", "NO", "NNO"];
const LEGACY_COLUMNS = {
    "Date": "heure", "Température": "Temperature", "Humidité": "Humidity", "Direction": "WindAngle",
    "Vent": "WindStrength", "Rafales": "GustStrength", "Pression": "Pressure", "Pluie 5min": "Rain"
};
const RIDGE = 5;
const TEST_SHARE = 0.2;

const statusEl = document.getElementById("status");
const resultEl = document.getElementById("result");

// Nombre sur deux chiffres : 7 -> « 07 »
const pad = value => String(value).padStart(2, "0");
// Date -> « AAAA-MM-JJ »
const isoDate = date => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
// Ajoute n jours à une date « AAAA-MM-JJ »
const addDays = (iso, n) => {
    const [y, m, d] = iso.split("-").map(Number);
    return isoDate(new Date(y, m - 1, d + n));
};

// Transforme un CSV en liste d'objets ; les anciens noms de colonnes sont traduits
function parseCsv(text) {
    const lines = text.replace(/^\uFEFF/, "").trim().split(/\r?\n/).filter(Boolean);
    if (lines.length < 2) return [];
    const headers = lines[0].split(",").map(value => value.trim());
    return lines.slice(1).map(line => {
        const values = line.split(",");
        const row = {};
        headers.forEach((header, index) => {
            const name = LEGACY_COLUMNS[header] || header;
            const value = (values[index] || "").trim();
            const number = Number(value);
            row[name] = value !== "" && Number.isFinite(number) ? number : value;
        });
        return row;
    });
}

// Moyenne, ou null pour une liste vide
const mean = values => values.length ? values.reduce((a, b) => a + b, 0) / values.length : null;
// Valeurs numériques d'une colonne
const numbers = (rows, key) => rows.map(row => row[key]).filter(Number.isFinite);

// Résumé d'une journée à partir de ses relevés
function summarize(rows) {
    const temps = numbers(rows, "Temperature");
    const pressures = numbers(rows, "Pressure");
    if (rows.length < 100 || !temps.length || !pressures.length) return null;
    let east = 0;
    let north = 0;
    let count = 0;
    for (const row of rows) {
        const index = DIRECTIONS.indexOf(row.WindAngle);
        if (index < 0 || !Number.isFinite(row.WindStrength)) continue;
        const angle = index * Math.PI / 8;
        east += row.WindStrength * Math.sin(angle);
        north += row.WindStrength * Math.cos(angle);
        count++;
    }
    return {
        n: rows.length,
        lastHour: Number(String(rows[rows.length - 1].heure).slice(11, 13)),
        tmin: Math.min(...temps),
        tmax: Math.max(...temps),
        tmean: mean(temps),
        pmean: mean(pressures),
        pdelta: pressures[pressures.length - 1] - pressures[0],
        hmean: mean(numbers(rows, "Humidity")),
        windE: count ? east / count : 0,
        windN: count ? north / count : 0,
        gust: Math.max(0, ...numbers(rows, "GustStrength")),
        rain: numbers(rows, "Rain").reduce((a, b) => a + b, 0)
    };
}

// Charge un jour et le résume ; null s'il n'existe pas
async function loadDay(iso) {
    const response = await fetch(`${DATA_ROOT}/${iso.slice(0, 4)}/${iso.slice(5, 7)}/${iso}.csv`);
    if (response.status === 404) return null;
    if (!response.ok) throw new Error(`Impossible de charger ${iso} (HTTP ${response.status}).`);
    return summarize(parseCsv(await response.text()));
}

// Charge tous les jours depuis 2023, en gardant dans le navigateur ceux déjà lus
async function loadHistory() {
    let cache = {};
    try { cache = JSON.parse(localStorage.getItem(CACHE_KEY)) || {}; } catch { cache = {}; }
    const today = PARIS.day(Date.now());
    const dates = [];
    for (let d = FIRST_DATE; d <= today; d = addDays(d, 1)) dates.push(d);
    const missing = dates.filter(d => !(d in cache) || d >= addDays(today, -1));
    let next = 0;
    let done = 0;
    // Charge les jours manquants l'un après l'autre ; 12 travaillent en même temps
    const worker = async () => {
        while (next < missing.length) {
            const iso = missing[next++];
            cache[iso] = await loadDay(iso);
            statusEl.textContent = `Chargement de l'historique… ${++done} / ${missing.length}`;
        }
    };
    await Promise.all(Array.from({ length: 12 }, worker));
    try { localStorage.setItem(CACHE_KEY, JSON.stringify(cache)); } catch { /* cache facultatif */ }
    return dates.filter(d => cache[d]).map(d => ({ date: d, ...cache[d] }));
}

// Variables explicatives : journée J, journée J-1 et saison
function features(day, previous) {
    const angle = 2 * Math.PI * (Number(day.date.slice(5, 7)) - 1 + Number(day.date.slice(8, 10)) / 31) / 12;
    return [
        day.tmin, day.tmax, day.tmean, day.pmean, day.pdelta, day.hmean, day.windE, day.windN,
        day.gust, Math.log1p(day.rain), previous.tmean, previous.pmean, previous.pdelta,
        Math.log1p(previous.rain), Math.sin(angle), Math.cos(angle)
    ];
}

const TARGETS = [
    { key: "tmin", label: "Température minimale", unit: "°C", value: day => day.tmin },
    { key: "tmax", label: "Température maximale", unit: "°C", value: day => day.tmax },
    { key: "rain", label: "Pluie", unit: "mm", value: day => Math.log1p(day.rain), back: v => Math.max(0, Math.expm1(v)) },
    { key: "wet", label: "Probabilité de pluie ≥ 1 mm", unit: "%", value: day => day.rain >= 1 ? 1 : 0, back: v => 100 * Math.min(1, Math.max(0, v)) }
];

// Échantillons (J-1, J) -> J+1 sur des jours consécutifs
function buildSamples(days) {
    const byDate = new Map(days.map(d => [d.date, d]));
    const samples = [];
    for (const day of days) {
        const previous = byDate.get(addDays(day.date, -1));
        const target = byDate.get(addDays(day.date, 1));
        if (previous && target) samples.push({ date: day.date, x: features(day, previous), target });
    }
    return samples;
}

// Régression ridge : centre et réduit les variables, puis résout le système par élimination de Gauss. Renvoie la fonction de prévision
function fitRidge(samples, getTarget) {
    const p = samples[0].x.length;
    const means = Array.from({ length: p }, (_, j) => mean(samples.map(s => s.x[j])));
    const scales = Array.from({ length: p }, (_, j) =>
        Math.sqrt(mean(samples.map(s => (s.x[j] - means[j]) ** 2))) || 1);
    const rows = samples.map(s => [1, ...s.x.map((v, j) => (v - means[j]) / scales[j])]);
    const ys = samples.map(getTarget);
    const size = p + 1;
    const a = Array.from({ length: size }, () => new Array(size + 1).fill(0));
    rows.forEach((row, i) => {
        for (let r = 0; r < size; r++) {
            for (let c = 0; c < size; c++) a[r][c] += row[r] * row[c];
            a[r][size] += row[r] * ys[i];
        }
    });
    for (let r = 1; r < size; r++) a[r][r] += RIDGE;
    for (let col = 0; col < size; col++) {
        let pivot = col;
        for (let r = col + 1; r < size; r++) if (Math.abs(a[r][col]) > Math.abs(a[pivot][col])) pivot = r;
        [a[col], a[pivot]] = [a[pivot], a[col]];
        for (let r = 0; r < size; r++) {
            if (r === col) continue;
            const factor = a[r][col] / a[col][col];
            for (let c = col; c <= size; c++) a[r][c] -= factor * a[col][c];
        }
    }
    const weights = a.map((row, i) => row[size] / row[i]);
    return x => weights[0] + x.reduce((sum, v, j) => sum + weights[j + 1] * (v - means[j]) / scales[j], 0);
}

// Crée un élément avec ses attributs ou son texte
function element(tag, text, className) {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    if (className) node.className = className;
    return node;
}

// Construit un tableau HTML
function table(headers, rows) {
    const t = element("table");
    const head = element("tr");
    headers.forEach(h => head.append(element("th", h)));
    t.append(head);
    rows.forEach(values => {
        const tr = element("tr");
        values.forEach(v => tr.append(element("td", v)));
        t.append(tr);
    });
    return t;
}

// Valeur avec son unité
const fmt = (value, target) => target.unit === "%" ? `${Math.round(value)} %` : `${value.toFixed(1)} ${target.unit}`;
// Date en toutes lettres
const dayLabel = iso => new Date(`${iso}T12:00:00`).toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long", year: "numeric" });

// Entraîne les modèles, prévoit le lendemain et affiche les erreurs sur les jours de test
function run(days) {
    const samples = buildSamples(days);
    if (samples.length < 60) throw new Error("Historique insuffisant pour entraîner un modèle.");
    const split = Math.floor(samples.length * (1 - TEST_SHARE));
    const train = samples.slice(0, split);
    const test = samples.slice(split);

    // Dernière journée complète : base de la prévision du lendemain
    const complete = days.filter(d => d.lastHour >= 23);
    const last = complete[complete.length - 1];
    const previous = days.find(d => d.date === addDays(last.date, -1));
    if (!previous) throw new Error("Données de la veille manquantes pour la dernière journée.");
    const forecastX = features(last, previous);

    const models = TARGETS.map(target => ({
        target,
        validation: fitRidge(train, s => target.value(s.target)),
        final: fitRidge(samples, s => target.value(s.target))
    }));
    // Revient à l'unité d'origine (la pluie est prévue en logarithme)
    const convert = (target, v) => target.back ? target.back(v) : v;

    resultEl.replaceChildren();
    resultEl.append(element("h2", `Prévision pour ${dayLabel(addDays(last.date, 1))}`));
    resultEl.append(element("p", `Basée sur l'observation du ${dayLabel(last.date)} et de la veille.`, "note"));
    const cards = element("div", undefined, "cards");
    models.forEach(({ target, final }) => {
        const card = element("div", undefined, "card");
        card.append(element("span", target.label, "label"), element("strong", fmt(convert(target, final(forecastX)), target)));
        cards.append(card);
    });
    resultEl.append(cards);

    resultEl.append(element("h2", "Fiabilité du modèle"));
    resultEl.append(element("p",
        `Entraîné sur ${train.length} jours (${train[0].date} → ${train[train.length - 1].date}), testé sur les ${test.length} jours suivants (${test[0].date} → ${test[test.length - 1].date}). `
        + "La persistance suppose que demain sera identique à aujourd'hui.", "note"));
    const persistence = {
        tmin: s => s.x[0], tmax: s => s.x[1], rain: s => Math.max(0, Math.expm1(s.x[9]))
    };
    const rows = models.slice(0, 3).map(({ target, validation }) => {
        // Valeur observée le lendemain
        const observed = s => target.key === "rain" ? s.target.rain : target.value(s.target);
        const mae = mean(test.map(s => Math.abs(convert(target, validation(s.x)) - observed(s))));
        const base = mean(test.map(s => Math.abs(persistence[target.key](s) - observed(s))));
        return [target.label, `${mae.toFixed(2)} ${target.unit}`, `${base.toFixed(2)} ${target.unit}`];
    });
    resultEl.append(table(["Variable", "Erreur moyenne du modèle", "Erreur de la persistance"], rows));

    resultEl.append(element("h2", "Observation / prévision (jours de test récents)"));
    const recent = test.slice(-14).reverse();
    resultEl.append(table(
        ["Jour", "Tmin obs.", "Tmin prév.", "Tmax obs.", "Tmax prév.", "Pluie obs.", "Pluie prév."],
        recent.map(s => {
            const [tmin, tmax, rain] = models;
            return [
                addDays(s.date, 1),
                `${s.target.tmin.toFixed(1)} °C`, `${convert(tmin.target, tmin.validation(s.x)).toFixed(1)} °C`,
                `${s.target.tmax.toFixed(1)} °C`, `${convert(tmax.target, tmax.validation(s.x)).toFixed(1)} °C`,
                `${s.target.rain.toFixed(1)} mm`, `${convert(rain.target, rain.validation(s.x)).toFixed(1)} mm`
            ];
        })
    ));
}

loadHistory().then(days => {
    run(days);
    statusEl.textContent = `${days.length} journées analysées.`;
}).catch(error => {
    statusEl.textContent = error.message;
});
