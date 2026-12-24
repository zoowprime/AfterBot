// =========================================
// VITRINE — l'app du téléphone : catalogues des entreprises et commandes des joueurs
// -----------------------------------------
// Rien n'est recopié ici : le catalogue, les prix et les droits sont ceux des tablettes
// (src/trade/, src/dealership/). Une entreprise apparaît dès que son secteur vend aux joueurs
// (src/trade/market.js, « clients: true »), sans rien ajouter dans ce fichier.
// - Ce qu'on voit : ce que la direction propose, jamais les quantités. Fermée : elle est
//   dans la liste, mais son catalogue ne s'ouvre pas (sauf pour son équipe).
// - Commande d'un joueur : rien n'est payé ni réservé. L'entreprise la reçoit sur sa tablette :
//     PRÉPARER  = une vente normale (stock réservé, facture remise) au prix vu à la commande ;
//     REFUSER   = commande close, avec une réponse.
//   Facture payée : les produits sont à l'acheteur. Facture annulée : la commande l'est aussi.
// - Agence immobilière : un bien se demande seul (acheter ou louer). La demande vit dans
//   src/realestate/deals.js ; ici elle s'affiche avec les autres commandes, sous le n° « p12 ».
// - Commande d'une entreprise : la même que sur la tablette (trade.order), depuis le téléphone.
// =========================================

const { db, transaction } = require("../database/db");
const company = require("../company/company");
const { getSector } = require("../company/sectors");
const inv = require("../inventory/inventory");
const bank = require("../economy/bank");
const invoices = require("../farm/invoices");
const dealership = require("../dealership/dealership");
const dealerSales = require("../dealership/sales");
const trade = require("../trade/trade");
const tradeSales = require("../trade/sales");
const realestate = require("../realestate/realestate");
const deals = require("../realestate/deals");

const { CompanyError } = company;
const MAX_WAITING = 5;              // commandes en attente par joueur
const MAX_QUANTITY = 500;           // comme une vente (src/trade/sales.js)
const MAX_TOTAL = 1_000_000;        // $, hors véhicules
const NOTE_MAX = 200;

db.exec(`
    CREATE TABLE IF NOT EXISTS vitrine_orders (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        company_id  INTEGER NOT NULL,
        customer_id TEXT NOT NULL,
        kind        TEXT NOT NULL,                     -- items | vehicle
        lines       TEXT NOT NULL,                     -- [{ itemId, name, category, quantity, price }]  price en $
        total       INTEGER NOT NULL,                  -- $
        color       TEXT NOT NULL DEFAULT '',          -- véhicule : couleur souhaitée
        note        TEXT NOT NULL DEFAULT '',
        answer      TEXT NOT NULL DEFAULT '',
        status      TEXT NOT NULL DEFAULT 'pending',   -- pending | billed | paid | refused | cancelled
        invoice_id  INTEGER,
        created_at  INTEGER NOT NULL,
        closed_at   INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS idx_vitrine_orders_customer ON vitrine_orders(customer_id, id);
    CREATE INDEX IF NOT EXISTS idx_vitrine_orders_company ON vitrine_orders(company_id, status);
    CREATE INDEX IF NOT EXISTS idx_vitrine_orders_invoice ON vitrine_orders(invoice_id);
`);

const isDealer = (c) => c.sector === dealership.SECTOR;
const kindOf = (c) => (isDealer(c) ? "vehicle" : realestate.isAgency(c) ? "property" : "items");
const cleanText = (text, max) => String(text || "").trim().replace(/\s+/g, " ").slice(0, max);

/* ---------- Catalogues ---------- */

// Un bien libre : une offre à l'achat, une à la semaine
const HOME_OFFERS = { buy: { name: "À vendre", price: "sale" }, rent: { name: "À louer, par semaine", price: "rent" } };
const homeOffers = (p) => Object.entries(HOME_OFFERS).filter(([, o]) => p[o.price] !== null).map(([kind, o]) => ({
    ...p, id: `${kind}:${p.id}`, category: kind, categoryName: o.name, price: p[o.price], weekly: kind === "rent"
}));

// Ce que CE joueur peut voir et commander dans cette entreprise
function offers(c, discordId) {
    if (isDealer(c)) return dealership.entries(c.id).filter((e) => !e.hidden).map(({ hidden, advised, ownPrice, ...shown }) => shown);
    if (realestate.isAgency(c)) return realestate.listings(c).flatMap(homeOffers);
    return trade.entries(c).filter((e) => e.clients && !e.hidden && trade.mayBuy(e, discordId))
        .map(({ hidden, advised, ownPrice, clients, pro, ...shown }) => shown);
}

