// =========================================
// HÔPITAL — caisse, approvisionnement, paie, factures
// -----------------------------------------
// - Caisse de l'hôpital : son propre solde (centimes). Le directeur l'alimente
//   depuis son compte Buckme, ou y reprend de l'argent. Tout est noté au journal.
// - Trois filières d'approvisionnement (gestion : directeur, ou médecin sans directeur) :
//     crate    Caisses de médicaments : cher, livré tout de suite, qualité Standard.
//     supplier Fournisseurs agréés : ingrédients bon marché, à transformer (étape 5).
//     black    Marché noir : le moins cher, sans papiers. Risques : arnaque (argent
//              perdu), produit médiocre, et une trace qui peut arriver au
//              Département de la Santé (signalement → enquête, licences).
//              Les stupéfiants du marché noir n'entrent PAS au registre : un écart
//              entre stock et registre est un indice pour les enquêteurs.
// - Paie : le directeur fixe un salaire par membre et verse la paie d'un coup
//   (tout ou rien) sur les comptes Buckme.
// - Factures : la secrétaire (ou la gestion) facture un dossier ; le patient
//   paie lui-même depuis le panel (Actions → Soins et factures).
// =========================================

const { db, transaction } = require("../database/db");
const bank = require("../economy/bank");
const company = require("../company/company");
const hospital = require("./hospital");
const pharmacy = require("./pharmacy");
const npcFund = require("../npc/fund");

const { CompanyError } = company;
const { formatMoney } = bank;

// Prix en dollars
const CRATE_PRICES = { antalgique: 120, sirop_febrifuge: 150, serum: 100, antibiotique: 320, hemostatique: 420, morphine: 520, anesthesiant: 620, substitut: 460, adrenaline: 700 };
const SUPPLIER_PRICES = {
    ecorce_saule: 12, menthe: 8, eau_sterile: 6, echinacee: 14, miel: 10, sel: 4, penicilline: 45, ail_sauvage: 12,
    ortie: 10, aloe_vera: 18, pavot: 40, alcool_medical: 25, valeriane: 16, ephedra: 38, digitale: 30
};
// Marché noir : stupéfiants et ingrédients sensibles, environ moitié prix
const BLACK_PRICES = { morphine: 230, anesthesiant: 280, substitut: 200, adrenaline: 320, antibiotique: 150, pavot: 18, alcool_medical: 11, ephedra: 16 };
const BLACK_SCAM = 0.15;     // argent perdu, rien livré
const BLACK_POOR = 0.4;      // médicament livré en qualité Médiocre
const BLACK_TRACE = 0.25;    // la transaction laisse une trace (signalement)
const MAX_ORDER = 50;
const LOW_STOCK = 3;

// Tarifs indicatifs des soins (suggestion de facture)
const TARIFFS = { base: 150, triage: { minor: 0, moderate: 150, critical: 400 }, act: { surgery: 1500, reanimation: 600, followup: 100 } };

