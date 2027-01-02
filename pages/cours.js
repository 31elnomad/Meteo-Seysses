// Page Cours : un cours affiché à la fois, et des essais à manipuler avec les chiffres de data/cours.json (scripts/cours.py).
"use strict";

const PAST = "#9fb0c0", NEW = "#ffb454", BLUE = "#8ecbff", GRID = "#3b4652";
const number = (value, digits = 2) => value.toFixed(digits).replace(".", ",").replace("-", "−");
const bounds = values => [Math.min(...values), Math.max(...values)];

/** Lit « arbres.ridge » dans les données. */
const read = (data, path) => path.split(".").reduce((part, key) => part?.[key], data);

/** Courbes sur les mêmes abscisses, avec un trait vertical sur la position choisie. */
function curves({ labels, series, at, unit, title, band }) {
    const width = 360, height = 210, left = 38, right = 350, top = 22, bottom = 176;
    const [low, high] = bounds(series.flatMap(s => s.values)), pad = (high - low) * 0.08 || 1, from = Math.max(0, low - pad), to = high + pad;
    const x = i => left + (right - left) * i / (labels.length - 1), y = v => bottom - (bottom - top) * (v - from) / (to - from);
    const ticks = [0, 1, 2, 3].map(i => from + (to - from) * i / 3), every = Math.ceil(labels.length / 6);
    return `<svg viewBox="0 0 ${width} ${height}" role="img" aria-label="${title}"><g stroke="${GRID}">${ticks.map(t => `<line x1="${left}" x2="${right}" y1="${y(t)}" y2="${y(t)}"/>`).join("")}</g>
<g font-size="12" fill="#b7c0ca"><text x="4" y="13">${unit}</text>${ticks.map(t => `<text x="${left - 5}" y="${y(t) + 4}" text-anchor="end">${number(t, to - from < 1 ? 2 : 1)}</text>`).join("")}${labels.map((l, i) => i % every ? "" : `<text x="${x(i)}" y="${bottom + 16}" text-anchor="${i === labels.length - 1 ? "end" : "middle"}">${l}</text>`).join("")}<text x="${(left + right) / 2}" y="${height - 3}" text-anchor="middle">${title}</text></g>
<line x1="${x(at)}" x2="${x(at)}" y1="${top}" y2="${bottom}" stroke="#e6e6e6" stroke-dasharray="4 3"/>${band == null ? "" : `<line x1="${left}" x2="${right}" y1="${y(band)}" y2="${y(band)}" stroke="#81c784" stroke-dasharray="2 4" stroke-width="2"/>`}
${series.map(s => `<polyline points="${s.values.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(" ")}" fill="none" stroke="${s.color}" stroke-width="2.5"/><circle cx="${x(at)}" cy="${y(s.values[at])}" r="5" fill="${s.color}"/>`).join("")}</svg>`;
}

const legend = items => `<p class="legend">${items.map(([name, color]) => `<span style="--c:${color}">${name}</span>`).join("")}</p>`;
const BOTH = legend([["exemples appris", PAST], ["année 2026, jamais vue", NEW]]);

/** Erreurs d'une droite sur les points de l'exemple. */
function lineError(points, slope, constant) {
    return Math.sqrt(points.reduce((sum, [x, y]) => sum + (constant + slope * x - y) ** 2, 0) / points.length);
}

/** Part des pluies annoncées, part de fausses alertes et CSI, à partir des comptes. */
function rainScores([hits, missed, alarms]) {
    return { pod: hits / (hits + missed), far: hits + alarms ? alarms / (hits + alarms) : 0, csi: hits / (hits + missed + alarms) };
}

