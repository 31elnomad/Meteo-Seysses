// Vigilance Météo-France de la Haute-Garonne (data/vigilance/, scripts/vigilance.py)
// Un élément id="vigilance" reçoit la carte du moment ; toutes les pages montrent un bandeau à partir de l'orange.
const VIGILANCE = (() => {
    const HOUR = 3600000, DAY = 24 * HOUR, FIRST = Date.parse("2023-06-01T05:00Z"), LATE = 20 * HOUR; // une carte paraît au moins toutes les 14 h
    const NAMES = ["inconnue", "verte", "jaune", "orange", "rouge"], COLORS = ["#6b7683", "#4fae5a", "#f5d90a", "#ff9800", "#e5383b"];
    const ROOT = new URL("../data/vigilance/", document.currentScript.src), TABLE_PAGE = new URL("vigilances.html", document.currentScript.src).href, OFFICIAL = "https://vigilance.meteofrance.fr/fr/haute-garonne";
    const HIDDEN = ["avalanches", "crues"]; // ne concernent pas la station : gardés dans les données, jamais affichés
    const ORDER = ["vent", "pluie-inondation", "orages", "neige-verglas", "canicule", "grand froid"];
    const rank = name => (ORDER.indexOf(name) + 1 || 99), capital = text => text[0].toUpperCase() + text.slice(1);
    // Crée un élément HTML : balise, texte et classe CSS facultatifs
    const el = (tag, text, className) => {
        const node = document.createElement(tag);
        if (text !== undefined) node.textContent = text;
        if (className) node.className = className;
        return node;
    };
    const style = el("style", `
      .vigi { grid-column: 1 / -1; box-sizing: border-box; max-width: 760px; margin: 12px auto; padding: 10px 14px; background: #252b33; border: 1px solid #3b4652; border-left: 8px solid var(--v, #6b7683); border-radius: 8px; color: #e6e6e6; font-size: 14px; line-height: 1.5; text-align: left; }
      .vigi p { margin: 3px 0; }
      .vigi strong { font-size: 16px; }
      .vigi .small { color: #b7c0ca; font-size: 12.5px; }
      .vigi a { color: #8ecbff; }
      .vigi .rows { display: grid; grid-template-columns: max-content 1fr; gap: 5px 10px; align-items: center; margin: 8px 0 4px; font-size: 13px; }
      .vigi .band { display: flex; height: 14px; border-radius: 4px; overflow: hidden; }
      .vigi .filters { display: flex; flex-wrap: wrap; gap: 6px; margin: 8px 0; }
      .vigi .filters button { width: auto; flex: none; margin: 0; min-height: 36px; padding: 5px 11px; background: #2f3842; border: 1px solid #56606e; border-radius: 18px; color: #e6e6e6; font: inherit; font-size: 13px; cursor: pointer; }
      .vigi .filters button[aria-pressed="true"] { background: #2f5d7c; border-color: #8ecbff; }
      .vigi .ticks { position: relative; height: 18px; color: #b7c0ca; font-size: 11.5px; }
      .vigi .ticks span { position: absolute; transform: translateX(-50%); white-space: nowrap; }
      .vigi .month { display: grid; grid-template-columns: repeat(7, 1fr); gap: 3px; max-width: 330px; margin: 8px 0; }
      .vigi .year { display: grid; grid-template-columns: 42px repeat(31, 1fr); gap: 2px; margin: 8px 0; align-items: center; font-size: 11.5px; color: #b7c0ca; }
      .vigi .cell { display: block; min-height: 14px; border-radius: 2px; background: var(--v, #323a44); color: #111; text-align: center; text-decoration: none; font-size: 12.5px; }
      .vigi .month .cell { padding: 4px 0; }
      .vigi .cell.none { background: #56606e; color: #c5ced8; }
      .vigi .key { display: inline-block; width: 11px; height: 11px; margin: 0 4px 0 0; border-radius: 2px; background: var(--v); vertical-align: -1px; }
      .vigi-chip { display: inline-block; margin: 3px 0; padding: 1px 8px; border-radius: 10px; background: var(--v); color: #111; font-size: 12.5px; font-weight: 600; }`);
    document.head.append(style);

    // Télécharge un fichier du dossier data/vigilance/
    const get = async name => {
        const answer = await fetch(new URL(name, ROOT), { cache: "no-cache" });
        if (!answer.ok) throw new Error(`HTTP ${answer.status}`);
        return answer;
    };
    const part = ({ debut, fin, phenomene, couleur }) => ({ from: Date.parse(debut), to: Date.parse(fin), name: phenomene, color: Number(couleur) });
    let latest, everything;
    // Dernière carte publiée ; null si elle est trop vieille pour s'y fier
    const current = () => latest ||= get("actuelle.json").then(answer => answer.json()).then(card => {
        const issued = Date.parse(card.publiee);
        return Date.now() - issued > LATE ? null : { issued, from: Date.parse(card.debut), to: Date.parse(card.fin), parts: card.tranches.map(part).filter(p => !HIDDEN.includes(p.name)) };
    }).catch(() => null);
    // Passé et carte du moment réunis
    const all = () => everything ||= Promise.all([get("historique.csv").then(answer => answer.text()).catch(() => null), current()]).then(([text, card]) => {
        if (text === null) return card;
        const rows = text.trim().split(/\r?\n/).slice(1).filter(Boolean).map(line => { const [debut, fin, phenomene, couleur] = line.split(","); return part({ debut, fin, phenomene, couleur }); }).filter(p => !HIDDEN.includes(p.name));
        return { from: FIRST, to: card ? card.to : Math.max(FIRST, ...rows.map(row => row.to)), parts: [...rows, ...(card ? card.parts : [])] };
    });
    // Un seul phénomène ; les trous de l'archive restent inconnus
    const only = (data, name) => data && { ...data, parts: data.parts.filter(p => p.name === name || p.name === "inconnu") };
    // Phénomènes en jaune ou plus pendant une période
    const active = (data, from, to) => data ? [...new Set(data.parts.filter(p => p.color >= 2 && p.to > Math.max(from, data.from) && p.from < Math.min(to, data.to)).map(p => p.name))].sort((a, b) => rank(a) - rank(b)) : [];
    // Découpe une période en tranches [{ from, to, color, names }] ; rien en dehors de la période connue
    function segments(data, from, to) {
        if (!data) return [];
        const start = Math.max(from, data.from), end = Math.min(to, data.to);
        if (start >= end) return [];
        const parts = data.parts.filter(p => p.to > start && p.from < end), result = [];
        const cuts = [...new Set([start, end, ...parts.flatMap(p => [p.from, p.to]).filter(t => t > start && t < end)])].sort((a, b) => a - b);
        cuts.slice(0, -1).forEach((a, i) => {
            const here = parts.filter(p => p.from <= a && p.to > a), color = here.length ? Math.max(...here.map(p => p.color)) || 0 : 1;
            const names = color >= 2 ? [...new Set(here.filter(p => p.color === color).map(p => p.name))].sort() : [], last = result[result.length - 1];
            if (last && last.color === color && last.names.join() === names.join()) last.to = cuts[i + 1]; else result.push({ from: a, to: cuts[i + 1], color, names });
        });
        return result;
    }
    // La plus forte couleur d'une période, avec ses phénomènes ; null si rien n'est connu
    function worst(data, from, to) {
        const list = segments(data, from, to);
        if (!list.length) return null;
        const color = Math.max(...list.map(s => s.color));
        return { color, names: [...new Set(list.filter(s => s.color === color).flatMap(s => s.names))] };
    }
    const hourText = t => `${PARIS.hour(t)} h${PARIS.minute(t) === "00" ? "" : ` ${PARIS.minute(t)}`}`;
    // « 15 h », « 6 h demain » ; minuit termine la journée qui s'achève : « minuit », « demain minuit »
    const when = t => {
        const midnight = PARIS.hour(t) === 0 && PARIS.minute(t) === "00", days = Math.round((PARIS.time(PARIS.day(midnight ? t - HOUR : t)) - PARIS.time(PARIS.day(Date.now()))) / DAY);
        const name = days === 1 ? "demain" : days > 1 ? "après-demain" : "";
        return midnight ? `${name} minuit`.trim() : `${hourText(t)} ${name}`.trim();
    };
    // Vigilances à venir ou en cours d'une carte, une phrase chacune
    const sentences = card => card.parts.filter(p => p.color >= 2 && p.to > Date.now()).sort((a, b) => a.from - b.from || rank(a.name) - rank(b.name))
        .map(p => ({ color: p.color, text: `${capital(p.name)} : ${NAMES[p.color]} ${p.from <= Date.now() ? "en ce moment" : `à partir de ${when(p.from)}`}, jusqu'à ${when(p.to)}` }));
    const key = color => { const node = el("span", undefined, "key"); node.style.setProperty("--v", COLORS[color]); return node; };
    // Une bande de couleur par phénomène, avec les heures en dessous
    function bands(data, names, from, to, step) {
        const grid = el("div", undefined, "rows"), place = t => (t - from) / (to - from) * 100;
        names.forEach(name => {
            const bar = el("div", undefined, "band"), mine = only(data, name);
            let at = from;
            const add = (until, color, title) => { const node = el("span"); node.style.cssText = `width:${(until - at) / (to - from) * 100}%;background:${color}`; if (title) node.title = title; bar.append(node); at = until; };
            segments(mine, from, to).forEach(s => { if (s.from > at) add(s.from, "#323a44"); add(s.to, COLORS[s.color], `${capital(name)}, ${hourText(s.from)} à ${hourText(s.to)} : ${NAMES[s.color]}`); });
            if (at < to) add(to, "#323a44");
            bar.setAttribute("role", "img");
            bar.setAttribute("aria-label", segments(mine, from, to).map(s => `${hourText(s.from)} à ${hourText(s.to)} : ${NAMES[s.color]}`).join(", "));
            grid.append(el("span", capital(name)), bar);
        });
        const ticks = el("div", undefined, "ticks");
        for (let t = from; t <= to; t += HOUR) if (PARIS.hour(t) % step === 0 && place(t) < 97) { const tick = el("span", `${PARIS.hour(t)} h`); tick.style.left = `${place(t)}%`; if (place(t) < 3) tick.style.transform = "none"; ticks.append(tick); }
        grid.append(el("span"), ticks);
        return grid;
    }
    // Lien vers le site officiel
    const official = (text = "vigilance Météo-France") => { const link = el("a", text); link.href = OFFICIAL; link.target = "_blank"; link.rel = "noopener"; return link; };

    // Lien vers le tableau de toutes les vigilances
    const tableLink = () => { const link = el("a", "Toutes les vigilances"); link.href = TABLE_PAGE; return link; };

    // Carte du moment
    async function showCurrent(box) {
        const card = await current(), now = Date.now();
        box.className = "vigi";
        if (!card || card.to <= now) {
            box.replaceChildren(el("strong", "Vigilance indisponible"), (() => { const p = el("p", "La dernière carte reçue est trop ancienne. Voir la "); p.append(official(), "."); return p; })());
            return;
        }
        const { color } = worst(card, now, now + 60000), next = worst(card, now, card.to), lines = sentences(card);
        box.style.setProperty("--v", COLORS[Math.max(color, next.color)]);
        const heading = el("p"), note = el("p", undefined, "small"), p = PARIS.parts(card.issued);
        heading.append(el("strong", `Vigilance Haute-Garonne : ${NAMES[color]} en ce moment`));
        note.append(`Carte de ${p.hour} h ${String(p.minute).padStart(2, "0")}, pour tout le département. `, official("Carte et conseils officiels"), " · ", tableLink());
        box.replaceChildren(heading, ...(lines.length ? lines.map(({ color: shade, text }) => { const line = el("p"); line.append(key(shade), text); return line; }) : [el("p", `Rien de prévu jusqu'à ${when(card.to)}.`)]),
            bands(card, [...new Set(card.parts.map(p => p.name))].filter(name => name !== "inconnu").sort((a, b) => rank(a) - rank(b)), Math.floor(now / HOUR) * HOUR, card.to, 6), note);
    }
    // Bandeau sur toutes les pages, à partir de l'orange
    async function showBanner() {
        const card = await current(), nav = document.querySelector("nav"), old = document.getElementById("vigilance-banner");
        const lines = card ? sentences(card).filter(({ color }) => color >= 3) : [];
        if (!lines.length || !nav) { old?.remove(); return; }
        const red = lines.some(({ color }) => color === 4), banner = old || el("div");
        banner.id = "vigilance-banner";
        banner.setAttribute("role", "alert");
        banner.style.cssText = `padding:10px 16px;font-size:15px;line-height:1.5;text-align:center;background:${red ? "#c62828" : "#ff9800"};color:${red ? "#fff" : "#111"}`;
        const link = official("Conseils officiels");
        link.style.color = "inherit";
        banner.replaceChildren(el("strong", `⚠️ Vigilance ${red ? "rouge" : "orange"} en Haute-Garonne`), ...lines.map(({ text }) => el("div", text)), link);
        nav.after(banner);
    }
    let chosen = ""; // phénomène choisi dans Observations, gardé d'une période à l'autre ; vide : tous
    // Couleurs des jours choisis dans Observations : une bande par phénomène pour un jour, un calendrier au-delà
    function daysCard(dates) {
        const box = el("div", undefined, "vigi");
        box.append(el("p", "Chargement de la vigilance…", "small"));
        const start = date => PARIS.time(date), next = date => PARIS.time(new Date(Date.parse(`${date}T12:00Z`) + DAY).toISOString().slice(0, 10));
        const from = start(dates[0]), to = next(dates[dates.length - 1]);
        all().then(data => {
            if (!segments(data, from, to).length) { box.remove(); return; }
            const names = active(data, from, to), note = el("p", "Couleur de la dernière carte publiée avant chaque heure, pour tout le département. Gris : pas de carte, car le jour est à venir ou absent de l'archive. Crues et avalanches non affichées. ", "small");
            note.append(tableLink());
            if (dates.length === 1) {
                const top = worst(data, from, to).color;
                box.style.setProperty("--v", COLORS[top]);
                box.replaceChildren(el("strong", names.length ? "Vigilance Haute-Garonne, par phénomène" : `Vigilance Haute-Garonne : ${top ? "verte toute la journée" : "inconnue"}`),
                    ...names.map(name => {
                        const line = el("p"), list = segments(only(data, name), from, to).filter(s => s.color >= 2);
                        line.append(key(Math.max(...list.map(s => s.color))), `${capital(name)} : ${list.map(s => `${NAMES[s.color]} de ${hourText(s.from)} à ${s.to === to ? "minuit" : hourText(s.to)}`).join(", ")}`);
                        return line;
                    }), ...(names.length ? [bands(data, names, from, to, 3), el("p", "Les autres phénomènes étaient en vert.", "small")] : []), note);
                return;
            }
            // Calendrier, pour tous les phénomènes ou pour celui qui est choisi
            const draw = () => {
                const name = names.includes(chosen) ? chosen : "", shown = name ? only(data, name) : data;
                const days = dates.map(date => ({ date, found: worst(shown, start(date), next(date)) })), known = days.filter(day => day.found);
                box.style.setProperty("--v", COLORS[Math.max(...known.map(day => day.found.color))]);
                const describe = ({ color, names: list }) => `${NAMES[color]}${list.length && !name ? ` (${list.join(", ")})` : ""}`;
                const filters = el("div", undefined, "filters");
                ["", ...names].forEach(item => {
                    const button = el("button", item ? capital(item) : "Tous");
                    button.type = "button";
                    button.setAttribute("aria-pressed", String(item === name));
                    button.addEventListener("click", () => { chosen = item; draw(); });
                    filters.append(button);
                });
                const count = color => known.filter(day => day.found.color === color).length, totals = el("p");
                [4, 3, 2].filter(count).forEach((color, i) => totals.append(i ? "  ·  " : "", key(color), `${count(color)} jour${count(color) > 1 ? "s" : ""} en ${NAMES[color]}`));
                if (!totals.childNodes.length) totals.append("Aucun jour en jaune ou plus.");
                // Case d'un jour, avec un lien vers sa journée
                const cell = ({ date, found }, text) => {
                    const node = el(found ? "a" : "span", text, `cell${found ? "" : " none"}`);
                    if (found) { node.href = `?periode=quotidien&date=${date}`; node.style.setProperty("--v", COLORS[found.color]); node.title = `${date.split("-").reverse().join("/")} : ${describe(found)}`; node.setAttribute("aria-label", node.title); }
                    return node;
                };
                const months = [...new Set(dates.map(date => date.slice(0, 7)))], grid = el("div", undefined, months.length === 1 ? "month" : "year");
                if (months.length === 1) {
                    const shift = (new Date(`${dates[0]}T12:00Z`).getUTCDay() + 6) % 7; // la semaine commence le lundi
                    grid.append(...Array.from({ length: shift }, () => el("span")), ...days.map(day => cell(day, String(Number(day.date.slice(8))))));
                } else {
                    const byDate = new Map(days.map(day => [day.date, day]));
                    months.forEach(month => {
                        grid.append(el("span", new Date(`${month}-15T12:00Z`).toLocaleDateString("fr-FR", { month: "short", ...(months[0].slice(0, 4) === months[months.length - 1].slice(0, 4) ? {} : { year: "2-digit" }), timeZone: "UTC" })));
                        for (let day = 1; day <= 31; day++) { const found = byDate.get(`${month}-${String(day).padStart(2, "0")}`); grid.append(found ? cell(found, "") : el("span")); }
                    });
                }
                box.replaceChildren(el("strong", `Vigilance Haute-Garonne${name ? ` : ${name}` : ""}`), ...(names.length ? [filters] : []), totals, grid, note);
            };
            draw();
        });
        return box;
    }
    // Trait de couleur sous un graphique ; x : instant -> position. Le vert n'est tracé que s'il est demandé
    function strip(svg, data, from, to, x, y, height, green = false) {
        segments(data, from, to).filter(s => s.color >= 2 || green).forEach(s => {
            const rect = document.createElementNS("http://www.w3.org/2000/svg", "rect"), title = document.createElementNS("http://www.w3.org/2000/svg", "title");
            Object.entries({ x: x(s.from), y, width: Math.max(0.5, x(s.to) - x(s.from)), height, fill: COLORS[s.color] }).forEach(([name, value]) => rect.setAttribute(name, value));
            title.textContent = `Vigilance ${NAMES[s.color]} ${s.names.join(", ")}, de ${hourText(s.from)} à ${hourText(s.to)}`;
            rect.append(title);
            svg.append(rect);
        });
    }
    // Pastilles d'une période : une par phénomène en jaune ou plus
    const chips = (data, from, to) => active(data, from, to).map(name => {
        const { color } = worst(only(data, name), from, to), node = el("span", `${capital(name)} : ${NAMES[color]}`, "vigi-chip");
        node.title = "Vigilance Météo-France, Haute-Garonne";
        node.style.setProperty("--v", COLORS[color]);
        if (color === 4) node.style.color = "#fff";
        return node;
    });
    // Une ligne par phénomène en jaune ou plus, son nom écrit dessus ; une ligne verte s'il n'y en a pas. Hauteur : 14 par ligne
    function rows(svg, data, from, to, x, y) {
        const names = active(data, from, to);
        (names.length ? names : [null]).forEach((name, i) => {
            strip(svg, name ? only(data, name) : data, from, to, x, y + i * 14, 12, true);
            if (!data) return;
            const list = name ? segments(only(data, name), from, to).filter(s => s.color >= 2) : segments(data, from, to), wide = list.reduce((a, b) => b.to - b.from > a.to - a.from ? b : a);
            const text = document.createElementNS("http://www.w3.org/2000/svg", "text");
            Object.entries({ x: Math.min(x(to) - 52, Math.max(x(from) + 52, x((Math.max(wide.from, from) + Math.min(wide.to, to)) / 2))), y: y + i * 14 + 9.5, "text-anchor": "middle", "font-size": 9.5, "font-weight": 600, fill: wide.color === 4 ? "#fff" : "#111", "pointer-events": "none" }).forEach(([key, value]) => text.setAttribute(key, value));
            text.textContent = name ? `${capital(name)} : ${NAMES[wide.color]}` : wide.color === 1 ? "Vigilance verte" : "";
            svg.append(text);
        });
    }
    const refresh = () => { latest = everything = undefined; const box = document.getElementById("vigilance"); if (box) showCurrent(box); showBanner(); };
    refresh();
    setInterval(refresh, 10 * 60000);
    return { current, all, active, only, segments, worst, strip, rows, chips, daysCard, NAMES, COLORS, ORDER, capital };
})();
