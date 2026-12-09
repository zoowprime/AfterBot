// =========================================
// PHARMACIE DE L'HÔPITAL — médicaments, ingrédients, registre des stupéfiants
// -----------------------------------------
// - Médicaments et ingrédients sont aussi des objets d'inventaire (catalogue,
//   catégorie « Médical ») : ils arrivent par livraison, se volent, se revendent.
// - Dans la pharmacie, chaque médicament a une QUALITÉ (production, étape 5) :
//     failed  Raté      : jamais stocké (matières perdues)
//     poor    Médiocre  : efficacité réduite, risque d'aggraver le patient
//     standard Standard : fonctionne normalement
//     excellent Excellent : effet renforcé, rétablissement plus rapide
//   Un objet déposé depuis un inventaire entre en qualité Standard.
// - Stupéfiants (morphine, anesthésiant, substitut, adrénaline) : chaque entrée
//   et chaque sortie est écrite au registre ; la secrétaire (ou le directeur)
//   doit signer chaque ligne. Les lignes non signées sont signalées.
// =========================================

const { db, transaction } = require("../database/db");
const inv = require("../inventory/inventory");
const company = require("../company/company");
const hospital = require("./hospital");

const { CompanyError } = company;

// Médicaments : catégorie (§6), stupéfiant, recette (§10), attente après production (minutes)
const MEDS = [
    { id: "antalgique", name: "Antalgique léger", category: "Accident mineur", narcotic: false, wait: 2, recipe: { ecorce_saule: 2, menthe: 1, eau_sterile: 1 } },
    { id: "sirop_febrifuge", name: "Sirop fébrifuge", category: "Petite maladie", narcotic: false, wait: 2, recipe: { echinacee: 2, menthe: 1, miel: 1 } },
    { id: "serum", name: "Sérum physiologique", category: "Petite maladie", narcotic: false, wait: 1, recipe: { sel: 1, eau_sterile: 2 } },
    { id: "antibiotique", name: "Antibiotique", category: "Maladie grave", narcotic: false, wait: 5, recipe: { penicilline: 2, ail_sauvage: 1, eau_sterile: 1 } },
    { id: "hemostatique", name: "Hémostatique", category: "Accident majeur", narcotic: false, wait: 4, recipe: { ortie: 2, aloe_vera: 1, eau_sterile: 1 } },
    { id: "morphine", name: "Morphine", category: "Accident majeur", narcotic: true, wait: 8, recipe: { pavot: 3, alcool_medical: 1, eau_sterile: 1 } },
    { id: "anesthesiant", name: "Anesthésiant", category: "Accident majeur", narcotic: true, wait: 6, recipe: { morphine: 1, valeriane: 2, eau_sterile: 1 } },
    { id: "substitut", name: "Substitut de sevrage", category: "Addiction", narcotic: true, wait: 6, recipe: { pavot: 1, valeriane: 1, eau_sterile: 1 } },
    { id: "adrenaline", name: "Adrénaline", category: "Maladie grave", narcotic: true, wait: 4, recipe: { ephedra: 2, digitale: 1, eau_sterile: 1 } }
];

// Ingrédients (fournisseurs agréés). stolenUse : détournables pour fabriquer des stupéfiants
const INGREDIENTS = [
    { id: "ecorce_saule", name: "Écorce de saule" },
    { id: "menthe", name: "Menthe" },
    { id: "eau_sterile", name: "Eau stérile" },
    { id: "echinacee", name: "Échinacée" },
    { id: "miel", name: "Miel" },
    { id: "sel", name: "Sel" },
    { id: "penicilline", name: "Culture de pénicilline" },
    { id: "ail_sauvage", name: "Ail sauvage" },
    { id: "ortie", name: "Ortie" },
    { id: "aloe_vera", name: "Aloe vera" },
    { id: "pavot", name: "Pavot", sensitive: true },
    { id: "alcool_medical", name: "Alcool médical", sensitive: true },
    { id: "valeriane", name: "Valériane" },
    { id: "ephedra", name: "Éphédra", sensitive: true },
    { id: "digitale", name: "Digitale" }
];