/** Chaque essai : ses boutons, ses curseurs, et le dessin pour une position donnée. */
const DEMOS = {
    cercle: () => ({
        sliders: [{ name: "Heure", max: 23, value: 23, show: v => `${v} h` }],
        draw: ([hour]) => {
            const at = h => [180 + 78 * Math.sin(2 * Math.PI * h / 24), 100 - 78 * Math.cos(2 * Math.PI * h / 24)], [x, y] = at(hour);
            return [`<svg viewBox="0 0 360 200" role="img" aria-label="Cadran de 24 heures"><circle cx="180" cy="100" r="78" fill="none" stroke="${GRID}" stroke-width="2"/><g font-size="12" fill="#b7c0ca" text-anchor="middle">${[...Array(24).keys()].map(h => { const [a, b] = at(h); return `<circle cx="${a}" cy="${b}" r="2.5" fill="#56606e"/>`; }).join("")}<text x="180" y="16">0 h</text><text x="276" y="104">6 h</text><text x="180" y="194">12 h</text><text x="82" y="104">18 h</text></g><line x1="180" y1="100" x2="${x}" y2="${y}" stroke="${BLUE}" stroke-width="2"/><circle cx="${x}" cy="${y}" r="7" fill="${BLUE}"/></svg>`,
                `${hour} h devient (${number(Math.sin(2 * Math.PI * hour / 24))} ; ${number(Math.cos(2 * Math.PI * hour / 24))}). À 0 h : (0,00 ; 1,00). Écart entre les deux points : ${number(2 * Math.abs(Math.sin(Math.PI * hour / 24)))}.`];
        },
    }),
    droite: data => {
        const { points, pente, constante } = data.droite, best = lineError(points, pente, constante);
        return {
            sliders: [{ name: "Pente", max: 200, value: 40, show: v => number(v / 100) }, { name: "Constante", max: 200, value: 100, show: v => `${number(v / 10, 1)} °C` }],
            draw: ([a, b]) => {
                const slope = a / 100, constant = b / 10, x = v => 36 + 310 * (v + 5) / 32, y = v => 176 - 154 * (v + 2) / 42, error = lineError(points, slope, constant);
                const clip = `<clipPath id="cadre"><rect x="36" y="22" width="310" height="154"/></clipPath>`;
                return [`<svg viewBox="0 0 360 210" role="img" aria-label="Température à 6 h et à midi, avec la droite choisie">${clip}<g stroke="${GRID}">${[0, 10, 20, 30, 40].map(t => `<line x1="36" x2="346" y1="${y(t)}" y2="${y(t)}"/>`).join("")}</g><g font-size="12" fill="#b7c0ca"><text x="4" y="13">°C à midi</text>${[0, 10, 20, 30, 40].map(t => `<text x="30" y="${y(t) + 4}" text-anchor="end">${t}</text>`).join("")}${[0, 10, 20].map(t => `<text x="${x(t)}" y="192" text-anchor="middle">${t}</text>`).join("")}<text x="190" y="207" text-anchor="middle">°C à 6 h</text></g><g clip-path="url(#cadre)"><g stroke="#56606e">${points.map(([u, v]) => `<line x1="${x(u)}" x2="${x(u)}" y1="${y(v)}" y2="${y(constant + slope * u)}"/>`).join("")}</g><g fill="${BLUE}">${points.map(([u, v]) => `<circle cx="${x(u)}" cy="${y(v)}" r="3"/>`).join("")}</g><line x1="${x(-5)}" y1="${y(constant - 5 * slope)}" x2="${x(27)}" y2="${y(constant + 27 * slope)}" stroke="${NEW}" stroke-width="2.5"/></g></svg>`,
                    error < best + 0.05 ? `Erreur : ${number(error)} °C. C'est la meilleure droite possible, à très peu près.` : `Erreur (RMSE) : ${number(error)} °C. La meilleure droite fait ${number(best)}.`];
            },
        };
    },
    ridge: data => ({
        buttons: [["peu", `${data.ridge.exemples[0]} exemples`], ["tout", `${data.ridge.exemples[1].toLocaleString("fr-FR")} exemples`]],
        sliders: [{ name: "Pénalité λ", max: data.ridge.lambda.length - 1, value: 4, show: v => data.ridge.lambda[v].toLocaleString("fr-FR") }],
        legend: BOTH,
        draw: ([at], which) => {
            const set = data.ridge[which];
            return [curves({ labels: data.ridge.lambda.map(v => v >= 1000 ? `${v / 1000}k` : String(v).replace(".", ",")), at, unit: "erreur, °C", title: "pénalité λ", series: [{ values: set.passe, color: PAST }, { values: set.nouveau, color: NEW }] }),
                `Exemples appris : ${number(set.passe[at])} °C. Année 2026 : ${number(set.nouveau[at])} °C. Plus grand poids : ${number(set.poids[at], 1)}.`];
        },
    }),
    pluie: data => ({
        sliders: [{ name: "Annoncer la pluie à partir de", max: data.pluie.seuils.length - 1, value: 9, show: v => `${data.pluie.seuils[v]} %` }],
        draw: ([at]) => {
            const counts = data.pluie.comptes[at], [hits, missed, alarms] = counts, total = hits + missed, wide = Math.max(...data.pluie.comptes.map(c => c[2])), { pod, far, csi } = rainScores(counts);
            const bar = (y, value, max, color, name) => `<text x="0" y="${y - 5}" font-size="13" fill="#cbd5df">${name} : ${value}</text><rect x="0" y="${y}" width="360" height="14" fill="#2b323b"/><rect x="0" y="${y}" width="${360 * value / max}" height="14" fill="${color}"/>`;
            return [`<svg viewBox="0 0 360 130" role="img" aria-label="Heures de pluie prévues, ratées et fausses alertes">${bar(20, hits, total, BLUE, "Pluies bien annoncées")}${bar(64, missed, total, "#c792ff", "Pluies ratées")}${bar(108, alarms, wide, NEW, "Fausses alertes")}</svg>`,
                `Tu annonces ${Math.round(100 * pod)} % des heures de pluie, et ${Math.round(100 * far)} % de tes annonces sont fausses. Score CSI : ${number(csi)}.`];
        },
    }),
    arbres: data => ({
        buttons: [["prudent", "Petits pas (0,05)"], ["presse", "Grands pas (0,5)"]],
        sliders: [{ name: "Nombre d'arbres", max: data.arbres.nombre.length - 1, value: 4, show: v => data.arbres.nombre[v] }],
        legend: BOTH,
        draw: ([at], which) => [curves({ labels: data.arbres.nombre, at, unit: "erreur, °C", title: "nombre d'arbres", series: [{ values: data.arbres[which].passe, color: PAST }, { values: data.arbres[which].nouveau, color: NEW }] }),
            `Exemples appris : ${number(data.arbres[which].passe[at])} °C. Année 2026 : ${number(data.arbres[which].nouveau[at])} °C. La régression fait ${number(data.arbres.ridge)}.`],
    }),
    reseau: data => {
        const start = 1, past = data.reseau.passe.slice(start), fresh = data.reseau.nouveau.slice(start);
        return {
            sliders: [{ name: "Époque", max: past.length - 1, value: 0, show: v => v + start }],
            legend: BOTH,
            draw: ([at]) => [curves({ labels: past.map((_, i) => i + start), at, unit: "erreur, °C", title: "époque", series: [{ values: past, color: PAST }, { values: fresh, color: NEW }] }),
                `Exemples appris : ${number(past[at])} °C. Année 2026 : ${number(fresh[at])} °C. Avant d'apprendre, avec des poids au hasard : ${number(data.reseau.nouveau[0])} °C.`],
        };
    },
    melange: data => ({
        sliders: [{ name: "Part de la V1.3.1", max: 10, value: 0, show: v => `${data.melange.part[v]} %` }],
        draw: ([at]) => [curves({ labels: data.melange.part, at, unit: "erreur, °C", title: "part de la V1.3.1, en %", series: [{ values: data.melange.rmse, color: NEW }] }),
            `Erreur : ${number(data.melange.rmse[at])} °C. V1.2.2 seule : ${number(data.melange.rmse[0])}. V1.3.1 seule : ${number(data.melange.rmse[10])}. Température, juillet à décembre 2026, de 0 à 24 h.`],
    }),
    largeur: data => {
        const { facteur, dans, crps } = data.largeur;
        return {
            sliders: [{ name: "Largeur", max: facteur.length - 1, value: 1, show: v => `× ${number(facteur[v], 1)}` }],
            legend: legend([["CRPS", NEW]]),
            draw: ([at]) => [curves({ labels: facteur.map(f => number(f, 1)), at, unit: "CRPS, °C", title: "largeur des scénarios", series: [{ values: crps, color: NEW }] }),
                `La fourchette contient ${dans[at]} % des observations (idéal : 80 %). CRPS : ${number(crps[at])} °C. ${dans[at] < 77 ? "Trop sûr de lui." : dans[at] > 84 ? "Trop large." : "Bonne largeur."}`],
        };
    },
    hasard: data => ({
        buttons: [["Temperature", "Température"], ["Humidity", "Humidité"]],
        sliders: [],
        draw: (_, which) => {
            const { gain, bornes, tirages, debut } = data.hasard[which], top = Math.max(...tirages), step = 350 / tirages.length, x = v => 5 + step * (v - debut);
            return [`<svg viewBox="0 0 360 180" role="img" aria-label="Gains obtenus dans 1 000 tirages">${tirages.map((n, i) => `<rect x="${5 + step * i + 1}" y="${150 - 120 * n / top}" width="${step - 2}" height="${120 * n / top}" fill="${debut + i >= bornes[0] - 1 && debut + i <= bornes[1] ? NEW : "#7d6a4c"}"/>`).join("")}<line x1="${x(0)}" x2="${x(0)}" y1="20" y2="150" stroke="#e6e6e6" stroke-dasharray="4 3"/><line x1="5" x2="355" y1="150" y2="150" stroke="${GRID}"/><g font-size="12" fill="#b7c0ca" text-anchor="middle"><text x="${x(0)}" y="14">aucun gain</text>${[-5, 0, 5, 10, 15].map(v => `<text x="${x(v)}" y="165">${String(v).replace("-", "−")}</text>`).join("")}<text x="180" y="179">gain, en %</text></g></svg>`,
                `Gain mesuré : ${number(gain, 1)} %. Dans 95 % des tirages, il est entre ${number(bornes[0], 1)} et ${number(bornes[1], 1)} %.`];
        },
    }),
};

