// =========================================
// IMMOBILIER — vendre, louer, faire une clé, changer une serrure
// -----------------------------------------
// 1. Le client demande (catalogue, téléphone ou « Mes propriétés »), ou un agent commence lui-même.
// 2. L'agent prépare la facture (src/farm/invoices.js). Le bien est retenu ; les clés vierges et
//    la serrure sortent du stockage de l'agence (elles viennent de la métallurgie).
// 3. Payée : tout se fait dans la même transaction que le paiement.
//      buy   le client est propriétaire, nouvelle serrure, deux clés
//      rent  le bail commence, payé jusqu'à vendredi, nouvelle serrure, deux clés
//      keys  les doubles sont remis        lock  nouvelle serrure et deux clés
//    Annulée : le bien est de nouveau libre, les pièces retournent au stockage.
// Prix : un employé suit le prix affiché, la direction peut négocier. Une demande garde le prix
// que le client a vu. Clés et serrure : seul l'occupant les achète.
// =========================================

const { db, transaction } = require("../database/db");
const company = require("../company/company");
const inv = require("../inventory/inventory");
const invoices = require("../farm/invoices");
const metal = require("../metal/metal");
const trade = require("../trade/trade");
const { getItem } = require("../inventory/catalogue");
const re = require("./realestate");
const { dateText } = require("./calendar");

const { CompanyError } = company;
const KINDS = { buy: "Achat", rent: "Location", keys: "Doubles de clé", lock: "Changement de serrure" };
const HOME = ["buy", "rent"];
const PARTS = { keys: "cle_vierge", lock: "serrure" };
const MAX_KEYS = 20;                // doubles par demande ; autant de demandes qu'on veut
const MAX_ASKED = 5;                // demandes en attente par client

const dealText = (d) => `${d.kind === "keys" ? `${d.quantity} double${d.quantity > 1 ? "s" : ""} de clé` : KINDS[d.kind]} : ${re.getProperty(d.property_id)?.name || "bien"}`;
const getDeal = (id) => db.prepare("SELECT * FROM re_deals WHERE id = ?").get(Number(id));

function checkClient(clientId) {
    const id = String(clientId || "");
    if (!id) throw new CompanyError("Choisis le client.");
    if (!inv.getCharacter(id)) throw new CompanyError("Ce client n'a pas de personnage.");
    return id;
}

function checkQuantity(kind, raw) {
    if (kind !== "keys") return 1;
    const n = Number(raw);
    if (!Number.isInteger(n) || n < 1 || n > MAX_KEYS) throw new CompanyError(`Entre 1 et ${MAX_KEYS} doubles à la fois.`);
    return n;
}

// Le bien et son prix affiché, si cette agence peut faire cette opération pour ce client
function offer({ kind, agency, propertyId, clientId }) {
    if (!Object.hasOwn(KINDS, kind)) throw new CompanyError("Choisis ce que tu veux faire.");
    const p = re.requireProperty(propertyId);
    if (HOME.includes(kind)) {
        re.ownProperty({ company: agency }, p.id);
        if (p.hidden || !re.isFree(p)) throw new CompanyError("Ce bien n'est plus disponible.");
        if (!(kind === "buy" ? p.for_sale : p.for_rent)) throw new CompanyError(kind === "buy" ? "Ce bien n'est pas à vendre." : "Ce bien n'est pas à louer.");
        return { p, price: kind === "buy" ? re.salePrice(p) : re.rentPrice(p) };
    }
    const who = re.occupantOf(p);
    if (who?.id !== clientId) throw new CompanyError("Seul l'occupant peut demander une clé ou une serrure.");
    if (who.lease && who.lease.company_id !== agency.id) throw new CompanyError("Une location dépend de l'agence qui a fait le bail.");
    return { p, price: re.servicePrices(agency.id)[kind] };
}