db.exec(`
    CREATE TABLE IF NOT EXISTS hospital_funds (
        company_id INTEGER PRIMARY KEY,
        balance    INTEGER NOT NULL DEFAULT 0 CHECK (balance >= 0)
    );
    CREATE TABLE IF NOT EXISTS hospital_ledger (
        id         INTEGER PRIMARY KEY AUTOINCREMENT,
        company_id INTEGER NOT NULL,
        kind       TEXT NOT NULL,          -- fund | payout | crate | supplier | black | payroll | bill
        amount     INTEGER NOT NULL,       -- + entrée, - sortie (centimes)
        label      TEXT NOT NULL DEFAULT '',
        actor_id   TEXT NOT NULL DEFAULT '',
        at         INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_hospital_ledger ON hospital_ledger(company_id, id DESC);
    CREATE TABLE IF NOT EXISTS hospital_salaries (
        company_id INTEGER NOT NULL,
        discord_id TEXT NOT NULL,
        salary     INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (company_id, discord_id)
    );
    CREATE TABLE IF NOT EXISTS hospital_bills (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        company_id  INTEGER NOT NULL,
        file_id     INTEGER,
        patient_id  TEXT NOT NULL,
        amount      INTEGER NOT NULL,
        motif       TEXT NOT NULL DEFAULT '',
        status      TEXT NOT NULL DEFAULT 'unpaid',   -- unpaid | paid | cancelled
        created_by  TEXT NOT NULL DEFAULT '',
        created_at  INTEGER NOT NULL,
        paid_at     INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS idx_hospital_bills ON hospital_bills(patient_id, status);
    -- Signalements (marché noir tracé, vols…) visibles par le Département de la Santé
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

const cents = (dollars) => Math.round(Number(dollars) * 100);
const STATUS_LABELS = { unpaid: "À payer", paid: "Payée", cancelled: "Annulée" };
const FLAG_LABELS = { black_market: "Achat au marché noir", theft: "Vol à la pharmacie" };

/* ---------- Caisse ---------- */

function balanceOf(companyId) {
    return db.prepare("SELECT balance FROM hospital_funds WHERE company_id = ?").get(Number(companyId))?.balance || 0;
}

function moveRaw(companyId, delta, kind, label, actorId) {
    const now = balanceOf(companyId) + delta;
    if (now < 0) throw new CompanyError(`La caisse de l'hôpital n'a que ${formatMoney(balanceOf(companyId))}.`);
    db.prepare(`INSERT INTO hospital_funds (company_id, balance) VALUES (?, ?)
        ON CONFLICT(company_id) DO UPDATE SET balance = excluded.balance`).run(Number(companyId), now);
    db.prepare("INSERT INTO hospital_ledger (company_id, kind, amount, label, actor_id, at) VALUES (?, ?, ?, ?, ?, ?)")
        .run(Number(companyId), kind, delta, label, String(actorId || ""), Date.now());
    return now;
}

function ledger(companyId, limit = 60) {
    return db.prepare("SELECT * FROM hospital_ledger WHERE company_id = ? ORDER BY id DESC LIMIT ?").all(Number(companyId), limit)
        .map((r) => ({ id: r.id, kind: r.kind, amount: r.amount, label: r.label, actor: r.actor_id ? company.nameOf(r.actor_id) || "" : "", at: r.at }));
}

// Compte Buckme courant d'un joueur, sous la forme attendue par bank.applyMovement
function playerAccount(discordId, who = "Ce joueur") {
    const row = bank.getPlayer(discordId);
    if (!row) throw new CompanyError(`${who} n'a pas de compte Buckme.`);
    return { kind: "player", row };
}

function amountOf(value, max = 1_000_000) {
    const n = cents(value);
    if (!Number.isInteger(n) || n < 100 || n > max * 100) throw new CompanyError(`Montant invalide (entre 1 $ et ${formatMoney(max * 100)}).`);
    return n;
}

function requireManage(actorId, companyId) {
    const a = hospital.requireAccess(actorId, companyId);
    if (!a.can.manage) throw new CompanyError("Réservé au directeur (ou à un médecin s'il n'y a pas de directeur).");
    return a;
}

// Le directeur verse de l'argent de son compte Buckme dans la caisse
function fund({ actorId, companyId, amount }) {
    const a = requireManage(actorId, companyId);
    const value = amountOf(amount);
    return transaction(() => {
        const acc = playerAccount(actorId, "Tu");
        const frozen = bank.frozenError(acc);
        if (frozen) throw new CompanyError(frozen);
        if (acc.row.current_balance < value) throw new CompanyError(`Ton compte Buckme n'a que ${formatMoney(acc.row.current_balance)}.`);
        bank.applyMovement(acc, -value, { type: "hospital", label: `Versement à la caisse de ${a.company.name}`, counterpartName: a.company.name, byId: actorId });
        moveRaw(a.company.id, value, "fund", "Versement du directeur", actorId);
        return { amount: value };
    });
}

// …ou reprend de l'argent de la caisse vers son compte
function payout({ actorId, companyId, amount }) {
    const a = requireManage(actorId, companyId);
    const value = amountOf(amount);
    return transaction(() => {
        const acc = playerAccount(actorId, "Tu");
        const ceiling = bank.ceilingError(acc, value);
        if (ceiling) throw new CompanyError(ceiling);
        moveRaw(a.company.id, -value, "payout", "Retrait vers le compte du directeur", actorId);
        bank.applyMovement(acc, value, { type: "hospital", label: `Retrait de la caisse de ${a.company.name}`, counterpartName: a.company.name, byId: actorId });
        return { amount: value };
    });
}

