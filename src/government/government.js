// =========================================
// GOUVERNEMENT DE LEONIDA : postes, droits, trésor public
// -----------------------------------------
// L'entreprise du secteur « government » (unique en ville, voir company/sectors.js) est le gouvernement.
// Le patron est toujours gouverneur. Les autres membres sont agents de l'État tant qu'un poste ne leur est pas
// donné ; un poste de secrétaire ou de vice-gouverneur n'a qu'un titulaire.
//
// Trésor public : la caisse de l'entreprise (farm_funds, src/farm/invoices.js). Il reçoit GRANT une seule fois dans la
// vie du serveur. Si le gouvernement est fermé puis recréé, il retrouve l'argent qui restait, sans nouveau versement.
// Personne ne peut le verser sur son propre compte (invoices.payout le refuse).
//
//   laws.js     lois et votes         permits.js  licences d'entreprise et demandes
//   elections.js  élection du gouverneur
//   news.js     annonces officielles  certificats médicaux : src/hospital/licences.js
// =========================================

const { db, transaction } = require("../database/db");
const company = require("../company/company");
const invoices = require("../farm/invoices");
const presence = require("../session/presence");

const { CompanyError } = company;
const SECTOR = "government";
const GRANT = 100_000_000 * 100; // centimes

const POSTS = [
    { id: "governor", label: "Gouverneur", text: "Dirige, nomme l'équipe, signe les lois" },
    { id: "vice", label: "Vice-gouverneur", text: "Remplace le gouverneur" },
    { id: "treasury", label: "Secrétaire au Trésor", text: "Règle la taxe, les budgets et les salaires, passe les commandes" },
    { id: "justice", label: "Secrétaire à la Justice", text: "Délivre et suspend les licences d'entreprise" },
    { id: "health", label: "Secrétaire à la Santé", text: "Délivre les certificats de médecin et d'infirmier" },
    { id: "agent", label: "Agent de l'État", text: "Propose des lois et vote" }
];
const BY_ID = new Map(POSTS.map((p) => [p.id, p]));

// Droit → postes qui l'ont, en plus du gouverneur et du vice-gouverneur. Proposer une loi et voter : tout le monde.
const RIGHTS = {
    sign: [],               // signer, refuser ou abroger une loi
    news: [],               // annonces officielles
    posts: [],              // donner un poste
    permits: ["justice"],   // licences d'entreprise
    health: ["health"],     // certificats médicaux
    manage: ["treasury"]    // trésor, commandes, stock
};

db.exec(`
    CREATE TABLE IF NOT EXISTS gov_posts (
        discord_id TEXT PRIMARY KEY,
        company_id INTEGER NOT NULL,
        post       TEXT NOT NULL,
        set_by     TEXT NOT NULL DEFAULT '',
        set_at     INTEGER NOT NULL
    );
    -- Une seule ligne : l'entreprise qui tient le trésor, et la preuve que GRANT a été versé
    CREATE TABLE IF NOT EXISTS gov_treasury (
        id         INTEGER PRIMARY KEY CHECK (id = 1),
        company_id INTEGER NOT NULL,
        granted_at INTEGER NOT NULL
    );
`);

const inTransaction = (fn) => (db.isTransaction ? fn() : transaction(fn));

function ensureTreasury(c) {
    const held = db.prepare("SELECT company_id FROM gov_treasury WHERE id = 1").get();
    if (held?.company_id === c.id) return;
    inTransaction(() => {
        if (!held) {
            db.prepare("INSERT INTO gov_treasury (id, company_id, granted_at) VALUES (1, ?, ?)").run(c.id, Date.now());
            invoices.moveFunds(c.id, GRANT, "grant", "Trésor public de départ", "");
            return;
        }
        db.prepare("UPDATE gov_treasury SET company_id = ? WHERE id = 1").run(c.id);
        const left = invoices.balanceOf(held.company_id);
        if (!left) return;
        invoices.moveFunds(held.company_id, -left, "grant", "Trésor remis au nouveau gouvernement", "");
        invoices.moveFunds(c.id, left, "grant", "Trésor de l'ancien gouvernement", "");
    });
}

