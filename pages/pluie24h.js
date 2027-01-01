// Page Essais : quantité de pluie sur 24 h de la V1.2.2, face à la V1.1.1 et à la V1.1.6 (data/previsions/essai-v1-2-2.json, scripts/essai_v122.py)
(() => {
    const byId = id => document.getElementById(id), NAMES = { v11: "V1.1.1", v116: "V1.1.6", v122: "V1.2.2" }, KEYS = Object.keys(NAMES);
    const SEASONS = { hiver: "Hiver", printemps: "Printemps", ete: "Été", automne: "Automne" };
    const el = (tag, text, className) => { const node = document.createElement(tag); if (text !== undefined) node.textContent = text; if (className) node.className = className; return node; };
    const num = (value, digits = 0) => value.toFixed(digits).replace(".", ",").replace(/^-(0(?:,0+)?)$/, "$1").replace("-", "−"), signed = value => `${value > 0 ? "+" : ""}${num(value, 1)}`;
    // Tableau : en-têtes, puis lignes de textes ou { text, best }
    function fill(table, headers, rows) {
        const thead = el("thead"), tbody = el("tbody"), head = el("tr");
        head.append(...headers.map(text => el("th", text)));
        thead.append(head);
        rows.forEach(([first, ...cells]) => { const line = el("tr"); line.append(el("th", first), ...cells.map(cell => el("td", cell.text ?? cell, cell.best ? "best" : undefined))); tbody.append(line); });
        table.replaceChildren(thead, tbody);
    }
    // Trois valeurs ; en vert, la meilleure : celle dont la distance à l'idéal est la plus petite
    const cells = (values, digits, gap, unit = "") => { const gaps = values.map(gap), best = Math.min(...gaps); return values.map((value, i) => ({ text: num(value, digits) + unit, best: gaps[i] === best && gaps.some(other => other !== best) })); };
    const range = ([gain, low, high]) => `${signed(gain)} % (${num(low)} à ${num(high)})`;
    // Conclusion face à une version : prouvée seulement si la fourchette ne contient pas zéro
    const against = (name, [gain, low, high]) => low > 0 ? `erreur plus faible de ${num(gain)} % que la ${name}` : high < 0 ? `erreur plus forte de ${num(-gain)} % que la ${name}` : `pas de différence prouvée avec la ${name}`;
    function draw({ periodes, classes, debut, fin, sans_sec }) {
        const { total, fin: late } = periodes, pick = key => KEYS.map(name => total.versions[name][key]), dry = KEYS.map(name => total.versions[name].sec);
        byId("rain24-verdict").textContent = `V1.2.2 : ${against("V1.1.6", total.gain.v116)}, mais ${against("V1.1.1", total.gain.v11)}. Elle prévoit ${num(total.versions.v122.moyenne, 1)} mm en moyenne (observé : ${num(total.observe, 1)}), et elle dit juste « sec » ou « pluie » ${num(dry[2][1])} fois sur 100.`;
        fill(byId("rain24-scores"), ["", ...KEYS.map(key => NAMES[key])], [["Erreur (RMSE, mm)", ...cells(pick("rmse"), 2, value => value)], ["Écart moyen (mm)", ...cells(pick("mae"), 2, value => value)],
            [`Quantité moyenne (mm), observé ${num(total.observe, 2)}`, ...cells(pick("moyenne"), 2, value => Math.abs(value - total.observe))],
            [`Annonce « sec », observé ${num(total.observe_sec)} %`, ...cells(dry.map(([said]) => said), 0, value => Math.abs(value - total.observe_sec), " %")], ["« Sec » ou « pluie » juste", ...cells(dry.map(([, right]) => right), 0, value => -value, " %")]]);
        fill(byId("rain24-gains"), ["Gain de la V1.2.2", "Année 2026", "Juillet à décembre"], ["v11", "v116"].map(key => [`sur la ${NAMES[key]}`, ...[total, late].map(({ gain }) => ({ text: range(gain[key]), best: gain[key][1] > 0 }))]));
        fill(byId("rain24-classes"), ["Pluie tombée", "Cas", "Observé", ...KEYS.map(key => NAMES[key])], classes.map(entry => [entry.de === 0 ? "sec" : entry.a === null ? `${num(entry.de)} mm ou plus` : `${String(entry.de).replace(".", ",")} à ${num(entry.a)} mm`,
            entry.n.toLocaleString("fr-FR"), num(entry.observe, 1), ...cells(KEYS.map(key => entry[key]), 1, value => Math.abs(value - entry.observe))]));
        const order = name => { const [year, part] = name.split("-"); return Number(year) * 12 + { printemps: 3, ete: 6, automne: 9, hiver: 12 }[part]; }, seasons = Object.keys(periodes).filter(name => SEASONS[name.split("-")[1]]).sort((a, b) => order(a) - order(b));
        fill(byId("rain24-seasons"), ["Erreur (RMSE, mm)", ...KEYS.map(key => NAMES[key])], seasons.map(name => { const [year, part] = name.split("-"); return [part === "hiver" ? `Hiver ${year.slice(2)}-${Number(year.slice(2)) + 1}` : SEASONS[part], ...cells(KEYS.map(key => periodes[name].versions[key].rmse), 2, value => value)]; }));
        const french = date => date.split("-").reverse().join("/");
        byId("rain24-note").textContent = `${total.n.toLocaleString("fr-FR")} prévisions, du ${french(debut)} au ${french(fin)}. RMSE : elle pèse surtout les fortes pluies. Écart moyen : toutes les erreurs comptent pareil, ce qui avantage une version qui annonce peu de pluie. Sans la règle du temps sec, la RMSE serait de ${num(sans_sec.rmse, 2)} mm, mais il y aurait toujours un peu de pluie annoncée.`;
        byId("pluie-24h").hidden = false;
        if (location.hash === "#pluie-24h") setTimeout(() => byId("pluie-24h").scrollIntoView(), 600); // après les tableaux du dessus
    }
    fetch("../data/previsions/essai-v1-2-2.json", { cache: "no-cache" }).then(answer => answer.ok ? answer.json() : null).then(data => { if (data) draw(data); }).catch(() => {});
})();