/** Construit les boutons et les curseurs d'un essai, puis le redessine à chaque geste. */
function mount(box, demo) {
    let which = demo.buttons?.[0][0];
    box.innerHTML = `${demo.buttons ? `<div role="group">${demo.buttons.map(([key, name]) => `<button type="button" data-key="${key}" aria-pressed="${key === which}">${name}</button>`).join("")}</div>` : ""}${demo.legend || ""}<div class="dessin"></div>${demo.sliders.map(s => `<label>${s.name} : <strong></strong><input type="range" min="0" max="${s.max}" value="${s.value}"></label>`).join("")}<output></output>`;
    const inputs = [...box.querySelectorAll("input")], buttons = [...box.querySelectorAll("button")];
    const update = () => {
        const values = inputs.map(input => +input.value);
        const [picture, text] = demo.draw(values, which);
        box.querySelector(".dessin").innerHTML = picture;
        box.querySelector("output").textContent = text;
        inputs.forEach((input, i) => {
            const shown = String(demo.sliders[i].show(values[i]));
            input.previousElementSibling.textContent = shown;
            input.setAttribute("aria-valuetext", shown);
        });
    };
    inputs.forEach(input => { input.oninput = update; });
    buttons.forEach(button => { button.onclick = () => { which = button.dataset.key; buttons.forEach(b => b.setAttribute("aria-pressed", b === button)); update(); }; });
    update();
}

