// Risque de dépasser 0,1, 1 et 5 mm sur 24 h, V1.1.1 et V1.1.7 (data/previsions/risques-24h.json, scripts/forecast_v16.py) :
// 2026 rejouée dans la page Essais, et test en vrai de janvier 2027 dans la page Janvier 2027
(() => {
    const SVG_NS = "http://www.w3.org/2000/svg", VERSIONS = [["V1.1.1", "#ff8c1a"], ["V1.1.7", "#7ee787"]], byId = id => document.getElementById(id);
    const el = (tag, text, className) => { const node = document.createElement(tag); if (text !== undefined) node.textContent = text; if (className) node.className = className; return node; };
    const svgEl = (tag, attrs, text) => { const node = document.createElementNS(SVG_NS, tag); Object.entries(attrs).forEach(([name, value]) => node.setAttribute(name, value)); if (text !== undefined) node.textContent = text; return node; };
    const num = (value, digits = 0) => value.toFixed(digits).replace(".", ",").replace(/^-(0(?:,0+)?)$/, "$1").replace("-", "−");
    const label = limit => `${String(limit).replace(".", ",")} mm ou plus`;
    // Tableau : en-têtes, puis lignes de textes ou { text, best }
    function fill(table, headers, rows) {
        const thead = el("thead"), tbody = el("tbody"), head = el("tr");
        head.append(...headers.map(text => el("th", text)));
        thead.append(head);
        rows.forEach(([first, ...cells]) => { const line = el("tr"); line.append(el("th", first), ...cells.map(cell => el("td", cell.text ?? cell, cell.best ? "best" : undefined))); tbody.append(line); });
        table.replaceChildren(thead, tbody);
    }
    const signed = value => `${value > 0 ? "+" : ""}${num(value)}`;
    const SEASONS = { hiver: "Hiver", printemps: "Printemps", ete: "Été", automne: "Automne" }, MONTHS = ["Janvier", "Février", "Mars", "Avril", "Mai", "Juin", "Juillet", "Août", "Septembre", "Octobre", "Novembre", "Décembre"];
    // Erreurs des deux versions (la plus faible en vert), puis gain et fourchette
    const scores = entry => [...entry.brier.map((value, i) => ({ text: num(value, 3), best: value < entry.brier[1 - i] })), entry.gain === null ? "—" : `${signed(entry.gain)} %${entry.fourchette ? ` (${signed(entry.fourchette[0])} à ${signed(entry.fourchette[1])})` : ""}`];
    // Fiabilité des deux versions pour un seuil : risque annoncé en bas, fréquence observée à gauche ; idéal : la diagonale
    function chart(limit, lists) {
        const width = 420, height = 320, left = 48, bottom = 40, top = 12, right = 16, px = v => left + v / 100 * (width - left - right), py = v => top + (1 - v / 100) * (height - top - bottom), small = { "font-size": 12, fill: "#b7c0ca" };
        const svg = svgEl("svg", { viewBox: `0 0 ${width} ${height}`, role: "img", "aria-label": "Fiabilité du risque de pluie sur 24 h" });
        [0, 25, 50, 75, 100].forEach(v => svg.append(svgEl("line", { x1: left, x2: width - right, y1: py(v), y2: py(v), stroke: "#3b4652", "stroke-width": 0.5 }), svgEl("text", { x: left - 6, y: py(v) + 4, "text-anchor": "end", ...small }, num(v)), svgEl("text", { x: px(v), y: height - bottom + 16, "text-anchor": "middle", ...small }, num(v))));
        svg.append(svgEl("line", { x1: px(0), y1: py(0), x2: px(100), y2: py(100), stroke: "#b7c0ca", "stroke-dasharray": "5 4" }), svgEl("text", { x: (left + width - right) / 2, y: height - 6, "text-anchor": "middle", ...small }, "risque annoncé (%)"));
        const legend = el("div", undefined, "legend");
        lists.forEach((classes, k) => {
            const [name, color] = VERSIONS[k], item = el("span", name);
            svg.append(svgEl("polyline", { points: classes.map(([a, b]) => `${px(a)},${py(b)}`).join(" "), fill: "none", stroke: color, "stroke-width": 2 }));
            classes.forEach(([a, b, count]) => { const dot = svgEl("circle", { cx: px(a), cy: py(b), r: 4.5, fill: color }); dot.append(svgEl("title", {}, `${name} : annoncé ${num(a)} %, observé ${num(b)} % (${count} prévisions)`)); svg.append(dot); });
            item.style.setProperty("--c", color);
            legend.append(item);
        });
        const card = el("article", undefined, "chart");
        card.append(el("h3", `${label(limit)} : le risque annoncé est-il juste ? Fréquence observée (%)`), svg, legend, el("p", "Sur le trait pointillé : le risque annoncé est juste. En dessous : il est trop élevé.", "note"));
        return card;
    }
    // Page Essais : les deux versions sur 2026 rejouée
    function drawYear({ seuils, rejeu: { face_v11: { debut, periodes, fiabilite } } }) {
        const order = name => { const [year, part] = name.split("-"); return Number(year) * 12 + ({ printemps: 3, ete: 6, automne: 9, hiver: 12 }[part] || Number(part)); };
        const seasonName = name => { const [year, part] = name.split("-"); return part === "hiver" ? `Hiver ${year.slice(2)}-${Number(year.slice(2)) + 1}` : SEASONS[part]; };
        const keys = Object.keys(periodes).filter(name => name.includes("-")).sort((a, b) => order(a) - order(b)), months = keys.filter(name => /-\d\d$/.test(name)), seasons = keys.filter(name => !months.includes(name)), select = byId("risk-limit");
        const sure = seuils.filter((_, k) => periodes.total[k].fourchette[0] > 0), unsure = seuils.filter((_, k) => periodes.total[k].fourchette[0] <= 0 && periodes.total[k].fourchette[1] >= 0), list = limits => limits.map(limit => `${String(limit).replace(".", ",")} mm`).join(" et ");
        byId("risk-verdict").textContent = [sure.length ? `La V1.1.7 est meilleure que la V1.1.1 pour ${list(sure)}.` : "", unsure.length ? `Pour ${list(unsure)}, on ne peut pas les départager.` : ""].join(" ");
        const names = VERSIONS.map(([name]) => name);
        fill(byId("risk-table"), ["Erreur de Brier", ...names, "Gain"], seuils.map((limit, k) => [label(limit), ...scores(periodes.total[k])]));
        fill(byId("risk-rates"), ["Risque moyen", "Observé", ...names], seuils.map((limit, k) => [label(limit), `${num(periodes.total[k].observe)} %`, ...periodes.total[k].annonce.map(value => `${num(value)} %`)]));
        seuils.forEach((limit, k) => select.append(new Option(label(limit), k)));
        select.value = "1";
        const draw = () => {
            const k = Number(select.value), heads = ["Observé", ...VERSIONS.map(([name]) => name), "Gain"], rows = (names, text) => names.map(name => [text(name), `${num(periodes[name][k].observe)} %`, ...scores(periodes[name][k])]);
            byId("risk-chart").replaceChildren(chart(seuils[k], fiabilite[k]));
            fill(byId("risk-seasons"), ["Saison", ...heads], rows(seasons, seasonName));
            fill(byId("risk-months"), ["Mois", ...heads], rows(months, name => MONTHS[Number(name.slice(5)) - 1]));
        };
        select.addEventListener("change", draw);
        draw();
        byId("risk-note").textContent = `${periodes.total[0].n.toLocaleString("fr-FR")} prévisions, depuis le ${debut.split("-").reverse().join("/")} : avant, la V1.1.1 n'avait pas assez de prévisions passées pour faire ses scénarios. Sur un seul mois, la fourchette est large. De juillet à décembre, période qui n'a pas servi à régler la V1.1.7, le gain est de ${seuils.map((limit, k) => `${signed(periodes.fin[k].gain)} % pour ${list([limit])}`).join(", ")}.`;
    }
    // Page Janvier 2027 : les deux versions en vrai
    function drawLive({ seuils, direct }) {
        const count = direct.terminees;
        byId("risk-live").textContent = count ? `${count} prévision${count > 1 ? "s" : ""} terminée${count > 1 ? "s" : ""} sur ${direct.prevues}.${direct.seuils[0].fourchette ? "" : " Trop tôt pour conclure : il faut au moins 7 jours."}` : `Aucune prévision terminée sur ${direct.prevues} pour l'instant : la première l'est 24 h après son départ.`;
        byId("risk-live-table").parentElement.hidden = !count;
        if (count) fill(byId("risk-live-table"), ["Pluie sur 24 h", "Observé", ...VERSIONS.map(([name]) => name), "Gain"], seuils.map((limit, k) => [label(limit), `${num(direct.seuils[k].observe)} %`, ...scores(direct.seuils[k])]));
    }
    async function init() {
        const answer = await fetch("../data/previsions/risques-24h.json", { cache: "no-cache" });
        if (!answer.ok) return;
        const data = await answer.json();
        if (byId("risk-table") && data.rejeu?.face_v11) drawYear(data); else if (byId("risk-live") && data.direct?.prevues) drawLive(data); else return;
        byId("risque-24h").hidden = false;
        if (location.hash === "#risque-24h") setTimeout(() => byId("risque-24h").scrollIntoView(), 600); // après les tableaux du dessus
    }
    init();
})();
