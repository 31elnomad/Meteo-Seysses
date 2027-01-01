// Vigilance Météo-France de la Haute-Garonne (data/vigilance/, scripts/vigilance.py)
// Un élément id="vigilance" reçoit la carte du moment ; toutes les pages montrent un bandeau à partir de l'orange.
const VIGILANCE = (() => {
    const HOUR = 3600000, DAY = 24 * HOUR, FIRST = Date.parse("2023-06-01T05:00Z"), LATE = 20 * HOUR; // une carte paraît au moins toutes les 14 h
    const NAMES = ["inconnue", "verte", "jaune", "orange", "rouge"], COLORS = ["#6b7683", "#4fae5a", "#f5d90a", "#ff9800", "#e5383b"];
    const ROOT = new URL("../data/vigilance/", document.currentScript.src), OFFICIAL = "https://vigilance.meteofrance.fr/fr/haute-garonne";
    const MOUNTAIN = "avalanches"; // concerne les Pyrénées, pas Seysses : écrit en toutes lettres, mais ne donne pas la couleur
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
      .vigi .band { display: flex; height: 14px; margin: 8px 0 0; border-radius: 4px; overflow: hidden; }
      .vigi .ticks { position: relative; height: 18px; color: #b7c0ca; font-size: 11.5px; }
      .vigi .ticks span { position: absolute; transform: translateX(-50%); white-space: nowrap; }
      .vigi .ticks span:first-child { transform: none; }
      .vigi .month { display: grid; grid-template-columns: repeat(7, 1fr); gap: 3px; max-width: 330px; margin: 8px 0; }
      .vigi .year { display: grid; grid-template-columns: 42px repeat(31, 1fr); gap: 2px; margin: 8px 0; align-items: center; font-size: 11.5px; color: #b7c0ca; }
      .vigi .cell { display: block; min-height: 14px; border-radius: 2px; background: var(--v, #323a44); color: #111; text-align: center; text-decoration: none; font-size: 12.5px; }
      .vigi .month .cell { padding: 4px 0; }
      .vigi .cell.none { color: #8a96a3; }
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
        return Date.now() - issued > LATE ? null : { issued, from: Date.parse(card.debut), to: Date.parse(card.fin), parts: card.tranches.map(part) };
    }).catch(() => null);
    // Passé et carte du moment réunis
    const all = () => everything ||= Promise.all([get("historique.csv").then(answer => answer.text()).catch(() => null), current()]).then(([text, card]) => {
        if (text === null) return card;
        const rows = text.trim().split(/\r?\n/).slice(1).filter(Boolean).map(line => { const [debut, fin, phenomene, couleur] = line.split(","); return part({ debut, fin, phenomene, couleur }); });
        return { from: FIRST, to: card ? card.to : Math.max(FIRST, ...rows.map(row => row.to)), parts: [...rows, ...(card ? card.parts : [])] };
    });
    // Découpe une période en tranches [{ from, to, color, names }] ; rien en dehors de la période connue
    function segments(data, from, to) {
        if (!data) return [];
        const start = Math.max(from, data.from), end = Math.min(to, data.to);
        if (start >= end) return [];
        const parts = data.parts.filter(p => p.name !== MOUNTAIN && p.to > start && p.from < end), result = [];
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
    const sentences = card => card.parts.filter(p => p.color >= 2 && p.to > Date.now()).sort((a, b) => (a.name === MOUNTAIN) - (b.name === MOUNTAIN) || a.from - b.from)
        .map(p => ({ color: p.color, text: `${p.name[0].toUpperCase()}${p.name.slice(1)}${p.name === MOUNTAIN ? " (montagne)" : ""} : ${NAMES[p.color]} ${p.from <= Date.now() ? "en ce moment" : `à partir de ${when(p.from)}`}, jusqu'à ${when(p.to)}` }));
    const key = color => { const node = el("span", undefined, "key"); node.style.setProperty("--v", COLORS[color]); return node; };
    // Bande de couleur avec des heures en dessous
    function band(data, from, to, step) {
        const bar = el("div", undefined, "band"), ticks = el("div", undefined, "ticks"), place = t => (t - from) / (to - from) * 100;
        let at = from;
        const add = (until, color, title) => { const node = el("span"); node.style.cssText = `width:${(until - at) / (to - from) * 100}%;background:${color}`; if (title) node.title = title; bar.append(node); at = until; };
        segments(data, from, to).forEach(s => { if (s.from > at) add(s.from, "#323a44"); add(s.to, COLORS[s.color], `${hourText(s.from)} à ${hourText(s.to)} : ${NAMES[s.color]} ${s.names.join(", ")}`.trim()); });
        if (at < to) add(to, "#323a44");
        for (let t = from; t <= to; t += HOUR) if (PARIS.hour(t) % step === 0 && place(t) < 97) { const tick = el("span", `${PARIS.hour(t)} h`); tick.style.left = `${place(t)}%`; ticks.append(tick); }
        return [bar, ticks];
    }
    // Lien vers le site officiel
    const official = (text = "vigilance Météo-France") => { const link = el("a", text); link.href = OFFICIAL; link.target = "_blank"; link.rel = "noopener"; return link; };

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
        note.append(`Carte de ${p.hour} h ${String(p.minute).padStart(2, "0")}, pour tout le département. `, official("Carte et conseils officiels"));
        box.replaceChildren(heading, ...(lines.length ? lines.map(({ color: shade, text }) => { const line = el("p"); line.append(key(shade), text); return line; }) : [el("p", `Rien de prévu jusqu'à ${when(card.to)}.`)]),
            ...band(card, Math.floor(now / HOUR) * HOUR, card.to, 6), note);
    }
    // Bandeau sur toutes les pages, à partir de l'orange
    async function showBanner() {
        const card = await current(), nav = document.querySelector("nav"), old = document.getElementById("vigilance-banner");
        const lines = card ? sentences(card).filter(({ color, text }) => color >= 3 && !text.startsWith("Avalanches")) : [];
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
    // Couleurs des jours choisis dans Observations : une bande pour un jour, un calendrier au-delà
    function daysCard(dates) {
        const box = el("div", undefined, "vigi");
        box.append(el("p", "Chargement de la vigilance…", "small"));
        all().then(data => {
            const start = date => PARIS.time(date), next = date => PARIS.time(new Date(Date.parse(`${date}T12:00Z`) + DAY).toISOString().slice(0, 10)), days = dates.map(date => ({ date, found: worst(data, start(date), next(date)) }));
            const known = days.filter(day => day.found);
            if (!known.length) { box.remove(); return; }
            const top = Math.max(...known.map(day => day.found.color)), describe = ({ color, names }) => `${NAMES[color]}${names.length ? ` (${names.join(", ")})` : ""}`;
            box.style.setProperty("--v", COLORS[top]);
            const note = el("p", "Couleur de la dernière carte publiée avant chaque heure, pour tout le département. Les avalanches ne sont pas comptées.", "small");
            if (dates.length === 1) {
                const list = segments(data, start(dates[0]), next(dates[0])).filter(s => s.color !== 1);
                box.replaceChildren(el("strong", `Vigilance Haute-Garonne : ${top === 1 ? "verte toute la journée" : describe(known[0].found)}`),
                    ...list.map(s => { const line = el("p"); line.append(key(s.color), `${hourText(s.from)} à ${s.to === next(dates[0]) ? "minuit" : hourText(s.to)} : ${describe(s)}`); return line; }),
                    ...band(data, start(dates[0]), next(dates[0]), 3), note);
                return;
            }
            const counts = [4, 3, 2].map(color => { // jours par couleur et par phénomène
                const list = known.filter(day => day.found.color === color), names = {};
                list.forEach(day => day.found.names.forEach(name => { names[name] = (names[name] || 0) + 1; }));
                const line = el("p");
                line.append(key(color), `${NAMES[color][0].toUpperCase()}${NAMES[color].slice(1)} : ${list.length} jour${list.length > 1 ? "s" : ""} (${Object.entries(names).sort((a, b) => b[1] - a[1]).map(([name, n]) => `${name} ${n}`).join(", ")})`);
                return list.length ? line : null;
            }).filter(Boolean);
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
            box.replaceChildren(el("strong", "Vigilance Haute-Garonne"), ...(counts.length ? counts : [el("p", "Aucun jour en jaune ou plus.")]), grid, note);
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
    // Pastille « vigilance jaune : vent » d'une période, ou null si elle est verte ou inconnue
    function chip(data, from, to) {
        const found = worst(data, from, to);
        if (!found || found.color < 2) return null;
        const node = el("span", `Vigilance ${NAMES[found.color]} : ${found.names.join(", ")}`, "vigi-chip");
        node.style.setProperty("--v", COLORS[found.color]);
        if (found.color === 4) node.style.color = "#fff";
        return node;
    }
    const refresh = () => { latest = everything = undefined; const box = document.getElementById("vigilance"); if (box) showCurrent(box); showBanner(); };
    refresh();
    setInterval(refresh, 10 * 60000);
    return { current, all, strip, chip, daysCard };
})();
