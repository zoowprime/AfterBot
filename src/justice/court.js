// =========================================
// JUSTICE DE LEONIDA : la cour, ses postes, ses droits, ses réglages
// -----------------------------------------
// L'entreprise du secteur « justice » (unique en ville, voir company/sectors.js) est la cour.
// Son patron, nommé par le staff, est toujours juge en chef. Il recrute et donne les postes ; un nouvel
// arrivé est greffier. Le juge en chef peut tout faire, mais jamais juge ET procureur dans la même affaire.
// Les avocats ne sont pas à la cour : ils travaillent dans un cabinet (secteur « lawfirm »), voir bar.js.
//
// Caisse de la cour : farm_funds (src/farm/invoices.js). Elle reçoit les amendes des jugements, les cautions et
// le budget du gouvernement. Personne ne peut la verser sur son propre compte (invoices.payout le refuse).
//
//   cases.js     plaintes, dossiers, audiences      judgments.js  jugements, peines, appels
//   bar.js       barreau, avocats d'un dossier      custody.js    garde à vue : avocat et caution
//   warrants.js  mandats d'arrêt et de perquisition payouts.js    ce que la cour doit reverser
//   erasures.js  demandes d'effacement du casier
// =========================================

const { db, transaction } = require("../database/db");
const company = require("../company/company");
const presence = require("../session/presence");

const { CompanyError } = company;
const SECTOR = "justice";

const POSTS = [
    { id: "chief", label: "Juge en chef", text: "Dirige la cour, nomme l'équipe, admet les avocats, commande et règle la caisse" },
    { id: "judge", label: "Juge", text: "Mène les audiences, rend les jugements, statue sur les appels, signe les mandats, fixe les cautions" },
    { id: "prosecutor", label: "Procureur", text: "Étudie les plaintes, poursuit, retient les charges, propose des accords" },
    { id: "clerk", label: "Greffier", text: "Enregistre les dossiers, fixe les audiences, écrit le procès-verbal, suit la caisse" }
];
const BY_ID = new Map(POSTS.map((p) => [p.id, p]));

// Droit → postes qui l'ont, en plus du juge en chef
const RIGHTS = {
    judge: ["judge"],               // audience, jugement, mandat, caution, casier
    prosecute: ["prosecutor"],      // plaintes pénales, charges, accords
    desk: ["clerk", "judge"],       // plaintes civiles, dates d'audience, procès-verbal, versements
    posts: [], bar: [], manage: []  // postes, avocats, commandes et réglages
};

db.exec(`
    CREATE TABLE IF NOT EXISTS court_posts (
        discord_id TEXT PRIMARY KEY,
        company_id INTEGER NOT NULL,
        post       TEXT NOT NULL,
        set_by     TEXT NOT NULL DEFAULT '',
        set_at     INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS court_settings (
        key   TEXT PRIMARY KEY,
        value INTEGER NOT NULL
    );
`);

const FEE_DEFAULT = 1_500;  // $ versés à un avocat commis d'office, au jugement
const FEE_MAX = 10_000;
const officeFee = () => db.prepare("SELECT value FROM court_settings WHERE key = 'office_fee'").get()?.value ?? FEE_DEFAULT;

const theCompany = () => db.prepare("SELECT * FROM rp_companies WHERE sector = ? ORDER BY id LIMIT 1").get(SECTOR) || null;
function requireCourt() {
    const c = theCompany();
    if (!c) throw new CompanyError("Il n'y a pas encore de cour de justice en ville.");
    return c;
}

// Un poste gardé d'une embauche précédente ne compte plus
function postIn(c, discordId) {
    if (c.boss_id === String(discordId)) return "chief";
    const row = db.prepare(`SELECT p.post FROM court_posts p
        JOIN rp_company_members m ON m.discord_id = p.discord_id AND m.company_id = p.company_id AND m.hired_at <= p.set_at
        WHERE p.discord_id = ? AND p.company_id = ?`).get(String(discordId), c.id);
    return row && BY_ID.has(row.post) && row.post !== "chief" ? row.post : "clerk";
}

