// Version en oper (la prévision principale du site) et versions en double, lues dans data/oper.json.
// Une ligne sous le titre de la page, et « · oper » après chaque nom de version marqué data-version.
// Le jour d'une bascule, seul data/oper.json change ici.
(() => {
    const url = new URL("../data/oper.json", document.currentScript.src), scores = new URL("comparaison.html", document.currentScript.src).href;
    fetch(url, { cache: "no-cache" }).then(answer => answer.ok ? answer.json() : null).then(data => {
        const title = document.querySelector("main h1");
        if (!data || !title) return;
        const line = document.createElement("p"), name = document.createElement("strong"), style = document.createElement("style"), link = document.createElement("a");
        line.style.cssText = "display:table;margin:6px auto 10px;padding:5px 14px;border:1px solid #4fc38a;border-radius:16px;background:#1f3d33;color:#d5f5e4;font-size:13px;line-height:1.5;text-align:center";
        name.textContent = `En oper : ${data.oper}`;
        line.append(name, ` depuis le ${data.depuis.split("-").reverse().join("/")}`);
        if (data.double.length) {
            link.href = scores;
            link.textContent = `En double : ${data.double.join(", ").replace(/, ([^,]*)$/, " et $1")}`;
            link.style.color = "inherit";
            line.append(document.createElement("br"), link);
        }
        title.after(line);
        style.textContent = `[data-version="${CSS.escape(data.oper)}"]::after { content: " · oper"; }`;
        document.head.append(style);
    }).catch(() => {}); // sans ce fichier, la page marche quand même
})();
