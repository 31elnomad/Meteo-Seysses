// Page Méthode : ouvre la partie visée par un lien, et cherche un mot dans toutes les parties.
"use strict";

const plain = text => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/** Passages qui contiennent tous les mots cherchés, titres d'abord : { titre, place, extrait }. */
function search(blocks, words, most = 12) {
    const wanted = plain(words).split(/\s+/).filter(Boolean);
    if (!wanted.length || wanted.join("").length < 2) return [];
    const found = new Map();
    blocks.forEach(({ title, target, text }) => {
        const whole = plain(`${title} ${text}`);
        if (!wanted.every(word => whole.includes(word))) return;
        const at = Math.max(0, plain(text).indexOf(wanted[0]) - 40), known = found.get(target);
        const score = wanted.every(word => plain(title).includes(word)) ? 0 : 1;
        if (!known || score < known.score) found.set(target, { title, target, score, extract: (at ? "…" : "") + text.slice(at, at + 110).trim() + (at + 110 < text.length ? "…" : "") });
    });
    return [...found.values()].sort((a, b) => a.score - b.score).slice(0, most);
}

function openTarget() {
    const part = document.getElementById(location.hash.slice(1));
    for (let box = part; box; box = box.parentElement) if (box.tagName === "DETAILS") box.open = true;
    part?.scrollIntoView();
}

/** Chaque paragraphe, avec le titre qui le précède et l'endroit où mène un clic. */
function blocksOf(main) {
    const blocks = [];
    let title = "", target = "";
    main.querySelectorAll(".partie h2[id], .partie h3, .partie details[id] > summary, .partie p, .partie li, .partie tr").forEach(node => {
        if (node.tagName === "H2") { title = node.textContent; target = node.id; } else if (node.tagName === "SUMMARY") { title = node.textContent; target = node.parentElement.id; } else if (node.tagName === "H3" && node.id) { title = node.textContent; target = node.id; } else {
            const own = node.closest("details[id]");
            if (!own && document.getElementById(target)?.tagName === "DETAILS") { // sorti d'une explication repliée : retour au titre de la partie
                const before = [...node.closest(".partie").querySelectorAll("h2[id]")].filter(h => h.compareDocumentPosition(node) & 4).pop();
                if (before) { title = before.textContent; target = before.id; }
            }
            blocks.push({ title, target, text: node.textContent.replace(/\s+/g, " ").trim() });
        }
    });
    return blocks;
}

if (typeof module !== "undefined") module.exports = { search };
else {
    addEventListener("hashchange", openTarget);
    openTarget();
    const field = document.getElementById("chercher"), list = document.getElementById("trouves");
    let blocks;
    field.oninput = () => {
        blocks ||= blocksOf(document.querySelector("main"));
        const found = search(blocks, field.value);
        list.replaceChildren(...found.map(({ title, target, extract }) => {
            const a = document.createElement("a"), small = document.createElement("small");
            a.href = `#${target}`;
            a.onclick = () => { if (location.hash === a.hash) openTarget(); };
            small.textContent = extract;
            a.append(title, small);
            return a;
        }));
        if (!found.length && field.value.trim().length > 1) list.textContent = "Rien trouvé.";
    };
}
