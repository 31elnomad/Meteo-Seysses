// Agrandir un graphique : un bouton ⤢ dans son coin, puis le graphique en plein écran, à faire glisser et à zoomer.
// La page Observations a déjà son propre agrandissement (toucher la carte) : ses cartes sont ignorées.
(() => {
    const CARD = ".chart, figure, article", MIN_WIDTH = 150; // en dessous, c'est un pictogramme ou une flèche
    const style = document.createElement("style");
    style.textContent = `
      .zoomable { position: relative; }
      .zoomable > h3, .zoomable > h2 { padding-left: 34px; padding-right: 34px; }
      .zoom-open { position: absolute; top: 4px; right: 4px; width: 32px; height: 32px; padding: 7px; background: #2f3842; border: 1px solid #56606e; border-radius: 6px; color: #8ecbff; cursor: pointer; }
      .zoom-open svg, .chart .zoom-open svg, figure .zoom-open svg { display: block; width: 100%; height: 100%; background: none; border: 0; }
      .zoom-pad { padding-top: 40px !important; }
      .zoom-body .zoom-pad { padding-top: 8px !important; }
      .strip .zoom-open { top: 2px; right: 2px; width: 26px; height: 26px; padding: 5px; }
      .strip .zoomable > h3 { padding-left: 24px; padding-right: 24px; }
      .zoom { width: 100vw; height: 100dvh; max-width: none; max-height: none; margin: 0; padding: 0; border: 0; background: #1b1f24; color: #e6e6e6; text-align: center; }
      .zoom[open] { display: flex; flex-direction: column; }
      .zoom::backdrop { background: #1b1f24; }
      .zoom-bar { display: flex; gap: 8px; justify-content: flex-end; padding: 8px; background: #252b33; border-bottom: 1px solid #3b4652; }
      .zoom-bar button { min-width: 44px; min-height: 40px; padding: 6px 12px; background: #2f3842; border: 1px solid #56606e; border-radius: 6px; color: #e6e6e6; font: inherit; font-size: 16px; cursor: pointer; }
      .zoom-body { flex: 1; overflow: auto; padding: 8px; }
      .zoom-body .zoom-open { display: none; }
      .zoom-body > * { width: var(--w); max-width: none !important; margin: 0 auto !important; }
      .zoom-body svg:not(.zoom-open svg) { width: 100% !important; max-width: none !important; height: auto !important; touch-action: auto !important; }
      .zoom-body .matrix { zoom: var(--k); }
      .zoom-body :is(h2, h3, p, .legend, figcaption) { position: sticky; left: 0; max-width: calc(100vw - 40px); }
      .zoom-body > .panel :is(h3, .legend), .zoom-body h3 { font-size: 17px; }`;
    document.head.append(style);

    const dialog = document.createElement("dialog"), bar = document.createElement("div"), body = document.createElement("div"), place = document.createComment("graphique agrandi");
    dialog.className = "zoom"; bar.className = "zoom-bar"; body.className = "zoom-body";
    dialog.setAttribute("aria-label", "Graphique agrandi");
    let width = 0, base = 0;
    // Change la largeur en gardant le même point au centre
    const resize = value => {
        const next = Math.min(base * 6, Math.max(base * 0.5, value)), middle = width ? (body.scrollLeft + body.clientWidth / 2) / width : 0;
        width = next;
        body.style.setProperty("--w", `${width}px`);
        body.style.setProperty("--k", width / base);
        body.scrollLeft = middle * width - body.clientWidth / 2;
    };
    const button = (text, label, action) => {
        const node = document.createElement("button");
        node.type = "button"; node.textContent = text;
        if (label) node.setAttribute("aria-label", label);
        node.addEventListener("click", action);
        bar.append(node);
    };
    button("−", "Réduire", () => resize(width / 1.3));
    button("+", "Agrandir", () => resize(width * 1.3));
    button("Fermer", "", () => dialog.close());
    dialog.append(bar, body);
    document.body.append(dialog);

    // Le vrai graphique est déplacé, puis remis à sa place : ses boutons et ses info-bulles marchent toujours
    function open(card) {
        const node = card.closest(".panel") || card, svg = card.querySelector("svg:not(.zoom-open svg)"), box = svg && svg.viewBox.baseVal;
        node.before(place);
        body.replaceChildren(node);
        dialog.showModal();
        document.documentElement.style.overflow = "hidden";
        base = body.clientWidth - 16;
        const tall = box && box.height ? (body.clientHeight - 110) * box.width / box.height : base; // largeur qui remplit la hauteur
        width = 0;
        resize(base < 700 ? Math.min(base * 2.4, Math.max(base, tall)) : box ? Math.min(base, Math.max(tall, 600)) : base);
        body.scrollTo(0, 0);
    }
    dialog.addEventListener("close", () => {
        document.documentElement.style.overflow = "";
        const node = body.firstElementChild;
        if (place.isConnected && node) place.replaceWith(node); // sinon, la page a été redessinée entre-temps
        body.replaceChildren();
    });

    // Ajoute le bouton aux graphiques qui n'en ont pas encore
    function scan() {
        document.querySelectorAll("svg[viewBox], canvas").forEach(drawing => {
            if (drawing.tagName !== "CANVAS" && drawing.viewBox.baseVal.width < MIN_WIDTH || drawing.closest(".chart-clickable, .chart-modal, .zoom")) return;
            const card = drawing.closest(CARD) || (drawing.closest(".matrix") || drawing).parentElement;
            if (!card || card.querySelector(":scope > .zoom-open")) return;
            const control = document.createElement("button");
            control.type = "button"; control.className = "zoom-open"; control.title = "Agrandir";
            control.setAttribute("aria-label", "Agrandir le graphique");
            control.innerHTML = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M10 1h5v5M15 1L9.5 6.5M6 15H1v-5M1 15l5.500-5.500"/></svg>';
            control.addEventListener("click", event => { event.stopPropagation(); open(card); });
            card.classList.add("zoomable");
            if (card.firstElementChild === drawing) card.classList.add("zoom-pad"); // pas de titre : place pour le bouton
            card.append(control);
        });
    }
    let waiting = false;
    new MutationObserver(() => { if (!waiting) { waiting = true; requestAnimationFrame(() => { waiting = false; scan(); }); } }).observe(document.body, { childList: true, subtree: true });
    scan();
})();
