// Page Essais : compare sept versions de la prévision (data/previsions/essai-v1-2.json, scripts/essai_v12.py)
(() => {
    const SVG_NS = "http://www.w3.org/2000/svg", byId = id => document.getElementById(id);
    const VERSIONS = [["v11", "V1.1.1", "#b7c0ca", ""], ["v12", "V1.1.2", "#ffd166", "6 4"], ["v12s", "V1.1.3", "#ff8c1a", ""], ["v13", "V1.1.4", "#5ee0a0", ""], ["v14", "V1.1.5", "#4da3ff", ""], ["v15", "V1.1.6", "#ff5252", ""], ["v121", "V1.2.1", "#c6ff4a", ""]];
    const TABLED = VERSIONS.filter(([version]) => version !== "v12"); // la V1.1.2 n'apporte rien : sans elle, les tableaux tiennent sur un téléphone
    const MODELS = [["arome", "AROME", "#c792ff", ""], ["arpege", "ARPEGE", "#ff9ecb", ""]];
    // Versions tracées : la V1.1.2 se confond avec la V1.1.1, la V1.1.6 ne change que la pluie, et la V1.2.1 tout sauf la pluie
    const linesFor = key => VERSIONS.filter(([version]) => version !== "v12" && (version !== "v15" || key === "Rain") && (version !== "v121" || key !== "Rain"));
    // Résultats d'une version ; la V1.1.6 est la V1.1.5 pour tout sauf la pluie, et la V1.2.1 garde la pluie de la V1.1.6
    const resultOf = (entry, version) => entry.versions[version] || (version === "v121" ? entry.versions.v15 : null) || entry.versions.v14;
    const VARIABLES = { Temperature: ["Température", "°C", 2], Humidity: ["Humidité", "%", 2], Pressure: ["Pression", "hPa", 2], WindStrength: ["Vent moyen", "km/h", 2], GustStrength: ["Rafales", "km/h", 2], WindAngle: ["Direction du vent", "°", 1], Rain: ["Pluie horaire", "mm", 3] };
    const SEASONS = { hiver: "Hiver", printemps: "Printemps", ete: "Été", automne: "Automne" }, MONTHS = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"];
    const OBSERVED = "#e6e6e6", BAND_LABELS = ["< 0", "0", "5", "10", "15", "20", "25", "30", "≥ 35"];
    // Lignes des tableaux de taux d'occurrence : groupe de cas (scripts/essai_v12.py, CASES), texte et unité
    const CASE_NAMES = { heure_t: ["Heures", "°C"], tmin: ["Min. 24 h", "°C"], tmax: ["Max. 24 h", "°C"], heure_pluie: ["Heures", "mm"], cumul: ["Cumul 24 h", "mm"] };
    // Crée un élément HTML : balise, texte et classe CSS facultatifs
    const el = (tag, text, className) => {
        const node = document.createElement(tag);
        if (text !== undefined) node.textContent = text;
        if (className) node.className = className;
        return node;
    };
    // Crée un élément SVG avec ses attributs
    const svgEl = (tag, attrs, text) => {
        const node = document.createElementNS(SVG_NS, tag);
        Object.entries(attrs).forEach(([name, value]) => node.setAttribute(name, value));
        if (text !== undefined) node.textContent = text;
        return node;
    };
    const num = (value, digits = 2) => Number.isFinite(value) ? value.toFixed(digits).replace(".", ",").replace("-", "−") : "—";
    const signed = (value, digits) => `${value > 0 ? "+" : ""}${num(value, digits)}`;
    const kindOf = name => name === "total" ? "total" : /^\d{4}-\d{2}$/.test(name) ? "mois" : "saison";
    // Nom d'une période ; l'hiver porte l'année de son mois de décembre
    const periodName = name => {
        if (name === "total") return "Toute la période";
        const [year, part] = name.split("-");
        if (kindOf(name) === "mois") { const month = MONTHS[Number(part) - 1]; return `${month[0].toUpperCase()}${month.slice(1)} ${year}`; }
        return `${SEASONS[part]} ${part === "hiver" ? `${year}-${Number(year) + 1}` : year}`;
    };
    const french = date => date.split("-").reverse().join("/");
    // Légende sous un graphique
    const legend = items => { const box = el("div", undefined, "legend"); items.forEach(([name, color]) => { const item = el("span", name); item.style.setProperty("--c", color); box.append(item); }); return box; };
    // Graduations rondes entre deux valeurs
    function scale(low, high) {
        const raw = (high - low || 1) / 4, power = 10 ** Math.floor(Math.log10(raw)), step = [1, 2, 5, 10].find(k => k * power >= raw * 0.999) * power;
        const lo = Math.floor(low / step + 1e-9) * step, hi = Math.ceil(high / step - 1e-9) * step;
        return { lo, hi, digits: Math.max(0, -Math.floor(Math.log10(step) + 1e-9)), ticks: Array.from({ length: Math.round((hi - lo) / step) + 1 }, (_, i) => lo + i * step) };
    }

    // Gain sur la V1.1.1, une paire de barres par variable, avec la fourchette à 95 %
    function gainChart(data) {
        const rows = Object.entries(VARIABLES), shown = VERSIONS.slice(1), width = 420, left = 96, right = 50, bar = 10, top = 26, height = top + rows.length * 58 + 12 + 4;
        const entries = rows.flatMap(([key]) => shown.map(([version]) => data.variables[key].versions[version]).filter(Boolean));
        const { lo, hi, ticks } = scale(Math.min(-1, ...entries.map(e => e.fourchette[0])), Math.max(...entries.map(e => e.fourchette[1]))), px = value => left + (value - lo) / (hi - lo) * (width - left - right);
        const svg = svgEl("svg", { viewBox: `0 0 ${width} ${height}`, role: "img", "aria-label": "Gain de chaque version sur la V1.1.1, par variable" });
        ticks.forEach(value => svg.append(svgEl("line", { x1: px(value), x2: px(value), y1: top - 6, y2: height - 4, stroke: value ? "#3b4652" : "#b7c0ca", "stroke-width": value ? 0.5 : 1.5 }), svgEl("text", { x: px(value), y: 14, "text-anchor": "middle", "font-size": 12, fill: "#b7c0ca" }, `${signed(value, 0)} %`)));
        rows.forEach(([key, [name]], i) => {
            const y = top + i * 58;
            svg.append(svgEl("text", { x: 4, y: y + 28, "font-size": 13, fill: "#e6e6e6" }, name.replace(" du vent", "").replace(" horaire", "")));
            shown.filter(([version]) => data.variables[key].versions[version]).forEach(([version, label, color], j) => {
                const { gain, fourchette: [a, b] } = data.variables[key].versions[version], at = y + j * (bar + 2), middle = at + bar / 2;
                const rect = svgEl("rect", { x: Math.min(px(0), px(gain)), y: at, width: Math.max(1, Math.abs(px(gain) - px(0))), height: bar, fill: color });
                rect.append(svgEl("title", {}, `${name}, ${label} : ${signed(gain, 1)} % (fourchette : ${signed(a, 1)} à ${signed(b, 1)} %)`));
                svg.append(rect, svgEl("line", { x1: px(a), x2: px(b), y1: middle, y2: middle, stroke: "#fff", "stroke-width": 1.5 }),
                    svgEl("text", { x: Math.max(px(b), px(gain), px(0)) + 5, y: middle + 4, "font-size": 11.5, fill: "#e6e6e6" }, signed(gain, 1)));
            });
        });
        const card = el("article", undefined, "chart");
        card.append(el("h3", "Gain sur la V1.1.1 (baisse de l'erreur, en %)"), svg, legend(shown.map(([version, name, color]) => [version === "v15" ? "V1.1.6 (pluie)" : name, color])), el("p", "À droite de zéro : mieux que la V1.1.1. Trait blanc : fourchette à 95 %. S'il touche zéro, on ne peut pas dire que la version est différente. Plus la période est courte, plus la fourchette est large.", "note"));
        return card;
    }
    // Courbes des versions : une liste de valeurs par version
    function lineChart(title, note, shown, lists, labels, { zero = false, unit = "" } = {}) {
        const width = 420, height = 230, margin = { top: 12, right: 24, bottom: 28, left: 46 }, values = lists.flat().filter(Number.isFinite), count = lists[0].length;
        const { lo, hi, digits, ticks } = scale(zero ? Math.min(0, ...values) : Math.min(...values), Math.max(...values, zero ? 0 : -Infinity));
        const px = i => margin.left + (count > 1 ? i / (count - 1) : 0.5) * (width - margin.left - margin.right), py = value => margin.top + (1 - (value - lo) / (hi - lo)) * (height - margin.top - margin.bottom);
        const svg = svgEl("svg", { viewBox: `0 0 ${width} ${height}`, role: "img", "aria-label": title });
        ticks.forEach(value => svg.append(svgEl("line", { x1: margin.left, x2: width - margin.right, y1: py(value), y2: py(value), stroke: zero && Math.abs(value) < 1e-9 ? "#b7c0ca" : "#3b4652", "stroke-width": zero && Math.abs(value) < 1e-9 ? 1.2 : 0.5 }), svgEl("text", { x: margin.left - 6, y: py(value) + 4, "text-anchor": "end", "font-size": 12, fill: "#b7c0ca" }, num(value, digits))));
        labels.forEach((text, i) => { if (text) svg.append(svgEl("text", { x: px(i), y: height - 8, "text-anchor": "middle", "font-size": 12, fill: "#b7c0ca" }, text)); });
        shown.forEach(([, , color, dash], k) => svg.append(svgEl("polyline", { points: lists[k].map((value, i) => Number.isFinite(value) ? `${px(i)},${py(value)}` : "").filter(Boolean).join(" "), fill: "none", stroke: color, "stroke-width": 2.5, "stroke-dasharray": dash, "stroke-linejoin": "round" })));
        const card = el("article", undefined, "chart");
        card.append(el("h3", `${title} (${unit})`), svg, legend(shown.map(([, name, color]) => [name, color])), el("p", note, "note"));
        return card;
    }
    // Taux d'occurrence : l'observé en barres, les versions en points reliés
    function rateChart(title, note, shown, observed, lists, labels) {
        const width = 420, height = 240, margin = { top: 12, right: 10, bottom: 28, left: 46 }, count = labels.length, slot = (width - margin.left - margin.right) / count;
        const { hi, digits, ticks } = scale(0, Math.max(0.1, ...observed, ...lists.flat())), px = i => margin.left + (i + 0.5) * slot, py = value => margin.top + (1 - value / hi) * (height - margin.top - margin.bottom);
        const svg = svgEl("svg", { viewBox: `0 0 ${width} ${height}`, role: "img", "aria-label": title });
        ticks.forEach(value => svg.append(svgEl("line", { x1: margin.left, x2: width - margin.right, y1: py(value), y2: py(value), stroke: "#3b4652", "stroke-width": 0.5 }), svgEl("text", { x: margin.left - 6, y: py(value) + 4, "text-anchor": "end", "font-size": 12, fill: "#b7c0ca" }, num(value, digits))));
        labels.forEach((text, i) => {
            const bar = svgEl("rect", { x: px(i) - slot * 0.4, y: py(observed[i]), width: slot * 0.8, height: py(0) - py(observed[i]), fill: OBSERVED, "fill-opacity": 0.35 });
            bar.append(svgEl("title", {}, `Observé : ${num(observed[i], 1)} %`));
            svg.append(bar, svgEl("text", { x: px(i), y: height - 8, "text-anchor": "middle", "font-size": 12, fill: "#b7c0ca" }, text));
        });
        shown.forEach(([, name, color], k) => {
            svg.append(svgEl("polyline", { points: lists[k].map((value, i) => `${px(i)},${py(value)}`).join(" "), fill: "none", stroke: color, "stroke-width": 1.5 }));
            lists[k].forEach((value, i) => { const dot = svgEl("circle", { cx: px(i), cy: py(value), r: 3.5, fill: color }); dot.append(svgEl("title", {}, `${name} : ${num(value, 1)} %`)); svg.append(dot); });
        });
        const card = el("article", undefined, "chart");
        card.append(el("h3", title), svg, legend([["Observé", OBSERVED], ...shown.map(([, name, color]) => [name, color])]), el("p", note, "note"));
        return card;
    }
    // Probabilité de pluie de la V1.1.6 : quand elle annonce 30 %, pleut-il 3 fois sur 10 ?
    function reliabilityChart({ classes, frequence }) {
        const width = 420, height = 300, left = 48, bottom = 40, top = 12, right = 14, hi = Math.min(100, Math.max(20, Math.ceil(Math.max(...classes.flatMap(([a, b]) => [a, b])) / 20) * 20));
        const px = value => left + value / hi * (width - left - right), py = value => top + (1 - value / hi) * (height - top - bottom);
        const svg = svgEl("svg", { viewBox: `0 0 ${width} ${height}`, role: "img", "aria-label": "Fiabilité de la probabilité de pluie" }), small = { "font-size": 12, fill: "#b7c0ca" };
        for (let value = 0; value <= hi; value += hi / 4) svg.append(svgEl("line", { x1: left, x2: width - right, y1: py(value), y2: py(value), stroke: "#3b4652", "stroke-width": 0.5 }), svgEl("text", { x: left - 6, y: py(value) + 4, "text-anchor": "end", ...small }, num(value, 0)), svgEl("text", { x: px(value), y: height - bottom + 16, "text-anchor": "middle", ...small }, num(value, 0)));
        svg.append(svgEl("line", { x1: px(0), y1: py(0), x2: px(hi), y2: py(hi), stroke: "#b7c0ca", "stroke-dasharray": "5 4" }), svgEl("polyline", { points: classes.map(([a, b]) => `${px(a)},${py(b)}`).join(" "), fill: "none", stroke: "#ff5252", "stroke-width": 2 }), svgEl("text", { x: (left + width - right) / 2, y: height - 6, "text-anchor": "middle", ...small }, "probabilité annoncée (%)"));
        classes.forEach(([a, b, count]) => { const dot = svgEl("circle", { cx: px(a), cy: py(b), r: 5, fill: "#ff5252" }); dot.append(svgEl("title", {}, `Annoncé ${num(a, 0)} %, observé ${num(b, 0)} % (${count.toLocaleString("fr-FR")} heures)`)); svg.append(dot); });
        const card = el("article", undefined, "chart");
        card.append(el("h3", "Probabilité de pluie de la V1.1.6 : pluie observée (%)"), svg, el("p", `Sur le trait pointillé : la probabilité annoncée est juste. Au-dessus : il pleut plus souvent qu'annoncé. En moyenne, il pleut ${num(frequence, 1)} % des heures.`, "note"));
        return card;
    }
    // Lignes d'un tableau de taux : l'observé, puis chaque source ; en vert, la plus proche de l'observé, si l'écart ne dépasse pas la moitié de l'observé
    function rateRows(cases, groups, rates, sources) {
        return groups.flatMap(group => cases[group].map(([sign, limit], i) => {
            const truth = rates.obs[group][i], values = sources.map(source => rates[source][group][i]), gaps = values.map(value => Math.round(Math.abs(value - truth) * 10)), best = Math.min(...gaps);
            if (truth === 0 && values.every(value => value === 0)) return null; // cas qui n'existe pas sur la période
            const [name, unit] = CASE_NAMES[group], same = gaps.every(gap => gap === best);
            return [`${name} ${sign === ">=" ? "≥" : "≤"} ${String(limit).replace(".", ",")} ${unit}`, { text: num(truth, 1) }, ...values.map((value, k) => ({ text: num(value, 1), best: !same && gaps[k] === best && Math.abs(value - truth) <= truth / 2 }))];
        }).filter(Boolean));
    }
    // Tableau : en-têtes, puis lignes de textes ou { text, best }
    function fill(table, headers, rows) {
        const thead = el("thead"), tbody = el("tbody"), head = el("tr");
        head.append(...headers.map(text => el("th", text)));
        thead.append(head);
        rows.forEach(([label, ...cells]) => { const line = el("tr"), first = el("th"); first.append(label); line.append(first, ...cells.map(cell => el("td", cell.text, cell.best ? "best" : undefined))); tbody.append(line); });
        table.replaceChildren(thead, tbody);
    }
    // Cellules d'une liste d'erreurs : la plus faible en vert (toutes les égalités comprises)
    const cells = (values, digits, suffix = []) => { const texts = values.map(value => num(value, digits)), best = num(Math.min(...values.filter(Number.isFinite)), digits); return values.map((value, i) => ({ text: texts[i] + (suffix[i] || ""), best: texts[i] === best && texts.some(text => text !== best) })); };

    // Détail de la variable choisie
    function draw(data, key, kind) {
        const [, unit] = VARIABLES[key], entry = data.variables[key], shown = linesFor(key), pick = name => shown.map(([version]) => entry.versions[version][name]);
        byId("charts").replaceChildren(
            lineChart("Erreur selon l'échéance", "RMSE, de l'heure d'émission à 24 h plus tard.", shown, pick("echeances"), Array.from({ length: 25 }, (_, i) => i % 6 ? "" : `+${i} h`), { zero: true, unit }),
            ...(kind === "total" ? [lineChart("Erreur mois par mois", "RMSE, selon la date d'émission.", shown, pick("mois"), entry.mois.map(name => "JFMAMJJASOND"[Number(name.slice(5)) - 1]), { zero: true, unit })] : []),
            lineChart("Erreur selon le réseau", "RMSE, selon l'heure d'émission de la prévision.", shown, pick("reseaux"), Array.from({ length: 8 }, (_, i) => `${3 * i} h`), { zero: true, unit }),
            lineChart("Biais selon l'heure de la journée", "Au-dessus de zéro : prévoit trop. En dessous : pas assez. Idéal : rester sur zéro.", shown, pick("biais_heures"), Array.from({ length: 24 }, (_, i) => i % 3 ? "" : `${i} h`), { zero: true, unit }));
    }

    // Conclusion, écrite à partir des chiffres de la période
    function verdict(data, kind) {
        const { variables, extremes, occurrences: { toutes } } = data, box = el("div", undefined, "verdict"), signs = (version, test) => Object.entries(VARIABLES).filter(([key]) => test(variables[key].versions[version].fourchette)).map(([key, [name]]) => `${name.toLowerCase()} ${signed(variables[key].versions[version].gain, 1)} %`).join(", ");
        const list = version => signs(version, ([low]) => low > 0), worse = version => signs(version, ([, high]) => high < 0);
        const say = (title, text) => { const line = el("p"); line.append(el("strong", title), text); box.append(line); };
        const sum = version => [list(version) ? `mieux que la V1.1.1 : ${list(version)}.` : "pas d'amélioration nette.", worse(version) ? `Moins bien : ${worse(version)}.` : ""].join(" ");
        const late = version => Object.entries(VARIABLES).filter(([key]) => variables[key].versions[version].second[1] > 0).map(([key, [name]]) => `${name.toLowerCase()} ${signed(variables[key].versions[version].second[0], 1)} %`).join(", ");
        const rain = variables.Rain.versions, often = name => `${num(toutes[name].heure_pluie[0], 1)} %`;
        const swap = variables.Temperature.versions.v121 && Object.entries(VARIABLES).filter(([key]) => key !== "Rain").map(([key, [name]]) => `${name.toLowerCase()} ${signed(100 * (1 - resultOf(variables[key], "v121").rmse / variables[key].versions.v14.rmse), 1)} %`).join(", ");
        if (swap) say("V1.2.1 (moyenne de trois méthodes) : ", `face à la V1.1.6, ${swap}. Pluie : celle de la V1.1.6, sauf le risque des deux premières heures. Fourchettes : plus bas, « La V1.2.1 face à la V1.1.6 ».`);
        say("V1.1.6 (la V1.1.5, avec la pluie en deux étapes) : ", `elle prévoit de la pluie ${often("v15")} des heures, pour ${often("obs")} observées (V1.1.1 : ${often("v11")}). Erreur moyenne sur la quantité : ${num(rain.v15.mae, 3)} mm par heure (V1.1.1 : ${num(rain.v11.mae, 3)}) ; RMSE, qui pèse surtout les fortes pluies : ${signed(rain.v15.gain, 1)} %.`);
        say("V1.1.5 (une régression par réseau) : ", sum("v14") + (kind === "total" ? ` De juillet à décembre seulement, période qui n'a pas servi à choisir l'effet du réseau : ${late("v14") || "pas de gain net"}.` : ""));
        say("V1.1.4 (les poids changent avec la saison) : ", sum("v13"));
        say("V1.1.3 (course du soleil) : ", sum("v12s"));
        say("V1.1.2 (lever, coucher, durée du jour) : ", sum("v12") + (kind === "total" ? " Ces trois valeurs ne dépendent que de la date, et la V1.1.1 connaît déjà la saison." : ""));
        const watch = [["chaud", "les jours à 35 °C ou plus, le maximum"], ["froid", "les jours de gel, le minimum"]].filter(([name]) => extremes[name].n).map(([name, text]) => `${text} de la V1.1.5 a un biais de ${signed(extremes[name].v14.biais, 1)} °C (V1.1.1 : ${signed(extremes[name].v11.biais, 1)})`);
        if (watch.length) say("À surveiller : ", `${watch.join(" ; ")}.`);
        return box;
    }

    async function init() {
        const answer = await fetch("../data/previsions/essai-v1-2.json", { cache: "no-cache" });
        if (!answer.ok) throw new Error("Résultats indisponibles.");
        const all = await answer.json(), names = Object.keys(all.periodes), select = byId("variable"), chooser = byId("period"), of = kind => names.filter(name => kindOf(name) === kind).sort((a, b) => order(a) - order(b));
        // Rang d'une période dans le temps : l'hiver commence en décembre de l'année qu'il porte
        function order(name) { const [year, part] = name.split("-"); return Number(year) * 12 + (kindOf(name) === "mois" ? Number(part) : { printemps: 3, ete: 6, automne: 9, hiver: 12 }[part] || 0); }
        chooser.append(new Option(periodName("total"), "total"));
        [["saison", "Saisons"], ["mois", "Mois"]].forEach(([kind, label]) => { const group = el("optgroup"); group.label = label; group.append(...of(kind).map(name => new Option(periodName(name), name))); chooser.append(group); });
        Object.entries(VARIABLES).forEach(([key, [name]]) => select.append(new Option(name, key)));
        const fromHash = () => { const name = location.hash.slice(1); return names.includes(name) ? name : "total"; };

        // Erreurs de la variable choisie, une ligne par saison puis par mois ; toucher une ligne ouvre la période
        function drawPeriods() {
            const [name, unit, digits] = VARIABLES[select.value];
            byId("periods-note").textContent = `${name} : erreur (RMSE, ${unit}) de 0 à 24 h. En vert : la plus faible. Touche une période pour l'ouvrir.`;
            [["saison", "seasons", "Saison"], ["mois", "months", "Mois"]].forEach(([kind, id, label]) => fill(byId(id), [label, ...TABLED.map(([, text]) => text)], of(kind).map(period => {
                const link = el("a", kind === "mois" ? periodName(period).replace(/ \d+$/, "") : periodName(period).replace(/20(\d\d)-20(\d\d)/, "$1-$2")); link.href = `#${period}`;
                return [link, ...cells(TABLED.map(([version]) => resultOf(all.periodes[period].variables[select.value], version).rmse), digits)];
            })));
        }
        // Taux d'occurrence : avec AROME et ARPEGE sur les prévisions où ils existent, ou sans eux sur toute la période
        let withModels = true;
        function drawRates(data) {
            const count = data.variables.Temperature.communes.previsions, both = withModels && Boolean(count), rates = data.occurrences[both ? "communes" : "toutes"];
            const shown = key => [...linesFor(key), ...(both ? MODELS : [])], columns = key => shown(key);
            byId("rates-choice").replaceChildren(...[[true, `Avec AROME et ARPEGE (${count || 0} prévisions)`], [false, `Sans eux (${data.previsions} prévisions)`]].map(([value, label]) => {
                const button = el("button", label); button.type = "button"; button.disabled = value && !count; button.setAttribute("aria-pressed", String(value === both));
                button.addEventListener("click", () => { withModels = value; drawRates(data); });
                return button;
            }));
            byId("rates-note").textContent = both ? "AROME et ARPEGE ne sont archivés que depuis fin novembre 2026 : ici, tout le monde est jugé sur ces seules prévisions." : count ? "Toutes les prévisions de la période, donc sans AROME ni ARPEGE." : "AROME et ARPEGE ne sont pas archivés sur cette période (ils le sont depuis fin novembre 2026).";
            byId("rates").replaceChildren(
                rateChart("Températures, par tranche de 5 °C (% des heures)", "« 10 » : de 10 à 14,9 °C. Un point au-dessus de la barre : cette tranche est prévue trop souvent.", shown("Temperature"), rates.obs.tranches, shown("Temperature").map(([source]) => rates[source].tranches), BAND_LABELS),
                rateChart("Pluie par heure (% des heures)", "Part des heures où il tombe au moins cette quantité, en mm.", shown("Rain"), rates.obs.heure_pluie, shown("Rain").map(([source]) => rates[source].heure_pluie), all.cas.heure_pluie.map(([, limit]) => `≥ ${String(limit).replace(".", ",")}`)));
            const table = (id, key, groups) => fill(byId(id), ["", "Observé", ...columns(key).map(([, name]) => name)], rateRows(all.cas, groups, rates, columns(key).map(([source]) => source)));
            table("rates-t", "Temperature", ["heure_t", "tmin", "tmax"]);
            table("rates-r", "Rain", ["heure_pluie", "cumul"]);
            const best = [Math.max, Math.min, Math.max].map((pick, i) => pick(...columns("Rain").map(([source]) => rates[source].pluie[i]).filter(Number.isFinite)));
            fill(byId("rain-yes"), ["", "Pluies trouvées", "Fausses alertes", "CSI"], columns("Rain").map(([source, name]) => [name, ...rates[source].pluie.map((value, i) => ({ text: Number.isFinite(value) ? `${num(value, 0)} %` : "—", best: value === best[i] }))]));
            byId("rain-chance").replaceChildren(...(data.occurrences.fiabilite.classes.length > 1 ? [reliabilityChart(data.occurrences.fiabilite)] : []));
        }
        function drawCommon(data) {
            const count = data.variables.Temperature.communes.previsions, sources = [...TABLED.filter(([version]) => version !== "v12s"), ...MODELS];
            document.querySelectorAll(".common").forEach(node => { node.hidden = !count; });
            byId("common-note").textContent = count ? `Erreur (RMSE) sur les ${count} prévisions de la période où AROME et ARPEGE sont archivés (ils le sont depuis fin novembre 2026). Pour le vent, AROME et ARPEGE prévoient en terrain dégagé et la station est abritée : la comparaison n'est pas juste pour eux.` : "AROME et ARPEGE ne sont archivés que depuis fin novembre 2026 : pas de comparaison sur cette période.";
            if (!count) return;
            fill(byId("common"), ["", ...sources.map(([, name]) => name)], Object.entries(VARIABLES).map(([key, [name, unit, digits]]) => [`${name} (${unit})`, ...cells(sources.map(([source]) => data.variables[key].communes[source] ?? (source === "v121" ? data.variables[key].communes.v15 : data.variables[key].communes.v14)), digits === 3 ? 2 : 1)]));
        }
        function drawAll() {
            const period = fromHash(), kind = kindOf(period), data = all.periodes[period], { variables, extremes } = data;
            chooser.value = period;
            byId("status").textContent = `${data.previsions.toLocaleString("fr-FR")} prévisions rejouées${period === "total" ? `, émises du ${french(all.debut)} au ${french(all.fin)}` : ` (${periodName(period).toLowerCase()}, selon la date d'émission)`}. Calculé le ${french(all.fait)}.`;
            const months = { printemps: [3, 4, 5], ete: [6, 7, 8], automne: [9, 10, 11], hiver: [12, 1, 2] }[period.split("-")[1]];
            if (months) { const year = Number(period.slice(0, 4)), present = months.filter(month => names.includes(`${year + (month < 3 ? 1 : 0)}-${String(month).padStart(2, "0")}`)); if (present.length < 3) byId("status").textContent += ` Saison incomplète : ${present.map(month => MONTHS[month - 1]).join(" et ")} seulement.`; }
            byId("verdict").replaceChildren(verdict(data, kind));
            byId("gains").replaceChildren(gainChart(data));
            draw(data, select.value, kind);
            fill(byId("scores"), ["", ...TABLED.map(([, name]) => name)], Object.entries(VARIABLES).map(([key, [name, unit, digits]]) => [`${name} (${unit})`, ...cells(TABLED.map(([version]) => resultOf(variables[key], version).rmse), digits)]));
            const days = { tmin: "Minimum", tmax: "Maximum", chaud: `Maximum, si 35 °C ou plus (${extremes.chaud.n} prévisions)`, froid: `Minimum, s'il gèle (${extremes.froid.n} prévisions)` };
            fill(byId("extremes"), ["", ...linesFor("Temperature").map(([, name]) => name)], Object.entries(days).filter(([key]) => extremes[key].n).map(([key, name]) => [name, ...cells(linesFor("Temperature").map(([version]) => extremes[key][version].rmse), 2, linesFor("Temperature").map(([version]) => ` (${signed(extremes[key][version].biais, 1)})`))]));
            drawRates(data);
            drawCommon(data);
        }
        chooser.addEventListener("change", () => { location.hash = chooser.value; });
        select.addEventListener("change", () => { draw(all.periodes[fromHash()], select.value, kindOf(fromHash())); drawPeriods(); });
        addEventListener("hashchange", () => { drawAll(); byId("period").scrollIntoView({ block: "start" }); });
        drawAll();
        drawPeriods();
        drawOther(all.v121);
    }
    // La V1.2.1 face à la V1.1.6, sur toute l'année puis de juillet à décembre
    function drawOther(result) {
        byId("v1-2-1").hidden = !result;
        if (!result) return;
        const range = ([gain, low, high]) => ({ text: `${signed(gain, 1)} % (${signed(low, 0)} à ${signed(high, 0)})`, best: low > 0 });
        fill(byId("other-gains"), ["Variable", "Année 2026", "Juillet à décembre"], Object.entries(VARIABLES).filter(([key]) => result.variables[key]).map(([key, [name]]) => [name, ...result.variables[key].map(range)]));
        fill(byId("other-rain"), ["Risque de pluie", "V1.1.6", "V1.2.1", "Gain"], result.risque.map(({ echeance, brier, gain, fourchette }) => [["1re heure", "2e heure"][echeance], ...brier.map((value, i) => ({ text: num(value, 3), best: value < brier[1 - i] })), range([gain, ...fourchette])]));
        if (location.hash === "#v1-2-1") setTimeout(() => byId("v1-2-1").scrollIntoView(), 600);
    }
    init().catch(error => { byId("status").textContent = error.message; });
})();
