// =========================================
// SESSIONS — dates et heures tapées dans /session
// -----------------------------------------
// Tout est lu à l'heure de Paris, été comme hiver.
// Date  : 24/12, 24/12/2026, 24 décembre, demain, samedi…
// Heure : 21h, 21h30, 21:30
// =========================================

const ZONE = "Europe/Paris";
const DAY_MS = 24 * 60 * 60 * 1000;
const MONTHS = ["janvier", "fevrier", "mars", "avril", "mai", "juin", "juillet", "aout", "septembre", "octobre", "novembre", "decembre"];
const WEEKDAYS = ["dimanche", "lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi"];

const plain = (text) => String(text || "").normalize("NFD").replace(/\p{M}/gu, "").replace(/’/g, "'").toLowerCase().trim();
const pad = (n) => String(n).padStart(2, "0");

const clock = new Intl.DateTimeFormat("en-GB", {
    timeZone: ZONE, hourCycle: "h23",
    year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric"
});

function inParis(ms) {
    const p = Object.fromEntries(clock.formatToParts(ms).map((x) => [x.type, Number(x.value)]));
    return { year: p.year, month: p.month, day: p.day, hour: p.hour, minute: p.minute, second: p.second };
}

// Heure de Paris → instant réel. Deux passages : le décalage peut changer cette nuit-là.
function fromParis({ year, month, day }, { hour, minute }) {
    const wanted = Date.UTC(year, month - 1, day, hour, minute);
    let ms = wanted;
    for (let i = 0; i < 2; i += 1) {
        const p = inParis(ms);
        ms += wanted - Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute);
    }
    return ms;
}

function addDays({ year, month, day }, n) {
    const d = new Date(Date.UTC(year, month - 1, day) + n * DAY_MS);
    return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate() };
}

const weekdayOf = ({ year, month, day }) => new Date(Date.UTC(year, month - 1, day)).getUTCDay();
const exists = (d) => {
    const real = addDays(d, 0);
    return real.month === d.month && real.day === d.day;
};
const order = (d) => d.year * 10000 + d.month * 100 + d.day;

// { year, month, day } ou null si la date n'est pas comprise
function parseDate(input, now = Date.now()) {
    const text = plain(input);
    const today = inParis(now);
    if (["aujourd'hui", "aujourdhui", "ce soir"].includes(text)) return addDays(today, 0);
    if (text === "demain") return addDays(today, 1);
    if (text === "apres-demain" || text === "apres demain") return addDays(today, 2);
    // « samedi » : le prochain, aujourd'hui compris
    if (WEEKDAYS.includes(text)) return addDays(today, (WEEKDAYS.indexOf(text) - weekdayOf(today) + 7) % 7);

    const digits = /^(\d{1,2})[/.-](\d{1,2})(?:[/.-](\d{4}|\d{2}))?$/.exec(text);
    const words = /^(?:[a-z]+ )?(\d{1,2})(?:er)? ([a-z]+)(?: (\d{4}))?$/.exec(text);
    if (!digits && !words) return null;
    const [, day, monthText, yearText] = digits || words;
    const month = digits ? Number(monthText) : MONTHS.indexOf(monthText) + 1;
    if (month < 1 || month > 12) return null;

    const date = { year: today.year, month, day: Number(day) };
    if (yearText) date.year = Number(yearText) + (yearText.length === 2 ? 2000 : 0);
    // Sans année, une date déjà passée est celle de l'an prochain
    else if (order(date) < order(today)) date.year += 1;
    return exists(date) ? date : null;
}

// { hour, minute } ou null si l'heure n'est pas comprise
function parseTime(input) {
    const found = /^(\d{1,2})(?:\s*(?:h|:)\s*(\d{2})?)?$/.exec(plain(input));
    if (!found) return null;
    const time = { hour: Number(found[1]), minute: Number(found[2] || 0) };
    return time.hour < 24 && time.minute < 60 ? time : null;
}

const capital = (text) => text.charAt(0).toUpperCase() + text.slice(1);
const dayLabel = (ms) => capital(new Date(ms).toLocaleDateString("fr-FR", { timeZone: ZONE, weekday: "long", day: "numeric", month: "long" }));
function timeLabel(ms) {
    const p = inParis(ms);
    return `${pad(p.hour)}h${pad(p.minute)}`;
}

// Minuit, heure de Paris : lundi de cette semaine, et le 1er de ce mois (classements : src/taxi/)
function weekStart(now = Date.now()) {
    const today = inParis(now);
    return fromParis(addDays(today, -((weekdayOf(today) + 6) % 7)), { hour: 0, minute: 0 });
}
const monthStart = (now = Date.now()) => fromParis({ ...inParis(now), day: 1 }, { hour: 0, minute: 0 });

// ---------- Propositions pendant la saisie ----------

function suggestDates(typed, now = Date.now()) {
    const today = inParis(now);
    const all = Array.from({ length: 21 }, (_, i) => {
        const d = addDays(today, i);
        const label = dayLabel(Date.UTC(d.year, d.month - 1, d.day, 12));
        const near = ["Aujourd'hui, ", "Demain, "][i];
        return { name: near ? near + label.toLowerCase() : label, value: `${pad(d.day)}/${pad(d.month)}/${d.year}` };
    });
    const text = plain(typed);
    return all.filter((c) => plain(c.name).includes(text) || c.value.includes(text));
}

function suggestTimes(typed) {
    const evening = [];
    for (let hour = 14; hour < 24; hour += 1) for (const minute of ["00", "30"]) evening.push(`${hour}h${minute}`);
    // Les heures de soirée d'abord
    const all = [...evening.slice(12), ...evening.slice(0, 12)];
    const text = plain(typed).replace(":", "h");
    return all.filter((t) => t.startsWith(text)).map((t) => ({ name: t, value: t }));
}

module.exports = { inParis, weekStart, monthStart, parseDate, parseTime, fromParis, dayLabel, timeLabel, suggestDates, suggestTimes };
