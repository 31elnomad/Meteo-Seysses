// Onglet « Double » : l'oper (V1.1.1) et les chaînes en double, V1.1.6, V1.2.2, V1.3.1 et V1.3.3, sur janvier 2027
// (data/previsions/comparaison-2027-01.json, scripts/forecast_v15.py, forecast_v121.py, forecast_v131.py et forecast_v133.py)
(() => {
    const SVG_NS = "http://www.w3.org/2000/svg", byId = id => document.getElementById(id);
    let OURS = [["v11", "V1.1.1", "#ff8c1a"], ["v15", "V1.1.6", "#ff5252"], ["v121", "V1.2.2", "#c6ff4a"], ["v131", "V1.3.1", "#00e5ff"], ["v133", "V1.3.3", "#ff4fd8"]], ALL = [...OURS, ["arome", "AROME", "#4da3ff"], ["arpege", "ARPEGE", "#40e0b0"]];
    const VARIABLES = { Temperature: ["Température", "°C", 2], Humidity: ["Humidité", "%", 1], Pressure: ["Pression", "hPa", 2], WindStrength: ["Vent moyen", "km/h", 2], GustStrength: ["Rafales", "km/h", 1], WindAngle: ["Direction du vent", "°", 0], Rain: ["Pluie horaire", "mm", 3] };
    // Crée un élément HTML : balise, texte et classe CSS facultatifs
    const el = (tag, text, className) => { const node = document.createElement(tag); if (text !== undefined) node.textContent = text; if (className) node.className = className; return node; };
    // Crée un élément SVG avec ses attributs
    const svgEl = (tag, attrs, text) => { const node = document.createElementNS(SVG_NS, tag); Object.entries(attrs).forEach(([name, value]) => node.setAttribute(name, value)); if (text !== undefined) node.textContent = text; return node; };
    const num = (value, digits = 1) => Number.isFinite(value) ? value.toFixed(digits).replace(".", ",").replace(/^-(0(?:,0+)?)$/, "$1").replace("-", "−") : "—";
    const signed = (value, digits = 1) => `${value > 0 ? "+" : ""}${num(value, digits)}`;
    const plural = (count, word) => `${count} ${word}${count > 1 ? "s" : ""}`;
    // Tableau : en-têtes, puis lignes de textes ou { text, best }
    function fill(table, headers, rows) {
        const thead = el("thead"), tbody = el("tbody"), head = el("tr");
        head.append(...headers.map(text => el("th", text)));
        thead.append(head);
        rows.forEach(([label, ...cells]) => { const line = el("tr"); line.append(el("th", label), ...cells.map(cell => el("td", cell.text ?? cell, cell.best ? "best" : undefined))); tbody.append(line); });
        table.replaceChildren(thead, tbody);
    }
    // Cellules : la plus petite valeur en vert, sauf si toutes sont égales
    const cells = (values, digits, show = value => num(value, digits)) => { const texts = values.map(value => num(value, digits)), best = num(Math.min(...values.filter(Number.isFinite)), digits); return values.map((value, i) => ({ text: show(value, i), best: texts[i] === best && texts.some(text => text !== best) })); };

    // Courbes de l'oper et des chaînes en double ; une valeur seule est un point
    function lineChart(title, note, lists, labels, unit) {
        const width = 420, height = 230, margin = { top: 12, right: 20, bottom: 28, left: 46 }, values = lists.flat().filter(Number.isFinite), count = labels.length;
        const top = Math.max(...values, 0.01), power = 10 ** Math.floor(Math.log10(top / 4)), step = [1, 2, 5, 10].find(k => k * power * 4 >= top * 0.999) * power, hi = Math.ceil(top / step - 1e-9) * step, digits = Math.max(0, -Math.floor(Math.log10(step) + 1e-9));
        const px = i => margin.left + (count > 1 ? i / (count - 1) : 0.5) * (width - margin.left - margin.right), py = value => margin.top + (1 - value / hi) * (height - margin.top - margin.bottom);
        const svg = svgEl("svg", { viewBox: `0 0 ${width} ${height}`, role: "img", "aria-label": title }), small = { "font-size": 12, fill: "#b7c0ca" };
        for (let value = 0; value <= hi + 1e-9; value += step) svg.append(svgEl("line", { x1: margin.left, x2: width - margin.right, y1: py(value), y2: py(value), stroke: "#3b4652", "stroke-width": 0.5 }), svgEl("text", { x: margin.left - 6, y: py(value) + 4, "text-anchor": "end", ...small }, num(value, digits)));
        labels.forEach((text, i) => { if (text) svg.append(svgEl("text", { x: px(i), y: height - 8, "text-anchor": "middle", ...small }, text)); });
        OURS.forEach(([, name, color], k) => {
            const points = lists[k].map((value, i) => [px(i), value]).filter(([, value]) => Number.isFinite(value));
            svg.append(svgEl("polyline", { points: points.map(([x, value]) => `${x},${py(value)}`).join(" "), fill: "none", stroke: color, "stroke-width": 2.5, "stroke-linejoin": "round" }));
            points.forEach(([x, value]) => { const dot = svgEl("circle", { cx: x, cy: py(value), r: 3, fill: color }); dot.append(svgEl("title", {}, `${name} : ${num(value, 2)} ${unit}`)); svg.append(dot); });
        });
        const card = el("article", undefined, "chart"), legend = el("div", undefined, "legend");
        OURS.forEach(([, name, color]) => { const item = el("span", name); item.style.setProperty("--c", color); legend.append(item); });
        card.append(el("h3", `${title} (${unit})`), svg, legend, el("p", note, "note"));
        return card;
    }

    // Conclusion : seulement si la fourchette ne contient pas zéro
    function verdict(data) {
        const box = el("div", undefined, "verdict"), entries = Object.entries(VARIABLES).map(([key, [name]]) => [name.toLowerCase(), data.variables[key]]), ranged = entries.filter(([, entry]) => entry.fourchette);
        // Duels : titre, suffixe des résultats dans le fichier, les deux versions
        const duels = [["V1.1.6 contre l'oper", "", "V1.1.6", "V1.1.1"], ["V1.2.2 contre l'oper", "_v121", "V1.2.2", "V1.1.1"], ["V1.2.2 contre V1.1.6", "_v121_v15", "V1.2.2", "V1.1.6"], ["V1.3.1 contre l'oper", "_v131", "V1.3.1", "V1.1.1"], ["V1.3.1 contre V1.1.6", "_v131_v15", "V1.3.1", "V1.1.6"], ["V1.3.1 contre V1.2.2", "_v131_v121", "V1.3.1", "V1.2.2"], ["V1.3.3 contre l'oper", "_v133", "V1.3.3", "V1.1.1"], ["V1.3.3 contre V1.2.2", "_v133_v121", "V1.3.3", "V1.2.2"], ["V1.3.3 contre V1.3.1", "_v133_v131", "V1.3.3", "V1.3.1"]].filter(([, key]) => ranged.some(([, entry]) => entry[`fourchette${key}`]));
        const say = (title, text) => { const line = el("p"); line.append(el("strong", title), text); box.append(line); };
        if (!ranged.length) { say("Trop tôt pour conclure. ", "Il faut au moins 7 jours de prévisions. Les chiffres ci-dessous sont provisoires."); return box; }
        duels.forEach(([title, key, first, second]) => {
            const list = test => ranged.filter(([, entry]) => entry[`fourchette${key}`] && test(entry[`fourchette${key}`])).map(([name, entry]) => `${name} ${signed(entry[`gain${key}`])} %`).join(", "), better = list(([low]) => low > 0), worse = list(([, high]) => high < 0), even = list(([low, high]) => low <= 0 && high >= 0);
            say(`${title} : `, [better ? `${first} meilleure pour ${better}.` : `${first} meilleure sur aucune variable pour l'instant.`, worse ? `${second} meilleure pour ${worse}.` : "", even ? `Pas de différence nette : ${even}.` : ""].filter(Boolean).join(" "));
        });
        return box;
    }
    // Pluie : fréquence, pluies trouvées, fausses alertes et qualité de la probabilité
    function rain({ pluie }) {
        if (!pluie) return [el("p", "Pas encore d'heure observée.", "note")];
        const sources = ALL.filter(([source]) => pluie.sources[source]), wrap = el("div", undefined, "wrap"), table = el("table"), nodes = [el("p", `Il a plu ${num(pluie.observe[0])} % des ${pluie.heures.toLocaleString("fr-FR")} heures prévues et observées (0,1 mm ou plus).`, "note"), wrap];
        wrap.append(table);
        fill(table, ["", "Heures de pluie prévues", "Pluies trouvées", "Fausses alertes", "CSI"], sources.map(([source, name]) => { const { frequence, detection } = pluie.sources[source]; return [name, `${num(frequence[0])} %`, ...detection.map(value => value === null ? "—" : `${num(value, 0)} %`)]; }));
        nodes.push(el("p", "Pluies trouvées : part des heures de pluie qui avaient été prévues. Fausses alertes : part des heures de pluie prévues où il n'a pas plu. CSI : les deux à la fois, 100 % serait parfait.", "note"));
        if (pluie.brier) {
            const { brier } = pluie, second = el("div", undefined, "wrap"), inner = el("table");
            second.append(inner);
            fill(inner, ["Risque de pluie", ...OURS.map(([, name]) => name)], [["Annoncé en moyenne", ...OURS.map(([source]) => `${num(brier.annonce[source])} %`)], ["Score de Brier", ...cells(OURS.map(([source]) => brier[source]), 3)]]);
            nodes.push(second, el("p", `Observé en moyenne : ${num(brier.observe)} %. Score de Brier : erreur moyenne de la probabilité, au carré ; 0 serait parfait. Pour la V1.1.1, le risque est la part de ses 25 scénarios où il pleut. La V1.2.2 ne change que le risque des deux premières heures ; sa pluie est étalée sur les heures à risque, donc elle en annonce souvent un peu.`, "note"));
        }
        return nodes;
    }

    async function init() {
        const answer = await fetch("../data/previsions/comparaison-2027-01.json", { cache: "no-cache" });
        if (!answer.ok) throw new Error("Comparaison indisponible.");
        const data = await answer.json(), [day, hour] = data.fait.split(" ");
        [OURS, ALL] = [OURS, ALL].map(list => list.filter(([source]) => !["v121", "v131", "v133"].includes(source) || data.variables?.Temperature.scores[source])); // chaîne pas encore calculée
        byId("progress").style.width = `${Math.max(1, 100 * data.terminees / data.prevues)}%`;
        byId("status").textContent = `${plural(data.terminees, "prévision")} terminée${data.terminees > 1 ? "s" : ""} sur ${data.prevues}${data.en_cours ? `, et ${data.en_cours} en cours *` : ""}. Mis à jour le ${day.split("-").reverse().join("/")} à ${hour}.${data.reconstituees ? ` ${plural(data.reconstituees, "prévision")} V1.1.6 calculée${data.reconstituees > 1 ? "s" : ""} après coup, avec les seuls relevés connus à l'émission.` : ""}${data.v121?.reconstituees ? ` Même chose pour ${data.v121.reconstituees} de la V1.2.2.` : ""}${data.v131?.reconstituees ? ` Et pour ${data.v131.reconstituees} de la V1.3.1.` : ""}${data.v133?.reconstituees ? ` Et pour ${data.v133.reconstituees} de la V1.3.3.` : ""}`;
        if (!data.variables) { byId("verdict").replaceChildren(el("p", "Aucune prévision n'a encore assez d'heures observées.", "note")); return; }
        const star = data.en_cours ? " *" : "", select = byId("variable"), { variables } = data;
        byId("verdict").replaceChildren(verdict(data));
        fill(byId("scores"), ["", ...OURS.map(([, name]) => name + star)], Object.entries(VARIABLES).filter(([key]) => variables[key].scores.v11 && variables[key].scores.v15).map(([key, [name, unit, digits]]) => {
            return [`${name} (${unit})`, ...cells(OURS.map(([source]) => variables[key].scores[source]?.[0]), digits)];
        }));
        // Gains : chaque chaîne face à l'oper, puis les chaînes entre elles ; en vert quand la fourchette est au-dessus de zéro
        const duels = [["V1.1.6 / oper", ""], ["V1.2.2 / oper", "_v121"], ["V1.3.1 / oper", "_v131"], ["V1.3.3 / oper", "_v133"], ["V1.2.2 / V1.1.6", "_v121_v15"], ["V1.3.1 / V1.2.2", "_v131_v121"], ["V1.3.3 / V1.2.2", "_v133_v121"]].filter(([, suffix]) => Number.isFinite(variables.Temperature[`gain${suffix}`]));
        fill(byId("gains"), ["Gain", ...duels.map(([name]) => name)], Object.entries(VARIABLES).filter(([key]) => Number.isFinite(variables[key].gain)).map(([key, [name]]) => [name, ...duels.map(([, suffix]) => {
            const gain = variables[key][`gain${suffix}`], range = variables[key][`fourchette${suffix}`];
            return Number.isFinite(gain) ? { text: `${signed(gain, 0)} %${range ? ` (${signed(range[0], 0)} à ${signed(range[1], 0)})` : ""}`, best: Boolean(range) && range[0] > 0 } : "—";
        })]));
        Object.entries(VARIABLES).forEach(([key, [name]]) => select.append(new Option(name, key)));
        // Graphiques de la variable choisie
        const draw = () => {
            const entry = variables[select.value], unit = VARIABLES[select.value][1], days = data.jours;
            byId("charts").replaceChildren(
                lineChart("Erreur jour par jour", "RMSE de toutes les heures de ce jour, quelle que soit l'échéance.", OURS.map(([source]) => entry.jours[source]), days.map((name, i) => days.length < 9 || i % 5 === 0 ? String(Number(name.slice(8))) : ""), unit),
                lineChart("Erreur selon l'échéance", "RMSE, de l'heure d'émission à 24 h plus tard.", OURS.map(([source]) => entry.echeances[source]), Array.from({ length: 25 }, (_, i) => i % 6 ? "" : `+${i} h`), unit));
        };
        select.addEventListener("change", draw);
        draw();
        byId("rain").replaceChildren(...rain(data));
        byId("extremes-note").textContent = data.extremes ? "Prévisions terminées seulement. RMSE, puis biais entre parenthèses : + si la prévision est trop forte." : "Il faut des prévisions terminées : la première l'est 24 h après son départ.";
        byId("extremes").parentElement.hidden = !data.extremes;
        if (data.extremes) fill(byId("extremes"), ["", ...OURS.map(([, name]) => name)], [["tmin", "Minimum (°C)"], ["tmax", "Maximum (°C)"], ["cumul", "Pluie (mm)"]].map(([key, name]) => [name, ...cells(OURS.map(([source]) => data.extremes[key][source]?.[0]), 1, (value, i) => Number.isFinite(value) ? `${num(value)} (${signed(data.extremes[key][OURS[i][0]][2])})` : "—")]));
        fill(byId("models"), ["", ...ALL.map(([, name]) => name)], Object.entries(VARIABLES).filter(([key]) => variables[key].communes).map(([key, [name, unit, digits]]) => [`${name} (${unit})`, ...cells(ALL.map(([source]) => variables[key].communes[source]), Math.min(digits, 2))]));
    }
    init().catch(error => { byId("status").textContent = error.message; });
})();