const QUALITIES = ["poor", "standard", "excellent"];
const QUALITY_LABELS = { failed: "Raté", poor: "Médiocre", standard: "Standard", excellent: "Excellent" };

const MED_BY_ID = new Map(MEDS.map((m) => [m.id, m]));
const ING_BY_ID = new Map(INGREDIENTS.map((i) => [i.id, i]));
const getMed = (id) => MED_BY_ID.get(String(id)) || null;
const getIngredient = (id) => ING_BY_ID.get(String(id)) || null;
const isPharmacyItem = (id) => Boolean(getMed(id) || getIngredient(id));
const nameOfItem = (id) => getMed(id)?.name || getIngredient(id)?.name || id;

db.exec(`
    CREATE TABLE IF NOT EXISTS hospital_pharmacy (
        company_id  INTEGER NOT NULL,
        item_id     TEXT NOT NULL,
        quality     TEXT NOT NULL DEFAULT 'standard',
        quantity    INTEGER NOT NULL CHECK (quantity >= 0),
        PRIMARY KEY (company_id, item_id, quality)
    );

    -- Registre des stupéfiants : une ligne par entrée ou sortie
    CREATE TABLE IF NOT EXISTS hospital_registry (
        id            INTEGER PRIMARY KEY AUTOINCREMENT,
        company_id    INTEGER NOT NULL,
        direction     TEXT NOT NULL,              -- in | out
        item_id       TEXT NOT NULL,
        quality       TEXT NOT NULL DEFAULT 'standard',
        quantity      INTEGER NOT NULL,
        reason        TEXT NOT NULL DEFAULT '',   -- dépôt, production, livraison, patient n° X, retrait, vol…
        file_id       INTEGER,
        actor_id      TEXT NOT NULL DEFAULT '',
        at            INTEGER NOT NULL,
        signed_by     TEXT NOT NULL DEFAULT '',
        signed_at     INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS idx_hospital_registry ON hospital_registry(company_id, id DESC);

    -- Journal des mouvements de la pharmacie (qui a pris quoi) : traçabilité, vols internes
    CREATE TABLE IF NOT EXISTS hospital_moves (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        company_id  INTEGER NOT NULL,
        kind        TEXT NOT NULL,              -- deposit | withdraw | theft | stocktake
        item_id     TEXT NOT NULL DEFAULT '',
        quality     TEXT NOT NULL DEFAULT 'standard',
        quantity    INTEGER NOT NULL DEFAULT 0,
        actor_id    TEXT NOT NULL DEFAULT '',
        note        TEXT NOT NULL DEFAULT '',
        at          INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_hospital_moves ON hospital_moves(company_id, id DESC);

    -- Signalements (même table que finance.js) : vols, marché noir
    CREATE TABLE IF NOT EXISTS hospital_flags (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        company_id  INTEGER NOT NULL,
        kind        TEXT NOT NULL,
        actor_id    TEXT NOT NULL DEFAULT '',
        note        TEXT NOT NULL DEFAULT '',
        at          INTEGER NOT NULL,
        closed      INTEGER NOT NULL DEFAULT 0
    );
`);

/* ---------- Stock ---------- */

function stockRows(companyId) {
    return db.prepare("SELECT * FROM hospital_pharmacy WHERE company_id = ? AND quantity > 0").all(Number(companyId));
}

function countOf(companyId, itemId, quality = null) {
    const row = quality
        ? db.prepare("SELECT COALESCE(SUM(quantity), 0) AS n FROM hospital_pharmacy WHERE company_id = ? AND item_id = ? AND quality = ?").get(Number(companyId), itemId, quality)
        : db.prepare("SELECT COALESCE(SUM(quantity), 0) AS n FROM hospital_pharmacy WHERE company_id = ? AND item_id = ?").get(Number(companyId), itemId);
    return row.n;
}

