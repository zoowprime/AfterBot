// =========================================
// COMMERCE — facture libre, pour TOUS les métiers
// -----------------------------------------
// Le vendeur écrit lui-même ce qu'il facture : consultation, dépannage, démarche,
// livraison… Rien ne sort du stockage (pour vendre un produit : sales.js).
// Le papier, le paiement (liquide ou Buckme) et la caisse sont ceux de src/farm/invoices.js.
// Tout membre de l'entreprise peut facturer. Annuler : le vendeur ou la direction.
// Banque : un ancien banquier resté dans une autre entreprise facture aussi en son nom
// (voir src/economy/bankTeam.js).
// Hôpital : l'argent va dans SA caisse (trade.js). La facture d'un dossier patient reste
// dans l'onglet Hôpital (src/hospital/finance.js).
// =========================================

const { db, transaction } = require("../database/db");
const company = require("../company/company");
const inv = require("../inventory/inventory");
const invoices = require("../farm/invoices");
const { isBanker } = require("../economy/imperialBankers");
const trade = require("./trade");
const publicMoney = require("../government/money");

const { CompanyError } = company;
const BANK = "bank";
const MAX_LINES = 10;
const MAX_QUANTITY = 1_000;
const MAX_PRICE = 100_000;          // $ l'unité
const MAX_TOTAL = 1_000_000;        // $ par facture
const NAME_MAX = 60;
const NOTE_MAX = 200;

db.exec(`
    -- Les factures libres, parmi toutes celles de farm_invoices
    CREATE TABLE IF NOT EXISTS billing_invoices (
        invoice_id INTEGER PRIMARY KEY,
        company_id INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_billing_invoices ON billing_invoices(company_id, invoice_id);
`);

// { company, isLead } : membre de l'entreprise, ou banquier pour la banque
function requireBiller(actorId, companyId) {
    const c = trade.requireCompany(companyId);
    const works = company.membershipOf(actorId)?.company.id === c.id;
    if (!works && c.sector === BANK && isBanker(actorId)) return { company: c, isLead: false };
    return trade.requireWorker(actorId, companyId);
}

// L'entreprise « banque » au nom de laquelle un banquier facture, sinon null
function bankFor(discordId) {
    if (!isBanker(discordId)) return null;
    return company.listCompanies().find((c) => c.sector === BANK)?.id || null;
}

function cleanLines(lines) {
    const list = Array.isArray(lines) ? lines : [];
    if (!list.length) throw new CompanyError("Écris au moins une ligne sur la facture.");
    if (list.length > MAX_LINES) throw new CompanyError(`${MAX_LINES} lignes au plus par facture.`);
    return list.map((l, i) => {
        const name = String(l?.name ?? "").replace(/\s+/g, " ").trim();
        if (name.length < 2 || name.length > NAME_MAX) throw new CompanyError(`Ligne ${i + 1} : écris ce que tu factures (2 à ${NAME_MAX} caractères).`);
        const quantity = Number(l.quantity);
        if (!Number.isInteger(quantity) || quantity < 1 || quantity > MAX_QUANTITY) throw new CompanyError(`${name} : quantité entre 1 et ${MAX_QUANTITY}.`);
        const price = Number(l.price);
        if (!Number.isInteger(price) || price < 1 || price > MAX_PRICE) throw new CompanyError(`${name} : prix entre 1 et ${MAX_PRICE.toLocaleString("fr-FR")} $.`);
        return { itemId: `service:${i + 1}`, name, quantity, price };
    });
}

function create({ actorId, companyId, buyerId, lines, note = "" }) {
    const a = requireBiller(actorId, companyId);
    const buyer = String(buyerId || "");
    if (!buyer || buyer === String(actorId)) throw new CompanyError("Choisis le client (pas toi-même).");
    if (!inv.getCharacter(buyer)) throw new CompanyError("Ce client n'a pas de personnage.");
    const clean = cleanLines(lines);
    const totalDollars = clean.reduce((s, l) => s + l.quantity * l.price, 0);
    if (totalDollars > MAX_TOTAL) throw new CompanyError(`Une facture ne peut pas dépasser ${MAX_TOTAL.toLocaleString("fr-FR")} $.`);
    return transaction(() => {
        const invoice = invoices.issue({ company: a.company, actorId, buyer, lines: clean, totalDollars, note: String(note || "").slice(0, NOTE_MAX) });
        db.prepare("INSERT INTO billing_invoices (invoice_id, company_id) VALUES (?, ?)").run(invoice.id, a.company.id);
        return invoice;
    });
}

const rowsOf = (companyId) => db.prepare(`SELECT i.* FROM billing_invoices b JOIN farm_invoices i ON i.id = b.invoice_id
    WHERE b.company_id = ? ORDER BY i.status = 'unpaid' DESC, i.id DESC LIMIT 40`).all(companyId);
const mayCancel = (actorId, a, r) => r.status === "unpaid" && (a.isLead || r.seller_id === String(actorId));

function cancel({ actorId, companyId, invoiceId }) {
    const a = requireBiller(actorId, companyId);
    return transaction(() => {
        const r = db.prepare("SELECT i.* FROM billing_invoices b JOIN farm_invoices i ON i.id = b.invoice_id WHERE b.invoice_id = ? AND b.company_id = ?").get(Number(invoiceId), a.company.id);
        if (!r) throw new CompanyError("Facture introuvable.");
        if (r.status !== "unpaid") throw new CompanyError("Cette facture n'est plus à payer.");
        if (!mayCancel(actorId, a, r)) throw new CompanyError("Seuls le vendeur et la direction peuvent annuler cette facture.");
        invoices.cancelRaw(r.id, actorId);
        return { id: r.id };
    });
}

function view(actorId, companyId) {
    const a = requireBiller(actorId, companyId);
    return {
        company: { id: a.company.id, name: a.company.name, sector: a.company.sector || "" },
        now: Date.now(),
        taxRate: publicMoney.rateFor(a.company),    // % pris par le gouvernement sur chaque facture payée
        invoices: rowsOf(a.company.id).map((r) => ({ ...invoices.invoiceView(r), canCancel: mayCancel(actorId, a, r) })),
        limits: { lines: MAX_LINES, quantity: MAX_QUANTITY, price: MAX_PRICE, total: MAX_TOTAL, name: NAME_MAX, note: NOTE_MAX }
    };
}

module.exports = { create, cancel, view, bankFor };