function theCompany() {
    const c = db.prepare("SELECT * FROM rp_companies WHERE sector = ? ORDER BY id LIMIT 1").get(SECTOR) || null;
    if (c) ensureTreasury(c);
    return c;
}

// Un poste gardé d'une embauche précédente ne compte plus
function postIn(c, discordId) {
    if (c.boss_id === String(discordId)) return "governor";
    const row = db.prepare(`SELECT p.post FROM gov_posts p
        JOIN rp_company_members m ON m.discord_id = p.discord_id AND m.company_id = p.company_id AND m.hired_at <= p.set_at
        WHERE p.discord_id = ? AND p.company_id = ?`).get(String(discordId), c.id);
    return row && BY_ID.has(row.post) && row.post !== "governor" ? row.post : "agent";
}

// { id, company, isBoss, post, label, can } ou null
function memberOf(discordId) {
    const m = company.membershipOf(discordId);
    if (!m || m.company.sector !== SECTOR) return null;
    ensureTreasury(m.company);
    const post = postIn(m.company, discordId);
    const top = post === "governor" || post === "vice";
    const can = Object.fromEntries(Object.entries(RIGHTS).map(([right, posts]) => [right, top || posts.includes(post)]));
    return { id: String(discordId), company: m.company, isBoss: m.role === "boss", post, label: BY_ID.get(post).label, can };
}

function requireMember(discordId, right = "") {
    const a = memberOf(discordId);
    if (!a) throw new CompanyError("Réservé aux membres du gouvernement.");
    if (right && !a.can[right]) {
        const who = ["Gouverneur", "Vice-gouverneur", ...RIGHTS[right].map((id) => BY_ID.get(id).label)];
        throw new CompanyError(`Ton poste ne permet pas de faire ça. Il faut être : ${who.join(", ")}.`);
    }
    return a;
}

function members() {
    const c = theCompany();
    return c ? [c.boss_id, ...company.getEmployees(c.id).map((e) => e.discord_id)].filter(Boolean) : [];
}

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
    if (next.id === "governor") throw new CompanyError("Le gouverneur est élu, ou nommé par le staff.");
    if (!company.getEmployees(a.company.id).some((e) => e.discord_id === id)) throw new CompanyError("Choisis un membre du gouvernement.");
    const old = postIn(a.company, id);
    if (!a.isBoss && (id === a.id || old === "vice" || next.id === "vice")) throw new CompanyError("Seul le gouverneur choisit le vice-gouverneur.");
    if (next.id !== "agent") {
        const holder = members().find((m) => m !== id && postIn(a.company, m) === next.id);
        if (holder) throw new CompanyError(`${next.label} : ce poste est déjà à ${company.nameOf(holder) || "quelqu'un"}. Change d'abord le sien.`);
    }
    db.prepare(`INSERT INTO gov_posts (discord_id, company_id, post, set_by, set_at) VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(discord_id) DO UPDATE SET company_id = excluded.company_id, post = excluded.post, set_by = excluded.set_by, set_at = excluded.set_at`)
        .run(id, a.company.id, next.id, a.id, Date.now());
    company.log(a.company.id, "role", { actorId, targetId: id, note: `${BY_ID.get(old).label} → ${next.label}` });
    return { id, name: company.nameOf(id) || "", label: next.label };
}

function treasury(actorId) {
    const a = requireMember(actorId, "manage");
    return { balance: invoices.balanceOf(a.company.id), ledger: invoices.ledger(a.company.id, 40) };
}

module.exports = { SECTOR, GRANT, POSTS, RIGHTS, theCompany, memberOf, requireMember, members, team, setPost, treasury };