/* ---------- Approvisionnement ---------- */

function catalogue() {
    const name = pharmacy.nameOfItem;
    return {
        crate: Object.entries(CRATE_PRICES).map(([id, price]) => ({ id, name: name(id), price: price * 100, narcotic: Boolean(pharmacy.getMed(id)?.narcotic) })),
        supplier: Object.entries(SUPPLIER_PRICES).map(([id, price]) => ({ id, name: name(id), price: price * 100, sensitive: Boolean(pharmacy.getIngredient(id)?.sensitive) })),
        black: Object.entries(BLACK_PRICES).map(([id, price]) => ({ id, name: name(id), price: price * 100, med: Boolean(pharmacy.getMed(id)) }))
    };
}

const CHANNEL_PRICES = { crate: CRATE_PRICES, supplier: SUPPLIER_PRICES, black: BLACK_PRICES };
const CHANNEL_LABELS = { crate: "Caisse de médicaments", supplier: "Fournisseur agréé", black: "Marché noir" };

// random : injectable pour les tests
function buy({ actorId, companyId, channel, itemId, quantity, random = Math.random }) {
    const a = requireManage(actorId, companyId);
    const prices = CHANNEL_PRICES[channel];
    if (!prices) throw new CompanyError("Filière inconnue.");
    const unit = prices[itemId];
    if (!unit) throw new CompanyError("Ce produit n'est pas proposé ici.");
    const qty = Math.floor(Number(quantity));
    if (!Number.isInteger(qty) || qty < 1 || qty > MAX_ORDER) throw new CompanyError(`Commande entre 1 et ${MAX_ORDER} unités.`);
    const total = unit * 100 * qty;
    const name = pharmacy.nameOfItem(itemId);
    const isMed = Boolean(pharmacy.getMed(itemId));

    return transaction(() => {
        moveRaw(a.company.id, -total, channel, `${CHANNEL_LABELS[channel]} : ${qty} × ${name}`, actorId);
        if (channel !== "black") {
            npcFund.wholesaleRaw(total);        // fournisseurs légaux : l'argent va aux entreprises des PNJ
            pharmacy.addRaw(a.company.id, itemId, qty, "standard");
            if (channel === "crate") pharmacy.registryRaw(a.company.id, { direction: "in", itemId, quantity: qty, reason: "Caisse livrée", actorId });
            return { channel, item: name, quantity: qty, total, outcome: "delivered", quality: "standard" };
        }
        // Marché noir : arnaque, qualité, trace
        const traced = random() < BLACK_TRACE;
        if (traced) {
            db.prepare("INSERT INTO hospital_flags (company_id, kind, actor_id, note, at) VALUES (?, 'black_market', ?, ?, ?)")
                .run(a.company.id, String(actorId), `${qty} × ${name} (${formatMoney(total)})`, Date.now());
        }
        if (random() < BLACK_SCAM) return { channel, item: name, quantity: qty, total, outcome: "scam", traced };
        const quality = isMed && random() < BLACK_POOR ? "poor" : "standard";
        pharmacy.addRaw(a.company.id, itemId, qty, quality);
        return { channel, item: name, quantity: qty, total, outcome: "delivered", quality, traced };
    });
}

/* ---------- Paie ---------- */

function salaries(companyId) {
    const rows = db.prepare("SELECT discord_id, salary FROM hospital_salaries WHERE company_id = ?").all(Number(companyId));
    const map = new Map(rows.map((r) => [r.discord_id, r.salary]));
    return hospital.team(companyId).map((m) => ({ id: m.id, name: m.name, role: m.role, salary: map.get(m.id) || 0 }));
}

function setSalary({ actorId, companyId, memberId, amount }) {
    const a = requireManage(actorId, companyId);
    if (!hospital.team(a.company.id).some((m) => m.id === String(memberId))) throw new CompanyError("Ce joueur ne fait pas partie de l'hôpital.");
    const value = Number(amount) === 0 ? 0 : amountOf(amount, 100_000);
    db.prepare(`INSERT INTO hospital_salaries (company_id, discord_id, salary) VALUES (?, ?, ?)
        ON CONFLICT(company_id, discord_id) DO UPDATE SET salary = excluded.salary`).run(a.company.id, String(memberId), value);
    return { name: company.nameOf(memberId), salary: value };
}

