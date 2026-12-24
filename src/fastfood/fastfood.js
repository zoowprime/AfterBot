// =========================================
// FAST-FOOD — secteur « fastfood » : accès et réglages du staff
// -----------------------------------------
// Une entreprise du secteur « fastfood » (voir company/sectors.js) achète ses produits
// aux FERMES, les cuit (plaque, friteuse), prépare le comptoir, assemble les burgers et
// les menus. Achats, ventes et livraisons : tablette commune (src/trade/). Tout passe par le STOCKAGE de l'entreprise
// (rp_company_stock) : les livraisons y arrivent, la cuisine y prend et y range.
// Patron et employés travaillent tous en cuisine (pas de postes).
// Les valeurs sont des réglages du staff : l'économie n'est pas encore fixée.
// =========================================

const { db, transaction } = require("../database/db");
const company = require("../company/company");

const { CompanyError } = company;
const SECTOR = "fastfood";

const SETTINGS = {
    rest_seconds: { label: "Pause après chaque cuisson ou assemblage (secondes)", value: 10, min: 0, max: 3600 },
    batch_max: { label: "Cuisson : fournées lancées en une fois (maximum)", value: 3, min: 1, max: 20 },
    stack_max: { label: "Assemblage : burgers identiques en une fois (maximum)", value: 4, min: 1, max: 20 },
    prep_max: { label: "Comptoir : préparations ou menus en une fois (maximum)", value: 10, min: 1, max: 50 }
};

db.exec(`
    CREATE TABLE IF NOT EXISTS fastfood_settings (
        key   TEXT PRIMARY KEY,
        value INTEGER NOT NULL
    );
`);

/* ---------- Réglages ---------- */

function getSetting(key) {
    const row = db.prepare("SELECT value FROM fastfood_settings WHERE key = ?").get(key);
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
            db.prepare("INSERT INTO fastfood_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, n);
            changed.push(`${s.label} : ${n}`);
        }
        return changed;
    });
}

/* ---------- Accès ---------- */

// Membre (patron ou employé) de CE fast-food : { company, role, isBoss }
function requireCook(actorId, companyId) {
    const c = company.getCompany(companyId);
    if (!c) throw new CompanyError("Cette entreprise n'existe plus.");
    if (c.sector !== SECTOR) throw new CompanyError("Cette entreprise n'est pas un fast-food.");
    const m = company.membershipOf(actorId);
    if (!m || m.company.id !== c.id) throw new CompanyError("Tu ne travailles pas dans ce fast-food.");
    return { company: c, role: m.role, isBoss: m.role === "boss" };
}

module.exports = { SECTOR, SETTINGS, getSetting, settings, setSettings, requireCook };
