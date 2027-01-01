// Page Essais V1.2 à V1.4 : compare cinq versions de la prévision (data/previsions/essai-v1-2.json, scripts/essai_v12.py)
(() => {
    const SVG_NS = "http://www.w3.org/2000/svg", byId = id => document.getElementById(id);
    const VERSIONS = [["v11", "V1.1", "#b7c0ca", ""], ["v12", "V1.2", "#ffd166", "6 4"], ["v12s", "V1.2 soleil", "#ff8c1a", ""], ["v13", "V1.3", "#5ee0a0", ""], ["v14", "V1.4", "#4da3ff", ""]];
    const LINES = VERSIONS.filter(([version]) => version !== "v12"); // la V1.2 se confond avec la V1.1
    const VARIABLES = { Temperature: ["Température", "°C", 2], Humidity: ["Humidité", "%", 2], Pressure: ["Pression", "hPa", 2], WindStrength: ["Vent moyen", "km/h", 2], GustStrength: ["Rafales", "km/h", 2], WindAngle: ["Direction du vent", "°", 1], Rain: ["Pluie horaire", "mm", 3] };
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
    const french = date => date.split("-").reverse().join("/");
    // Légende sous un graphique
    const legend = items => { const box = el("div", undefined, "legend"); items.forEach(([name, color]) => { const item = el("span", name); item.style.setProperty("--c", color); box.append(item); }); return box; };
    // Graduations rondes entre deux valeurs
    function scale(low, high) {
        const raw = (high - low || 1) / 4, power = 10 ** Math.floor(Math.log10(raw)), step = [1, 2, 5, 10].find(k => k * power >= raw * 0.999) * power;
        const lo = Math.floor(low / step + 1e-9) * step, hi = Math.ceil(high / step - 1e-9) * step;
        return { lo, hi, digits: Math.max(0, -Math.floor(Math.log10(step) + 1e-9)), ticks: Array.from({ length: Math.round((hi - lo) / step) + 1 }, (_, i) => lo + i * step) };
    }

    // Gain sur la V1.1, une paire de barres par variable, avec la fourchette à 95 %
    function gainChart(data) {
        const rows = Object.entries(VARIABLES), shown = VERSIONS.slice(1), width = 420, left = 96, right = 50, bar = 10, gap = 58, top = 26, height = top + rows.length * gap + 4;
        const entries = rows.flatMap(([key]) => shown.map(([version]) => data.variables[key].versions[version]));
        const { lo, hi, ticks } = scale(Math.min(-1, ...entries.map(e => e.fourchette[0])), Math.max(...entries.map(e => e.fourchette[1]))), px = value => left + (value - lo) / (hi - lo) * (width - left - right);
        const svg = svgEl("svg", { viewBox: `0 0 ${width} ${height}`, role: "img", "aria-label": "Gain des versions V1.2 à V1.4 sur la V1.1, par variable" });
        ticks.forEach(value => svg.append(svgEl("line", { x1: px(value), x2: px(value), y1: top - 6, y2: height - 4, stroke: value ? "#3b4652" : "#b7c0ca", "stroke-width": value ? 0.5 : 1.5 }), svgEl("text", { x: px(value), y: 14, "text-anchor": "middle", "font-size": 12, fill: "#b7c0ca" }, `${signed(value, 0)} %`)));
        rows.forEach(([key, [name]], i) => {
            const y = top + i * gap;
            svg.append(svgEl("text", { x: 4, y: y + 28, "font-size": 13, fill: "#e6e6e6" }, name.replace(" du vent", "").replace(" horaire", "")));
            shown.forEach(([version, label, color], j) => {
                const { gain, fourchette: [a, b] } = data.variables[key].versions[version], at = y + j * (bar + 2), middle = at + bar / 2;
                const rect = svgEl("rect", { x: Math.min(px(0), px(gain)), y: at, width: Math.max(1, Math.abs(px(gain) - px(0))), height: bar, fill: color });
                rect.append(svgEl("title", {}, `${name}, ${label} : ${signed(gain, 1)} % (fourchette : ${signed(a, 1)} à ${signed(b, 1)} %)`));
                svg.append(rect, svgEl("line", { x1: px(a), x2: px(b), y1: middle, y2: middle, stroke: "#fff", "stroke-width": 1.5 }),
                    svgEl("text", { x: Math.max(px(b), px(gain), px(0)) + 5, y: middle + 4, "font-size": 11.5, fill: "#e6e6e6" }, signed(gain, 1)));
            });
        });
        const card = el("article", undefined, "chart");
        card.append(el("h3", "Gain sur la V1.1 (baisse de l'erreur, en %)"), svg, legend(shown.map(([, name, color]) => [name, color])), el("p", "À droite de zéro : mieux que la V1.1. Trait blanc : fourchette à 95 %. S'il touche zéro, on ne peut pas dire que la version est différente.", "note"));
        return card;
    }
    // Courbes des versions : une liste de valeurs par version
    function lineChart(title, note, lists, labels, { zero = false, unit = "" } = {}) {
        const width = 420, height = 230, margin = { top: 12, right: 24, bottom: 28, left: 46 }, values = lists.flat().filter(Number.isFinite), count = lists[0].length;
        const { lo, hi, digits, ticks } = scale(zero ? Math.min(0, ...values) : Math.min(...values), Math.max(...values, zero ? 0 : -Infinity));
        const px = i => margin.left + (count > 1 ? i / (count - 1) : 0.5) * (width - margin.left - margin.right), py = value => margin.top + (1 - (value - lo) / (hi - lo)) * (height - margin.top - margin.bottom);
        const svg = svgEl("svg", { viewBox: `0 0 ${width} ${height}`, role: "img", "aria-label": title });
        ticks.forEach(value => svg.append(svgEl("line", { x1: margin.left, x2: width - margin.right, y1: py(value), y2: py(value), stroke: zero && Math.abs(value) < 1e-9 ? "#b7c0ca" : "#3b4652", "stroke-width": zero && Math.abs(value) < 1e-9 ? 1.2 : 0.5 }), svgEl("text", { x: margin.left - 6, y: py(value) + 4, "text-anchor": "end", "font-size": 12, fill: "#b7c0ca" }, num(value, digits))));
        labels.forEach((text, i) => { if (text) svg.append(svgEl("text", { x: px(i), y: height - 8, "text-anchor": "middle", "font-size": 12, fill: "#b7c0ca" }, text)); });
        LINES.forEach(([, , color, dash], k) => svg.append(svgEl("polyline", { points: lists[k].map((value, i) => Number.isFinite(value) ? `${px(i)},${py(value)}` : "").filter(Boolean).join(" "), fill: "none", stroke: color, "stroke-width": 2.5, "stroke-dasharray": dash, "stroke-linejoin": "round" })));
        const card = el("article", undefined, "chart");
        card.append(el("h3", `${title} (${unit})`), svg, legend(LINES.map(([, name, color]) => [name, color])), el("p", note, "note"));
        return card;
    }
    // Tableau : en-têtes, puis lignes de textes ou { text, best }
    function fill(table, headers, rows) {
        const thead = el("thead"), tbody = el("tbody"), head = el("tr");
        head.append(...headers.map(text => el("th", text)));
        thead.append(head);
        rows.forEach(([label, ...cells]) => { const line = el("tr"); line.append(el("th", label), ...cells.map(cell => el("td", cell.text, cell.best ? "best" : undefined))); tbody.append(line); });
        table.replaceChildren(thead, tbody);
    }
    // Cellules d'une liste d'erreurs : la plus faible en vert (toutes les égalités comprises)
    const cells = (values, digits, suffix = []) => { const texts = values.map(value => num(value, digits)), best = num(Math.min(...values), digits); return values.map((value, i) => ({ text: texts[i] + (suffix[i] || ""), best: texts[i] === best && texts.some(text => text !== best) })); };

    // Détail de la variable choisie
    function draw(data, key) {
        const [, unit] = VARIABLES[key], entry = data.variables[key], pick = name => LINES.map(([version]) => entry.versions[version][name]);
        byId("charts").replaceChildren(
            lineChart("Erreur selon l'échéance", "RMSE, de l'heure d'émission à 24 h plus tard.", pick("echeances"), Array.from({ length: 25 }, (_, i) => i % 6 ? "" : `+${i} h`), { zero: true, unit }),
            lineChart("Erreur mois par mois", "RMSE, selon la date d'émission.", pick("mois"), entry.mois.map(name => "JFMAMJJASOND"[Number(name.slice(5)) - 1]), { zero: true, unit }),
            lineChart("Erreur selon le réseau", "RMSE, selon l'heure d'émission de la prévision.", pick("reseaux"), Array.from({ length: 8 }, (_, i) => `${3 * i} h`), { zero: true, unit }),
            lineChart("Biais selon l'heure de la journée", "Au-dessus de zéro : prévoit trop. En dessous : pas assez. Idéal : rester sur zéro.", pick("biais_heures"), Array.from({ length: 24 }, (_, i) => i % 3 ? "" : `${i} h`), { zero: true, unit }));
    }

    async function init() {
        const answer = await fetch("../data/previsions/essai-v1-2.json", { cache: "no-cache" });
        if (!answer.ok) throw new Error("Résultats indisponibles.");
        const data = await answer.json(), { variables, extremes } = data;
        byId("status").textContent = `${data.previsions.toLocaleString("fr-FR")} prévisions rejouées, émises du ${french(data.debut)} au ${french(data.fin)}. Calculé le ${french(data.fait)}.`;
        // Conclusion, écrite à partir des chiffres
        const sure = version => Object.entries(VARIABLES).filter(([key]) => variables[key].versions[version].fourchette[0] > 0).map(([key, [name]]) => `${name.toLowerCase()} ${signed(variables[key].versions[version].gain, 1)} %`);
        const box = el("div", undefined, "verdict"), list = version => sure(version).join(", ");
        const say = (title, text) => { const line = el("p"); line.append(el("strong", title), text); box.append(line); };
        const late = version => Object.entries(VARIABLES).filter(([key]) => variables[key].versions[version].second[1] > 0).map(([key, [name]]) => `${name.toLowerCase()} ${signed(variables[key].versions[version].second[0], 1)} %`).join(", ");
        say("V1.4 (une régression par réseau) : ", list("v14") ? `mieux que la V1.1 : ${list("v14")}. De juillet à décembre seulement, période qui n'a pas servi à choisir l'effet du réseau : ${late("v14") || "pas de gain net"}.` : "pas d'amélioration nette.");
        say("V1.3 (les poids changent avec la saison) : ", list("v13") ? `mieux que la V1.1 : ${list("v13")}.` : "pas d'amélioration nette.");
        say("V1.2 soleil (course du soleil) : ", list("v12s") ? `mieux que la V1.1 : ${list("v12s")}.` : "pas d'amélioration nette.");
        say("V1.2 (lever, coucher, durée du jour) : ", list("v12") ? `gain net sur ${list("v12")}.` : "pas d'amélioration. Ces trois valeurs ne dépendent que de la date, et la V1.1 connaît déjà la saison.");
        say("À surveiller : ", `les jours à 35 °C ou plus, le maximum de la V1.4 a un biais de ${signed(extremes.chaud.v14.biais, 1)} °C (V1.1 : ${signed(extremes.chaud.v11.biais, 1)}). Les jours de gel, son minimum a un biais de ${signed(extremes.froid.v14.biais, 1)} °C (V1.1 : ${signed(extremes.froid.v11.biais, 1)}).`);
        byId("verdict").replaceChildren(box);
        byId("gains").replaceChildren(gainChart(data));
        const select = byId("variable");
        Object.entries(VARIABLES).forEach(([key, [name]]) => select.append(new Option(name, key)));
        select.addEventListener("change", () => draw(data, select.value));
        draw(data, select.value);
        fill(byId("scores"), ["", ...VERSIONS.map(([, name]) => name)], Object.entries(VARIABLES).map(([key, [name, unit, digits]]) => [`${name} (${unit})`, ...cells(VERSIONS.map(([version]) => variables[key].versions[version].rmse), digits)]));
        const days = { tmin: "Minimum", tmax: "Maximum", chaud: `Maximum, si 35 °C ou plus (${extremes.chaud.n} prévisions)`, froid: `Minimum, s'il gèle (${extremes.froid.n} prévisions)` };
        fill(byId("extremes"), ["", ...LINES.map(([, name]) => name)], Object.entries(days).map(([key, name]) => [name, ...cells(LINES.map(([version]) => extremes[key][version].rmse), 2, LINES.map(([version]) => ` (${signed(extremes[key][version].biais, 1)})`))]));
        byId("common-note").textContent = `Erreur (RMSE) sur les ${variables.Temperature.communes.previsions} prévisions où AROME et ARPEGE sont archivés, depuis fin novembre : c'est donc surtout de l'hiver. Pour le vent, AROME et ARPEGE prévoient en terrain dégagé et la station est abritée : la comparaison n'est pas juste pour eux.`;
        const all = [...VERSIONS.filter(([version]) => version !== "v12"), ["arome", "AROME"], ["arpege", "ARPEGE"]];
        fill(byId("common"), ["", ...all.map(([, name]) => name)], Object.entries(VARIABLES).map(([key, [name, unit, digits]]) => [`${name} (${unit})`, ...cells(all.map(([source]) => variables[key].communes[source]), digits === 3 ? 2 : 1)]));
    }
    init().catch(error => { byId("status").textContent = error.message; });
})();