/** Chiffres écrits dans le texte. */
function fill(data) {
    data.arbres.meilleur = Math.min(...data.arbres.prudent.nouveau);
    document.querySelectorAll("[data-value]").forEach(place => {
        const value = read(data, place.dataset.value), path = place.dataset.value;
        place.textContent = Number.isInteger(value) ? value.toLocaleString("fr-FR") : number(value, path.includes("brier") ? 3 : 2) + (place.tagName === "TD" || path.startsWith("arbres") ? " °C" : "");
    });
    document.querySelector("[data-table='fiabilite']").innerHTML = `<table><tr><th>Annoncé</th><th>Il a plu</th><th>Heures</th></tr>${data.pluie.fiabilite.map(([said, seen, hours]) => `<tr><td>${said} %</td><td>${seen} %</td><td>${hours.toLocaleString("fr-FR")}</td></tr>`).join("")}</table>`;
}

/** Affiche le sommaire ou le cours demandé dans l'adresse. */
function show(articles, done, scroll = true) {
    const at = articles.findIndex(a => a.id === location.hash.slice(1));
    document.getElementById("sommaire").hidden = at >= 0;
    articles.forEach((article, i) => { article.hidden = i !== at; });
    document.title = at >= 0 ? `${articles[at].dataset.title} | Cours | Météo Seysses` : "Cours | Météo Seysses";
    document.querySelectorAll(".menu a").forEach(a => a.classList.toggle("lu", done.has(a.hash.slice(1))));
    if (scroll) scrollTo(0, 0);
}

function start() {
    const articles = [...document.querySelectorAll("article")];
    let done = new Set();
    try { done = new Set(JSON.parse(localStorage.getItem("cours-lus")) || []); } catch { /* mémoire du navigateur indisponible */ }
    articles.forEach((article, i) => {
        const before = articles[i - 1], after = articles[i + 1];
        article.insertAdjacentHTML("beforeend", `<p class="suite">${before ? `<a href="#${before.id}" aria-label="Cours précédent : ${before.dataset.title}">Précédent</a>` : ""}<a href="#sommaire">Tous les cours</a>${after ? `<a href="#${after.id}" class="apres" aria-label="Cours suivant : ${after.dataset.title}">Suivant</a>` : ""}</p>`);
        new IntersectionObserver(entries => { // arrivé en bas : le cours est lu
            if (!entries.some(e => e.isIntersecting) || done.has(article.id)) return;
            done.add(article.id);
            try { localStorage.setItem("cours-lus", JSON.stringify([...done])); } catch { /* idem */ }
        }).observe(article.lastElementChild);
    });
    document.querySelectorAll("pre.python").forEach(pre => {
        const button = Object.assign(document.createElement("button"), { type: "button", className: "copier", textContent: "Copier" });
        button.onclick = async () => { try { await navigator.clipboard.writeText(pre.querySelector("code").textContent); button.textContent = "Copié"; } catch { button.textContent = "Impossible"; } };
        pre.append(button);
    });
    show(articles, done, false);
    addEventListener("hashchange", () => show(articles, done));
    fetch("../data/cours.json", { cache: "no-cache" }).then(r => r.json()).then(data => {
        fill(data);
        document.querySelectorAll("[data-demo]").forEach(box => mount(box, DEMOS[box.dataset.demo](data)));
    }).catch(() => document.querySelectorAll("[data-demo]").forEach(box => { box.textContent = "Cet essai n'a pas pu être chargé. Recharge la page."; }));
}

if (typeof module !== "undefined") module.exports = { DEMOS, lineError, rainScores, read };
else start();
