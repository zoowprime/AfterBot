// =========================================
// IMMOBILIER — les vendredis, à l'heure de Paris
// -----------------------------------------
// Une semaine de loyer va d'un vendredi au suivant, à la même heure affichée,
// même quand la France change d'heure entre les deux.
// =========================================

const ZONE = "Europe/Paris";
const FRIDAY = 5;
const FORMAT = new Intl.DateTimeFormat("en-US", {
    timeZone: ZONE, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric"
});

// Heure affichée à Paris, rangée dans une date UTC
function parisClock(ms) {
    const p = Object.fromEntries(FORMAT.formatToParts(new Date(ms)).map((x) => [x.type, Number(x.value)]));
    return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
}

// Premier vendredi à « hour » heures strictement après « from »
function nextFriday(from, hour) {
    const start = new Date(parisClock(from));
    for (let i = 0; i <= 7; i++) {
        const wall = Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), start.getUTCDate() + i, hour);
        if (new Date(wall).getUTCDay() !== FRIDAY) continue;
        const at = wall - (parisClock(wall) - wall);
        if (at > from) return at;
    }
    throw new Error("Vendredi introuvable");
}

const dateText = (ms) => new Date(ms).toLocaleString("fr-FR", { timeZone: ZONE, weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" });

module.exports = { nextFriday, dateText };
