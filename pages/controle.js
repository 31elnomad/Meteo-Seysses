// Page Observations, bloc « Contrôle des capteurs » : lit data/controle.json, écrit chaque nuit par scripts/controle.py
(async () => {
    const box = document.getElementById("capteurs"), wanted = location.hash === "#capteurs"; // lu tout de suite : la page réécrit son adresse
    // Crée un élément avec son texte et sa classe
    const el = (tag, text, className) => { const node = document.createElement(tag); if (text !== undefined) node.textContent = text; if (className) node.className = className; return node; };
    // Nombre à la française, avec son signe si demandé
    const number = (value, digits, sign = false) => `${value < 0 ? "−" : sign && value > 0 ? "+" : ""}${Math.abs(value).toFixed(digits).replace(".", ",")}`;
    // « 2026-12-31 » -> « 31/12/2026 »
    const french = day => day.split("-").reverse().join("/");
    // Chiffres contre AROME : cumul pour la pluie, sinon écart par rapport à d'habitude et corrélation
    const figures = sensor => sensor.cle === "R"
        ? (sensor.station === undefined ? "—" : `${number(sensor.station, 0)} mm, AROME ${number(sensor.modele, 0)} mm`)
        : sensor.ecart === undefined ? "—" : `${number(sensor.ecart, sensor.cle === "D" ? 0 : 1, true)} ${sensor.unite}${sensor.correlation === undefined ? "" : ` ; ${number(sensor.correlation, 2)}`}`;
    // État en clair
    const state = ({ etat, depuis }) => etat === "ok" ? ["✓ Suit AROME", "good"] : etat === "inconnu" ? ["Pas assez de mesures", ""]
        : [etat === "rupture" ? `⚠️ Rupture vers le ${french(depuis)}` : `⚠️ Ne suit plus AROME, signalé depuis le ${french(depuis)}`, "bad"];

    try {
        const response = await fetch("../data/controle.json", { cache: "no-cache" });
        if (!response.ok) return;
        const { jour, capteurs, alertes = [] } = await response.json(), bad = capteurs.filter(sensor => sensor.texte).length, good = capteurs.filter(sensor => sensor.etat === "ok").length;
        const table = el("table"), head = el("tr");
        head.append(el("th", "Paramètre"), el("th", "État"), el("th", "Contre AROME"));
        table.append(head, ...capteurs.map(sensor => {
            const row = el("tr"), [text, className] = state(sensor);
            row.append(el("td", sensor.nom), el("td", text, className), el("td", figures(sensor)));
            return row;
        }));
        const more = el("a", "Comment c'est calculé");
        more.href = "./methode.html#controle-capteurs";
        more.style.color = "#8ecbff";
        const link = el("p");
        link.append(more);
        box.replaceChildren(el("summary", `${bad ? "⚠️ " : ""}Contrôle des capteurs : ${good} sur ${capteurs.length} suivent AROME`), table,
            el("p", `Jusqu'au ${french(jour)}. À droite : écart des 14 derniers jours par rapport à d'habitude, puis corrélation sur 30 jours (1 = parfait, 0 = aucun lien). Pluie : cumul sur 30 jours.`),
            ...(alertes.length ? [el("p", `Depuis avril 2024 : ${alertes.length} alertes. Elles sont signalées en orange sur les graphiques de leur période.`)] : []), link);
        box.hidden = false;
        if (wanted) { box.open = true; box.scrollIntoView(); } // arrivée depuis le bandeau
    } catch { /* sans contrôle, le reste de la page fonctionne */ }
})();
