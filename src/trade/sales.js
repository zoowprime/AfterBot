// =========================================
// COMMERCE — vendre à un joueur depuis la tablette
// -----------------------------------------
// 1. Le vendeur choisit l'acheteur et les produits du catalogue. Ils quittent le stockage
//    (réservés) et l'acheteur reçoit une facture (src/farm/invoices.js).
// 2. Payée (liquide ou Buckme) : les produits arrivent dans l'inventaire de l'acheteur.
//    S'il n'a pas la place, le paiement est refusé et rien ne bouge.
//    Annulée : les produits retournent dans le stockage.
// Prix : un employé vend au prix du catalogue, la direction peut négocier.
// Un produit réservé (armes de la police) ne se vend qu'aux membres de ce secteur.
// =========================================

const { db, transaction } = require("../database/db");
const company = require("../company/company");
const inv = require("../inventory/inventory");
const invoices = require("../farm/invoices");
const metal = require("../metal/metal");
const market = require("./market");
const trade = require("./trade");

const { CompanyError } = company;
const MAX_LINES = 10;
const MAX_QUANTITY = 500;
const MAX_PRICE = 100_000;          // $ l'unité

db.exec(`
    CREATE TABLE IF NOT EXISTS trade_sales (
        invoice_id INTEGER PRIMARY KEY,
        company_id INTEGER NOT NULL,
        seller_id  TEXT NOT NULL,
        buyer_id   TEXT NOT NULL,
        lines      TEXT NOT NULL,                     -- [{ itemId, name, quantity, price }]
        total      INTEGER NOT NULL,                  -- $
        status     TEXT NOT NULL DEFAULT 'pending',   -- pending | paid | cancelled
        created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_trade_sales ON trade_sales(company_id, invoice_id);
`);

function cleanLines(lines, a, buyer, agreed) {
    const list = Array.isArray(lines) ? lines : [];
    if (!list.length) throw new CompanyError("Choisis au moins un produit.");
    if (list.length > MAX_LINES) throw new CompanyError(`${MAX_LINES} produits au plus par vente.`);
    const items = new Map(trade.entries(a.company).filter((e) => e.clients && !e.hidden).map((e) => [e.id, e]));
    const seen = new Set();
    return list.map((l) => {
        const e = items.get(String(l?.itemId || ""));
        if (!e) throw new CompanyError("Ce produit n'est pas dans ton catalogue.");
        if (seen.has(e.id)) throw new CompanyError("Chaque produit ne doit apparaître qu'une fois.");
        seen.add(e.id);
        if (!trade.mayBuy(e, buyer)) throw new CompanyError(`${e.name} est réservé : ${e.onlyName}.`);
        const quantity = Number(l.quantity);
        if (!Number.isInteger(quantity) || quantity < 1 || quantity > MAX_QUANTITY) throw new CompanyError(`${e.name} : quantité entre 1 et ${MAX_QUANTITY}.`);
        const price = l.price === undefined || l.price === null || l.price === "" ? e.price : Number(l.price);
        if (!Number.isInteger(price) || price < 1 || price > MAX_PRICE) throw new CompanyError(`${e.name} : prix entre 1 et ${MAX_PRICE.toLocaleString("fr-FR")} $.`);
        if (!a.isLead && !agreed && price !== e.price) throw new CompanyError("Seule la direction peut changer le prix : vends au prix du catalogue.");
        return { itemId: e.id, name: e.name, quantity, price };
    });
}

// onSold : vente née d'une commande (src/vitrine/vitrine.js). Le prix est déjà promis au client,
// et onSold(facture) est appelé dans la même transaction.
function sell({ actorId, companyId, buyerId, lines, onSold = null }) {
    const a = trade.requireWorker(actorId, companyId);
    const buyer = String(buyerId || "");
    if (!buyer || buyer === String(actorId)) throw new CompanyError("Choisis l'acheteur (pas toi-même).");
    if (!inv.getCharacter(buyer)) throw new CompanyError("Cet acheteur n'a pas de personnage.");
    const clean = cleanLines(lines, a, buyer, Boolean(onSold));
    const total = clean.reduce((s, l) => s + l.quantity * l.price, 0);
    if (total > 1_000_000) throw new CompanyError("Une vente ne peut pas dépasser 1 000 000 $.");
    return transaction(() => {
        for (const l of clean) {
            const have = metal.stockCount(a.company.id, l.itemId);
            if (have < l.quantity) throw new CompanyError(`${l.name} : il en reste ${have} dans le stockage.`);
            metal.takeStock(a.company.id, l.itemId, l.quantity);
        }
        const invoice = invoices.issue({ company: a.company, actorId, buyer, lines: clean, totalDollars: total });
        db.prepare("INSERT INTO trade_sales (invoice_id, company_id, seller_id, buyer_id, lines, total, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
            .run(invoice.id, a.company.id, String(actorId), buyer, JSON.stringify(clean), total, Date.now());
        onSold?.(invoice);
        return { invoice, total };
    });
}

const pendingOf = (invoice) => db.prepare("SELECT * FROM trade_sales WHERE invoice_id = ? AND status = 'pending'").get(invoice.id);
const close = (s, status) => db.prepare("UPDATE trade_sales SET status = ? WHERE invoice_id = ?").run(status, s.invoice_id);

// Facture payée : la marchandise est à l'acheteur (même transaction que le paiement)
function paid(invoice) {
    const s = pendingOf(invoice);
    if (!s) return;
    const lines = JSON.parse(s.lines);
    for (const l of lines) {
        inv.addRaw(s.buyer_id, l.itemId, l.quantity);
        inv.logHistory(s.buyer_id, "shop_buy", l.itemId, l.quantity, String(s.company_id));
    }
    close(s, "paid");
    company.log(s.company_id, "shop_sale", { actorId: s.seller_id, targetId: s.buyer_id, note: lines.map((l) => `${l.quantity} × ${l.name}`).join(", ").slice(0, 280) });
}

// Annulée : retour au stockage, sans vérifier les 4 tonnes (la marchandise en vient)
function cancelled(invoice) {
    const s = pendingOf(invoice);
    if (!s) return;
    company.putBack(s.company_id, JSON.parse(s.lines).map((l) => [l.itemId, l.quantity]));
    close(s, "cancelled");
}

// Une seule inscription : ces fonctions reconnaissent leurs factures, quel que soit le secteur
invoices.onInvoice({ paid, cancelled });

// Ventes en cours et dernières ventes. canCancel : le vendeur ou la direction
function salesOf(actorId, a) {
    return db.prepare("SELECT * FROM trade_sales WHERE company_id = ? ORDER BY status = 'pending' DESC, invoice_id DESC LIMIT 40").all(a.company.id).map((s) => ({
        id: s.invoice_id, buyer: company.nameOf(s.buyer_id) || "Inconnu", seller: company.nameOf(s.seller_id) || "", lines: JSON.parse(s.lines),
        total: s.total, status: s.status, at: s.created_at, canCancel: s.status === "pending" && (a.isLead || s.seller_id === String(actorId))
    }));
}

const sellsToPlayers = (sector) => market.offersOf(sector).some((o) => o.clients);

module.exports = { MAX_LINES, sell, salesOf, sellsToPlayers };