// Sans transaction (à appeler dans une transaction)
function addRaw(companyId, itemId, quantity, quality = "standard") {
    const q = getMed(itemId) ? quality : "standard";
    db.prepare(`
        INSERT INTO hospital_pharmacy (company_id, item_id, quality, quantity) VALUES (?, ?, ?, ?)
        ON CONFLICT(company_id, item_id, quality) DO UPDATE SET quantity = quantity + excluded.quantity`)
        .run(Number(companyId), itemId, q, quantity);
}

function takeRaw(companyId, itemId, quantity, quality = "standard") {
    const q = getMed(itemId) ? quality : "standard";
    const have = countOf(companyId, itemId, q);
    if (have < quantity) {
        throw new CompanyError(`Pas assez de ${nameOfItem(itemId)}${getMed(itemId) ? ` (${QUALITY_LABELS[q].toLowerCase()})` : ""} en pharmacie : ${have} en stock.`);
    }
    db.prepare("UPDATE hospital_pharmacy SET quantity = quantity - ? WHERE company_id = ? AND item_id = ? AND quality = ?")
        .run(quantity, Number(companyId), itemId, q);
}

function registryRaw(companyId, { direction, itemId, quality = "standard", quantity, reason, fileId = null, actorId }) {
    if (!getMed(itemId)?.narcotic) return;
    db.prepare(`
        INSERT INTO hospital_registry (company_id, direction, item_id, quality, quantity, reason, file_id, actor_id, at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(Number(companyId), direction, itemId, quality, quantity, reason || "", fileId, String(actorId || ""), Date.now());
}

// Réserve sécurisée : stupéfiants et ingrédients sensibles
const isReserveItem = (id) => Boolean(getMed(id)?.narcotic || getIngredient(id)?.sensitive);

// access : si fourni et sans droit sur la réserve, les quantités de la réserve sont masquées
function stockView(companyId, access = null) {
    const rows = stockRows(companyId);
    const hidden = access ? !canUseReserve(access) : false;
    const meds = MEDS.map((m) => {
        const byQuality = Object.fromEntries(QUALITIES.map((q) => [q, rows.find((r) => r.item_id === m.id && r.quality === q)?.quantity || 0]));
        const total = QUALITIES.reduce((s, q) => s + byQuality[q], 0);
        if (hidden && m.narcotic) return { id: m.id, name: m.name, category: m.category, narcotic: true, reserve: true, locked: true, total: null, low: false, byQuality: { poor: 0, standard: 0, excellent: 0 } };
        return { id: m.id, name: m.name, category: m.category, narcotic: m.narcotic, reserve: m.narcotic, total, low: total < 3, byQuality };
    });
    const ingredients = INGREDIENTS.map((i) => {
        const locked = hidden && Boolean(i.sensitive);
        return { id: i.id, name: i.name, sensitive: Boolean(i.sensitive), reserve: Boolean(i.sensitive), locked, quantity: locked ? null : rows.find((r) => r.item_id === i.id)?.quantity || 0 };
    });
    return { meds, ingredients };
}

/* ---------- Droits ---------- */

// Réserve sécurisée : patron, directeur, médecins et infirmiers. Stock courant : tout membre qui a un poste.
function canUseReserve(a) {
    return a.isBoss || ["director", "doctor", "nurse"].includes(a.role);
}

/* ---------- Mouvements inventaire ↔ pharmacie ---------- */

function deposit({ actorId, companyId, itemId, quantity }) {
    const a = hospital.requireAccess(actorId, companyId);
    if (!a.role) throw new CompanyError("Il faut un poste à l'hôpital.");
    if (!isPharmacyItem(itemId)) throw new CompanyError("Seuls les médicaments et ingrédients vont en pharmacie.");
    const qty = Math.floor(Number(quantity));
    if (!Number.isInteger(qty) || qty < 1 || qty > 10_000) throw new CompanyError("Quantité invalide.");
    return transaction(() => {
        inv.removeByItem(actorId, itemId, qty, `Tu n'as pas ${qty} × ${nameOfItem(itemId)} sur toi.`);
        addRaw(a.company.id, itemId, qty, "standard");
        registryRaw(a.company.id, { direction: "in", itemId, quantity: qty, reason: "Dépôt depuis un inventaire", actorId });
        moveRaw(a.company.id, { kind: "deposit", itemId, quantity: qty, actorId });
        inv.logHistory(actorId, "pharmacy_deposit", itemId, qty, String(a.company.id));
        return { item: nameOfItem(itemId), quantity: qty };
    });
}