// { id, company, isBoss, post, label, can } ou null
function memberOf(discordId) {
    const m = company.membershipOf(discordId);
    if (!m || m.company.sector !== SECTOR) return null;
    const post = postIn(m.company, discordId);
    const can = Object.fromEntries(Object.entries(RIGHTS).map(([right, posts]) => [right, post === "chief" || posts.includes(post)]));
    return { id: String(discordId), company: m.company, isBoss: m.role === "boss", post, label: BY_ID.get(post).label, can };
}

function requireMember(discordId, right = "") {
    const a = memberOf(discordId);
    if (!a) throw new CompanyError("Réservé aux membres de la cour.");
    if (right && !a.can[right]) {
        throw new CompanyError(`Ton poste ne permet pas de faire ça. Il faut être : ${["chief", ...RIGHTS[right]].map((id) => BY_ID.get(id).label).join(", ")}.`);
    }
    return a;
}

function members() {
    const c = theCompany();
    return c ? [c.boss_id, ...company.getEmployees(c.id).map((e) => e.discord_id)].filter(Boolean) : [];
}
const withRight = (right) => members().filter((id) => memberOf(id)?.can[right]);

function team() {
    const c = theCompany();
    const order = new Map(POSTS.map((p, i) => [p.id, i]));
    return members().map((id) => {
        const post = postIn(c, id);
        return { id, name: company.nameOf(id) || "Inconnu", post, label: BY_ID.get(post).label, onDuty: presence.isActive(id) };
    }).sort((a, b) => order.get(a.post) - order.get(b.post) || a.name.localeCompare(b.name, "fr"));
}

function setPost({ actorId, memberId, post }) {
    const a = requireMember(actorId, "posts");
    const id = String(memberId || "");
    const next = BY_ID.get(String(post));
    if (!next) throw new CompanyError("Ce poste n'existe pas.");
    if (next.id === "chief") throw new CompanyError("Le juge en chef est nommé par le staff.");
    if (!company.getEmployees(a.company.id).some((e) => e.discord_id === id)) throw new CompanyError("Choisis un membre de la cour.");
    const old = postIn(a.company, id);
    db.prepare(`INSERT INTO court_posts (discord_id, company_id, post, set_by, set_at) VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(discord_id) DO UPDATE SET company_id = excluded.company_id, post = excluded.post, set_by = excluded.set_by, set_at = excluded.set_at`)
        .run(id, a.company.id, next.id, a.id, Date.now());
    company.log(a.company.id, "role", { actorId, targetId: id, note: `${BY_ID.get(old).label} → ${next.label}` });
    return { id, name: company.nameOf(id) || "", label: next.label };
}

function setOfficeFee({ actorId, amount }) {
    requireMember(actorId, "manage");
    const n = whole(amount, 0, FEE_MAX, "Honoraires ($)");
    db.prepare("INSERT INTO court_settings (key, value) VALUES ('office_fee', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(n);
    return n;
}

/* ---------- Outils des autres fichiers ---------- */

const inTransaction = (fn) => (db.isTransaction ? fn() : transaction(fn));
const nameOf = (id) => (id ? company.nameOf(id) || "Inconnu" : "");
function text(value, min, max, what) {
    const t = String(value ?? "").replace(/\r/g, "").trim();
    if (t.length < min || t.length > max) throw new CompanyError(min ? `${what} : ${min} à ${max} caractères.` : `${what} : ${max} caractères au plus.`);
    return t;
}
function whole(value, min, max, what) {
    const n = value === "" || value === null || value === undefined ? 0 : Number(value);
    if (!Number.isInteger(n) || n < min || n > max) throw new CompanyError(`${what} : nombre entier entre ${min.toLocaleString("fr-FR")} et ${max.toLocaleString("fr-FR")}.`);
    return n;
}

module.exports = { SECTOR, POSTS, RIGHTS, FEE_MAX, officeFee, setOfficeFee, theCompany, requireCourt, memberOf, requireMember, members, withRight, team, setPost, inTransaction, nameOf, text, whole };
