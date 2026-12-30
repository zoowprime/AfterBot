// =========================================
// PNJ DE LEONIDA — leur argent, en circuit fermé
// -----------------------------------------
// Une somme de départ (START), versée UNE seule fois dans la vie du serveur, puis plus rien n'est créé.
// Cet argent est toujours dans l'une de ces quatre poches, en centimes :
//   npc_state.reserve    la réserve commune
//   npc_companies.cash   la caisse des entreprises des PNJ
//   npc_people.wallet    ce que chaque PNJ a sur lui
//   npc_people.bank      ce qu'il a sur son compte à la banque de la ville (src/npc/accounts.js)
// Il en SORT quand un PNJ achète chez un joueur. Il y RENTRE quand un joueur achète au
// « Grossiste du port » ou qu'un hôpital achète à ses fournisseurs : avant, cet argent disparaissait.
// Même chose pour ce que les groupes illégaux paient à l'étranger ou à leurs contacts (contrabandRaw).
// npc_days : le total de chaque mouvement par jour, pour les plafonds et le bilan du staff.
// Ce fichier ne charge que la base : trade.js et finance.js l'appellent sans boucle de require.
// =========================================

const { db } = require("../database/db");
const { COMPANIES } = require("./cast");

const START = 1_000_000 * 100;
const CAPITAL = 20_000 * 100;       // caisse de départ d'une entreprise de PNJ
const DAY_SHIFT = 6 * 3_600_000;    // la « journée » des PNJ va de 6 h à 6 h : une soirée n'est pas coupée à minuit

db.exec(`
    CREATE TABLE IF NOT EXISTS npc_state (
        key   TEXT PRIMARY KEY,         -- reserve | target | street_target | paused | settled_day | set:<réglage>
        value INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS npc_companies (
        id      INTEGER PRIMARY KEY AUTOINCREMENT,
        key     TEXT NOT NULL,          -- métiers et parts : cast.js
        name    TEXT NOT NULL,
        trade   TEXT NOT NULL,
        cash    INTEGER NOT NULL DEFAULT 0 CHECK (cash >= 0)
    );
    CREATE TABLE IF NOT EXISTS npc_days (
        day     TEXT NOT NULL,          -- AAAA-MM-JJ
        kind    TEXT NOT NULL,          -- sale | refund | tax | wage | shopwage | living | wholesale | drug | contraband | incometax | relief | bankfee | firmloan | firmrepay
        ref     INTEGER NOT NULL DEFAULT 0,   -- entreprise du joueur (sale, refund, tax, shopwage)
        amount  INTEGER NOT NULL,
        n       INTEGER NOT NULL,
        PRIMARY KEY (day, kind, ref)
    );
`);

const has = new Set(db.prepare("PRAGMA table_info(npc_companies)").all().map((c) => c.name));
// Difficultés et faillites : firms.js
for (const name of ["trouble_until", "closed_until", "need", "raised", "loan"]) if (!has.has(name)) db.exec(`ALTER TABLE npc_companies ADD COLUMN ${name} INTEGER NOT NULL DEFAULT 0`);

const get = (key, fallback = 0) => db.prepare("SELECT value FROM npc_state WHERE key = ?").get(key)?.value ?? fallback;
const set = (key, value) => db.prepare("INSERT INTO npc_state (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, value);

const zone = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris", year: "numeric", month: "2-digit", day: "2-digit" });
const dayOf = (now) => zone.format(now - DAY_SHIFT);

function record(kind, amount, now, ref = 0) {
    db.prepare(`INSERT INTO npc_days (day, kind, ref, amount, n) VALUES (?, ?, ?, ?, 1)
        ON CONFLICT(day, kind, ref) DO UPDATE SET amount = amount + excluded.amount, n = n + 1`).run(dayOf(now), kind, ref, amount);
}
const dayTotal = (kind, ref, now) => db.prepare("SELECT amount FROM npc_days WHERE day = ? AND kind = ? AND ref = ?").get(dayOf(now), kind, ref)?.amount || 0;

const allCompanies = () => db.prepare("SELECT * FROM npc_companies ORDER BY id").all();
const companies = () => allCompanies().filter((c) => !c.closed_until);      // en faillite : plus d'emplois ni de recettes
const reserve = () => get("reserve");
function moveReserve(delta) {
    const after = reserve() + delta;
    if (after < 0) throw new Error("Réserve des PNJ insuffisante");
    set("reserve", after);
}
const moveCash = (id, delta) => db.prepare("UPDATE npc_companies SET cash = cash + ? WHERE id = ?").run(delta, id);

// Partage une somme entre les entreprises selon leur part (« living » ou « port »), au centime près
function shareRaw(cents, part) {
    const list = companies().map((c) => ({ id: c.id, w: COMPANIES.find((x) => x.key === c.key)?.[part] || 0 })).filter((c) => c.w);
    const total = list.reduce((s, c) => s + c.w, 0);
    let left = cents;
    for (const c of list) {
        const n = Math.floor((cents * c.w) / total);
        moveCash(c.id, n);
        left -= n;
    }
    moveReserve(left);      // les centimes qui restent, ou tout s'il n'y a plus d'entreprise concernée
}

// Un joueur a payé le grossiste ou un fournisseur (dans la transaction de l'achat)
function wholesaleRaw(cents, now = Date.now()) {
    if (cents <= 0) return;
    shareRaw(cents, "port");
    record("wholesale", cents, now);
}

// Import illégal ou contact payé en liquide : l'argent retourne dans la réserve
function contrabandRaw(dollars, now = Date.now()) {
    if (dollars <= 0) return;
    moveReserve(dollars * 100);
    record("contraband", dollars * 100, now);
}

/* Ce qu'un PNJ peut dépenser : son compte s'il est ouvert et pas gelé, puis son liquide */
const cardOf = (p) => (p.bank_status === "open" ? p.bank : 0);
const spendable = (p) => p.wallet + cardOf(p);
function payRaw(p, cents) {
    const card = Math.min(cents, cardOf(p));
    if (cents > spendable(p)) throw new Error("Ce PNJ n'a pas assez d'argent");
    p.bank -= card;
    p.wallet -= cents - card;
    db.prepare("UPDATE npc_people SET wallet = ?, bank = ? WHERE id = ?").run(p.wallet, p.bank, p.id);
}

// Aide de l'État, partagée entre les habitants actifs ; sans personne, elle va à la réserve
function reliefRaw(cents, now = Date.now()) {
    const ids = db.prepare("SELECT id FROM npc_people WHERE active = 1 AND kind = 'resident'").all();
    const each = ids.length ? Math.floor(cents / ids.length) : 0;
    if (each) db.prepare("UPDATE npc_people SET wallet = wallet + ? WHERE active = 1 AND kind = 'resident'").run(each);
    moveReserve(cents - each * ids.length);
    record("relief", cents, now);
}

// Tout l'argent des PNJ
const total = () => reserve() + allCompanies().reduce((s, c) => s + c.cash, 0) + (db.prepare("SELECT SUM(wallet + bank) AS n FROM npc_people").get().n || 0);

module.exports = { START, CAPITAL, get, set, dayOf, record, dayTotal, companies, allCompanies, reserve, moveReserve, moveCash, shareRaw, wholesaleRaw, contrabandRaw, spendable, payRaw, reliefRaw, total };
