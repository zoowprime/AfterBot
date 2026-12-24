// =========================================
// CONCESSIONNAIRE — vendre un véhicule
// -----------------------------------------
// 1. Le vendeur choisit un véhicule du parc, l'acheteur, saisit la plaque et la couleur.
//    Le véhicule quitte le parc (réservé) et la plaque est retenue.
// 2. L'acheteur reçoit une facture (src/farm/invoices.js) : liquide ou Buckme.
// 3. Payée : le véhicule est inscrit au registre à son nom, il reçoit deux clés et la carte grise.
//    Annulée : le véhicule revient sur le parc et la plaque est libérée.
// Prix : un employé vend au prix du catalogue, la direction peut négocier.
// =========================================

const { db, transaction } = require("../database/db");
const company = require("../company/company");
const inv = require("../inventory/inventory");
const invoices = require("../farm/invoices");
const dealership = require("./dealership");
const vehicles = require("./vehicles");

const { CompanyError } = company;
const COLOR_MAX = 30;

db.exec(`
    CREATE TABLE IF NOT EXISTS dealer_sales (
        id         INTEGER PRIMARY KEY AUTOINCREMENT,
        company_id INTEGER NOT NULL,
        invoice_id INTEGER NOT NULL UNIQUE,
        seller_id  TEXT NOT NULL,
        buyer_id   TEXT NOT NULL,
        model_id   TEXT NOT NULL,
        model_name TEXT NOT NULL,
        category   TEXT NOT NULL DEFAULT '',
        plate      TEXT NOT NULL,
        color      TEXT NOT NULL DEFAULT '',
        price      INTEGER NOT NULL,
        status     TEXT NOT NULL DEFAULT 'pending',   -- pending | paid | cancelled
        vehicle_id INTEGER,
        created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_dealer_sales ON dealer_sales(company_id, id);
`);

function cleanPlate(raw) {
    const plate = String(raw || "").toUpperCase().trim().replace(/\s+/g, " ");
    if (!/^[A-Z0-9 ]{1,8}$/.test(plate)) throw new CompanyError("Plaque invalide : 1 à 8 lettres, chiffres ou espaces.");
    return plate;
}

// Déjà sur un véhicule, ou retenue par une vente pas encore payée (d'un concessionnaire qui existe encore)
function plateUsed(plate) {
    if (vehicles.plateTaken(plate)) return true;
    return db.prepare("SELECT company_id, plate FROM dealer_sales WHERE status = 'pending'").all()
        .some((s) => vehicles.plateKey(s.plate) === vehicles.plateKey(plate) && company.getCompany(s.company_id));
}

// onSold : vente née d'une commande (src/vitrine/vitrine.js). Le prix est déjà promis au client,
// et onSold(facture) est appelé dans la même transaction.
function sell({ actorId, companyId, modelId, buyerId, plate, color, price, onSold = null }) {
    const a = dealership.requireWorker(actorId, companyId);
    const model = dealership.entryOf(a.company.id, modelId);
    if (!model) throw new CompanyError("Choisis un véhicule.");
    const buyer = String(buyerId || "");
    if (!buyer || buyer === String(actorId)) throw new CompanyError("Choisis l'acheteur (pas toi-même).");
    if (!inv.getCharacter(buyer)) throw new CompanyError("Cet acheteur n'a pas de personnage.");
    const p = cleanPlate(plate);
    const paint = String(color || "").trim().replace(/\s+/g, " ").slice(0, COLOR_MAX);
    if (!paint) throw new CompanyError("Indique la couleur du véhicule.");
    const amount = price === undefined || price === null || price === "" ? model.price : dealership.checkPrice(price, model.label);
    if (!a.isLead && !onSold && amount !== model.price) throw new CompanyError("Seule la direction peut changer le prix : vends au prix du catalogue.");
    dealership.receive(a.company.id);
    return transaction(() => {
        if (plateUsed(p)) throw new CompanyError(`La plaque ${p} est déjà prise.`);
        dealership.moveStock(a.company.id, model.id, -1);
        const invoice = invoices.issue({
            company: a.company, actorId, buyer, totalDollars: amount, note: `Plaque ${p}, couleur ${paint}`,
            lines: [{ itemId: `vehicle:${model.id}`, name: model.label, quantity: 1, price: amount }]
        });
        db.prepare(`INSERT INTO dealer_sales (company_id, invoice_id, seller_id, buyer_id, model_id, model_name, category, plate, color, price, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
            .run(a.company.id, invoice.id, String(actorId), buyer, model.id, model.label, model.category, p, paint, amount, Date.now());
        onSold?.(invoice);
        return { invoice, plate: p, label: model.label };
    });
}

const pendingOf = (invoice) => db.prepare("SELECT * FROM dealer_sales WHERE invoice_id = ? AND status = 'pending'").get(invoice.id);

// Facture payée : le véhicule est à l'acheteur (même transaction que le paiement)
function paid(invoice) {
    const s = pendingOf(invoice);
    if (!s) return;
    const v = vehicles.register({
        plate: s.plate, color: s.color, ownerId: s.buyer_id, sellerId: s.seller_id, price: s.price,
        model: { id: s.model_id, label: s.model_name, category: s.category }, company: company.getCompany(s.company_id)
    });
    db.prepare("UPDATE dealer_sales SET status = 'paid', vehicle_id = ? WHERE id = ?").run(v.id, s.id);
    company.log(s.company_id, "sale", { actorId: s.seller_id, targetId: s.buyer_id, note: `${s.model_name}, plaque ${s.plate}` });
}

function cancelled(invoice) {
    const s = pendingOf(invoice);
    if (!s) return;
    db.prepare("UPDATE dealer_sales SET status = 'cancelled' WHERE id = ?").run(s.id);
    dealership.moveStock(s.company_id, s.model_id, 1);
}

invoices.registerSeller(dealership.SECTOR, { trade: "Concessionnaire", access: dealership.requireWorker, paid, cancelled });

// Ventes en cours et dernières ventes. canCancel : le vendeur ou la direction
function salesOf(actorId, a) {
    return db.prepare("SELECT * FROM dealer_sales WHERE company_id = ? ORDER BY status = 'pending' DESC, id DESC LIMIT 40").all(a.company.id).map((s) => ({
        id: s.id, invoiceId: s.invoice_id, modelId: s.model_id, label: s.model_name, plate: s.plate, color: s.color, price: s.price,
        status: s.status, buyer: company.nameOf(s.buyer_id) || "Inconnu", seller: company.nameOf(s.seller_id) || "", at: s.created_at,
        canCancel: s.status === "pending" && (a.isLead || s.seller_id === String(actorId))
    }));
}

module.exports = { COLOR_MAX, sell, salesOf };