// Tout ou rien : si la caisse ne suffit pas, personne n'est payé
function runPayroll({ actorId, companyId }) {
    const a = requireManage(actorId, companyId);
    const list = salaries(a.company.id).filter((s) => s.salary > 0);
    if (!list.length) throw new CompanyError("Aucun salaire n'est fixé.");
    const total = list.reduce((s, x) => s + x.salary, 0);
    return transaction(() => {
        if (balanceOf(a.company.id) < total) throw new CompanyError(`Paie de ${formatMoney(total)} : la caisse n'a que ${formatMoney(balanceOf(a.company.id))}.`);
        for (const s of list) {
            const acc = playerAccount(s.id, s.name);
            const ceiling = bank.ceilingError(acc, s.salary);
            if (ceiling) throw new CompanyError(`${s.name} : ${ceiling}`);
            bank.applyMovement(acc, s.salary, { type: "payroll_in", label: `Salaire · ${a.company.name}`, counterpartName: a.company.name, byId: actorId });
        }
        moveRaw(a.company.id, -total, "payroll", `Paie de ${list.length} membre(s)`, actorId);
        return { total, paid: list };
    });
}

/* ---------- Factures ---------- */

function billView(b) {
    return {
        id: b.id, fileId: b.file_id, patientId: b.patient_id, patient: company.nameOf(b.patient_id) || "Inconnu",
        amount: b.amount, motif: b.motif, status: b.status, statusLabel: STATUS_LABELS[b.status] || b.status,
        createdBy: company.nameOf(b.created_by) || "", createdAt: b.created_at, paidAt: b.paid_at || null,
        hospital: company.getCompany(b.company_id)?.name || "Hôpital"
    };
}

// Suggestion de facture à partir du dossier (triage, médicaments donnés, gestes)
function suggestBill(row) {
    let total = TARIFFS.base + (TARIFFS.triage[row.triage] || 0);
    let given = {};
    let acts = {};
    try { given = JSON.parse(row.given || "{}"); } catch { /* vide */ }
    try { acts = JSON.parse(row.acts || "{}"); } catch { /* vide */ }
    for (const [id, n] of Object.entries(given)) total += Math.round((CRATE_PRICES[id] || 100) * 1.5) * n;
    for (const k of Object.keys(acts)) total += TARIFFS.act[k] || 0;
    return total * 100;
}

function canBill(a) {
    return a.can.desk || a.can.manage;
}

function createBill({ actorId, companyId, fileId, amount, motif }) {
    const a = hospital.requireAccess(actorId, companyId);
    if (!canBill(a)) throw new CompanyError("La facturation est faite par la secrétaire (ou le directeur).");
    const row = db.prepare("SELECT * FROM hospital_patients WHERE id = ? AND company_id = ?").get(Number(fileId), a.company.id);
    if (!row) throw new CompanyError("Dossier introuvable.");
    if (db.prepare("SELECT 1 FROM hospital_bills WHERE file_id = ? AND status != 'cancelled'").get(row.id)) throw new CompanyError("Ce dossier est déjà facturé.");
    const value = amountOf(amount, 100_000);
    const text = String(motif || "").trim().slice(0, 140) || `Soins, dossier n° ${row.id}`;
    const { lastInsertRowid } = db.prepare(`INSERT INTO hospital_bills (company_id, file_id, patient_id, amount, motif, created_by, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)`).run(a.company.id, row.id, row.patient_id, value, text, String(actorId), Date.now());
    return billView(db.prepare("SELECT * FROM hospital_bills WHERE id = ?").get(lastInsertRowid));
}

function cancelBill({ actorId, companyId, billId }) {
    const a = hospital.requireAccess(actorId, companyId);
    if (!canBill(a)) throw new CompanyError("La facturation est faite par la secrétaire (ou le directeur).");
    const b = db.prepare("SELECT * FROM hospital_bills WHERE id = ? AND company_id = ?").get(Number(billId), a.company.id);
    if (!b) throw new CompanyError("Facture introuvable.");
    if (b.status !== "unpaid") throw new CompanyError("Seule une facture à payer peut être annulée.");
    db.prepare("UPDATE hospital_bills SET status = 'cancelled' WHERE id = ?").run(b.id);
    return billView({ ...b, status: "cancelled" });
}

