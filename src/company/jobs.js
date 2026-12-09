// =========================================
// MÉTIERS — annuaire des entreprises, service ouvert / fermé, candidatures
// -----------------------------------------
// - Toutes les entreprises RP apparaissent dans l'onglet Métiers dès leur création,
//   avec la Banque Winchester.
// - Un joueur qui n'y travaille pas voit seulement si elle est ouverte ou fermée
//   (et son activité) ; il peut envoyer une candidature (CV).
// - Le patron (ou un employé) ouvre et ferme le service. Le patron traite les CV :
//   accepter = embauche (mêmes règles que /entreprise : une seule entreprise par joueur).
// - Banque : ouverte / fermée par un banquier ; les CV sont traités par le staff
//   (lui seul nomme les banquiers).
// =========================================

const { db, transaction } = require("../database/db");
const company = require("./company");
const inv = require("../inventory/inventory");

const { CompanyError } = company;

const TEXT_MAX = { motivation: 800, experience: 500, availability: 200, answer: 300, activity: 140 };
const BANK = "bank";

db.exec(`
    CREATE TABLE IF NOT EXISTS rp_job_applications (
        id            INTEGER PRIMARY KEY AUTOINCREMENT,
        target        TEXT NOT NULL,                 -- company:<id> | bank
        target_name   TEXT NOT NULL DEFAULT '',
        discord_id    TEXT NOT NULL,
        name          TEXT NOT NULL DEFAULT '',
        motivation    TEXT NOT NULL DEFAULT '',
        experience    TEXT NOT NULL DEFAULT '',
        availability  TEXT NOT NULL DEFAULT '',
        status        TEXT NOT NULL DEFAULT 'pending', -- pending | accepted | rejected | withdrawn | closed
        answer        TEXT NOT NULL DEFAULT '',
        created_at    INTEGER NOT NULL,
        decided_at    INTEGER,
        decided_by    TEXT NOT NULL DEFAULT ''
    );
    CREATE INDEX IF NOT EXISTS idx_job_apps_target ON rp_job_applications(target, status);
    CREATE INDEX IF NOT EXISTS idx_job_apps_player ON rp_job_applications(discord_id, created_at DESC);
`);

// Colonnes ajoutées aux entreprises : service ouvert, depuis quand, par qui ; activité affichée
for (const sql of [
    "ALTER TABLE rp_companies ADD COLUMN is_open INTEGER NOT NULL DEFAULT 0",
    "ALTER TABLE rp_companies ADD COLUMN open_changed_at INTEGER NOT NULL DEFAULT 0",
    "ALTER TABLE rp_companies ADD COLUMN open_changed_by TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE rp_companies ADD COLUMN activity TEXT NOT NULL DEFAULT ''"
]) {
    try {
        db.exec(sql);
    } catch {
        // colonne déjà là
    }
}

function text(value, max) {
    return String(value ?? "").replace(/\r/g, "").trim().slice(0, max);
}

const nameOf = (id) => company.nameOf(id) || "";

/* ---------- Banque : ouverte ou fermée ---------- */

function bankState() {
    try {
        const row = db.prepare("SELECT value FROM bank_settings WHERE key = 'bank_open'").get();
        return row ? JSON.parse(row.value) : { open: false, at: 0, by: "" };
    } catch {
        return { open: false, at: 0, by: "" };
    }
}

function setBankOpen(open, byName) {
    const value = { open: Boolean(open), at: Date.now(), by: String(byName || "") };
    db.prepare(`
        INSERT INTO bank_settings (key, value, updated_at, updated_by) VALUES ('bank_open', ?, ?, ?)
        ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at, updated_by = excluded.updated_by`)
        .run(JSON.stringify(value), value.at, value.by);
    return value;
}

/* ---------- Annuaire ---------- */

function directory() {
    const bankers = db.prepare("SELECT COUNT(*) AS n FROM imperial_bankers WHERE active = 1").get().n;
    const b = bankState();
    return [
        { key: BANK, kind: "bank", name: "Banque Winchester", activity: "Comptes, cartes, crédits et services aux entreprises.", open: b.open, openChangedAt: b.at, staff: bankers },
        ...company.listCompanies().map((c) => ({
            key: `company:${c.id}`,
            kind: "company",
            id: c.id,
            name: c.name,
            sector: c.sector || "",
            activity: c.activity || "",
            open: Boolean(c.is_open),
            openChangedAt: c.open_changed_at || 0,
            staff: c.employees + 1
        }))
    ];
}

function setOpen(discordId, companyId, open) {
    return transaction(() => {
        const m = company.requireMembership(discordId);
        if (m.company.id !== Number(companyId)) throw new CompanyError("Tu ne travailles pas dans cette entreprise.");
        db.prepare("UPDATE rp_companies SET is_open = ?, open_changed_at = ?, open_changed_by = ? WHERE id = ?")
            .run(open ? 1 : 0, Date.now(), String(discordId), m.company.id);
        db.prepare(`
            INSERT INTO rp_company_logs (company_id, action, actor_id, note, at) VALUES (?, ?, ?, '', ?)`)
            .run(m.company.id, open ? "open" : "close_service", String(discordId), Date.now());
        return company.getCompany(m.company.id);
    });
}

function setActivity(discordId, companyId, value) {
    const { company: c } = company.requireBoss(discordId);
    if (c.id !== Number(companyId)) throw new CompanyError("Ce n'est pas ton entreprise.");
    db.prepare("UPDATE rp_companies SET activity = ? WHERE id = ?").run(text(value, TEXT_MAX.activity), c.id);
    return company.getCompany(c.id);
}

/* ---------- Candidatures ---------- */

