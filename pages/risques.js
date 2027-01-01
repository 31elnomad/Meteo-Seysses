// Page Essais, partie V1.1.7 : risque de dépasser 0,1, 1 et 5 mm sur 24 h (data/previsions/risques-24h.json, scripts/forecast_v16.py)
(() => {
    const SVG_NS = "http://www.w3.org/2000/svg", COLORS = ["#8ecbff", "#7ee787", "#ffd166"], byId = id => document.getElementById(id);
    const el = (tag, text, className) => { const node = document.createElement(tag); if (text !== undefined) node.textContent = text; if (className) node.className = className; return node; };
    const svgEl = (tag, attrs, text) => { const node = document.createElementNS(SVG_NS, tag); Object.entries(attrs).forEach(([name, value]) => node.setAttribute(name, value)); if (text !== undefined) node.textContent = text; return node; };
    const num = (value, digits = 0) => value.toFixed(digits).replace(".", ",").replace(/^-(0(?:,0+)?)$/, "$1").replace("-", "−");
    const label = limit => `${String(limit).replace(".", ",")} mm ou plus`;
    // Tableau : en-têtes, puis lignes
    function fill(table, headers, rows) {
        const thead = el("thead"), tbody = el("tbody"), head = el("tr");
        head.append(...headers.map(text => el("th", text)));
        thead.append(head);
        rows.forEach(([first, ...cells]) => { const line = el("tr"); line.append(el("th", first), ...cells.map(cell => el("td", cell.text ?? cell, cell.best ? "best" : undefined))); tbody.append(line); });
        table.replaceChildren(thead, tbody);
    }
    // Fiabilité : risque annoncé en bas, fréquence observée à gauche ; idéal : la diagonale
    function chart(limits, entries) {
        const width = 420, height = 320, left = 48, bottom = 40, top = 12, right = 16, px = v => left + v / 100 * (width - left - right), py = v => top + (1 - v / 100) * (height - top - bottom), small = { "font-size": 12, fill: "#b7c0ca" };
        const svg = svgEl("svg", { viewBox: `0 0 ${width} ${height}`, role: "img", "aria-label": "Fiabilité du risque de pluie sur 24 h" });
        [0, 25, 50, 75, 100].forEach(v => svg.append(svgEl("line", { x1: left, x2: width - right, y1: py(v), y2: py(v), stroke: "#3b4652", "stroke-width": 0.5 }), svgEl("text", { x: left - 6, y: py(v) + 4, "text-anchor": "end", ...small }, num(v)), svgEl("text", { x: px(v), y: height - bottom + 16, "text-anchor": "middle", ...small }, num(v))));
        svg.append(svgEl("line", { x1: px(0), y1: py(0), x2: px(100), y2: py(100), stroke: "#b7c0ca", "stroke-dasharray": "5 4" }), svgEl("text", { x: (left + width - right) / 2, y: height - 6, "text-anchor": "middle", ...small }, "risque annoncé (%)"));
        const legend = el("div", undefined, "legend");
        entries.forEach(({ classes }, k) => {
            svg.append(svgEl("polyline", { points: classes.map(([a, b]) => `${px(a)},${py(b)}`).join(" "), fill: "none", stroke: COLORS[k], "stroke-width": 2 }));
            classes.forEach(([a, b, count]) => { const dot = svgEl("circle", { cx: px(a), cy: py(b), r: 4.5, fill: COLORS[k] }); dot.append(svgEl("title", {}, `${label(limits[k])} : annoncé ${num(a)} %, observé ${num(b)} % (${count} prévisions)`)); svg.append(dot); });
            const item = el("span", label(limits[k]));
            item.style.setProperty("--c", COLORS[k]);
            legend.append(item);
        });
        const card = el("article", undefined, "chart");
        card.append(el("h3", "Le risque annoncé est-il juste ? Fréquence observée (%)"), svg, legend, el("p", "Sur le trait pointillé : le risque annoncé est juste. En dessous : il est trop élevé.", "note"));
        return card;
    }
    async function init() {
        const answer = await fetch("../data/previsions/risques-24h.json", { cache: "no-cache" });
        if (!answer.ok) return;
        const { seuils, rejeu, direct } = await answer.json(), gain = ({ gain: value, fourchette: [low, high] }) => `${num(value)} % (${num(low)} à ${num(high)})`;
        if (!rejeu) return;
        byId("risque-24h").hidden = false;
        fill(byId("risk-table"), ["Pluie sur 24 h", "Annoncé", "Observé", "Gain 2026", "dont juil. à déc."], seuils.map((limit, k) => [label(limit), `${num(rejeu.annee[k].annonce)} %`, `${num(rejeu.annee[k].observe)} %`, gain(rejeu.annee[k]), gain(rejeu.fin[k])]));
        byId("risk-chart").replaceChildren(chart(seuils, rejeu.annee));
        const count = direct ? direct.terminees : 0;
        byId("risk-live").textContent = count ? `${count} prévision${count > 1 ? "s" : ""} terminée${count > 1 ? "s" : ""}. Erreur de Brier : 0 serait parfait ; en vert, la plus faible.${count < 56 ? " Trop peu pour conclure : il faut au moins une semaine." : ""}` : "Aucune prévision terminée pour l'instant : la première l'est 24 h après son départ.";
        byId("risk-live-table").parentElement.hidden = !count;
        if (count) fill(byId("risk-live-table"), ["Pluie sur 24 h", "Observé", "V1.1.1", "V1.1.7"], direct.seuils.map(({ v11, v16 }, k) => [label(seuils[k]), `${num(v16.observe)} %`, ...[v11, v16].map((entry, i, both) => ({ text: num(entry.brier, 3), best: entry.brier < both[1 - i].brier }))]));
        if (location.hash === "#risque-24h") setTimeout(() => byId("risque-24h").scrollIntoView(), 600); // après les tableaux du dessus
    }
    init();
})();