function withdraw({ actorId, companyId, itemId, quantity, quality = "standard" }) {
    const a = hospital.requireAccess(actorId, companyId);
    if (!isPharmacyItem(itemId)) throw new CompanyError("Produit inconnu.");
    if (!a.role) throw new CompanyError("Il faut un poste à l'hôpital.");
    if (isReserveItem(itemId) && !canUseReserve(a)) throw new CompanyError("Réserve sécurisée : seuls le directeur, les médecins et les infirmiers y ont accès.");
    const qty = Math.floor(Number(quantity));
    if (!Number.isInteger(qty) || qty < 1 || qty > 10_000) throw new CompanyError("Quantité invalide.");
    return transaction(() => {
        takeRaw(a.company.id, itemId, qty, quality);
        inv.addRaw(actorId, itemId, qty);
        registryRaw(a.company.id, { direction: "out", itemId, quality, quantity: qty, reason: "Retrait vers un inventaire", actorId });
        moveRaw(a.company.id, { kind: "withdraw", itemId, quality, quantity: qty, actorId });
        inv.logHistory(actorId, "pharmacy_withdraw", itemId, qty, String(a.company.id));
        return { item: nameOfItem(itemId), quantity: qty };
    });
}

/* ---------- Journal, vols, inventaire ---------- */

const MOVE_LABELS = { deposit: "Rangé", withdraw: "Sorti", theft: "Vol déclaré", stocktake: "Inventaire" };

