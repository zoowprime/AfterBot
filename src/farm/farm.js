// =========================================
// FERME — secteur « farm » : accès et réglages du staff
// -----------------------------------------
// Une entreprise du secteur « farm » (voir company/sectors.js) est une ferme.
// Fournisseur agricole : engrais (compostage), puis cultures, graines, fumier,
// élevage (étapes suivantes). Tout ce qu'elle produit va dans le STOCKAGE de
// l'entreprise (rp_company_stock) : pour vendre, le fermier sort la marchandise,
// la donne à l'acheteur et lui présente une facture papier.
// Patron et employés travaillent tous à la ferme (pas de postes).
// Les valeurs (temps d'attente, tailles de lot, stocks max) sont des
// réglages du staff : l'économie n'est pas encore fixée.
// =========================================

const { db, transaction } = require("../database/db");
const company = require("../company/company");

const { CompanyError } = company;
const SECTOR = "farm";

const SETTINGS = {
    compost_cooldown: { label: "Compostage : attente entre deux lots d'un même fermier (minutes)", value: 30, min: 0, max: 1440 },
    compost_lot_min: { label: "Compostage : sacs d'engrais pour un score de 0", value: 2, min: 0, max: 100 },
    compost_lot_max: { label: "Compostage : sacs d'engrais pour un score de 100", value: 12, min: 1, max: 200 },
    engrais_max: { label: "Stock maximum d'engrais d'une ferme (sacs)", value: 200, min: 0, max: 5000 },
    plots: { label: "Cultures : nombre de parcelles d'une ferme", value: 6, min: 1, max: 30 },
    rot_hours: { label: "Cultures : heures avant qu'une récolte mûre ne pourrisse", value: 48, min: 1, max: 720 },
    tomate_minutes: { label: "Tomates : temps de pousse (minutes)", value: 180, min: 1, max: 10080 },
    tomate_yield: { label: "Tomates : récolte de base (unités)", value: 20, min: 1, max: 500 },
    salade_minutes: { label: "Salades : temps de pousse (minutes)", value: 120, min: 1, max: 10080 },
    salade_yield: { label: "Salades : récolte de base (unités)", value: 12, min: 1, max: 500 },
    oignon_minutes: { label: "Oignons : temps de pousse (minutes)", value: 150, min: 1, max: 10080 },
    oignon_yield: { label: "Oignons : récolte de base (unités)", value: 16, min: 1, max: 500 },
    ble_minutes: { label: "Blé : temps de pousse (minutes)", value: 240, min: 1, max: 10080 },
    ble_yield: { label: "Blé : récolte de base (bottes)", value: 10, min: 1, max: 500 },
    chanvre_minutes: { label: "Chanvre : temps de pousse (minutes)", value: 300, min: 1, max: 10080 },
    chanvre_yield: { label: "Chanvre : récolte de base (graines)", value: 15, min: 1, max: 500 },
    bake_wheat: { label: "Fournil : bottes de blé par fournée", value: 2, min: 1, max: 50 },
    bake_bread: { label: "Fournil : pains par fournée (score parfait)", value: 8, min: 1, max: 100 }
};

db.exec(`
    CREATE TABLE IF NOT EXISTS farm_settings (
        key   TEXT PRIMARY KEY,
        value INTEGER NOT NULL
    );
`);

/* ---------- Réglages ---------- */

function getSetting(key) {
    const row = db.prepare("SELECT value FROM farm_settings WHERE key = ?").get(key);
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
            db.prepare("INSERT INTO farm_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, n);
            changed.push(`${s.label} : ${n}`);
        }
        if (getSetting("compost_lot_min") > getSetting("compost_lot_max")) {
            throw new CompanyError("Le lot pour un score de 0 ne peut pas dépasser le lot pour un score de 100.");
        }
        return changed;
    });
}

/* ---------- Accès ---------- */

function isFarm(c) {
    return Boolean(c && c.sector === SECTOR);
}

// Membre (patron ou employé) de CETTE ferme : { company, role }
function requireFarmer(actorId, companyId) {
    const c = company.getCompany(companyId);
    if (!c) throw new CompanyError("Cette entreprise n'existe plus.");
    if (!isFarm(c)) throw new CompanyError("Cette entreprise n'est pas une ferme.");
    const m = company.membershipOf(actorId);
    if (!m || m.company.id !== c.id) throw new CompanyError("Tu ne travailles pas dans cette ferme.");
    return { company: c, role: m.role, isBoss: m.role === "boss" };
}

function stockCount(companyId, itemId) {
    const row = db.prepare("SELECT quantity FROM rp_company_stock WHERE company_id = ? AND item_id = ?").get(Number(companyId), itemId);
    return row ? row.quantity : 0;
}

// Retire des objets du stockage de la ferme (à appeler dans une transaction)
function takeStock(companyId, itemId, quantity, what = "cet objet") {
    const row = db.prepare("SELECT * FROM rp_company_stock WHERE company_id = ? AND item_id = ?").get(Number(companyId), itemId);
    const have = row ? row.quantity : 0;
    if (have < quantity) throw new CompanyError(`Il faut ${quantity} ${what} dans le stockage de la ferme (il y en a ${have}).`);
    if (have === quantity) db.prepare("DELETE FROM rp_company_stock WHERE id = ?").run(row.id);
    else db.prepare("UPDATE rp_company_stock SET quantity = quantity - ? WHERE id = ?").run(quantity, row.id);
}

module.exports = { SECTOR, SETTINGS, getSetting, settings, setSettings, isFarm, requireFarmer, stockCount, takeStock };