function billsOfCompany(companyId, limit = 60) {
    return db.prepare("SELECT * FROM hospital_bills WHERE company_id = ? ORDER BY id DESC LIMIT ?").all(Number(companyId), limit).map(billView);
}

function billOfFile(fileId) {
    const b = db.prepare("SELECT * FROM hospital_bills WHERE file_id = ? AND status != 'cancelled' ORDER BY id DESC").get(Number(fileId));
    return b ? billView(b) : null;
}

function billsOfPatient(discordId) {
    return db.prepare("SELECT * FROM hospital_bills WHERE patient_id = ? AND status != 'cancelled' ORDER BY id DESC LIMIT 40").all(String(discordId)).map(billView);
}

// Le patient paie depuis son compte Buckme
function payBill({ discordId, billId }) {
    return transaction(() => {
        const b = db.prepare("SELECT * FROM hospital_bills WHERE id = ? AND patient_id = ?").get(Number(billId), String(discordId));
        if (!b) throw new CompanyError("Facture introuvable.");
        if (b.status !== "unpaid") throw new CompanyError("Cette facture n'est plus à payer.");
        const acc = playerAccount(discordId, "Tu");
        const frozen = bank.frozenError(acc);
        if (frozen) throw new CompanyError(frozen);
        if (acc.row.current_balance < b.amount) throw new CompanyError(`Ton compte Buckme n'a que ${formatMoney(acc.row.current_balance)}.`);
        const hosp = company.getCompany(b.company_id);
        bank.applyMovement(acc, -b.amount, { type: "hospital", label: `Facture médicale · ${hosp?.name || "Hôpital"}`, counterpartName: hosp?.name || "Hôpital", note: b.motif, byId: discordId });
        moveRaw(b.company_id, b.amount, "bill", `Facture n° ${b.id} payée (${company.nameOf(discordId) || "patient"})`, discordId);
        db.prepare("UPDATE hospital_bills SET status = 'paid', paid_at = ? WHERE id = ?").run(Date.now(), b.id);
        return { ...billView({ ...b, status: "paid", paid_at: Date.now() }), bossId: hosp?.boss_id || null };
    });
}

/* ---------- Signalements ---------- */

function flags({ open = true, limit = 60 } = {}) {
    return db.prepare(`SELECT * FROM hospital_flags ${open ? "WHERE closed = 0" : ""} ORDER BY id DESC LIMIT ?`).all(limit)
        .map((f) => ({
            id: f.id, kind: f.kind, kindLabel: FLAG_LABELS[f.kind] || f.kind, note: f.note, at: f.at, closed: Boolean(f.closed),
            hospital: company.getCompany(f.company_id)?.name || "Hôpital", actor: f.actor_id ? company.nameOf(f.actor_id) || "" : "", actorId: f.actor_id
        }));
}

function closeFlag(id) {
    return db.prepare("UPDATE hospital_flags SET closed = 1 WHERE id = ?").run(Number(id)).changes;
}

/* ---------- Vue d'ensemble (onglet Gestion) ---------- */

function view(actorId, companyId) {
    const a = hospital.requireAccess(actorId, companyId);
    return {
        balance: balanceOf(a.company.id),
        canManage: a.can.manage,
        canBill: canBill(a),
        ledger: a.can.manage || a.can.desk ? ledger(a.company.id) : [],
        salaries: a.can.manage ? salaries(a.company.id) : [],
        bills: canBill(a) ? billsOfCompany(a.company.id) : [],
        catalogue: catalogue(),
        lowStock: LOW_STOCK
    };
}

module.exports = {
    CRATE_PRICES, SUPPLIER_PRICES, BLACK_PRICES, TARIFFS, LOW_STOCK, CHANNEL_LABELS,
    balanceOf, moveRaw, ledger, fund, payout, catalogue, buy, salaries, setSalary, runPayroll,
    suggestBill, createBill, cancelBill, billsOfCompany, billOfFile, billsOfPatient, payBill, flags, closeFlag, view
};