const worksAt = (discordId, c) => company.membershipOf(discordId)?.company.id === c.id;

function companyOut(c, mine) {
    return { id: c.id, name: c.name, sector: c.sector || "", trade: getSector(c.sector)?.name || "Entreprise", icon: getSector(c.sector)?.icon || "briefcase", activity: c.activity || "", open: Boolean(c.is_open), mine };
}

function companies(discordId) {
    return company.listCompanies().map((c) => {
        const mine = worksAt(discordId, c);
        const list = offers(c, discordId);
        const visible = Boolean(c.is_open) || mine;
        return list.length ? { ...companyOut(c, mine), count: visible ? list.length : null } : null;
    }).filter(Boolean).sort((a, b) => b.open - a.open || a.name.localeCompare(b.name, "fr"));
}

function openCompany(discordId, companyId) {
    const c = trade.requireCompany(companyId);
    const mine = worksAt(discordId, c);
    if (!c.is_open && !mine) throw new CompanyError(`${c.name} est fermé pour le moment.`);
    const items = offers(c, discordId);
    if (!items.length) throw new CompanyError(`${c.name} n'a pas de catalogue pour les clients.`);
    return { c, mine, items };
}

function catalogue(discordId, companyId) {
    const { c, mine, items } = openCompany(discordId, companyId);
    const categories = [...new Map(items.map((i) => [i.category, { id: i.category, name: i.categoryName }])).values()];
    return {
        company: companyOut(c, mine), kind: kindOf(c), categories, items,
        maxLines: tradeSales.MAX_LINES, maxQuantity: MAX_QUANTITY, noteMax: NOTE_MAX, colorMax: dealerSales.COLOR_MAX
    };
}

/* ---------- Commande d'un joueur ---------- */

function cleanLines(lines, items) {
    const list = Array.isArray(lines) ? lines : [];
    if (!list.length) throw new CompanyError("Choisis au moins un produit.");
    if (list.length > tradeSales.MAX_LINES) throw new CompanyError(`${tradeSales.MAX_LINES} produits au plus par commande.`);
    const byId = new Map(items.map((i) => [i.id, i]));
    const seen = new Set();
    return list.map((l) => {
        const item = byId.get(String(l?.itemId || ""));
        if (!item) throw new CompanyError("Ce produit n'est plus dans le catalogue.");
        if (seen.has(item.id)) throw new CompanyError("Chaque produit ne doit apparaître qu'une fois.");
        seen.add(item.id);
        const name = item.label || item.name;
        const quantity = Number(l.quantity);
        if (!Number.isInteger(quantity) || quantity < 1 || quantity > MAX_QUANTITY) throw new CompanyError(`${name} : quantité entre 1 et ${MAX_QUANTITY}.`);
        return { itemId: item.id, name, category: item.category, quantity, price: item.price };
    });
}

