// Prévision à 3 jours : V1.1 prolongée (data/previsions/longue) et ARPEGE (data/modeles/arpege3j), par scripts/longue.py
(() => {
    const LONG = "../data/previsions/longue", ARPEGE = "../data/modeles/arpege3j";
    const V1 = { key: "v1", label: "Prévi V1.1", color: "#ff8c1a" }, ARP = { key: "arpege", label: "ARPEGE", color: "#40e0b0" };
    const VARIABLES = [
        { key: "Temperature", label: "Température", unit: "°C", digits: 1 }, { key: "Humidity", label: "Humidité", unit: "%", digits: 0 },
        { key: "Pressure", label: "Pression", unit: "hPa", digits: 1 }, { key: "Rain", label: "Pluie horaire", unit: "mm", digits: 1, zero: true, step: true },
        { key: "RainTotal", label: "Pluie cumulée depuis le début du réseau", unit: "mm", digits: 1, zero: true, total: true },
        { key: "WindStrength", label: "Vent moyen", unit: "km/h", digits: 1, zero: true }, { key: "GustStrength", label: "Rafales (maximum horaire)", unit: "km/h", digits: 1, zero: true }
    ];
    const DAYS = ["Dim.", "Lun.", "Mar.", "Mer.", "Jeu.", "Ven.", "Sam."];
    const byId = id => document.getElementById(id);
    const el = (tag, text, className) => { const node = document.createElement(tag); if (text !== undefined) node.textContent = text; if (className) node.className = className; return node; };
    const svgEl = (tag, attrs, text) => {
        const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
        for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, value);
        if (text !== undefined) node.textContent = text;
        return node;
    };
    const num = (value, digits) => Number.isFinite(value) ? value.toFixed(digits).replace(".", ",").replace("-", "−") : "—";
    const dayName = day => `${DAYS[new Date(`${day}T12:00:00`).getDay()]} ${Number(day.slice(8, 10))}`;

    async function readCsv(path) {
        const response = await fetch(path, { cache: "no-cache" });
        if (!response.ok) return null;
        const [head, ...lines] = (await response.text()).trim().split(/\r?\n/), names = head.split(",");
        return lines.map(line => Object.fromEntries(line.split(",").map((value, i) => [names[i], value !== "" && !isNaN(value) ? Number(value) : value])));
    }

    // Observations par heure, comme dans scripts/forecast.py : moyenne, maximum des rafales, somme de la pluie
    const observed = {};
    function observations(day) {
        return observed[day] ??= readCsv(`../data/${day.slice(0, 4)}/${day.slice(5, 7)}/${day}.csv`).catch(() => null).then(rows => {
            const hours = {};
            (rows || []).forEach(row => (hours[String(row.heure).slice(0, 13)] ||= []).push(row));
            return Object.fromEntries(Object.entries(hours).filter(([, list]) => list.length >= 6).map(([hour, list]) => {
                const of = key => list.map(row => row[key]).filter(Number.isFinite);
                const mean = key => of(key).length ? of(key).reduce((a, b) => a + b, 0) / of(key).length : null;
                return [`${hour}:00`, { Temperature: mean("Temperature"), Humidity: mean("Humidity"), Pressure: mean("Pressure"), WindStrength: mean("WindStrength"),
                    GustStrength: of("GustStrength").length ? Math.max(...of("GustStrength")) : null, Rain: of("Rain").reduce((a, b) => a + b, 0) }];
            }));
        });
    }

    function scale(min, max) {
        const raw = Math.max(max - min, 0.4) / 4, power = 10 ** Math.floor(Math.log10(raw) + 1e-9);
        const step = [1, 2, 5, 10].find(factor => factor * power >= raw * 0.999) * power;
        const lo = Math.floor(min / step + 1e-6) * step, hi = Math.max(Math.ceil(max / step - 1e-6) * step, lo + step);
        const digits = Math.max(0, -Math.floor(Math.log10(step) + 1e-9));
        return { lo, hi, ticks: Array.from({ length: Math.round((hi - lo) / step) + 1 }, (_, i) => [lo + i * step, num(lo + i * step, digits)]) };
    }

    // Pluie cumulée à la fin de chaque heure ; la dernière échéance ouvre l'heure suivante et n'ajoute rien.
    // Le cumul observé s'arrête à la première heure manquante.
    function addTotals(list, end) {
        let total = 0;
        list.forEach(item => {
            if (!item) { total = null; return; }
            total = total !== null && Number.isFinite(item.Rain) ? total + (item.heure === end ? 0 : item.Rain) : null;
            item.RainTotal = total === null ? null : Math.round(total * 10) / 10;
        });
    }

    let marginShown = true;
    function chart(variable, rows, arpege, obs, margins) {
        const width = 420, height = 210, left = 46, right = 8, top = 24, bottom = 24, n = rows.length;
        const byHour = Object.fromEntries((arpege || []).map(row => [row.heure, row[variable.key]])); // ARPEGE part 1 ou 2 h après
        const series = [[ARP.color, "5 3", rows.map(row => byHour[row.heure])], [V1.color, "", rows.map(row => row[variable.key])],
            ["#ffffff", "", rows.map(row => obs[row.heure] ? obs[row.heure][variable.key] : null)]];
        const margin = marginShown && margins ? margins[variable.key] : null;
        const values = [...series.flatMap(([, , list]) => list), ...(margin ? [...margin.bas, ...margin.haut] : [])].filter(Number.isFinite);
        const { lo, hi, ticks } = scale(variable.zero ? 0 : Math.min(...values), Math.max(...values));
        const px = i => left + i / (n - 1) * (width - left - right), py = v => top + (1 - (v - lo) / (hi - lo)) * (height - top - bottom);
        const svg = svgEl("svg", { viewBox: `0 0 ${width} ${height}`, role: "img", "aria-label": `${variable.label} sur 3 jours` });
        ticks.forEach(([value, text]) => svg.append(svgEl("line", { x1: left, x2: width - right, y1: py(value), y2: py(value), stroke: "#3b4652", "stroke-width": 0.5 }),
            svgEl("text", { x: left - 6, y: py(value) + 4, "text-anchor": "end", "font-size": 12, fill: "#b7c0ca" }, text)));
        if (margin) {
            const edge = list => list.map((value, i) => `${px(i)},${py(value)}`);
            svg.append(svgEl("polygon", { points: [...edge(margin.haut), ...edge(margin.bas).reverse()].join(" "), fill: V1.color, opacity: 0.2 }));
        }
        // un trait à chaque minuit, le nom du jour au milieu de sa partie visible
        const days = [...new Set(rows.map(row => row.heure.slice(0, 10)))];
        days.forEach(day => {
            const first = rows.findIndex(row => row.heure.startsWith(day)), count = rows.filter(row => row.heure.startsWith(day)).length;
            if (first) svg.append(svgEl("line", { x1: px(first), x2: px(first), y1: top - 8, y2: height - bottom, stroke: "#77828e", "stroke-width": 0.8 }));
            if (count >= 9) svg.append(svgEl("text", { x: (px(first) + px(Math.min(first + count, n - 1))) / 2, y: 13, "text-anchor": "middle", "font-size": 13, fill: "#cbd5df" }, dayName(day)));
        });
        rows.forEach((row, i) => { if (row.heure.slice(11, 13) === "12") svg.append(svgEl("text", { x: px(i), y: height - 7, "text-anchor": "middle", "font-size": 12, fill: "#b7c0ca" }, "12 h")); });
        series.forEach(([color, dash, list]) => {
            const points = list.map((value, i) => Number.isFinite(value) ? [px(i), py(value)] : null).filter(Boolean);
            if (!points.length) return;
            const text = variable.step ? points.map(([x, y], i) => `${i ? `${x},${points[i - 1][1]} ` : ""}${x},${y}`).join(" ") : points.map(point => point.join(",")).join(" ");
            svg.append(svgEl("polyline", { points: text, fill: "none", stroke: color, "stroke-width": 2, "stroke-dasharray": dash, "stroke-linejoin": "round" }));
        });
        const card = el("article", undefined, "chart wide");
        card.append(el("h3", `${variable.label} (${variable.unit})`), svg);
        if (variable.total) {
            const seen = rows.map(row => obs[row.heure]).filter(item => item && Number.isFinite(item.RainTotal));
            const parts = [`V1.1 ${num(rows[n - 1].RainTotal, 1)} mm`, ...(arpege ? [`ARPEGE ${num(arpege[arpege.length - 1].RainTotal, 1)} mm`] : []),
                ...(seen.length ? [`observé ${num(seen[seen.length - 1].RainTotal, 1)} mm${seen.length < n ? ` en ${seen.length} h` : ""}`] : [])];
            card.append(el("p", `Total sur 3 jours : ${parts.join(" · ")}`, "note"));
        }
        return card;
    }

    // Tmin, Tmax, pluie et rafale par jour civil ; un jour partiel dit quelles heures il couvre
    function daysTable(rows, arpege, obs) {
        const end = rows[rows.length - 1].heure; // cette dernière échéance ouvre l'heure suivante : sa pluie n'est pas comptée
        const table = el("table", undefined, "days"), head = el("tr");
        ["", "", "Tmin (°C)", "Tmax (°C)", "Pluie (mm)", "Raf. (km/h)"].forEach(text => head.append(el("th", text)));
        table.append(head);
        [...new Set(rows.map(row => row.heure.slice(0, 10)))].forEach(day => {
            const mine = rows.filter(row => row.heure.startsWith(day));
            if (mine.length < 6) return;
            [[V1, mine, "v"], ...(arpege ? [[ARP, arpege.filter(row => row.heure.startsWith(day)), "a"]] : [])].forEach(([source, list, style], k) => {
                const line = el("tr");
                if (!k) {
                    const cell = el("td", dayName(day)), from = mine[0].heure.slice(11, 13), to = Number(mine[mine.length - 1].heure.slice(11, 13));
                    cell.rowSpan = arpege ? 2 : 1;
                    if (mine.length < 23) cell.append(el("br"), el("small", from === "00" ? `jusqu'à ${to} h` : `dès ${Number(from)} h`));
                    line.append(cell);
                }
                line.append(el("td", source === V1 ? "V1.1" : "ARPEGE", style));
                // ARPEGE peut finir quelques heures plus tôt : sans presque tout le jour, pas de bilan
                const enough = list.length >= mine.length - 5, of = key => list.map(row => row[key]);
                (enough ? [`${num(Math.min(...of("Temperature")), 1)}`, `${num(Math.max(...of("Temperature")), 1)}`,
                    `${num(list.reduce((sum, row) => sum + (row.heure === end ? 0 : row.Rain), 0), 1)}`, `${num(Math.max(...of("GustStrength")), 0)}`] : ["—", "—", "—", "—"]).forEach(text => line.append(el("td", text)));
                table.append(line);
            });
        });
        // Toute la période ; pour les observations, les heures déjà connues
        const seen = rows.map(row => obs[row.heure]).filter(item => item && Number.isFinite(item.RainTotal));
        const lines = [["V1.1", rows, "v"], ...(arpege ? [["ARPEGE", arpege, "a"]] : []), ...(seen.length ? [["Observé", seen, ""]] : [])];
        lines.forEach(([label, list, style], k) => {
            const line = el("tr", undefined, k ? "total" : "total first"), of = key => list.map(row => row[key]).filter(Number.isFinite);
            if (!k) {
                const cell = el("td", "3 jours");
                cell.rowSpan = lines.length;
                line.append(cell);
            }
            const source = el("td", label, style);
            if (list === seen && seen.length < rows.length) source.append(el("br"), el("small", `${seen.length} h`));
            line.append(source, ...[num(Math.min(...of("Temperature")), 1), num(Math.max(...of("Temperature")), 1),
                num(list[list.length - 1].RainTotal, 1), num(Math.max(...of("GustStrength")), 0)].map(text => el("td", text)));
            table.append(line);
        });
        return table;
    }

    let request = 0;
    async function show(path) {
        const mine = ++request;
        const [rows, arpege, marginFile] = await Promise.all([readCsv(`${LONG}/${path}`), readCsv(`${ARPEGE}/${path}`).catch(() => null),
            fetch(`${LONG}/marges/${path.replace(/\.csv$/, ".json")}`, { cache: "no-cache" }).then(r => r.ok ? r.json() : null).catch(() => null)]);
        if (!rows) throw new Error("Prévision introuvable.");
        const days = [...new Set(rows.map(row => row.heure.slice(0, 10)))];
        const today = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Paris" });
        const loaded = Object.assign({}, ...await Promise.all(days.filter(day => day <= today).map(observations)));
        if (mine !== request) return;
        const obs = Object.fromEntries(Object.entries(loaded).map(([heure, item]) => [heure, { ...item, heure }]));
        const end = rows[rows.length - 1].heure;
        [rows, arpege || [], rows.map(row => obs[row.heure])].forEach(list => addTotals(list, end));
        const text = value => `${value.slice(8, 10)}/${value.slice(5, 7)} à ${Number(value.slice(11, 13))} h`;
        byId("status").textContent = `Du ${text(rows[0].heure)} au ${text(rows[rows.length - 1].heure)}. `
            + (arpege ? `ARPEGE : passage du ${text(arpege[0].passage)} UTC, jusqu'au ${text(arpege[arpege.length - 1].heure)}.` : "ARPEGE n'est pas encore arrivé pour ce réseau (il l'est vers 6 h pour 0 h, vers 18 h pour 12 h).");
        byId("days").replaceChildren(daysTable(rows, arpege, obs));
        byId("days-note").textContent = "Calculé sur les heures prévues du jour. Un jour en partie couvert indique ses heures. « 3 jours » : cumul de pluie et extrêmes sur toute la prévision ; pour « Observé », sur les heures déjà passées.";
        byId("legend").replaceChildren(...[[V1.label, V1.color], ...(arpege ? [[ARP.label, ARP.color]] : []), ["Observations", "#fff"]].map(([label, color]) => {
            const item = el("span", label, "legend-item");
            item.style.setProperty("--c", color);
            return item;
        }));
        const margins = marginFile && Object.values(marginFile.variables).every(({ bas, haut }) => bas.length === rows.length && haut.length === rows.length) ? marginFile.variables : null;
        const draw = () => byId("charts").replaceChildren(...VARIABLES.map(variable => chart(variable, rows, arpege, obs, margins)));
        if (margins) {
            const button = el("button"), item = el("span", "Marge d'erreur de la V1.1 (8 cas sur 10)", "legend-item marge");
            item.style.setProperty("--c", V1.color);
            button.type = "button";
            button.setAttribute("aria-pressed", String(marginShown));
            button.append(item);
            button.addEventListener("click", () => { marginShown = !marginShown; button.setAttribute("aria-pressed", String(marginShown)); draw(); });
            byId("legend").append(button);
        }
        draw();
    }

    async function start() {
        const response = await fetch(`${LONG}/index.json`, { cache: "no-cache" });
        const files = response.ok ? (await response.json()).sort().reverse() : [];
        if (!files.length) throw new Error("La prévision à 3 jours sera disponible après la prochaine émission.");
        const select = byId("issue");
        select.append(...files.slice(0, 80).map(path => { const [day, hour] = path.slice(8, -4).split("_"); return new Option(`${dayName(day)}/${day.slice(5, 7)} à ${Number(hour)} h`, path); }));
        const update = () => show(select.value).catch(error => { byId("status").textContent = error.message; });
        select.addEventListener("change", update);
        // à l'ouverture : le réseau le plus récent où ARPEGE est arrivé, sinon le plus récent
        for (const path of files.slice(0, 2)) {
            const found = await fetch(`${ARPEGE}/${path}`, { method: "HEAD", cache: "no-cache" }).then(r => r.ok, () => false);
            if (found) { select.value = path; break; }
        }
        await update();
    }
    start().catch(error => { byId("status").textContent = error.message; });
})();
