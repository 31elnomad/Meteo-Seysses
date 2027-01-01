// Page Méthode : ce que chaque méthode a appris (data/previsions/poids.json, écrit par scripts/poids.py)
(() => {
    const byId = id => document.getElementById(id), SVG = "http://www.w3.org/2000/svg";
    const VARIABLES = { Temperature: ["Température", "°C"], Humidity: ["Humidité", "%"], Pressure: ["Pression", "hPa"], WindStrength: ["Vent moyen", "km/h"], GustStrength: ["Rafales", "km/h"], U: ["Vent vers l'est (direction)", "km/h"], V: ["Vent vers le nord (direction)", "km/h"], Rain: ["Pluie", ""] };
    const METHODS = { v11: ["V1.1.1", "#ff8c1a"], v116: ["V1.1.6", "#ff5252"], arbre: ["Arbre (V1.2.2)", "#c6ff4a"], reseau: ["Réseau (V1.2.2)", "#c6ff4a"] };
    const COLORS = ["#ff8c1a", "#4da3ff", "#c792ff", "#40e0b0", "#8ecbff", "#ffd54f"]; // familles : température, humidité, pression, vent, pluie, date
    const num = (value, digits) => value.toFixed(digits).replace(".", ",").replace(/^-(0(?:,0+)?)$/, "$1").replace("-", "−"), signed = (value, digits) => `${value > 0 ? "+" : ""}${num(value, digits)}`;
    const node = (tag, attrs = {}, text) => { const made = document.createElementNS(SVG, tag); Object.entries(attrs).forEach(([key, value]) => made.setAttribute(key, value)); if (text !== undefined) made.textContent = text; return made; };
    let data, method = "v11", variable = "Temperature";
    const regression = () => method === "v11" || method === "v116", families = () => regression() ? data.regressions.familles[method][variable] : data.methodes[method][variable];

    // Une courbe par famille de relevés, de +0 à +24 h
    function drawFamilies() {
        const table = families(), names = data.regressions.groupes, unit = VARIABLES[variable][1], width = 420, height = 250, left = 40, right = 10, top = 12, bottom = 34;
        const max = Math.max(...table.flat()), step = [0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10].find(value => max / value <= 5) || 20, high = Math.ceil(max / step) * step, digits = step < 0.1 ? 2 : step < 1 ? 1 : 0;
        const px = lead => left + lead / 24 * (width - left - right), py = value => top + (1 - value / high) * (height - top - bottom);
        const svg = node("svg", { viewBox: `0 0 ${width} ${height}`, role: "img", "aria-label": `Influence de chaque famille de relevés selon l'échéance, ${METHODS[method][0]}` });
        for (let value = 0; value <= high + 1e-9; value += step) svg.append(node("line", { x1: left, x2: width - right, y1: py(value), y2: py(value), stroke: "#3b4652", "stroke-width": 0.6 }), node("text", { x: left - 6, y: py(value) + 4, "text-anchor": "end", "font-size": 11, fill: "#b7c0ca" }, num(value, digits)));
        [0, 6, 12, 18, 24].forEach(lead => svg.append(node("text", { x: px(lead), y: height - 14, "text-anchor": lead === 24 ? "end" : "middle", "font-size": 11, fill: "#b7c0ca" }, `+${lead} h`)));
        table.forEach((values, k) => { const line = node("polyline", { points: values.map((value, lead) => `${px(lead)},${py(value)}`).join(" "), fill: "none", stroke: COLORS[k], "stroke-width": 2.4, "stroke-linejoin": "round" }); line.append(node("title", {}, names[k])); svg.append(line); });
        const legend = document.createElement("div");
        legend.className = "legend";
        legend.append(...names.map((name, k) => { const item = document.createElement("span"); item.textContent = name; item.style.setProperty("--c", COLORS[k]); return item; }));
        byId("weights-families").replaceChildren(svg, legend);
        const order = lead => names.map((name, k) => [name, table[k][lead]]).sort((a, b) => b[1] - a[1]), first = order(24);
        const scale = variable !== "Rain" ? `, en ${unit}` : method === "v11" ? ", sur l'échelle log(1 + pluie)" : ", sur la somme qui donne la probabilité de pluie";
        byId("weights-families-note").textContent = `À +24 h, ce qui compte le plus : ${first[0][0]}, puis ${first[1][0]}. Mesure : on mélange au hasard les relevés d'une famille, et on regarde de combien la prévision change${scale}. Une famille haute sert beaucoup ; ça ne prouve pas qu'elle sert bien.`;
    }

    // Une case par variable et par échéance
    function drawTable() {
        const { noms, unites, ecarts } = data.regressions, rows = data.regressions[method][variable], unit = VARIABLES[variable][1];
        const width = 420, left = 172, right = 4, top = 20, tall = 17, cell = (width - left - right) / 25, height = top + rows.length * tall + 4, max = Math.max(...rows.flat().map(Math.abs));
        const svg = node("svg", { viewBox: `0 0 ${width} ${height}`, role: "img", "aria-label": `Poids de la ${METHODS[method][0]} : une ligne par variable, une colonne par échéance` }), mark = node("rect", { width: cell, height: tall, fill: "none", stroke: "#fff", "stroke-width": 1.6, visibility: "hidden" });
        [0, 6, 12, 18, 24].forEach(lead => svg.append(node("text", { x: left + (lead + 0.5) * cell, y: 13, "text-anchor": lead === 24 ? "end" : "middle", "font-size": 10.5, fill: "#b7c0ca" }, `+${lead} h`)));
        rows.forEach((values, row) => {
            svg.append(node("text", { x: left - 6, y: top + row * tall + 12.5, "text-anchor": "end", "font-size": 11, fill: "#cbd5df" }, noms[row]));
            // racine carrée : les petits poids restent visibles à côté des plus grands
            values.forEach((value, lead) => svg.append(node("rect", { x: left + lead * cell, y: top + row * tall, width: cell + 0.3, height: tall - 1, fill: value > 0 ? "#ff8c1a" : "#4da3ff", "fill-opacity": (0.03 + 0.97 * Math.sqrt(Math.abs(value) / max)).toFixed(3) })));
        });
        svg.append(mark);
        svg.addEventListener("click", event => {
            const box = svg.getBoundingClientRect(), lead = Math.floor(((event.clientX - box.left) / box.width * width - left) / cell), row = Math.floor(((event.clientY - box.top) / box.height * height - top) / tall);
            if (!rows[row] || !(lead >= 0 && lead < 25)) return;
            mark.setAttribute("x", left + lead * cell); mark.setAttribute("y", top + row * tall - 0.5); mark.setAttribute("visibility", "visible");
            const value = rows[row][lead], more = unites[row] ? `${num(ecarts[row], 1)} ${unites[row]} de plus que d'habitude` : "un écart-type de plus que d'habitude";
            const effect = variable !== "Rain" ? `la prévision change de ${signed(value, 2)} ${unit}` : value ? `la ${method === "v11" ? "pluie prévue" : "probabilité de pluie"} ${value > 0 ? "augmente" : "baisse"} (poids ${signed(value, 2)})` : "rien ne change";
            byId("weights-read").textContent = `${noms[row][0].toUpperCase()}${noms[row].slice(1)}, à +${lead} h. Avec ${more}, et tout le reste égal, ${effect}.`;
        });
        byId("weights-read").textContent = "Touche une case pour lire son poids.";
        byId("weights-table").replaceChildren(svg);
    }

    function draw() {
        byId("weights-method").replaceChildren(...Object.entries(METHODS).map(([key, [label, color]]) => {
            const button = document.createElement("button");
            button.type = "button";
            button.textContent = label;
            button.style.setProperty("--c", color);
            button.disabled = (key === "arbre" || key === "reseau") && !data.methodes[key][variable];
            button.style.opacity = button.disabled ? 0.45 : 1;
            button.setAttribute("aria-pressed", String(key === method));
            button.onclick = () => { method = key; draw(); byId("weights-method").querySelector('[aria-pressed="true"]').focus({ preventScroll: true }); };
            return button;
        }));
        drawFamilies();
        byId("weights-detail").hidden = !regression();
        if (regression()) drawTable();
        byId("weights-other").hidden = regression();
        byId("weights-other").textContent = method === "reseau" ? `Un réseau de neurones a ${data.methodes.nombre.toLocaleString("fr-FR")} poids, et la V1.2.2 en utilise 8 : ils ne se lisent pas un par un. Seule l'influence des relevés a un sens.` : "L'arbre boosté n'a pas de poids : il a des questions et des corrections, 300 arbres par paramètre. Seule l'influence des relevés a un sens.";
        const [day, hour] = data.regressions.emission.split(" ");
        byId("weights-status").textContent = regression() ? `Poids du départ du ${day.split("-").reverse().join("/")} à ${Number(hour.slice(0, 2))} h.${method === "v116" ? " Ils changent avec l'heure de départ et la date : ce sont ceux de ce jour-là." : ""}${variable === "Rain" && method === "v116" ? " Pluie : première étape, « pleut-il ? »." : ""}` : "Dans la V1.2.2, la V1.1.6, l'arbre et le réseau comptent chacun pour un tiers.";
    }
    async function init() {
        const answer = await fetch("../data/previsions/poids.json", { cache: "no-cache" });
        if (!answer.ok) throw new Error();
        data = await answer.json();
        byId("weights-variable").append(...Object.entries(VARIABLES).map(([key, [label]]) => new Option(label, key)));
        byId("weights-variable").onchange = event => { variable = event.target.value; if (!regression() && !data.methodes[method][variable]) method = "v11"; draw(); };
        draw();
        if (location.hash) document.getElementById(location.hash.slice(1))?.scrollIntoView(); // la page vient de grandir
    }
    init().catch(() => { byId("weights-status").textContent = "Poids indisponibles pour le moment."; });
})();
