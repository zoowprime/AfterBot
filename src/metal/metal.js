// =========================================
// MÉTALLURGIE — secteur « metallurgy » : accès, co-patrons et réglages du staff
// -----------------------------------------
// Une entreprise du secteur « metallurgy » (voir company/sectors.js) récolte du
// minerai, le traite, puis fond l'objet de son choix (work.js). Tout part tout
// seul dans le STOCKAGE de l'entreprise (rp_company_stock), ouvert à l'équipe.
// Direction (patron + co-patrons) : coffre à part (depot.js) et classement des employés.
// Co-patron : un employé nommé par le patron. S'il est licencié puis repris, il
// redevient simple employé (nomination plus ancienne que son embauche).
// Les valeurs sont des réglages du staff : l'économie n'est pas encore fixée.
// =========================================

const { db, transaction } = require("../database/db");
const company = require("../company/company");

const { CompanyError } = company;
const SECTOR = "metallurgy";
const MAX_DEPUTIES = 3;

const SETTINGS = {
    rest_minutes: { label: "Attente après chaque étape (minutes)", value: 7, min: 0, max: 1440 },
    harvest_seconds: { label: "Récolte : durée du chargement (secondes)", value: 25, min: 10, max: 300 },
    harvest_min: { label: "Récolte : minerai sans cliquer d'éclat", value: 8, min: 1, max: 500 },
    harvest_max: { label: "Récolte : minerai avec tous les éclats", value: 14, min: 1, max: 500 },
    harvest_coal: { label: "Récolte : charbon trouvé avec le fer ou le cuivre", value: 3, min: 0, max: 100 },
    refine_seconds: { label: "Traitement : durée du chargement (secondes)", value: 25, min: 10, max: 300 },
    refine_lot: { label: "Traitement : minerai par lot (maximum)", value: 14, min: 2, max: 500 },
    refine_rate_min: { label: "Traitement : métal obtenu sans cliquer d'éclat (%)", value: 50, min: 1, max: 100 },
    refine_rate_max: { label: "Traitement : métal obtenu avec tous les éclats (%)", value: 80, min: 1, max: 100 },
    smelt_max: { label: "Fonte : pièces par coulée (maximum)", value: 4, min: 1, max: 50 }
};
const PAIRS = [["harvest_min", "harvest_max", "Récolte"], ["refine_rate_min", "refine_rate_max", "Traitement"]];

db.exec(`
    CREATE TABLE IF NOT EXISTS metal_settings (
        key   TEXT PRIMARY KEY,
        value INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS metal_deputies (
        company_id INTEGER NOT NULL,
        discord_id TEXT NOT NULL,
        named_at   INTEGER NOT NULL,
        PRIMARY KEY (company_id, discord_id)
    );
`);

/* ---------- Réglages ---------- */

function getSetting(key) {
    const row = db.prepare("SELECT value FROM metal_settings WHERE key = ?").get(key);
    return row ? row.value : SETTINGS[key].value;
}

function settings() {
    return Object.entries(SETTINGS).map(([key, s]) => ({ key, label: s.label, value: getSetting(key), min: s.min, max: s.max, default: s.value }));
}

