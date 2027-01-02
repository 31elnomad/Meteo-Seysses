// Page Double : erreurs des prévisions immédiates V1.1.1, V1.1.6, V1.2.2 (data/previsions/pi/comparaison.json, scripts/pi_doubles.py)
// V1.3.1 et V1.3.3 (data/previsions/pi/v1-3-3/comparaison.json, scripts/pi_v133.py)
(() => {
    const byId = id => document.getElementById(id);
    const el = (tag, text, className) => { const node = document.createElement(tag); if (text !== undefined) node.textContent = text; if (className) node.className = className; return node; };
    const num = (value, digits) => value.toFixed(digits).replace(".", ",");
    const VERSIONS = [["v111", "V1.1.1"], ["v116", "V1.1.6"], ["v122", "V1.2.2"], ["v131", "V1.3.1"], ["v133", "V1.3.3"], ["persistance", "Rien ne change"]];
    const VARIABLES = [["Temperature", "Température (°C)", 2], ["Humidity", "Humidité (%)", 1], ["Pressure", "Pression (hPa)", 2], ["WindStrength", "Vent moyen (km/h)", 2], ["GustStrength", "Rafales (km/h)", 1], ["Rain", "Pluie (mm en 15 min)", 3]];
    const BANDS = ["1re heure", "2 à 3 h", "4 à 6 h"];
    // « 2027-01-02 07Z » -> « 02/01 8 h » (heure de Paris)
    const clock = name => new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", day: "2-digit", month: "2-digit", hour: "numeric" }).format(new Date(`${name.slice(0, 10)}T${name.slice(11, 13)}:00:00Z`)).replace(",", "");

    // Un tableau par tranche d'échéances : une ligne par paramètre, une colonne par version
    function table(scores, band) {
        const wrap = el("div", undefined, "wrap"), node = el("table"), thead = el("thead"), tbody = el("tbody"), head = el("tr");
        head.append(el("th", BANDS[band]), ...VERSIONS.map(([, label]) => el("th", label)));
        thead.append(head);
        VARIABLES.filter(([key]) => scores[key]).forEach(([key, label, digits]) => {
            const values = VERSIONS.map(([version]) => scores[key][version]?.[band] ?? null), texts = values.map(value => value === null ? "—" : num(value, digits));
            const least = texts[values.indexOf(Math.min(...values.filter(value => value !== null)))], line = el("tr");
            line.append(el("th", label), ...texts.map(text => el("td", text, text === least ? "best" : undefined)));
            tbody.append(line);
        });
        node.append(thead, tbody);
        wrap.append(node);
        return wrap;
    }
    function draw(data, part) {
        const { scores, departs, debut, fin } = data[part];
        [...byId("pi-choice").children].forEach(button => button.setAttribute("aria-pressed", String(button.dataset.part === part)));
        byId("pi-tables").replaceChildren(...BANDS.map((_, band) => table(scores, band)));
        byId("pi-note").textContent = part === "rejeu" ? `${departs.toLocaleString("fr-FR")} départs d'octobre à décembre 2026, rejoués avec le passé seulement : régressions réapprises chaque mois ou chaque trimestre, arbre et réseaux tous les trois mois.`
            : `${departs} départs, du ${clock(debut)} au ${clock(fin)}. ${departs < 168 ? "Moins d'une semaine : trop peu pour départager les versions. " : ""}Les départs d'avant le 2 janvier à 9 h ont été recalculés après coup, avec les seuls relevés d'avant leur heure. Ceux de la PI V1.3.3 le sont jusqu'à 12 h.`;
    }
    const read = path => fetch(`../data/previsions/pi/${path}`, { cache: "no-cache" }).then(response => response.ok ? response.json() : null).catch(() => null);
    Promise.all([read("comparaison.json"), read("v1-3-3/comparaison.json")]).then(([data, other]) => {
        // le fichier de la V1.3.3 contient toutes les PI, sur leurs départs communs
        if (data && other) ["rejeu", "direct"].forEach(part => { if (other[part]) data[part] = other[part]; });
        const parts = [["rejeu", "Fin 2026 rejouée"], ["direct", "En direct"]].filter(([part]) => data?.[part]);
        if (!parts.length) return;
        byId("pi-choice").append(...parts.map(([part, label]) => { const button = el("button", label); button.type = "button"; button.dataset.part = part; button.addEventListener("click", () => draw(data, part)); return button; }));
        draw(data, parts[0][0]);
        byId("pi").hidden = false;
    }).catch(() => {});
})();
