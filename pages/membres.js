// Les 25 scénarios de la V1.1.1 et de la V1.1.7 comparés (data/previsions/membres-v117.json, scripts/membres_v117.py) :
// 2026 rejouée dans la page Essais, et test en vrai de janvier 2027 dans la page Janvier 2027
(() => {
    const byId = id => document.getElementById(id), NAMES = ["V1.1.1", "V1.1.7"];
    const el = (tag, text, className) => { const node = document.createElement(tag); if (text !== undefined) node.textContent = text; if (className) node.className = className; return node; };
    const num = (value, digits = 0) => value.toFixed(digits).replace(".", ",").replace(/^-(0(?:,0+)?)$/, "$1").replace("-", "−"), signed = value => `${value >= 0.5 ? "+" : ""}${num(value)}`;
    const VARIABLES = { Temperature: ["Température (°C)", 2], Humidity: ["Humidité (%)", 1], Pressure: ["Pression (hPa)", 2], WindStrength: ["Vent (km/h)", 2], GustStrength: ["Rafales (km/h)", 2], WindAngle: ["Direction (°)", 1], Rain: ["Pluie par heure (mm)", 3], RainTotal: ["Pluie sur 24 h (mm)", 2] };
    const EVENTS = { pluie01: "0,1 mm ou plus", pluie1: "1 mm ou plus", pluie5: "5 mm ou plus", pluie10: "10 mm ou plus", chaud30: "30 °C ou plus", chaud35: "35 °C ou plus", gel: "0 °C ou moins" };
    // Tableau : en-têtes, puis lignes de textes ou { text, best }
    function fill(table, headers, rows) {
        const thead = el("thead"), tbody = el("tbody"), head = el("tr");
        head.append(...headers.map(text => el("th", text)));
        thead.append(head);
        rows.forEach(([first, ...cells]) => { const line = el("tr"); line.append(el("th", first), ...cells.map(cell => el("td", cell.text ?? cell, cell.best ? "best" : undefined))); tbody.append(line); });
        table.replaceChildren(thead, tbody);
    }
    // Erreurs des deux versions (la plus faible en vert), puis gain et sa marge
    const scores = (entry, digits) => [...[entry.v11, entry.v117].map((value, i, both) => ({ text: num(value, digits), best: value < both[1 - i] })), entry.gain === undefined ? "—" : `${signed(entry.gain)} %${entry.marge ? ` (${signed(entry.marge[0])} à ${signed(entry.marge[1])})` : ""}`];
    const list = names => names.length > 1 ? `${names.slice(0, -1).join(", ")} et ${names[names.length - 1]}` : names[0];
    function draw(result) {
        const errors = Object.entries(VARIABLES).filter(([key]) => result.erreur[key]), risks = Object.entries(EVENTS).filter(([key]) => result.risques[key] && (result.risques[key].observe > 0 || Math.max(...result.risques[key].annonce) > 0));
        fill(byId("members-errors"), ["Variable", ...NAMES, "Gain"], errors.map(([key, [name, digits]]) => [name, ...scores(result.erreur[key], digits)]));
        fill(byId("members-spread"), ["Variable", ...NAMES], errors.filter(([key]) => result.erreur[key].dans).map(([key, [name]]) => [name.replace(/ \(.*/, ""), ...result.erreur[key].dans.map(value => `${num(value)} %`)]));
        fill(byId("members-risks"), ["Erreur de Brier", ...NAMES, "Gain"], risks.map(([key, name]) => [name, ...scores(result.risques[key], 3)]));
        fill(byId("members-rates"), ["Risque moyen", "Observé", ...NAMES], risks.map(([key, name]) => [name, `${num(result.risques[key].observe)} %`, ...result.risques[key].annonce.map(value => `${num(value)} %`)]));
        const named = test => [...errors.map(([key, [name]]) => [name.replace(/ \(.*/, "").toLowerCase(), result.erreur[key]]), ...risks.map(([key, name]) => [`risque de ${name}`, result.risques[key]])].filter(([, entry]) => entry.marge && test(entry.marge)).map(([name]) => name);
        const better = named(([low]) => low > 0), worse = named(([, high]) => high < 0), even = named(([low, high]) => low <= 0 && high >= 0);
        byId("members-verdict").textContent = better.length + worse.length + even.length ? [better.length && `La V1.1.7 est meilleure pour : ${list(better)}.`, worse.length && `La V1.1.1 est meilleure pour : ${list(worse)}.`, even.length && `On ne peut pas les départager pour : ${list(even)}.`].filter(Boolean).join(" ") : "Trop tôt pour conclure.";
        byId("members-note").textContent = `${result.emissions.toLocaleString("fr-FR")} prévision${result.emissions > 1 ? "s" : ""}, du ${result.debut.split("-").reverse().join("/")} au ${result.fin.split("-").reverse().join("/")}. Erreur (CRPS) : elle juge les 25 scénarios ensemble, dans l'unité de la variable ; 0 serait parfait. Fourchette : l'idéal est 80 %. En dessous, les scénarios sont trop serrés ; pour la pluie, les nombreuses heures sèches font monter le chiffre. Entre parenthèses : la marge du gain, avec 95 % de confiance.`;
    }
    async function init() {
        const answer = await fetch("../data/previsions/membres-v117.json", { cache: "no-cache" });
        if (!answer.ok) return;
        const data = await answer.json(), result = byId("risk-live") ? data.direct : data.rejeu;
        if (!result) return;
        draw(result);
        byId("membres").hidden = false;
        if (location.hash === "#membres") setTimeout(() => byId("membres").scrollIntoView(), 600); // après les tableaux du dessus
    }
    init();
})();