const insert = (d) => Number(db.prepare(`INSERT INTO re_deals (kind, property_id, company_id, client_id, quantity, price, note, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(d.kind, d.propertyId, d.companyId, d.clientId, d.quantity, d.price, d.note || "", Date.now()).lastInsertRowid);

/* ---------- Le client demande ---------- */

// price : ce que le client a vu à l'écran (il a pu changer entre-temps)
function ask({ clientId, companyId, kind, propertyId, quantity, price, note }) {
    const agency = trade.requireCompany(companyId);
    if (!re.isAgency(agency)) throw new CompanyError("Cette entreprise n'est pas une agence immobilière.");
    const id = checkClient(clientId);
    const works = company.membershipOf(id)?.company.id === agency.id;
    if (!agency.is_open && !works) throw new CompanyError(`${agency.name} est fermé pour le moment.`);
    const n = checkQuantity(kind, quantity);
    re.tick();
    return transaction(() => {
        const o = offer({ kind, agency, propertyId, clientId: id });
        if (price !== undefined && Number(price) !== o.price) throw new CompanyError("Le prix vient de changer : vérifie et recommence.");
        const open = db.prepare("SELECT kind, property_id FROM re_deals WHERE client_id = ? AND status IN ('asked', 'billed')").all(id);
        if (open.some((d) => d.kind === kind && d.property_id === o.p.id)) throw new CompanyError("Tu as déjà fait cette demande.");
        if (open.length >= MAX_ASKED) throw new CompanyError(`Tu as déjà ${MAX_ASKED} demandes en cours.`);
        const d = getDeal(insert({ kind, propertyId: o.p.id, companyId: agency.id, clientId: id, quantity: n, price: o.price, note: String(note || "").trim().replace(/\s+/g, " ").slice(0, 200) }));
        company.log(agency.id, "client_order", { actorId: id, note: dealText(d) });
        re.notify(agency.boss_id, "🏠 Demande d'un client", `**${company.nameOf(id)}** demande à **${agency.name}** : ${dealText(d)}.\nRéponds depuis la tablette de l'agence, app Demandes.`);
        return { id: d.id, company: agency.name, text: dealText(d) };
    });
}

function cancelAsk({ clientId, dealId }) {
    return transaction(() => {
        const d = getDeal(dealId);
        if (!d || d.client_id !== String(clientId)) throw new CompanyError("Demande introuvable.");
        if (d.status !== "asked") throw new CompanyError(d.status === "billed" ? "La facture est déjà prête : vois avec l'agence pour l'annuler." : "Cette demande est déjà close.");
        close(d, "cancelled");
        company.log(d.company_id, "client_order_cancel", { actorId: clientId, note: dealText(d) });
        return { text: dealText(d) };
    });
}

const close = (d, status, answer = "") => db.prepare("UPDATE re_deals SET status = ?, answer = ?, closed_at = ? WHERE id = ?").run(status, answer, Date.now(), d.id);

/* ---------- L'agence facture ---------- */

// Prépare la facture d'une demande, dans une transaction. price : prix négocié par la direction
function bill(a, actorId, d, price) {
    if (d.client_id === String(actorId)) throw new CompanyError("Demande à un collègue de s'occuper de ton dossier.");
    const { p } = offer({ kind: d.kind, agency: a.company, propertyId: d.property_id, clientId: d.client_id });
    const unit = price === undefined || price === null || price === "" ? d.price : re.checkPrice(price, "Prix");
    if (!a.isLead && unit !== d.price) throw new CompanyError("Seule la direction peut changer le prix.");
    const first = d.kind === "rent" ? re.firstRent(unit) : null;
    const total = first ? first.amount : unit * d.quantity;
    const part = PARTS[d.kind];
    if (part) {
        const have = metal.stockCount(a.company.id, part);
        if (have < d.quantity) throw new CompanyError(`Il manque ${d.quantity - have} × ${getItem(part).name} dans la réserve. Commande à la métallurgie, app Fournisseurs.`);
        metal.takeStock(a.company.id, part, d.quantity);
    }
    const name = { buy: p.name, rent: `Loyer : ${p.name}`, keys: `Double de clé : ${p.name}`, lock: `Nouvelle serrure : ${p.name}` }[d.kind];
    const invoice = invoices.issue({
        company: a.company, actorId, buyer: d.client_id, totalDollars: total,
        note: first ? `${first.days} jour${first.days > 1 ? "s" : ""}, jusqu'au ${dateText(first.until)}. Ensuite ${unit.toLocaleString("fr-FR")} $ par semaine.` : `${KINDS[d.kind]}, ${p.area}`,
        lines: [{ itemId: `property:${p.id}`, name, quantity: d.quantity, price: first ? total : unit }]
    });
    db.prepare("UPDATE re_deals SET status = 'billed', price = ?, amount = ?, until = ?, seller_id = ?, invoice_id = ? WHERE id = ?")
        .run(unit, total, first?.until || 0, String(actorId), invoice.id, d.id);
    re.notify(d.client_id, "🏠 Facture prête", `**${a.company.name}** : ${dealText(d)}. Il reste à payer ${total.toLocaleString("fr-FR")} $, dans Actions, « Mes propriétés »${first ? `, avant le ${dateText(first.until)}` : ""}.`);
    return { client: invoice.buyer, total, text: dealText(d) };
}

