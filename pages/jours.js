// Page « Jour par jour » : prévisions et observations d'une journée, puis de tout le mois
// Données : data/previsions/matrices/AAAA-MM.json (V1.1.1 et observations) et matrices/<source>/AAAA-MM.json, écrits par scripts/forecast.py
(() => {
    const FOLDER = "../data/previsions/matrices", SVG_NS = "http://www.w3.org/2000/svg";
    const SOURCES = [
        { key: "v111", label: "V1.1.1", color: "#ff8c1a", folder: "" },
        { key: "v116", label: "V1.1.6", color: "#ff5252", folder: "v116/" },
        { key: "v122", label: "V1.2.2", color: "#c6ff4a", folder: "v122/" },
        { key: "v131", label: "V1.3.1", color: "#00e5ff", folder: "v131/" },
        { key: "v133", label: "V1.3.3", color: "#ff4fd8", folder: "v133/" },
        { key: "arome", label: "AROME", color: "#4da3ff", folder: "arome/", dash: "7 3" },
        { key: "arpege", label: "ARPEGE", color: "#40e0b0", folder: "arpege/", dash: "2 3" }
    ];
    const OBSERVED = "#ffffff";
    const VARIABLES = {
        Temperature: { label: "Température", unit: "°C", digits: 1 }, Humidity: { label: "Humidité", unit: "%", digits: 0 }, Pressure: { label: "Pression", unit: "hPa", digits: 1 },
        WindStrength: { label: "Vent moyen", unit: "km/h", digits: 1, zero: true }, GustStrength: { label: "Rafales", unit: "km/h", digits: 1, zero: true },
        WindAngle: { label: "Direction du vent", unit: "°", digits: 0, angle: true }, Rain: { label: "Pluie horaire", unit: "mm", digits: 1, zero: true }
    };
    const total = values => values.reduce((sum, value) => sum + value, 0);
    // scale : écart affiché en couleur pleine dans le tableau du mois
    const QUANTITIES = {
        tmax: { label: "Température maximale", short: "T. max", unit: "°C", column: "Temperature", of: values => Math.max(...values), scale: 6 },
        tmin: { label: "Température minimale", short: "T. min", unit: "°C", column: "Temperature", of: values => Math.min(...values), scale: 6 },
        tmoy: { label: "Température moyenne", short: "T. moy.", unit: "°C", column: "Temperature", of: values => total(values) / values.length, scale: 6 },
        pluie: { label: "Pluie du jour", short: "Pluie", unit: "mm", column: "Rain", of: total, scale: 10, zero: true },
        rafale: { label: "Rafale maximale", short: "Rafale", unit: "km/h", column: "GustStrength", of: values => Math.max(...values), scale: 20, zero: true }
    };
    const byId = id => document.getElementById(id);
    const el = (tag, text, className) => { const node = document.createElement(tag); if (text !== undefined) node.textContent = text; if (className) node.className = className; return node; };
    const svgEl = (tag, attrs, text) => { const node = document.createElementNS(SVG_NS, tag); Object.entries(attrs).forEach(([name, value]) => node.setAttribute(name, value)); if (text !== undefined) node.textContent = text; return node; };
    const num = (value, digits = 1) => value.toFixed(digits).replace(/^-(0(?:\.0+)?)$/, "$1").replace(".", ",").replace("-", "−");
    const signed = (value, digits = 1) => `${Number(value.toFixed(digits)) > 0 ? "+" : ""}${num(value, digits)}`;
    const known = value => value !== null && value !== undefined;
    // Date « AAAA-MM-JJ HH » -> nombre d'heures, pour calculer des écarts
    const hours = text => Date.UTC(+text.slice(0, 4), +text.slice(5, 7) - 1, +text.slice(8, 10), +text.slice(11, 13) || 0) / 3600000;
    const two = value => String(value).padStart(2, "0");
    // Jour, décalé de `step` jours
    const shift = (day, step) => new Date(hours(day) * 3600000 + step * 86400000).toISOString().slice(0, 10);
    const longDay = day => new Date(`${day}T12:00:00Z`).toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
    const shortDay = day => new Date(`${day}T12:00:00Z`).toLocaleDateString("fr-FR", { weekday: "short", day: "numeric" });
    const gap = (variable, a, b) => variable.angle ? ((a - b + 180) % 360 + 360) % 360 - 180 : a - b;

    const cache = {};
    // Fichier JSON, téléchargé une seule fois ; null s'il manque
    const read = path => cache[path] ??= fetch(`${FOLDER}/${path}`, { cache: "no-cache" }).then(response => response.ok ? response.json() : null).catch(() => null);
    const hidden = new Set();
    try { JSON.parse(localStorage.getItem("jours-masques") || "[]").forEach(key => hidden.add(key)); } catch { /* choix non gardé */ }

    // Mois : { observe(variable, jour) -> 24 valeurs, sources : [{ …, values(variable, jour, mode) -> 24 valeurs }] }
    async function loadMonth(month) {
        const files = await Promise.all(SOURCES.map(async ({ folder }) => (await read(`${folder}index.json`) || []).includes(month) ? read(`${folder}${month}.json`) : null));
        const own = files[0];
        if (!own) return null;
        const start = hours(own.debut), day = (name, h) => `${name} ${two(h)}`;
        const sources = SOURCES.map((source, k) => {
            if (!files[k]) return null;
            const places = new Map(files[k].emissions.map((emission, i) => [emission, i]));
            return {
                ...source,
                values: (column, name, mode) => Array.from({ length: 24 }, (_, h) => {
                    const leave = mode ? h - h % mode : 0, place = places.get(day(name, leave));
                    return place === undefined ? null : files[k].prevu[column][place][h - leave];
                })
            };
        }).filter(Boolean);
        const observe = (column, name) => Array.from({ length: 24 }, (_, h) => own.observe[column][hours(day(name, h)) - start] ?? null);
        const days = [...new Set(own.emissions.filter(emission => emission.endsWith(" 00")).map(emission => emission.slice(0, 10)))].filter(name => observe("Temperature", name).some(known));
        return { month, sources, observe, days };
    }

    // Échelle d'un graphique : bornes et graduations rondes
    function scaleOf(values, zero) {
        let low = Math.min(...values), high = Math.max(...values);
        if (zero) { low = 0; high = Math.max(high, 1); }
        if (high - low < 1) { low -= 0.5; high += 0.5; }
        const raw = (high - low) / 5, power = 10 ** Math.floor(Math.log10(raw)), step = [1, 2, 5, 10].map(k => k * power).find(value => value >= raw);
        const from = Math.floor(low / step + 1e-9) * step, to = Math.ceil(high / step - 1e-9) * step;
        return { low: from, high: to, ticks: Array.from({ length: Math.round((to - from) / step) + 1 }, (_, i) => from + i * step), digits: step < 1 ? 1 : 0 };
    }

    // Graphique : lines = [{ label, color, dash, wide, values }], une valeur par position ; labels = [[position, texte]]
    function chart(title, lines, { unit, digits = 1, angle = false, zero = false, labels, name, current }) {
        const card = el("article", undefined, "chart"), all = lines.flatMap(line => line.values).filter(known), count = lines[0].values.length;
        card.append(el("h3", `${title} (${unit})`));
        if (!all.length) { card.append(el("p", "Pas de données.", "note")); return card; }
        const width = 420, height = 250, margin = { top: 10, right: 10, bottom: 26, left: 38 };
        const { low, high, ticks, digits: tickDigits } = angle ? { low: 0, high: 360, ticks: [0, 90, 180, 270, 360], digits: 0 } : scaleOf(all, zero);
        const px = i => margin.left + (i + 0.5) / count * (width - margin.left - margin.right), py = value => margin.top + (1 - (value - low) / (high - low)) * (height - margin.top - margin.bottom);
        const svg = svgEl("svg", { viewBox: `0 0 ${width} ${height}`, role: "img", "aria-label": title }), compass = { 0: "N", 90: "E", 180: "S", 270: "O", 360: "N" };
        if (known(current)) svg.append(svgEl("rect", { x: px(current) - (px(1) - px(0)) / 2, width: px(1) - px(0), y: margin.top, height: height - margin.top - margin.bottom, fill: "#8ecbff", opacity: 0.16 }));
        ticks.forEach(value => svg.append(svgEl("line", { x1: margin.left, x2: width - margin.right, y1: py(value), y2: py(value), stroke: "#3b4652", "stroke-width": 0.6 }),
            svgEl("text", { x: margin.left - 5, y: py(value) + 4, "text-anchor": "end", "font-size": 11, fill: "#b7c0ca" }, angle ? compass[value] : num(value, tickDigits))));
        labels.forEach(([i, text]) => svg.append(svgEl("text", { x: px(i), y: height - 8, "text-anchor": "middle", "font-size": 11, fill: "#b7c0ca" }, text)));
        lines.forEach(({ label, color, dash, wide = 1.8, values }) => {
            if (!angle) { // une courbe par suite de valeurs sans trou
                let run = [];
                const flush = () => { if (run.length > 1) svg.append(svgEl("polyline", { points: run.join(" "), fill: "none", stroke: color, "stroke-width": wide, "stroke-linejoin": "round", ...(dash ? { "stroke-dasharray": dash } : {}) })); run = []; };
                values.forEach((value, i) => known(value) ? run.push(`${px(i)},${py(value)}`) : flush());
                flush();
            }
            values.forEach((value, i) => {
                if (!known(value)) return;
                const dot = svgEl("circle", { cx: px(i), cy: py(value), r: angle ? 2.8 : 1.9, fill: color });
                dot.append(svgEl("title", {}, `${name(i)}, ${label} : ${num(value, digits)} ${unit}`));
                svg.append(dot);
            });
        });
        card.append(svg);
        return card;
    }

    const shownSources = data => data.sources.filter(({ key }) => !hidden.has(key));
    // Écarts prévu − observé, sur les heures où les deux existent
    const gaps = (variable, predicted, observed) => predicted.map((value, h) => known(value) && known(observed[h]) ? gap(variable, value, observed[h]) : null).filter(known);
    // Valeur du jour prévue et observée, sur les mêmes heures ; null s'il en manque chez la source
    function daily(quantity, predicted, observed) {
        const seen = observed.map((value, h) => known(value) ? h : -1).filter(h => h >= 0);
        if (!seen.length || seen.some(h => !known(predicted[h]))) return null;
        return quantity.of(seen.map(h => predicted[h]));
    }
    // Case d'un tableau
    const cell = (text, className, tint) => { const node = el("td", text, className); if (tint) node.style.backgroundColor = tint; return node; };
    const head = (first, sources) => { const thead = el("thead"), row = el("tr"); row.append(el("th", first), el("th", "Observé")); sources.forEach(({ label, color }) => { const node = el("th", label); node.style.setProperty("--c", color); row.append(node); }); thead.append(row); return thead; };

    // La journée choisie : courbes, puis valeurs du jour et erreur de la variable
    function drawDay(data, day) {
        const key = byId("variable").value, variable = VARIABLES[key], mode = Number(byId("mode").value), sources = shownSources(data), observed = data.observe(key, day);
        const count = observed.filter(known).length, partial = count < 24;
        byId("day-title").textContent = longDay(day).replace(/^./, letter => letter.toUpperCase());
        byId("day-chart").replaceChildren(chart(variable.label, [...sources.map(source => ({ ...source, values: source.values(key, day, mode) })), { label: "Observé", color: OBSERVED, wide: 2.8, values: observed }],
            { ...variable, labels: [0, 3, 6, 9, 12, 15, 18, 21].map(h => [h, `${h} h`]), name: h => `${h} h` }));
        const body = el("tbody"), line = (label, seen, values, best) => { const row = el("tr"); row.append(el("th", label), cell(seen), ...values.map((value, i) => cell(value.text, i === best || value.best ? "best" : undefined))); body.append(row); };
        // le plus petit écart en vert, à l'arrondi affiché près
        const marked = (errors, texts) => { const least = Math.min(...errors.filter(known)); return texts.map((text, i) => ({ text, best: known(errors[i]) && errors[i] <= least + 1e-9 })); };
        Object.values(QUANTITIES).forEach(quantity => {
            const real = data.observe(quantity.column, day), seen = daily(quantity, real, real);
            if (seen === null) return;
            const values = sources.map(source => daily(quantity, source.values(quantity.column, day, mode), real));
            line(`${quantity.short} (${quantity.unit})`, num(seen), marked(values.map(value => known(value) ? Number(Math.abs(Number(value.toFixed(1)) - Number(seen.toFixed(1))).toFixed(1)) : null), values.map(value => known(value) ? num(value) : "—")));
        });
        const errors = sources.map(source => { const list = gaps(variable, source.values(key, day, mode), observed); return list.length ? Number((total(list.map(Math.abs)) / list.length).toFixed(variable.angle ? 0 : 2)) : null; });
        line(`Écart (${variable.unit})`, "", marked(errors, errors.map(value => known(value) ? num(value, variable.angle ? 0 : 2) : "—")));
        byId("summary").replaceChildren(head("", sources), body);
        byId("day-note").textContent = `En vert : le plus proche de l'observé. Écart : moyenne heure par heure pour la variable choisie (${variable.label.toLowerCase()}), sans le signe.${partial ? ` Journée incomplète : ${count} h observées sur 24, et tout est calculé sur ces heures.` : ""}`;
    }

    // Tout le mois : une valeur par jour
    function drawMonth(data, day) {
        const quantity = QUANTITIES[byId("quantity").value], mode = Number(byId("mode").value), sources = shownSources(data), { days } = data;
        const seen = days.map(name => { const real = data.observe(quantity.column, name); return daily(quantity, real, real); });
        const found = sources.map(source => days.map(name => daily(quantity, source.values(quantity.column, name, mode), data.observe(quantity.column, name))));
        byId("month-title").textContent = new Date(`${data.month}-15T12:00:00Z`).toLocaleDateString("fr-FR", { month: "long", year: "numeric" }).replace(/^./, letter => letter.toUpperCase());
        const step = Math.ceil(days.length / 8);
        byId("month-chart").replaceChildren(chart(quantity.label, [...sources.map((source, k) => ({ ...source, values: found[k] })), { label: "Observé", color: OBSERVED, wide: 2.8, values: seen }],
            { ...quantity, labels: days.map((name, i) => [i, String(Number(name.slice(8)))]).filter(([i]) => i % step === 0), name: i => `${days[i].slice(8)}/${days[i].slice(5, 7)}`, current: Math.max(-1, days.indexOf(day)) < 0 ? null : days.indexOf(day) }));
        const body = el("tbody"), foot = el("tfoot");
        days.forEach((name, i) => {
            const row = el("tr", undefined, name === day ? "current" : undefined), title = el("th"), button = el("button", `${shortDay(name)}${data.observe(quantity.column, name).filter(known).length < 24 ? " *" : ""}`);
            button.type = "button";
            title.append(button);
            row.append(title, cell(known(seen[i]) ? num(seen[i]) : "—"), ...found.map(values => {
                if (!known(values[i]) || !known(seen[i])) return cell("—");
                const error = values[i] - seen[i], node = cell(num(values[i]), undefined, `rgba(${error > 0 ? "255, 70, 70" : "70, 120, 255"}, ${(0.65 * Math.min(1, Math.abs(error) / quantity.scale)).toFixed(2)})`);
                node.title = `Écart : ${signed(error)} ${quantity.unit}`;
                return node;
            }));
            row.addEventListener("click", () => { go(name); byId("day-title").scrollIntoView({ behavior: "smooth", block: "start" }); });
            body.append(row);
        });
        // résumé sur les jours entiers que toutes les sources affichées ont en commun
        const common = days.map((_, i) => i).filter(i => known(seen[i]) && data.observe(quantity.column, days[i]).every(known) && found.every(values => known(values[i])));
        const lists = found.map(values => common.map(i => values[i] - seen[i]));
        if (common.length && lists.length) {
            const errors = lists.map(list => Number((total(list.map(Math.abs)) / list.length).toFixed(1))), least = Math.min(...errors), absolute = el("tr"), bias = el("tr");
            absolute.append(el("th", "Écart moyen"), cell(""), ...errors.map(value => cell(num(value), value === least ? "best" : undefined)));
            bias.append(el("th", "Biais"), cell(""), ...lists.map(list => cell(signed(total(list) / list.length))));
            foot.append(absolute, bias);
        }
        byId("month").replaceChildren(head("Jour", sources), body, foot);
        const notes = [`Écart moyen et biais (prévu − observé) sur ${common.length} jour${common.length > 1 ? "s" : ""} complet${common.length > 1 ? "s" : ""} que toutes les sources affichées ont.`];
        if (days.some(name => data.observe(quantity.column, name).filter(known).length < 24)) notes.push("* Des heures manquent : valeur calculée sur les heures observées.");
        byId("month-note").textContent = notes.join(" ");
    }

    // Boutons des sources : touche pour masquer ou afficher
    function drawLegend(data) {
        const white = el("button", "Observé");
        white.type = "button"; white.disabled = true; white.style.setProperty("--c", OBSERVED);
        byId("legend").replaceChildren(white, ...data.sources.map(({ key, label, color }) => {
            const button = el("button", label);
            button.type = "button";
            button.style.setProperty("--c", color);
            button.setAttribute("aria-pressed", String(!hidden.has(key)));
            button.addEventListener("click", () => {
                if (!hidden.delete(key)) hidden.add(key);
                try { localStorage.setItem("jours-masques", JSON.stringify([...hidden])); } catch { /* choix non gardé */ }
                draw();
            });
            return button;
        }));
    }

    let shown = null, months = [], request = 0;
    function draw() {
        if (!shown) return;
        drawLegend(shown.data);
        drawDay(shown.data, shown.day);
        drawMonth(shown.data, shown.day);
    }
    // Affiche un jour ; s'il n'a pas de données, le plus proche dans le mois
    async function go(wanted) {
        const mine = ++request, first = `${months[0]}-01`, month = wanted < first ? months[0] : months.includes(wanted.slice(0, 7)) ? wanted.slice(0, 7) : months[months.length - 1];
        const data = await loadMonth(month);
        if (mine !== request) return;
        if (!data || !data.days.length) {
            const before = months[months.indexOf(month) - 1];
            if (before) { go(`${before}-31`); return; } // tout début de mois : rien d'observé encore
            byId("status").textContent = "Pas de prévision pour ce mois.";
            return;
        }
        const day = [...data.days].reverse().find(name => name <= wanted) || data.days[0];
        shown = { data, day };
        byId("status").textContent = "";
        byId("day").value = day;
        byId("previous").disabled = month === months[0] && day === data.days[0];
        byId("next").disabled = month === months[months.length - 1] && day === data.days[data.days.length - 1];
        try { history.replaceState(null, "", `#${day}`); } catch { /* adresse non changée */ }
        draw();
    }
    // Jour précédent ou suivant qui a des données
    function move(step) {
        if (!shown) return;
        const { data, day } = shown, other = data.days[data.days.indexOf(day) + step];
        go(other || (step < 0 ? shift(`${data.month}-01`, -1) : shift(data.days[data.days.length - 1], 1)));
    }

    async function start() {
        months = (await read("index.json") || []).sort();
        if (!months.length) throw new Error("Pas encore de prévision archivée.");
        byId("variable").append(...Object.entries(VARIABLES).map(([value, { label }]) => new Option(label, value)));
        byId("quantity").append(...Object.entries(QUANTITIES).map(([value, { label }]) => new Option(label, value)));
        byId("previous").addEventListener("click", () => move(-1));
        byId("next").addEventListener("click", () => move(1));
        byId("day").addEventListener("change", event => { if (event.target.value) go(event.target.value); });
        ["mode", "variable", "quantity"].forEach(id => byId(id).addEventListener("change", draw));
        byId("day").min = `${months[0]}-01`;
        byId("day").max = PARIS.day(Date.now());
        const asked = location.hash.slice(1);
        await go(/^\d{4}-\d{2}-\d{2}$/.test(asked) ? asked : shift(PARIS.day(Date.now()), -1)); // par défaut : hier, dernière journée complète
    }
    start().catch(error => { byId("status").textContent = error.message; });
})();