function view(a) {
    return {
        id: a.id, target: a.target, targetName: a.target_name, applicantId: a.discord_id, name: a.name,
        motivation: a.motivation, experience: a.experience, availability: a.availability, status: a.status,
        answer: a.answer, createdAt: a.created_at, decidedAt: a.decided_at, decidedBy: a.decided_by
    };
}

function targetInfo(target) {
    if (target === BANK) return { target: BANK, name: "Banque Winchester", bossId: null };
    const m = /^company:([0-9]+)$/.exec(String(target));
    const c = m ? company.getCompany(Number(m[1])) : null;
    if (!c) throw new CompanyError("Cette entreprise n'existe plus.");
    return { target: `company:${c.id}`, name: c.name, bossId: c.boss_id, company: c };
}

function apply(discordId, { target, motivation, experience, availability }) {
    return transaction(() => {
        const id = String(discordId);
        const character = inv.getCharacter(id);
        if (!character) throw new CompanyError("Crée d'abord ton personnage.");
        const t = targetInfo(target);
        if (t.company) {
            const m = company.membershipOf(id);
            if (m?.company.id === t.company.id) throw new CompanyError("Tu travailles déjà dans cette entreprise.");
        } else if (db.prepare("SELECT 1 FROM imperial_bankers WHERE discord_id = ? AND active = 1").get(id)) {
            throw new CompanyError("Tu es déjà banquier à la Banque Winchester.");
        }
        if (db.prepare("SELECT 1 FROM rp_job_applications WHERE target = ? AND discord_id = ? AND status = 'pending'").get(t.target, id)) {
            throw new CompanyError("Ta candidature est déjà en attente : attends la réponse.");
        }
        const pending = db.prepare("SELECT COUNT(*) AS n FROM rp_job_applications WHERE discord_id = ? AND status = 'pending'").get(id).n;
        if (pending >= 5) throw new CompanyError("Tu as déjà 5 candidatures en attente.");
        const mot = text(motivation, TEXT_MAX.motivation);
        if (mot.length < 20) throw new CompanyError("Écris quelques phrases de motivation (20 caractères minimum).");
        const info = db.prepare(`
            INSERT INTO rp_job_applications (target, target_name, discord_id, name, motivation, experience, availability, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
            .run(t.target, t.name, id, inv.fullName(character), mot, text(experience, TEXT_MAX.experience), text(availability, TEXT_MAX.availability), Date.now());
        return { application: view(db.prepare("SELECT * FROM rp_job_applications WHERE id = ?").get(info.lastInsertRowid)), bossId: t.bossId };
    });
}

function requireApplication(id) {
    const a = db.prepare("SELECT * FROM rp_job_applications WHERE id = ?").get(Number(id));
    if (!a) throw new CompanyError("Candidature introuvable.");
    return a;
}

function withdrawApplication(discordId, id) {
    const a = requireApplication(id);
    if (a.discord_id !== String(discordId)) throw new CompanyError("Ce n'est pas ta candidature.");
    if (a.status !== "pending") throw new CompanyError("Cette candidature a déjà une réponse.");
    db.prepare("UPDATE rp_job_applications SET status = 'withdrawn', decided_at = ? WHERE id = ?").run(Date.now(), a.id);
    return view(requireApplication(a.id));
}

// canBank : le décideur peut nommer des banquiers (staff)
// hireBanker : fonction qui nomme le banquier (bankOffice.addBanker), appelée si accepté
// (pas de transaction ici : l'embauche a la sienne, et elles ne s'imbriquent pas)
function decide(actor, id, { accept, answer }, { canBank = false, hireBanker = null } = {}) {
    const a = requireApplication(id);
    if (a.status !== "pending") throw new CompanyError("Cette candidature a déjà une réponse.");
    const reply = text(answer, TEXT_MAX.answer);
    if (!accept && reply.length < 3) throw new CompanyError("Donne une courte réponse au candidat.");
    if (a.target === BANK) {
        if (!canBank) throw new CompanyError("Seul le staff traite les candidatures de la banque.");
        if (accept) hireBanker(a.discord_id);
    } else {
        const t = targetInfo(a.target);
        if (t.bossId !== String(actor.id)) throw new CompanyError("Seul le patron traite les candidatures de son entreprise.");
        if (accept) company.hire({ bossId: actor.id, employeeId: a.discord_id });
    }
    db.prepare("UPDATE rp_job_applications SET status = ?, answer = ?, decided_at = ?, decided_by = ? WHERE id = ?")
        .run(accept ? "accepted" : "rejected", reply, Date.now(), String(actor.name || ""), a.id);
    // Embauché : ses autres candidatures en attente sont closes
    if (accept) {
        db.prepare("UPDATE rp_job_applications SET status = 'closed', decided_at = ?, answer = 'Embauché ailleurs' WHERE discord_id = ? AND status = 'pending' AND id != ?")
            .run(Date.now(), a.discord_id, a.id);
    }
    return view(requireApplication(a.id));
}

function applicationsFor(target, { all = false } = {}) {
    const rows = all
        ? db.prepare("SELECT * FROM rp_job_applications WHERE target = ? ORDER BY id DESC LIMIT 50").all(String(target))
        : db.prepare("SELECT * FROM rp_job_applications WHERE target = ? AND status = 'pending' ORDER BY id").all(String(target));
    return rows.map(view);
}

function applicationsOf(discordId) {
    return db.prepare("SELECT * FROM rp_job_applications WHERE discord_id = ? ORDER BY id DESC LIMIT 20").all(String(discordId)).map(view);
}

module.exports = {
    BANK,
    TEXT_MAX,
    nameOf,
    bankState,
    setBankOpen,
    directory,
    setOpen,
    setActivity,
    apply,
    withdrawApplication,
    decide,
    applicationsFor,
    applicationsOf
};