function askedDeal(a, dealId) {
    const d = getDeal(dealId);
    if (!d || d.company_id !== a.company.id) throw new CompanyError("Demande introuvable.");
    if (d.status !== "asked") throw new CompanyError(d.status === "cancelled" ? "Le client a annulé sa demande." : "Cette demande est déjà traitée.");
    return d;
}

function prepare({ actorId, companyId, dealId, price }) {
    const a = re.requireWorker(actorId, companyId);
    re.tick();
    return transaction(() => bill(a, actorId, askedDeal(a, dealId), price));
}

// L'agent commence lui-même, sans demande du client
function start({ actorId, companyId, kind, propertyId, clientId, quantity, price }) {
    const a = re.requireWorker(actorId, companyId);
    const id = checkClient(clientId);
    if (id === String(actorId)) throw new CompanyError("Choisis le client (pas toi-même).");
    const n = checkQuantity(kind, quantity);
    re.tick();
    return transaction(() => {
        const o = offer({ kind, agency: a.company, propertyId, clientId: id });
        // Le client avait déjà demandé la même chose : on répond à sa demande
        const same = db.prepare("SELECT * FROM re_deals WHERE client_id = ? AND company_id = ? AND property_id = ? AND kind = ? AND status = 'asked' AND quantity = ?").get(id, a.company.id, o.p.id, kind, n);
        return bill(a, actorId, same || getDeal(insert({ kind, propertyId: o.p.id, companyId: a.company.id, clientId: id, quantity: n, price: o.price })), price);
    });
}

function refuse({ actorId, companyId, dealId, answer }) {
    const a = re.requireWorker(actorId, companyId);
    return transaction(() => {
        const d = askedDeal(a, dealId);
        const text = String(answer || "").trim().slice(0, 200);
        close(d, "refused", text);
        company.log(a.company.id, "client_order_refused", { actorId, targetId: d.client_id, note: dealText(d) });
        re.notify(d.client_id, "🏠 Demande refusée", `**${a.company.name}** refuse : ${dealText(d)}.${text ? ` ${text}` : ""}`);
        return { client: company.nameOf(d.client_id) || "Le client" };
    });
}

function cancelBill({ actorId, companyId, dealId }) {
    const a = re.requireWorker(actorId, companyId);
    const d = getDeal(dealId);
    if (!d || d.company_id !== a.company.id || d.status !== "billed") throw new CompanyError("Cette facture n'est plus à payer.");
    invoices.cancel({ actorId, companyId, invoiceId: d.invoice_id });
    return { text: dealText(d) };
}

/* ---------- Facture payée ou annulée ---------- */

const billedBy = (invoice) => db.prepare("SELECT * FROM re_deals WHERE invoice_id = ? AND status = 'billed'").get(invoice.id);

function paid(invoice) {
    const d = billedBy(invoice);
    if (!d) return;
    const p = re.getProperty(d.property_id);
    close(d, "paid");
    if (d.kind === "buy") {
        db.prepare("UPDATE re_properties SET owner_kind = 'player', owner_id = ?, sale_price = NULL, rent_price = NULL, listing = '', since = ? WHERE id = ?").run(d.client_id, Date.now(), p.id);
    }
    if (d.kind === "rent") re.startLease({ property: p, tenantId: d.client_id, companyId: d.company_id, rent: d.price, until: d.until });
    if (d.kind !== "keys") re.newLock(p.id);
    re.giveKeys(d.client_id, p, d.kind === "keys" ? d.quantity : re.KEYS_GIVEN);
    if (HOME.includes(d.kind)) {
        for (const other of db.prepare("SELECT * FROM re_deals WHERE property_id = ? AND status = 'asked'").all(p.id)) {
            close(other, "refused", "Ce bien n'est plus disponible.");
            re.notify(other.client_id, "🏠 Bien indisponible", `**${p.name}** vient d'être ${d.kind === "buy" ? "vendu" : "loué"} à quelqu'un d'autre.`);
        }
    }
    company.log(d.company_id, "property", { actorId: d.seller_id, targetId: d.client_id, note: dealText(d) });
}

function cancelled(invoice) {
    const d = billedBy(invoice);
    if (!d) return;
    close(d, "cancelled");
    if (PARTS[d.kind]) company.putBack(d.company_id, [[PARTS[d.kind], d.quantity]]);
}

invoices.onInvoice({ paid, cancelled });

/* ---------- Affichage ---------- */

