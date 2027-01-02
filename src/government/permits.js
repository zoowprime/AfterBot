// =========================================
// LICENCES D'ENTREPRISE
// -----------------------------------------
// Toute entreprise a une licence, sauf les institutions (EXEMPT). Celles que le staff a créées la reçoivent
// automatiquement. Suspendue : plus aucune nouvelle facture (invoices.issue appelle requireValid) ; les factures
// déjà données se paient toujours. Sans gouvernement en ville, une suspension ne bloque plus personne.
//
// Demande : un joueur sans entreprise décrit son projet, le gouvernement accepte ou refuse. L'accord ne crée pas
// l'entreprise : c'est toujours le staff qui le fait.
// =========================================

const { db } = require("../database/db");
const company = require("../company/company");
const { SECTORS, getSector, sectorLabel } = require("../company/sectors");

const { CompanyError } = company;
const EXEMPT = ["government", "police", "hospital", "bank", "justice"];
const PROJECT_MAX = 600;
const REASON_MAX = 200;

db.exec(`
    CREATE TABLE IF NOT EXISTS gov_permits (
        company_id INTEGER PRIMARY KEY,
        status     TEXT NOT NULL DEFAULT 'active',  -- active | suspended
        issued_at  INTEGER NOT NULL,
        changed_at INTEGER NOT NULL DEFAULT 0,
        changed_by TEXT NOT NULL DEFAULT '',
        reason     TEXT NOT NULL DEFAULT ''
    );
    CREATE TABLE IF NOT EXISTS gov_permit_requests (
        id         INTEGER PRIMARY KEY AUTOINCREMENT,
        discord_id TEXT NOT NULL,
        name       TEXT NOT NULL,
        sector     TEXT NOT NULL,
        project    TEXT NOT NULL,
        status     TEXT NOT NULL DEFAULT 'pending', -- pending | accepted | refused | withdrawn
        answer     TEXT NOT NULL DEFAULT '',
        created_at INTEGER NOT NULL,
        decided_at INTEGER NOT NULL DEFAULT 0,
        decided_by TEXT NOT NULL DEFAULT ''
    );
    CREATE INDEX IF NOT EXISTS idx_gov_requests ON gov_permit_requests(status, id);
`);

const REQUEST_STATUS = { pending: "En attente", accepted: "Acceptée", refused: "Refusée", withdrawn: "Retirée" };
// government.js a besoin des factures, et les factures d'ici : chargé au moment de l'appel
const gov = () => require("./government");
const concerns = (c) => !EXEMPT.includes(c.sector || "");

function permitOf(c) {
    db.prepare("INSERT OR IGNORE INTO gov_permits (company_id, issued_at) VALUES (?, ?)").run(c.id, c.created_at || Date.now());
    const r = db.prepare("SELECT * FROM gov_permits WHERE company_id = ?").get(c.id);
    return {
        companyId: c.id, company: c.name, sector: sectorLabel(c.sector), boss: company.nameOf(c.boss_id) || "Inconnu", number: `LE-${String(c.id).padStart(4, "0")}`,
        status: r.status, valid: r.status === "active", issuedAt: r.issued_at, changedAt: r.changed_at || null,
        changedBy: r.changed_by ? company.nameOf(r.changed_by) || "le staff" : "", reason: r.reason
    };
}
const list = () => company.listCompanies().filter(concerns).map(permitOf);

function requireValid(c) {
    if (!concerns(c)) return;
    const r = db.prepare("SELECT status, reason FROM gov_permits WHERE company_id = ?").get(c.id);
    if (r?.status !== "suspended" || !db.prepare("SELECT 1 FROM rp_companies WHERE sector = 'government'").get()) return;
    throw new CompanyError(`La licence de **${c.name}** est suspendue par le gouvernement (${r.reason}) : plus de nouvelle facture ni de vente.`);
}

const reasonOf = (reason) => {
    const text = String(reason ?? "").trim().slice(0, REASON_MAX);
    if (text.length < 3) throw new CompanyError("Indique le motif.");
    return text;
};

function changeRaw({ actorId, companyId, on, reason }) {
    const c = company.getCompany(companyId);
    if (!c || !concerns(c)) throw new CompanyError("Cette entreprise n'a pas de licence.");
    if (permitOf(c).valid === on) throw new CompanyError(on ? "Cette licence est déjà valide." : "Cette licence est déjà suspendue.");
    const text = on ? "" : reasonOf(reason);
    db.prepare("UPDATE gov_permits SET status = ?, changed_at = ?, changed_by = ?, reason = ? WHERE company_id = ?")
        .run(on ? "active" : "suspended", Date.now(), String(actorId), text, c.id);
    company.log(c.id, "permit", { actorId, note: on ? "Licence rétablie" : `Licence suspendue : ${text}` });
    return { ...permitOf(c), bossId: c.boss_id };
}
function change({ actorId, companyId, on, reason }) {
    gov().requireMember(actorId, "permits");
    return changeRaw({ actorId, companyId, on, reason });
}

