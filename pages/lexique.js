// Lien automatique vers l'explication d'un mot technique (pages/methode.html, « Les méthodes expliquées »).
// Un mot est lié à sa première mention dans chaque paragraphe, ligne de liste ou case de tableau.
(() => {
    const TERMS = [ // du plus précis au plus général : le premier qui convient gagne
        ["régressions? ridge|ridge", "m-ridge"], ["régressions? logistiques?|logistiques?", "m-logistique"], ["régressions? linéaires?|régressions?", "m-regression"],
        ["(?:l')?arbres?(?: boostés?| de décision)?", "m-arbre"], ["réseaux? de neurones", "m-reseau"], ["moyenne de trois méthodes", "m-moyenne"],
        ["corrélations?|corrélées", "m-correlation"], ["écarts?-types?", "m-ecart-type"], ["quantiles?|médianes?", "m-quantile"], ["Schaake shuffle", "m-schaake"],
        ["RMSE|MAE|biais", "m-erreurs"], ["persistance", "m-persistance"], ["Brier", "m-brier"], ["CRPS", "m-crps"], ["fourchette à 95 %|95 % de confiance", "m-bootstrap"]];
    const WORDS = new RegExp(`(?<![\\p{L}\\d-])(?:${TERMS.map(([words]) => `(${words})`).join("|")})(?![\\p{L}\\d-])`, "giu");
    const BLOCK = "p, li, td, th, figcaption", SKIP = "a, button, summary, label, select, code, pre, svg, script, style, h1, h2, h3, .toc, .legend, .reader, [data-sans-lien]";
    const here = /\/methode\.html$/.test(location.pathname) ? "" : document.querySelector('nav a[href*="methode.html"]')?.getAttribute("href") || "./methode.html";
    const style = document.createElement("style");
    style.textContent = ".lexique { color: inherit; text-decoration: underline dotted #8ecbff; text-underline-offset: 3px; }";
    document.head.append(style);

    function link(block) {
        if (block.closest(SKIP)) return;
        const own = block.closest("details")?.id, done = new Set([...block.querySelectorAll("a[href*='#']")].map(a => a.hash.slice(1)));
        if (own) done.add(own); // pas de lien vers l'explication où l'on est déjà
        if (own === "ridge") done.add("m-ridge");
        const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT), texts = [];
        while (walker.nextNode()) if (!walker.currentNode.parentElement.closest(SKIP) && walker.currentNode.parentElement.closest(BLOCK) === block) texts.push(walker.currentNode);
        texts.forEach(text => {
            const parts = [];
            let last = 0;
            for (const match of text.data.matchAll(WORDS)) {
                const target = TERMS[match.slice(1).findIndex(Boolean)][1];
                if (done.has(target)) continue;
                done.add(target);
                const a = document.createElement("a");
                a.className = "lexique";
                a.href = `${here}#${target}`;
                a.textContent = match[0];
                parts.push(text.data.slice(last, match.index), a);
                last = match.index + match[0].length;
            }
            if (parts.length) text.replaceWith(...parts, text.data.slice(last));
        });
    }
    const main = document.querySelector("main");
    if (!main) return;
    const all = root => { if (root.matches?.(BLOCK)) link(root); root.querySelectorAll?.(BLOCK).forEach(link); };
    all(main);
    // contenus ajoutés ensuite par les autres scripts : tableaux de scores, notes
    const fresh = new Set();
    new MutationObserver(changes => {
        if (!fresh.size) requestAnimationFrame(() => { const list = [...fresh]; fresh.clear(); list.filter(node => node.isConnected).forEach(all); });
        changes.forEach(({ addedNodes, target }) => addedNodes.forEach(node => { if (!node.classList?.contains("lexique")) fresh.add(node.nodeType === 1 ? node : target.closest?.(BLOCK) || target); }));
    }).observe(main, { childList: true, subtree: true });
})();