function moveRaw(companyId, { kind, itemId = "", quality = "standard", quantity = 0, actorId, note = "" }) {
    db.prepare("INSERT INTO hospital_moves (company_id, kind, item_id, quality, quantity, actor_id, note, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
        .run(Number(companyId), kind, itemId, getMed(itemId) ? quality : "standard", quantity, String(actorId || ""), note, Date.now());
}

function moves(companyId, limit = 80) {
    return db.prepare("SELECT * FROM hospital_moves WHERE company_id = ? ORDER BY id DESC LIMIT ?").all(Number(companyId), limit)
        .map((m) => ({
            id: m.id, kind: m.kind, kindLabel: MOVE_LABELS[m.kind] || m.kind, itemId: m.item_id, item: m.item_id ? nameOfItem(m.item_id) : "",
            quality: getMed(m.item_id) ? QUALITY_LABELS[m.quality] : null, quantity: m.quantity, reserve: isReserveItem(m.item_id),
            actor: company.nameOf(m.actor_id) || "", note: m.note, at: m.at
        }));
}

function requireDesk(a) {
    if (!a.can.desk && !a.can.manage) throw new CompanyError("Réservé au secrétariat et à la direction.");
}

// Déclarer un vol : les produits manquants sortent du stock, le registre et le Département de la Santé sont prévenus
function reportTheft({ actorId, companyId, items, note, suspect = "" }) {
    const a = hospital.requireAccess(actorId, companyId);
    requireDesk(a);
    const list = (Array.isArray(items) ? items : []).slice(0, 30)
        .map((i) => ({ itemId: String(i?.itemId || ""), quality: QUALITIES.includes(i?.quality) ? i.quality : "standard", quantity: Math.floor(Number(i?.quantity)) }))
        .filter((i) => isPharmacyItem(i.itemId) && Number.isInteger(i.quantity) && i.quantity > 0);
    if (!list.length) throw new CompanyError("Indique au moins un produit volé.");
    const text = String(note || "").trim().slice(0, 300);
    if (text.length < 5) throw new CompanyError("Décris ce qui s'est passé (5 caractères au moins).");
    const who = String(suspect || "").trim().slice(0, 80);
    return transaction(() => {
        for (const i of list) {
            takeRaw(a.company.id, i.itemId, i.quantity, i.quality);
            registryRaw(a.company.id, { direction: "out", itemId: i.itemId, quality: i.quality, quantity: i.quantity, reason: "Vol déclaré", actorId });
            moveRaw(a.company.id, { kind: "theft", itemId: i.itemId, quality: i.quality, quantity: i.quantity, actorId, note: text });
        }
        const summary = list.map((i) => `${i.quantity} × ${nameOfItem(i.itemId)}`).join(", ");
        db.prepare("INSERT INTO hospital_flags (company_id, kind, actor_id, note, at) VALUES (?, 'theft', ?, ?, ?)")
            .run(a.company.id, String(actorId), `${summary}. ${text}${who ? ` Suspect : ${who}.` : ""}`, Date.now());
        return { company: a.company, summary, note: text, suspect: who, reserve: list.some((i) => isReserveItem(i.itemId)) };
    });
}

// Inventaire des stupéfiants : ce que le registre annonce face à ce qui est vraiment en stock
function stocktake({ actorId, companyId }) {
    const a = hospital.requireAccess(actorId, companyId);
    requireDesk(a);
    const rows = MEDS.filter((m) => m.narcotic).map((m) => {
        const r = db.prepare(`SELECT COALESCE(SUM(CASE WHEN direction = 'in' THEN quantity ELSE -quantity END), 0) AS n
            FROM hospital_registry WHERE company_id = ? AND item_id = ?`).get(a.company.id, m.id);
        const actual = countOf(a.company.id, m.id);
        return { id: m.id, name: m.name, expected: r.n, actual, gap: actual - r.n };
    });
    const gaps = rows.filter((r) => r.gap !== 0);
    moveRaw(a.company.id, { kind: "stocktake", actorId, note: gaps.length ? gaps.map((g) => `${g.name} ${g.gap > 0 ? "+" : ""}${g.gap}`).join(", ") : "Conforme au registre" });
    return { rows, gaps: gaps.length };
}

/* ---------- Registre ---------- */

function registry(companyId, limit = 80) {
    return db.prepare("SELECT * FROM hospital_registry WHERE company_id = ? ORDER BY id DESC LIMIT ?").all(Number(companyId), limit)
        .map((r) => ({
            id: r.id, direction: r.direction, item: nameOfItem(r.item_id), itemId: r.item_id, quality: QUALITY_LABELS[r.quality] || r.quality,
            quantity: r.quantity, reason: r.reason, fileId: r.file_id, actor: company.nameOf(r.actor_id) || "", at: r.at,
            signed: Boolean(r.signed_by), signedBy: r.signed_by ? company.nameOf(r.signed_by) || "" : null, signedAt: r.signed_at || null
        }));
}

function unsignedCount(companyId) {
    return db.prepare("SELECT COUNT(*) AS n FROM hospital_registry WHERE company_id = ? AND signed_by = ''").get(Number(companyId)).n;
}

// Signer une ligne (ou toutes : ids = "all")
function sign({ actorId, companyId, ids }) {
    const a = hospital.requireAccess(actorId, companyId);
    if (!a.can.desk && !a.isBoss) throw new CompanyError("Le registre est tenu par la secrétaire (ou le directeur).");
    const now = Date.now();
    if (ids === "all") {
        return db.prepare("UPDATE hospital_registry SET signed_by = ?, signed_at = ? WHERE company_id = ? AND signed_by = ''")
            .run(String(actorId), now, a.company.id).changes;
    }
    const list = (Array.isArray(ids) ? ids : [ids]).map(Number).filter(Number.isInteger).slice(0, 200);
    let n = 0;
    for (const id of list) {
        n += db.prepare("UPDATE hospital_registry SET signed_by = ?, signed_at = ? WHERE id = ? AND company_id = ? AND signed_by = ''")
            .run(String(actorId), now, id, a.company.id).changes;
    }
    return n;
}

module.exports = {
    MEDS, INGREDIENTS, QUALITIES, QUALITY_LABELS, getMed, getIngredient, isPharmacyItem, nameOfItem,
    countOf, addRaw, takeRaw, registryRaw, stockView, canUseReserve, isReserveItem, deposit, withdraw, registry, unsignedCount, sign,
    moveRaw, moves, reportTheft, stocktake
};