/* ---------- Demandes ---------- */

// Les secteurs uniques sont confiés par le staff
const requestable = () => SECTORS.filter((s) => !s.unique).map((s) => ({ id: s.id, name: s.name }));

const requestOut = (r) => ({
    id: r.id, applicantId: r.discord_id, applicant: company.nameOf(r.discord_id) || "Inconnu", name: r.name, sector: sectorLabel(r.sector), project: r.project, status: r.status,
    statusLabel: REQUEST_STATUS[r.status], answer: r.answer, createdAt: r.created_at, decidedAt: r.decided_at || null, decidedBy: r.decided_by ? company.nameOf(r.decided_by) || "" : ""
});
const waiting = () => db.prepare("SELECT COUNT(*) AS n FROM gov_permit_requests WHERE status = 'pending'").get().n;
const requests = () => db.prepare("SELECT * FROM gov_permit_requests WHERE status != 'withdrawn' ORDER BY status = 'pending' DESC, id DESC LIMIT 60").all().map(requestOut);
const requestsOf = (discordId) => db.prepare("SELECT * FROM gov_permit_requests WHERE discord_id = ? ORDER BY id DESC LIMIT 5").all(String(discordId)).map(requestOut);

function ask({ discordId, name, sector, project }) {
    const id = String(discordId);
    if (!gov().theCompany()) throw new CompanyError("Il n'y a pas encore de gouvernement en ville : demande au staff.");
    if (!company.nameOf(id)) throw new CompanyError("Crée d'abord ton personnage.");
    const job = company.membershipOf(id);
    if (job) throw new CompanyError(`Tu fais déjà partie de **${job.company.name}** : quitte-la avant de demander une licence.`);
    if (db.prepare("SELECT 1 FROM gov_permit_requests WHERE discord_id = ? AND status = 'pending'").get(id)) throw new CompanyError("Tu as déjà une demande en attente.");
    const n = String(name ?? "").replace(/\s+/g, " ").trim();
    if (n.length < 2 || n.length > company.NAME_MAX) throw new CompanyError(`Nom de l'entreprise : 2 à ${company.NAME_MAX} caractères.`);
    if (db.prepare("SELECT 1 FROM rp_companies WHERE name = ?").get(n)) throw new CompanyError(`Une entreprise s'appelle déjà **${n}**.`);
    const s = getSector(sector);
    if (!s || s.unique) throw new CompanyError("Choisis le métier de l'entreprise.");
    const text = String(project ?? "").replace(/\r/g, "").trim();
    if (text.length < 20 || text.length > PROJECT_MAX) throw new CompanyError(`Décris ton projet : 20 à ${PROJECT_MAX} caractères.`);
    db.prepare("INSERT INTO gov_permit_requests (discord_id, name, sector, project, created_at) VALUES (?, ?, ?, ?, ?)").run(id, n, s.id, text, Date.now());
}

function withdraw({ discordId, requestId }) {
    const out = db.prepare("UPDATE gov_permit_requests SET status = 'withdrawn' WHERE id = ? AND discord_id = ? AND status = 'pending'").run(Number(requestId), String(discordId));
    if (!out.changes) throw new CompanyError("Cette demande a déjà une réponse.");
}

function decide({ actorId, requestId, accept, answer }) {
    gov().requireMember(actorId, "permits");
    const r = db.prepare("SELECT * FROM gov_permit_requests WHERE id = ? AND status = 'pending'").get(Number(requestId));
    if (!r) throw new CompanyError("Cette demande a déjà une réponse.");
    if (r.discord_id === String(actorId)) throw new CompanyError("Tu ne peux pas répondre à ta propre demande.");
    const text = accept ? String(answer ?? "").trim().slice(0, REASON_MAX) : reasonOf(answer);
    db.prepare("UPDATE gov_permit_requests SET status = ?, answer = ?, decided_at = ?, decided_by = ? WHERE id = ?")
        .run(accept ? "accepted" : "refused", text, Date.now(), String(actorId), r.id);
    return requestOut(db.prepare("SELECT * FROM gov_permit_requests WHERE id = ?").get(r.id));
}

// Personnage supprimé (staff). Sans transaction.
const forgetRaw = (discordId) => db.prepare("DELETE FROM gov_permit_requests WHERE discord_id = ?").run(String(discordId));

module.exports = { forgetRaw, PROJECT_MAX, concerns, permitOf, list, requireValid, change, changeRaw, requestable, waiting, requests, requestsOf, ask, withdraw, decide };
