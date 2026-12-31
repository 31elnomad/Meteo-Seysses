// Heures de Paris, quel que soit le réglage de l'appareil. Toutes les pages passent par ces fonctions.
// Un « instant » est un nombre de millisecondes (comme Date.now()) ; il est le même partout dans le monde.
const PARIS = (() => {
    const HOUR = 3600000, offsets = new Map(), two = value => String(value).padStart(2, "0");
    const format = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Paris", hour: "numeric", day: "numeric", hourCycle: "h23" });
    // Décalage de Paris sur l'heure UTC à un instant : 1 h en hiver, 2 h en été ; gardé en mémoire heure par heure
    const offset = t => {
        const key = Math.floor(t / HOUR);
        if (!offsets.has(key)) {
            const hour = Number(format.formatToParts(key * HOUR).find(part => part.type === "hour").value);
            offsets.set(key, (hour - new Date(key * HOUR).getUTCHours() + 24) % 24 * HOUR);
        }
        return offsets.get(key);
    };
    // Instant -> année, mois (1 à 12), jour, heure et minute à Paris
    const parts = t => {
        const d = new Date(Number(t) + offset(Number(t)));
        return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, date: d.getUTCDate(), hour: d.getUTCHours(), minute: d.getUTCMinutes() };
    };
    // Date à Paris « AAAA-MM-JJ HH:MM » -> instant ; l'heure qui revient deux fois fin octobre est comptée la première fois
    const time = text => {
        const utc = Date.parse(`${text.slice(0, 10)}T${text.slice(11, 19) || "00:00"}Z`);
        return offset(utc - 2 * HOUR) === 2 * HOUR ? utc - 2 * HOUR : utc - HOUR;
    };
    return {
        parts, time,
        // Instant -> heure à Paris, de 0 à 23
        hour: t => parts(t).hour,
        // Instant -> minutes sur deux chiffres
        minute: t => two(parts(t).minute),
        // Instant -> date à Paris « AAAA-MM-JJ »
        day: t => { const p = parts(t); return `${p.year}-${two(p.month)}-${two(p.date)}`; }
    };
})();