function setSettings({ values }) {
    const changed = [];
    return transaction(() => {
        for (const [key, raw] of Object.entries(values || {})) {
            const s = SETTINGS[key];
            if (!s) continue;
            const n = Number(raw);
            if (!Number.isInteger(n) || n < s.min || n > s.max) throw new CompanyError(`${s.label} : nombre entier entre ${s.min} et ${s.max}.`);
            if (n === getSetting(key)) continue;
            db.prepare("INSERT INTO metal_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, n);
            changed.push(`${s.label} : ${n}`);
        }
        for (const [low, high, name] of PAIRS) {
            if (getSetting(low) > getSetting(high)) throw new CompanyError(`${name} : la valeur sans éclat ne peut pas dépasser celle avec tous les éclats.`);
        }
        return changed;
    });
}

/* ---------- Accès ---------- */

const isMetal = (c) => Boolean(c && c.sector === SECTOR);

// Employés nommés co-patrons (toujours dans l'entreprise depuis leur nomination)
function deputies(companyId) {
    return db.prepare(`SELECT d.discord_id AS id FROM metal_deputies d
        JOIN rp_company_members m ON m.discord_id = d.discord_id AND m.company_id = d.company_id AND m.hired_at <= d.named_at
        WHERE d.company_id = ? ORDER BY d.named_at`).all(Number(companyId)).map((r) => r.id);
}

// Membre de CETTE métallurgie : { company, role, isBoss, isLead } (isLead = patron ou co-patron)
function requireWorker(actorId, companyId) {
    const c = company.getCompany(companyId);
    if (!c) throw new CompanyError("Cette entreprise n'existe plus.");
    if (!isMetal(c)) throw new CompanyError("Cette entreprise n'est pas une métallurgie.");
    const m = company.membershipOf(actorId);
    if (!m || m.company.id !== c.id) throw new CompanyError("Tu ne travailles pas dans cette métallurgie.");
    const isBoss = m.role === "boss";
    return { company: c, role: m.role, isBoss, isLead: isBoss || deputies(c.id).includes(String(actorId)) };
}

function requireLead(actorId, companyId) {
    const a = requireWorker(actorId, companyId);
    if (!a.isLead) throw new CompanyError("Réservé au patron et aux co-patrons.");
    return a;
}

function setDeputy({ actorId, companyId, memberId, on }) {
    const a = requireWorker(actorId, companyId);
    if (!a.isBoss) throw new CompanyError("Seul le patron nomme les co-patrons.");
    const id = String(memberId || "");
    if (!company.getEmployees(a.company.id).some((e) => e.discord_id === id)) throw new CompanyError("Ce joueur ne travaille pas dans ton entreprise.");
    return transaction(() => {
        const list = deputies(a.company.id);
        if (on && !list.includes(id)) {
            if (list.length >= MAX_DEPUTIES) throw new CompanyError(`${MAX_DEPUTIES} co-patrons au maximum.`);
            db.prepare("INSERT INTO metal_deputies (company_id, discord_id, named_at) VALUES (?, ?, ?) ON CONFLICT(company_id, discord_id) DO UPDATE SET named_at = excluded.named_at")
                .run(a.company.id, id, Date.now());
        }
        if (!on) db.prepare("DELETE FROM metal_deputies WHERE company_id = ? AND discord_id = ?").run(a.company.id, id);
        if (on !== list.includes(id)) company.log(a.company.id, "role", { actorId, targetId: id, note: on ? "Co-patron" : "Employé" });
        return { name: company.nameOf(id) || "", on };
    });
}

/* ---------- Stockage ---------- */

function stockCount(companyId, itemId) {
    const row = db.prepare("SELECT quantity FROM rp_company_stock WHERE company_id = ? AND item_id = ?").get(Number(companyId), itemId);
    return row ? row.quantity : 0;
}

// Retire des objets du stockage (à appeler dans une transaction, quantités déjà vérifiées)
function takeStock(companyId, itemId, quantity) {
    const have = stockCount(companyId, itemId);
    if (have < quantity) throw new CompanyError("Le stockage a changé entre-temps : réessaie.");
    if (have === quantity) db.prepare("DELETE FROM rp_company_stock WHERE company_id = ? AND item_id = ?").run(Number(companyId), itemId);
    else db.prepare("UPDATE rp_company_stock SET quantity = quantity - ? WHERE company_id = ? AND item_id = ?").run(quantity, Number(companyId), itemId);
}

module.exports = { SECTOR, SETTINGS, MAX_DEPUTIES, getSetting, settings, setSettings, isMetal, deputies, requireWorker, requireLead, setDeputy, stockCount, takeStock };