const dealOut = (d) => {
    const p = re.getProperty(d.property_id);
    return {
        id: d.id, kind: d.kind, kindName: KINDS[d.kind], property: { id: p.id, name: p.name, area: p.area, image: p.slug, type: p.type }, quantity: d.quantity, price: d.price,
        amount: d.amount || d.price * d.quantity, until: d.until || null, note: d.note, answer: d.answer, status: d.status, invoiceId: d.invoice_id, createdAt: d.created_at, closedAt: d.closed_at || null
    };
};

const ORDER = "ORDER BY CASE status WHEN 'asked' THEN 0 WHEN 'billed' THEN 1 ELSE 2 END, id DESC LIMIT 60";
const waitingFor = (companyId) => db.prepare("SELECT COUNT(*) AS n FROM re_deals WHERE company_id = ? AND status = 'asked'").get(Number(companyId)).n;

// Celles du personnage actuel, pas du précédent
function ofClient(clientId) {
    const since = inv.getCharacter(clientId)?.created_at ?? Infinity;
    if (since === Infinity) return [];
    return db.prepare(`SELECT * FROM re_deals WHERE client_id = ? AND created_at >= ? ${ORDER}`).all(String(clientId), since)
        .map((d) => ({ ...dealOut(d), companyId: d.company_id, company: company.getCompany(d.company_id)?.name || "Agence fermée" }));
}

// Tout ce que la tablette de l'agence affiche
function workView(actorId, companyId) {
    const a = re.requireWorker(actorId, companyId);
    re.tick();
    const c = a.company;
    const now = Date.now();
    const chosen = trade.managers(c);
    const mine = re.ownedBy(c.id).map((p) => {
        const l = re.activeLease(p.id);
        return {
            ...re.propertyOut(p), listing: p.listing, base: p.description, value: p.price, sale: re.salePrice(p), rent: re.rentPrice(p), advisedRent: re.advisedRent(p),
            ownSale: p.sale_price !== null, ownRent: p.rent_price !== null, forSale: Boolean(p.for_sale), forRent: Boolean(p.for_rent), hidden: Boolean(p.hidden), since: p.since, free: re.isFree(p),
            lease: l ? { tenantId: l.tenant_id, tenant: company.nameOf(l.tenant_id) || "Inconnu", rent: l.rent, paidUntil: l.paid_until, startedAt: l.started_at, late: Boolean(l.late), graceEnd: re.graceEnd(l), ending: l.ending > 0, byAgency: l.ending === 2 } : null
        };
    });
    // Biens de particuliers : l'agence leur fait des clés et change leur serrure
    const owners = db.prepare("SELECT * FROM re_properties WHERE owner_kind = 'player' ORDER BY since DESC").all()
        .map((p) => ({ ...re.propertyOut(p), ownerId: p.owner_id, owner: company.nameOf(p.owner_id) || "Inconnu", since: p.since }));
    const state = db.prepare("SELECT * FROM re_properties WHERE owner_kind = 'state' AND confirmed = 1 AND hidden = 0 ORDER BY area, name").all()
        .filter((p) => !re.activeLease(p.id)).map((p) => ({ ...re.propertyOut(p), value: p.price, cost: re.costOf(p), advisedRent: re.advisedRent(p) }));
    return {
        company: { id: c.id, name: c.name, open: Boolean(c.is_open) }, me: { isBoss: a.isBoss, isLead: a.isLead }, now,
        properties: mine, state, owners, types: re.usedTypes([...mine, ...state]),
        deals: db.prepare(`SELECT * FROM re_deals WHERE company_id = ? ${ORDER}`).all(c.id).map((d) => ({
            ...dealOut(d), clientId: d.client_id, client: company.nameOf(d.client_id) || "Inconnu", canCancel: d.status === "billed" && (a.isLead || d.seller_id === String(actorId))
        })),
        services: re.servicePrices(c.id), parts: { keys: metal.stockCount(c.id, PARTS.keys), lock: metal.stockCount(c.id, PARTS.lock) },
        firstWeek: re.firstRent(7).days, balance: a.isLead ? invoices.balanceOf(c.id) : null, maxKeys: MAX_KEYS, textMax: re.TEXT_MAX,
        team: a.isBoss ? company.getEmployees(c.id).map((e) => ({ id: e.discord_id, name: company.nameOf(e.discord_id) || "Inconnu", manager: chosen.includes(e.discord_id) })) : [],
        maxManagers: trade.MAX_MANAGERS
    };
}

module.exports = { KINDS, MAX_KEYS, ask, cancelAsk, prepare, start, refuse, cancelBill, waitingFor, ofClient, workView };