// total : ce que le joueur a vu à l'écran (un prix a pu changer entre-temps)
function order({ customerId, companyId, lines, total, note, color }) {
    const id = String(customerId);
    if (!inv.getCharacter(id)) throw new CompanyError("Il te faut un personnage pour commander.");
    const { c, mine, items } = openCompany(id, companyId);
    if (mine) throw new CompanyError("Tu travailles ici : demande à un collègue de te faire une vente.");
    const clean = cleanLines(lines, items);
    const kind = kindOf(c);
    if (kind === "property") {
        const [deal, propertyId] = clean[0].itemId.split(":");
        const out = deals.ask({ clientId: id, companyId: c.id, kind: deal, propertyId, price: total, note });
        // L'agence est déjà prévenue par deals.ask
        return { id: `p${out.id}`, company: c.name, customer: company.nameOf(id) || "", bossId: null, teamIds: teamOf(c), text: out.text, total: clean[0].price };
    }
    if (kind === "vehicle" && (clean.length > 1 || clean[0].quantity > 1)) throw new CompanyError("Un véhicule par commande.");
    const paint = kind === "vehicle" ? cleanText(color, dealerSales.COLOR_MAX) : "";
    if (kind === "vehicle" && !paint) throw new CompanyError("Indique la couleur souhaitée.");
    const sum = clean.reduce((s, l) => s + l.quantity * l.price, 0);
    if (kind === "items" && sum > MAX_TOTAL) throw new CompanyError(`Une commande ne peut pas dépasser ${bank.formatMoney(MAX_TOTAL * 100)}.`);
    if (Number(total) !== sum) throw new CompanyError("Les prix viennent de changer : vérifie ta commande et renvoie-la.");
    sweep();
    return transaction(() => {
        const waiting = db.prepare("SELECT COUNT(*) AS n FROM vitrine_orders WHERE customer_id = ? AND status = 'pending'").get(id).n;
        if (waiting >= MAX_WAITING) throw new CompanyError(`Tu as déjà ${MAX_WAITING} commandes en attente.`);
        const row = db.prepare("INSERT INTO vitrine_orders (company_id, customer_id, kind, lines, total, color, note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
            .run(c.id, id, kind, JSON.stringify(clean), sum, paint, cleanText(note, NOTE_MAX), Date.now());
        company.log(c.id, "client_order", { actorId: id, note: linesText(clean) });
        return { id: Number(row.lastInsertRowid), company: c.name, customer: company.nameOf(id) || "", bossId: c.boss_id, teamIds: teamOf(c), text: linesText(clean), total: sum };
    });
}

const linesText = (lines) => lines.map((l) => `${l.quantity} × ${l.name}`).join(", ").slice(0, 280);
const teamOf = (c) => [c.boss_id, ...company.getEmployees(c.id).map((e) => e.discord_id)];

// Entreprise fermée pour de bon, ou personnage réinitialisé : la commande n'a plus de sens
function sweep() {
    db.prepare(`UPDATE vitrine_orders SET status = 'cancelled', closed_at = ?
        WHERE status = 'pending' AND (company_id NOT IN (SELECT id FROM rp_companies)
            OR NOT EXISTS (SELECT 1 FROM characters p WHERE p.discord_id = customer_id AND p.created_at <= vitrine_orders.created_at))`).run(Date.now());
}

const rowOut = (o) => ({
    id: o.id, kind: o.kind, lines: JSON.parse(o.lines), total: o.total, color: o.color, note: o.note, answer: o.answer,
    status: o.status, invoiceId: o.invoice_id, createdAt: o.created_at, closedAt: o.closed_at || null
});

function mine(discordId) {
    sweep();
    const id = String(discordId);
    const since = inv.getCharacter(id)?.created_at ?? Infinity;
    if (since === Infinity) return [];
    const orders = db.prepare(`SELECT * FROM vitrine_orders WHERE customer_id = ? AND created_at >= ?
        ORDER BY CASE status WHEN 'billed' THEN 0 WHEN 'pending' THEN 1 ELSE 2 END, id DESC LIMIT 40`).all(id, since).map((o) => {
        const c = company.getCompany(o.company_id);
        // Facture d'une entreprise disparue : elle ne peut plus être payée
        return { ...rowOut(o), status: o.status === "billed" && !c ? "cancelled" : o.status, company: c?.name || "Entreprise fermée", sector: c?.sector || "" };
    });
    const rank = { billed: 0, pending: 1 };
    return [...orders, ...deals.ofClient(id).map(dealOrder)].sort((a, b) => (rank[a.status] ?? 2) - (rank[b.status] ?? 2) || b.createdAt - a.createdAt).slice(0, 40);
}

// Une demande à une agence, présentée comme une commande
const dealOrder = (d) => ({
    id: `p${d.id}`, kind: "property", lines: [{ itemId: `property:${d.property.id}`, name: `${d.kindName} : ${d.property.name}`, category: d.kind, quantity: d.quantity, price: d.price }],
    total: d.amount, color: "", note: d.note, answer: d.answer, status: d.status === "asked" ? "pending" : d.status, invoiceId: d.invoiceId,
    createdAt: d.createdAt, closedAt: d.closedAt, company: d.company, sector: realestate.SECTOR
});
const dealId = (orderId) => (/^p\d+$/.test(String(orderId)) ? Number(String(orderId).slice(1)) : null);

function ownOrder(discordId, orderId) {
    const o = db.prepare("SELECT * FROM vitrine_orders WHERE id = ? AND customer_id = ?").get(Number(orderId), String(discordId));
    if (!o) throw new CompanyError("Commande introuvable.");
    return o;
}

function cancel({ customerId, orderId }) {
    if (dealId(orderId)) return deals.cancelAsk({ clientId: customerId, dealId: dealId(orderId) });
    return transaction(() => {
        const o = ownOrder(customerId, orderId);
        if (o.status !== "pending") throw new CompanyError(o.status === "billed" ? "Ta commande est prête : vois avec le vendeur pour l'annuler." : "Cette commande est déjà close.");
        close(o.id, "cancelled");
        company.log(o.company_id, "client_order_cancel", { actorId: customerId, note: `Commande client n° ${o.id}` });
        return { id: o.id };
    });
}

// Compte Buckme courant, le seul utilisable ici. Liquide, Pro et Imperial : facture sur le panel.
function wallet(discordId) {
    const account = invoices.payOptions(discordId).accounts.find((a) => a.key === "buckme");
    return account ? { balance: account.balance, frozen: account.frozen } : null;
}

function pay({ customerId, orderId }) {
    const o = dealId(orderId) ? mine(customerId).find((x) => x.id === orderId) : ownOrder(customerId, orderId);
    if (!o) throw new CompanyError("Commande introuvable.");
    if (o.status !== "billed") throw new CompanyError(o.status === "paid" ? "Cette commande est déjà payée." : "Cette commande n'est pas à payer.");
    return invoices.pay({ discordId: customerId, invoiceId: o.invoiceId || o.invoice_id, method: "buckme" });
}

/* ---------- Côté entreprise (tablettes) ---------- */

function close(id, status, answer = "") {
    db.prepare("UPDATE vitrine_orders SET status = ?, answer = ?, closed_at = ? WHERE id = ?").run(status, answer, Date.now(), id);
}

// Pour les vues des tablettes, qui ont déjà vérifié que le joueur travaille ici
function received(companyId) {
    sweep();
    return db.prepare("SELECT * FROM vitrine_orders WHERE company_id = ? ORDER BY status = 'pending' DESC, id DESC LIMIT 40").all(Number(companyId))
        .map((o) => ({ ...rowOut(o), customer: company.nameOf(o.customer_id) || "Inconnu" }));
}

const waitingFor = (companyId) => db.prepare("SELECT COUNT(*) AS n FROM vitrine_orders WHERE company_id = ? AND status = 'pending'").get(Number(companyId)).n;

function pendingFor(actorId, companyId, orderId) {
    const a = trade.requireWorker(actorId, companyId);
    sweep();
    const o = db.prepare("SELECT * FROM vitrine_orders WHERE id = ? AND company_id = ?").get(Number(orderId), a.company.id);
    if (!o) throw new CompanyError("Commande introuvable.");
    if (o.status !== "pending") throw new CompanyError(o.status === "cancelled" ? "Le client a annulé cette commande." : "Cette commande est déjà traitée.");
    return { a, o };
}

// Une vente normale, au prix que le client a vu en commandant (onSold)
function prepare({ actorId, companyId, orderId, plate, color }) {
    const { a, o } = pendingFor(actorId, companyId, orderId);
    const lines = JSON.parse(o.lines);
    const onSold = (invoice) => db.prepare("UPDATE vitrine_orders SET status = 'billed', invoice_id = ? WHERE id = ?").run(invoice.id, o.id);
    const who = { actorId, companyId: a.company.id, buyerId: o.customer_id, onSold };
    const { invoice } = o.kind === "vehicle"
        ? dealerSales.sell({ ...who, modelId: lines[0].itemId, plate, color: color || o.color, price: lines[0].price })
        : tradeSales.sell({ ...who, lines: lines.map(({ itemId, quantity, price }) => ({ itemId, quantity, price })) });
    return { id: o.id, customerId: o.customer_id, customer: invoice.buyer, company: a.company.name, total: o.total, text: linesText(lines) };
}

function refuse({ actorId, companyId, orderId, answer }) {
    return transaction(() => {
        const { a, o } = pendingFor(actorId, companyId, orderId);
        const text = cleanText(answer, NOTE_MAX);
        close(o.id, "refused", text);
        company.log(a.company.id, "client_order_refused", { actorId, targetId: o.customer_id, note: `Commande client n° ${o.id}` });
        return { id: o.id, customerId: o.customer_id, customer: company.nameOf(o.customer_id) || "Le client", company: a.company.name, answer: text };
    });
}

// La commande suit sa facture, quel que soit l'endroit où elle est payée ou annulée
const follow = (status) => (invoice) => db.prepare("UPDATE vitrine_orders SET status = ?, closed_at = ? WHERE invoice_id = ? AND status = 'billed'").run(status, Date.now(), invoice.id);
invoices.onInvoice({ paid: follow("paid"), cancelled: follow("cancelled") });

/* ---------- Acheter pour son entreprise ---------- */

// Les fournisseurs de la tablette. null : le joueur n'a pas d'entreprise.
function work(discordId) {
    const m = company.membershipOf(discordId);
    if (!m) return null;
    const v = trade.workView(discordId, m.company.id);
    return {
        company: { id: v.company.id, name: v.company.name }, isLead: v.me.isLead, balance: v.balance, suppliers: v.suppliers, now: v.now,
        orders: v.orders, deliveryMinutes: v.deliveryMinutes, importMinutes: v.importMinutes, maxLines: v.maxLines, noteMax: v.noteMax
    };
}

module.exports = { MAX_WAITING, companies, catalogue, order, mine, cancel, wallet, pay, received, waitingFor, prepare, refuse, work };
