// Deuxième rangée d'onglets de la page Prévision : un par version, puis AROME et ARPEGE (pages/version.html?v=…)
(() => {
    const TABS = [["v111", "V1.1.1", "#ff8c1a"], ["v116", "V1.1.6", "#ff5252"], ["v122", "V1.2.2", "#c6ff4a"], ["v131", "V1.3.1", "#00e5ff"], ["v133", "V1.3.3", "#ff4fd8"], ["arome", "AROME", "#4da3ff"], ["arpege", "ARPEGE", "#40e0b0"]];
    const bar = document.createElement("p"), style = document.createElement("style"), here = location.pathname.endsWith("version.html") ? new URLSearchParams(location.search).get("v") || "v111" : null;
    bar.className = "versions";
    bar.append(...TABS.map(([key, label, color]) => {
        const link = document.createElement("a");
        link.href = `./version.html?v=${key}`;
        link.textContent = label;
        link.dataset.name = label;
        link.style.setProperty("--c", color);
        if (key === here) link.setAttribute("aria-current", "page");
        return link;
    }));
    style.textContent = `.versions { display: flex; flex-wrap: wrap; justify-content: center; gap: 6px; margin: -6px 0 16px; }
        .versions a { padding: 7px 10px; border: 1px solid #3b4652; border-bottom: 3px solid var(--c); border-radius: 6px; color: #cbd5df; font-size: 14px; text-decoration: none; }
        .versions a[aria-current="page"] { background: #3a434d; border-color: var(--c); color: #fff; font-weight: 600; }`;
    document.head.append(style);
    document.querySelector("main .tabs").after(bar);
    // la version en service est signalée, d'après data/oper.json
    fetch("../data/oper.json", { cache: "no-cache" }).then(answer => answer.json()).then(({ oper }) => bar.querySelectorAll("a").forEach(link => { if (link.dataset.name === oper) link.textContent = `${oper} · oper`; })).catch(() => {});
})();
