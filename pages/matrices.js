// Matrices date d'émission × échéance (data/previsions/matrices/AAAA-MM.json, écrits par scripts/forecast.py)
(() => {
    const FOLDER = "../data/previsions/matrices";
    const LEADS = 25;
    const ROW = 9; // hauteur d'une échéance (px)
    const AXIS = 20; // hauteur réservée aux dates (px)
    const MONTH_NAMES = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"];
    // scale : écart affiché en couleur pleine ; tolerance : écart maximal d'une heure « juste »
    const VARS = {
        Temperature: { label: "Température", short: "Temp.", unit: "°C", scale: 8, tolerance: 2, low: "Trop froid", high: "Trop chaud" },
        Humidity: { label: "Humidité", short: "Hum.", unit: "%", scale: 30, tolerance: 10, low: "Trop sec", high: "Trop humide" },
        Pressure: { label: "Pression", short: "Pres.", unit: "hPa", scale: 10, tolerance: 2, low: "Trop bas", high: "Trop haut" },
        WindStrength: { label: "Vent moyen", short: "Vent", unit: "km/h", scale: 6, tolerance: 2, low: "Trop faible", high: "Trop fort" },
        GustStrength: { label: "Rafales", short: "Raf.", unit: "km/h", scale: 20, tolerance: 5, low: "Trop faible", high: "Trop fort" },
        WindAngle: { label: "Direction du vent", unit: "°", scale: 180, tolerance: 45, low: "Trop à gauche", high: "Trop à droite", angle: true },
        Rain: { label: "Pluie horaire", short: "Pluie", unit: "mm", scale: 2, tolerance: 0.5, low: "Pas assez", high: "Trop" }
    };
    const EVENTS = {
        "pluie-0.1": { label: "Pluie ≥ 0,1 mm/h", key: "Rain", test: v => v >= 0.1 },
        "pluie-1": { label: "Pluie ≥ 1 mm/h", key: "Rain", test: v => v >= 1 },
        "rafale-20": { label: "Rafale ≥ 20 km/h", key: "GustStrength", test: v => v >= 20 },
        "rafale-30": { label: "Rafale ≥ 30 km/h", key: "GustStrength", test: v => v >= 30 },
        "gel": { label: "Gel (≤ 0 °C)", key: "Temperature", test: v => v <= 0 },
        "chaleur": { label: "Chaleur (≥ 30 °C)", key: "Temperature", test: v => v >= 30 }
    };
    const VIEWS = { erreur: "Erreur", juste: "Juste / fausse", seuil: "Seuils", correlation: "Corrélation" };
    const MISSING = "#8a8f95", WHITE = "#ffffff", BLUE = "#3b3bff", RED = "#ff3b3b";
    const HIT = "#1a8a5a", MISS = "#d6336c", FALSE_ALARM = "#f2a600";

    // Raccourci : élément de la page d'après son identifiant
    const byId = id => document.getElementById(id);
    const viewEl = byId("matrix-view"), variableEl = byId("matrix-variable"), runEl = byId("matrix-run"), otherEl = byId("matrix-other"), groupEl = byId("matrix-group");
    const chartsEl = byId("matrix-charts"), legendEl = byId("matrix-legend"), detailEl = byId("matrix-detail"), noteEl = byId("matrix-note");
    const cache = {};
    const french = (value, digits = 1) => value.toFixed(digits).replace(".", ",");
    // La valeur existe-t-elle ?
    const known = value => value !== null && value !== undefined;
    // Date « AAAA-MM-JJ HH » -> nombre d'heures, pour calculer des écarts
    const time = text => Date.UTC(+text.slice(0, 4), +text.slice(5, 7) - 1, +text.slice(8, 10), +text.slice(11, 13)) / 3600000;

    // bleu – blanc – rouge pour x dans [-1, 1]
    const bwr = x => {
        const v = Math.max(-1, Math.min(1, x));
        const fade = Math.round(255 * (1 - Math.abs(v)));
        return v < 0 ? `rgb(${fade},${fade},255)` : `rgb(255,${fade},${fade})`;
    };
    // Écart entre deux valeurs ; pour une direction, il reste entre -180° et 180°
    const gap = (variable, a, b) => {
        const diff = a - b;
        return variable.angle ? ((diff + 180) % 360 + 360) % 360 - 180 : Math.round(diff * 100) / 100;
    };

    // Une ligne par émission : prévu, observé et persistance (dernière heure observée) pour les 25 échéances
    const rowsOf = (list, key, run) => list.flatMap(data => monthRows(data, key, run));
    // Lignes d'un mois, pour un réseau donné ou tous
    function monthRows(data, key, run) {
        const start = time(data.debut), observed = data.observe[key], { other } = data;
        // comparé à AROME ou ARPEGE : seulement les prévisions que les deux ont en commun
        return data.emissions.map((emission, i) => ({ emission, i })).filter(({ emission }) => (!run || emission.slice(11, 13) === run) && (!other || other.position.has(emission)))
            .map(({ emission, i }) => {
                const first = time(emission) - start;
                return {
                    emission, model: data.prevu[key][i],
                    persistence: other ? other.prevu[key][other.position.get(emission)] : new Array(LEADS).fill(observed[first - 1]),
                    observed: Array.from({ length: LEADS }, (_, lead) => observed[first + lead])
                };
            });
    }

    // Couples [prévu, observé] où les deux valeurs existent
    function pairs(rows, source) {
        return rows.flatMap(row => row[source].map((value, lead) => [value, row.observed[lead]]).filter(([a, b]) => known(a) && known(b)));
    }

    // Légende sous les menus
    function legend(items) {
        legendEl.replaceChildren(...items.map(([color, text]) => {
            const item = document.createElement("span"), box = document.createElement("i");
            box.style.background = color;
            if (color.startsWith("linear")) box.className = "scale";
            item.append(box, text);
            return item;
        }));
    }

    // Dessine une matrice ; colour(col, lead) donne la couleur, labels[col] un texte sous la colonne, lines[col] un trait avant elle
    function draw(title, columns, colour, { labels = {}, lines = {}, minWidth = 3, detail }) {
        const box = document.createElement("div"), heading = document.createElement("h3"), matrix = document.createElement("div");
        const levels = document.createElement("div"), scroll = document.createElement("div"), canvas = document.createElement("canvas");
        heading.textContent = title;
        matrix.className = "matrix"; levels.className = "levels"; scroll.className = "scroll";
        [0, 6, 12, 18, 24].forEach(lead => {
            const label = document.createElement("span");
            label.textContent = `+${lead} h`;
            label.style.top = `${(LEADS - lead - 0.5) * ROW}px`;
            levels.append(label);
        });
        scroll.append(canvas); matrix.append(levels, scroll); box.append(heading, matrix); chartsEl.append(box);
        const width = Math.max(minWidth, Math.floor(scroll.clientWidth / columns * 100) / 100);
        const total = Math.floor(width * columns), height = LEADS * ROW, ratio = window.devicePixelRatio || 1;
        canvas.width = total * ratio; canvas.height = (height + AXIS) * ratio;
        canvas.style.width = `${total}px`; canvas.style.height = `${height + AXIS}px`;
        canvas.setAttribute("role", "img"); canvas.setAttribute("aria-label", title);
        const g = canvas.getContext("2d");
        g.scale(ratio, ratio);
        for (let col = 0; col < columns; col++) {
            const x = Math.round(col * width * ratio) / ratio, next = Math.round((col + 1) * width * ratio) / ratio;
            for (let lead = 0; lead < LEADS; lead++) {
                g.fillStyle = colour(col, lead);
                const top = Math.round((LEADS - 1 - lead) * ROW * ratio) / ratio, bottom = Math.round((LEADS - lead) * ROW * ratio) / ratio;
                g.fillRect(x, top, next - x, bottom - top);
            }
        }
        g.fillStyle = "rgba(40,48,57,.45)";
        Object.keys(lines).forEach(col => g.fillRect(col * width, 0, 0.6, height));
        g.fillStyle = "#b7c0ca"; g.font = "12px 'Segoe UI', Arial, sans-serif"; g.textAlign = "left";
        let end = -Infinity; // une étiquette qui toucherait la précédente est omise
        Object.entries(labels).forEach(([col, text]) => {
            const size = g.measureText(text).width, left = Math.max(0, Math.min(total - size, (Number(col) + 0.5) * width - size / 2));
            if (left < end + 6) return;
            g.fillText(text, left, height + 15);
            end = left + size;
        });
        canvas.addEventListener("click", event => {
            const area = canvas.getBoundingClientRect();
            const col = Math.min(columns - 1, Math.floor((event.clientX - area.left) / area.width * total / width));
            const lead = LEADS - 1 - Math.floor((event.clientY - area.top) / area.height * (height + AXIS) / ROW);
            if (lead < 0 || lead >= LEADS) return;
            detailEl.textContent = detail(col, lead);
            if (box.closest("dialog")) { // agrandie : le détail de la page est caché, on l'écrit sous la matrice
                let note = box.querySelector(".zoom-note");
                if (!note) { note = document.createElement("p"); note.className = "note zoom-note"; box.append(note); }
                note.textContent = detailEl.textContent;
            }
        });
    }

    // Étiquettes et traits de séparation des jours
    function dateAxis(rows) {
        const labels = {}, lines = {};
        const days = [...new Set(rows.map(row => row.emission.slice(0, 10)))];
        const step = days.length > 16 ? 5 : days.length > 8 ? 2 : 1;
        days.forEach((day, i) => {
            const col = rows.findIndex(row => row.emission.startsWith(day));
            if (col > 0) lines[col] = true;
            if (i % step === 0) labels[col] = `${day.slice(8, 10)}/${day.slice(5, 7)}`;
        });
        return { labels, lines };
    }

    // Racine de la moyenne des carrés des écarts
    const rmse = list => Math.sqrt(list.reduce((sum, d) => sum + d * d, 0) / list.length);
    // Phrase affichée quand on touche une case
    const describe = (row, lead, source, variable) => {
        const target = new Date((time(row.emission) + lead) * 3600000).toISOString();
        // Valeur avec son unité
        const show = value => known(value) ? `${french(value, variable.angle ? 0 : 1)} ${variable.unit}` : "pas de donnée";
        return `Émise le ${row.emission.slice(8, 10)}/${row.emission.slice(5, 7)} à ${row.emission.slice(11, 13)} h, pour le ${target.slice(8, 10)}/${target.slice(5, 7)} à ${target.slice(11, 13)} h (+${lead} h) : `
            + `${source === "model" ? "prévu" : SOURCES[1][1]} ${show(row[source][lead])}, observé ${show(row.observed[lead])}.`;
    };
    const SOURCES = [["model", "Modèle"], ["persistence", "Persistance"]]; // la seconde source suit le menu « Comparé à »

    // Une colonne par mois (année ou total) ou par réseau ; chaque case résume toutes ses prévisions
    const PURPLE = [107, 63, 160], GREEN = [26, 138, 90];
    // Couleur plus ou moins intense, du blanc à la couleur donnée
    const fade = ([r, g, b], share) => `rgb(${[r, g, b].map(c => Math.round(255 + (c - 255) * share)).join(",")})`;
    // Mois en toutes lettres
    const monthName = month => `${MONTH_NAMES[Number(month.slice(5)) - 1]} ${month.slice(0, 4)}`;
    // Matrice résumée : une colonne par mois ou par réseau
    function drawGroups(data, view) {
        const event = EVENTS[variableEl.value], key = view === "seuil" ? event.key : column(), variable = VARS[key];
        const byRun = groupEl.value === "reseau";
        const all = byRun ? rowsOf(data, key, "") : null;
        const groups = byRun ? [...new Set(all.map(row => row.emission.slice(11, 13)))].sort() : data.map(item => item.emissions[0].slice(0, 7));
        const rows = byRun ? groups.map(run => all.filter(row => row.emission.slice(11, 13) === run)) : data.map(item => monthRows(item, key, runEl.value));
        // Nom d'une colonne : un réseau ou un mois
        const groupName = group => byRun ? `réseau de ${group} h` : monthName(group);
        const scale = variable.scale / 2;
        if (view === "erreur") {
            legend([[`linear-gradient(90deg, #00f, #fff, #f00)`, `erreur moyenne (biais), de −${french(scale, scale % 1 ? 1 : 0)} à +${french(scale, scale % 1 ? 1 : 0)} ${variable.unit}`], [MISSING, "Pas observé"]]);
        } else if (view === "juste") {
            legend([[`linear-gradient(90deg, rgb(${PURPLE}), #fff)`, `heures justes (± ${String(variable.tolerance).replace(".", ",")} ${variable.unit}), de 0 à 100 %`], [MISSING, "Pas observé"]]);
        } else {
            legend([[`linear-gradient(90deg, #fff, rgb(${GREEN}))`, "CSI, de 0 à 100 % (parfait)"], [MISSING, "Ni prévu ni observé"]]);
        }
        // Résumé d'une case : biais, part d'heures justes ou CSI
        const summary = list => {
            if (!list.length) return null;
            if (view === "seuil") {
                const any = list.filter(([a, b]) => event.test(a) || event.test(b)).length;
                return any ? { value: list.filter(([a, b]) => event.test(a) && event.test(b)).length / any, text: "CSI" } : null;
            }
            const gaps = list.map(([a, b]) => gap(variable, a, b));
            return view === "juste" ? { value: gaps.filter(d => Math.abs(d) <= variable.tolerance).length / gaps.length }
                : { value: gaps.reduce((sum, d) => sum + d, 0) / gaps.length, rmse: rmse(gaps) };
        };
        const digits = variable.angle ? 0 : 2;
        // Ce résumé, en toutes lettres
        const text = result => !result ? "aucun cas" : view === "erreur"
            ? `erreur moyenne ${result.value < 0 ? "−" : "+"}${french(Math.abs(result.value), digits)} ${variable.unit}, RMSE ${french(result.rmse, digits)} ${variable.unit}`
            : `${Math.round(100 * result.value)} % ${view === "juste" ? "d'heures justes" : "de CSI"}`;
        SOURCES.forEach(([source, name]) => {
            const cells = rows.map(list => Array.from({ length: LEADS }, (_, lead) => summary(list.map(row => [row[source][lead], row.observed[lead]]).filter(([a, b]) => known(a) && known(b)))));
            const whole = summary(pairs(rows.flat(), source));
            const score = !whole ? "aucun cas" : view === "erreur" ? `RMSE ${french(whole.rmse, digits)} ${variable.unit}` : view === "juste" ? text(whole) : `CSI ${Math.round(100 * whole.value)} %`;
            const step = Math.ceil(groups.length / 12);
            draw(`${name} : ${score}`, groups.length, (col, lead) => {
                const result = cells[col][lead];
                if (!result) return MISSING;
                return view === "erreur" ? bwr(result.value / scale) : view === "juste" ? fade(PURPLE, 1 - result.value) : fade(GREEN, result.value);
            }, {
                minWidth: 8,
                labels: Object.fromEntries(groups.map((group, i) => [i, byRun ? `${group} h` : group.slice(5)]).filter(([i]) => i % step === 0)),
                lines: Object.fromEntries(groups.map((group, i) => [i, group]).filter(([i, group]) => i && group.endsWith("-01")).map(([i]) => [i, true])),
                detail: (col, lead) => `${name}, ${groupName(groups[col])} à +${lead} h : ${text(cells[col][lead])}.`
            });
        });
    }

    // Matrice détaillée : une colonne par prévision
    function drawVariable(data, view) {
        const event = EVENTS[variableEl.value], key = view === "seuil" ? event.key : column(), variable = VARS[key];
        const rows = rowsOf(data, key, runEl.value);
        if (view === "erreur") {
            legend([[`linear-gradient(90deg, #00f, #fff, #f00)`, `prévu − observé, de −${variable.scale} à +${variable.scale} ${variable.unit} (blanc = juste)`], [MISSING, "Pas observé"]]);
        } else if (view === "juste") {
            legend([[WHITE, `Juste (± ${String(variable.tolerance).replace(".", ",")} ${variable.unit})`], [BLUE, variable.low], [RED, variable.high], [MISSING, "Pas observé"]]);
        } else {
            legend([[WHITE, "Rien, bien prévu"], [HIT, "Détecté"], [MISS, "Manqué"], [FALSE_ALARM, "Fausse alerte"], [MISSING, "Pas observé"]]);
        }
        SOURCES.forEach(([source, name]) => {
            const list = pairs(rows, source);
            let score = "aucune observation";
            if (list.length && view === "erreur") score = `RMSE ${french(rmse(list.map(([a, b]) => gap(variable, a, b))), variable.angle ? 0 : 2)} ${variable.unit}`;
            if (list.length && view === "juste") score = `${Math.round(100 * list.filter(([a, b]) => Math.abs(gap(variable, a, b)) <= variable.tolerance).length / list.length)} % d'heures justes`;
            if (list.length && view === "seuil") {
                const hits = list.filter(([a, b]) => event.test(a) && event.test(b)).length;
                const any = list.filter(([a, b]) => event.test(a) || event.test(b)).length;
                score = any ? `CSI ${Math.round(100 * hits / any)} %` : "ni prévu ni observé";
            }
            draw(`${name} : ${score}`, rows.length, (col, lead) => {
                const a = rows[col][source][lead], b = rows[col].observed[lead];
                if (!known(a) || !known(b)) return MISSING;
                if (view === "seuil") return event.test(b) ? (event.test(a) ? HIT : MISS) : event.test(a) ? FALSE_ALARM : WHITE;
                const d = gap(variable, a, b);
                if (view === "erreur") return bwr(d / variable.scale);
                return Math.abs(d) <= variable.tolerance ? WHITE : d > 0 ? RED : BLUE;
            }, { ...dateAxis(rows), detail: (col, lead) => describe(rows[col], lead, source, variable) });
        });
    }

    // Corrélation entre prévu et observé ; null s'il y a moins de 12 cas
    function correlation(list) {
        if (list.length < 12) return null;
        // Moyenne d'une colonne
        const mean = i => list.reduce((sum, pair) => sum + pair[i], 0) / list.length;
        const ma = mean(0), mb = mean(1);
        let ab = 0, aa = 0, bb = 0;
        list.forEach(([a, b]) => { ab += (a - ma) * (b - mb); aa += (a - ma) ** 2; bb += (b - mb) ** 2; });
        return aa > 1e-9 && bb > 1e-9 ? ab / Math.sqrt(aa * bb) : null;
    }

    // Matrice des corrélations : une colonne par variable
    function drawCorrelation(data) {
        legend([["linear-gradient(90deg, #00f, #fff, #f00)", "de −1 (inversée) à +1 (bonne)"], [MISSING, "Non calculable"]]);
        const keys = Object.keys(VARS).filter(key => !VARS[key].angle);
        const rows = Object.fromEntries(keys.map(key => [key, rowsOf(data, key, runEl.value)]));
        SOURCES.forEach(([source, name]) => {
            const values = keys.map(key => Array.from({ length: LEADS }, (_, lead) => correlation(rows[key]
                .map(row => [row[source][lead], row.observed[lead]]).filter(([a, b]) => known(a) && known(b)))));
            draw(name, keys.length, (col, lead) => known(values[col][lead]) ? bwr(values[col][lead]) : MISSING, {
                labels: Object.fromEntries(keys.map((key, i) => [i, VARS[key].short])),
                detail: (col, lead) => `${name}, ${VARS[keys[col]].label} à +${lead} h : corrélation ${known(values[col][lead]) ? french(values[col][lead], 2) : "non calculable"}.`
            });
        });
    }

    // La variable est celle choisie dans la page ; seul le seuil se choisit ici
    const column = () => window.scoreColumn || "Temperature";
    // Met à jour les menus selon la vue et la variable
    function fillVariables() {
        const events = Object.entries(EVENTS).filter(([, item]) => item.key === column()), previous = variableEl.value;
        variableEl.replaceChildren(...events.map(([value, item]) => new Option(item.label, value)));
        if (events.some(([value]) => value === previous)) variableEl.value = previous;
        variableEl.parentElement.style.display = viewEl.value === "seuil" && events.length ? "" : "none";
        groupEl.parentElement.style.display = viewEl.value === "correlation" ? "none" : "";
        runEl.parentElement.style.display = groupEl.value === "reseau" && viewEl.value !== "correlation" ? "none" : "";
    }

    // Prévisions AROME ou ARPEGE d'un mois, avec la position de chaque émission
    const otherCache = {};
    // Télécharge un fichier une seule fois ; null s'il manque
    const read = path => otherCache[path] ??= fetch(`${FOLDER}/${path}`, { cache: "no-cache" }).then(r => r.ok ? r.json() : null).catch(() => null);
    // Mois disponibles pour AROME ou ARPEGE
    const otherMonths = async name => await read(`${name}/index.json`) || [];
    // Prévisions d'un mois d'AROME ou d'ARPEGE
    const loadOther = async (name, month) => {
        const data = await read(`${name}/${month}.json`);
        return data && { ...data, position: new Map(data.emissions.map((emission, i) => [emission, i])) };
    };

    let months = [];
    let period = window.scorePeriod || "total";
    const SEASONS = { printemps: ["03", "04", "05"], ete: ["06", "07", "08"], automne: ["09", "10", "11"] };
    // Mois couverts par une période : total, année, saison (l'hiver commence en décembre de son année) ou mois
    function monthsOf(name) {
        if (name === "total") return months;
        const [year, part] = name.split("-");
        if (!part) return months.filter(month => month.startsWith(year));
        const wanted = part === "hiver" ? [`${year}-12`, `${Number(year) + 1}-01`, `${Number(year) + 1}-02`]
            : SEASONS[part] ? SEASONS[part].map(month => `${year}-${month}`) : [name];
        return months.filter(month => wanted.includes(month));
    }
    let request = 0;
    // Charge la période et dessine la vue choisie
    async function show() {
        if (!byId("matrix-box").open) return; // replié : dessiné à l'ouverture, quand la largeur est connue
        const mine = ++request, month = period;
        if (viewEl.value === "seuil" && !variableEl.value) {
            chartsEl.replaceChildren(); legendEl.replaceChildren();
            noteEl.textContent = "";
            detailEl.textContent = "Pas de seuil pour cette variable : choisis la température, les rafales ou la pluie.";
            return;
        }
        const wanted = monthsOf(month);
        const several = !/^\d{4}-\d{2}$/.test(month);
        if (several) detailEl.textContent = "Chargement…";
        let data;
        try {
            data = await Promise.all(wanted.map(name => cache[name] ??= fetch(`${FOLDER}/${name}.json`, { cache: "no-cache" })
                .then(r => { if (!r.ok) throw new Error("Mois indisponible."); return r.json(); })));
        } catch (error) {
            wanted.forEach(name => delete cache[name]);
            if (mine === request) detailEl.textContent = error.message;
            return;
        }
        if (otherEl.value) {
            const available = await otherMonths(otherEl.value);
            const others = await Promise.all(data.map((item, i) => available.includes(wanted[i]) ? loadOther(otherEl.value, wanted[i]) : null));
            data = data.map((item, i) => ({ ...item, other: others[i] || { prevu: {}, position: new Map() } })).filter(item => item.other.position.size);
        }
        if (mine !== request) return;
        SOURCES[1][1] = otherEl.selectedOptions[0].text;
        if (!data.length) {
            chartsEl.replaceChildren(); legendEl.replaceChildren();
            detailEl.textContent = `Pas de prévision ${SOURCES[1][1]} pour cette période.`;
            return;
        }
        chartsEl.replaceChildren(); detailEl.textContent = "";
        const byRun = groupEl.value === "reseau" && viewEl.value !== "correlation";
        noteEl.textContent = byRun ? "En bas le réseau (heure de départ de la prévision), sur le côté l'échéance. Chaque case résume toutes les prévisions de la période. Touche une case pour voir le détail."
            : several && viewEl.value !== "correlation" ? "En bas le mois d'émission (numéro), sur le côté l'échéance. Chaque case résume toutes les prévisions du mois. Touche une case pour voir le détail."
            : viewEl.value === "correlation" ? "Corrélation entre prévu et observé, par variable et par échéance. Touche une case pour voir le détail."
                : "En bas la date d'émission, sur le côté l'échéance. Touche une case pour voir le détail.";
        chartsEl.className = viewEl.value === "correlation" ? "pair" : "";
        if (viewEl.value === "correlation") drawCorrelation(data);
        else if (several || byRun) drawGroups(data, viewEl.value);
        else drawVariable(data, viewEl.value);
        // montre la fin du dernier mois, où sont les prévisions les plus récentes
        chartsEl.querySelectorAll(".scroll").forEach(node => { node.scrollLeft = month === months[months.length - 1] ? node.scrollWidth : 0; });
    }

    // Point de départ : remplit les menus et écoute leurs changements
    async function start() {
        const response = await fetch(`${FOLDER}/index.json`, { cache: "no-cache" });
        if (!response.ok) throw new Error("Les matrices seront disponibles après la prochaine prévision.");
        months = (await response.json()).sort();
        viewEl.append(...Object.entries(VIEWS).map(([value, label]) => new Option(label, value)));
        runEl.append(new Option("Tous", ""), ...["00", "03", "06", "09", "12", "15", "18", "21"].map(run => new Option(`${run} h`, run)));
        fillVariables();
        byId("matrix-menus").hidden = false;
        [viewEl, groupEl].forEach(select => select.addEventListener("change", () => { fillVariables(); show(); }));
        document.addEventListener("scoreperiod", event => { period = event.detail; fillVariables(); show(); });
        document.addEventListener("scorecolumn", () => { if (window.scorePeriod === period && viewEl.value !== "correlation") { fillVariables(); show(); } });
        [variableEl, runEl, otherEl].forEach(select => select.addEventListener("change", show));
        byId("matrix-box").addEventListener("toggle", show);
        let width = window.innerWidth;
        window.addEventListener("resize", () => { if (window.innerWidth !== width) { width = window.innerWidth; show(); } });
        // la page annonce la période choisie ; si elle l'a déjà fait, on dessine tout de suite
        if (window.scorePeriod) { period = window.scorePeriod; await show(); }
    }

    start().catch(error => { detailEl.textContent = error.message; });
})();
