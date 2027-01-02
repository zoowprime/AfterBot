// =========================================
// COMMERCE — la tablette de chaque entreprise : catalogue, fournisseurs, commandes
// -----------------------------------------
// Qui vend quoi à qui : market.js. Ici, les règles :
// - Catalogue : ce que le secteur vend. La direction fixe ses prix, sa description, et retire
//   ce qu'elle ne propose pas. Les joueurs voient les produits « clients », jamais les
//   quantités ; les entreprises qui commandent voient le stock du fournisseur.
// - Commande : la direction de l'acheteur choisit un fournisseur et ses produits. L'argent
//   quitte sa caisse tout de suite et reste bloqué. Le fournisseur EXPÉDIE (la marchandise
//   quitte son stock, il est payé) ou REFUSE (remboursé). L'acheteur peut annuler avant l'envoi.
// - Livraison : après un vrai temps d'attente, la marchandise entre dans le stockage de
//   l'acheteur. Stockage plein : elle attend qu'il y ait de la place.
// - Grossiste : ce que personne ne produit en ville, et, plus cher, ce que vend un
//   secteur dont aucune entreprise n'existe encore (personne n'est jamais bloqué).
// Caisse : celle des factures (src/farm/invoices.js) ; l'hôpital garde la sienne.
// Vente aux joueurs : sales.js. Fabrication : workshop.js.
// Les valeurs sont des réglages du staff : l'économie n'est pas encore fixée.
// =========================================

const { db, transaction } = require("../database/db");
const bank = require("../economy/bank");
const company = require("../company/company");
const inv = require("../inventory/inventory");
const { getItem, categoryOf, CATEGORIES } = require("../inventory/catalogue");
const { getSector } = require("../company/sectors");
const farm = require("../farm/farm");
const invoices = require("../farm/invoices");
const metal = require("../metal/metal");
const dealership = require("../dealership/dealership");
const hospital = require("../hospital/hospital");
const police = require("../police/police");
const government = require("../government/government");
const court = require("../justice/court");
const hospitalFunds = require("../hospital/finance");
const market = require("./market");
const npcFund = require("../npc/fund");
const npcFirms = require("../npc/firms");

const { CompanyError } = company;
const HOSPITAL = "hospital";
const WHOLESALER = 0;               // fournisseur n° 0 = le grossiste
const WHOLESALER_NAME = "Grossiste du port";
const MAX_MANAGERS = 5;
const MAX_LINES = 20;
const MAX_QUANTITY = 5_000;
const MAX_TOTAL = 1_000_000;        // $ par commande
const DESCRIPTION_MAX = 300;
const NOTE_MAX = 200;

const SETTINGS = {
    delivery_minutes: { label: "Livraison entre deux entreprises (minutes)", value: 10, min: 0, max: 10080 },
    import_minutes: { label: "Livraison du grossiste (minutes)", value: 30, min: 0, max: 10080 },
    shortage_percent: { label: "Grossiste, produit sans fournisseur en ville (% du prix conseillé)", value: 150, min: 1, max: 1000 }
};

db.exec(`
    CREATE TABLE IF NOT EXISTS trade_settings (
        key   TEXT PRIMARY KEY,
        value INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS trade_managers (
        company_id INTEGER NOT NULL,
        discord_id TEXT NOT NULL,
        named_at   INTEGER NOT NULL,
        PRIMARY KEY (company_id, discord_id)
    );
    -- Ce que la direction a changé dans SON catalogue (prix : table company_prices)
    CREATE TABLE IF NOT EXISTS trade_catalogue (
        company_id  INTEGER NOT NULL,
        item_id     TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        hidden      INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (company_id, item_id)
    );
    CREATE TABLE IF NOT EXISTS trade_orders (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        buyer_id    INTEGER NOT NULL,                  -- entreprise qui commande
        supplier_id INTEGER NOT NULL,                  -- entreprise qui fournit (0 = grossiste)
        actor_id    TEXT NOT NULL,
        lines       TEXT NOT NULL,                     -- [{ itemId, name, quantity, price }]  price en $
        total       INTEGER NOT NULL,                  -- $
        note        TEXT NOT NULL DEFAULT '',
        answer      TEXT NOT NULL DEFAULT '',
        status      TEXT NOT NULL DEFAULT 'pending',   -- pending | shipped | delivered | refused | cancelled
        created_at  INTEGER NOT NULL,
        eta         INTEGER NOT NULL DEFAULT 0,
        closed_at   INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS idx_trade_orders_b ON trade_orders(buyer_id, status);
    CREATE INDEX IF NOT EXISTS idx_trade_orders_s ON trade_orders(supplier_id, status);
`);

/* ---------- Réglages du staff ---------- */

function getSetting(key) {
    const row = db.prepare("SELECT value FROM trade_settings WHERE key = ?").get(key);
    return row ? row.value : SETTINGS[key].value;
}

function settings() {
    return Object.entries(SETTINGS).map(([key, s]) => ({ key, label: s.label, value: getSetting(key), min: s.min, max: s.max, default: s.value }));
}

function setSettings({ values }) {
    const changed = [];
    return transaction(() => {
        for (const [key, raw] of Object.entries(values || {})) {
            if (!Object.hasOwn(SETTINGS, key)) continue;
            const s = SETTINGS[key];
            const n = Number(raw);
            if (!Number.isInteger(n) || n < s.min || n > s.max) throw new CompanyError(`${s.label} : nombre entier entre ${s.min} et ${s.max}.`);
            if (n === getSetting(key)) continue;
            db.prepare("INSERT INTO trade_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, n);
            changed.push(`${s.label} : ${n}`);
        }
        return changed;
    });
}

/* ---------- Accès ---------- */

function requireCompany(companyId) {
    const c = company.getCompany(companyId);
    if (!c) throw new CompanyError("Cette entreprise n'existe plus.");
    return c;
}

// Responsables choisis par le patron. Métallurgie et concessionnaire gardent leur propre liste.
const OWN_MANAGERS = {
    [metal.SECTOR]: { list: metal.deputies, max: metal.MAX_DEPUTIES, set: metal.setDeputy },
    [dealership.SECTOR]: { list: dealership.managers, max: dealership.MAX_MANAGERS, set: dealership.setManager }
};

function storedManagers(companyId) {
    return db.prepare(`SELECT d.discord_id AS id FROM trade_managers d
        JOIN rp_company_members m ON m.discord_id = d.discord_id AND m.company_id = d.company_id AND m.hired_at <= d.named_at
        WHERE d.company_id = ? ORDER BY d.named_at`).all(Number(companyId)).map((r) => r.id);
}
const managers = (c) => (OWN_MANAGERS[c.sector]?.list || storedManagers)(c.id);

function isLeadOf(actorId, c, isBoss) {
    if (isBoss) return true;
    if (c.sector === HOSPITAL) return Boolean(hospital.accessOf(actorId)?.can.manage);
    if (c.sector === police.SECTOR) return Boolean(police.agentOf(actorId)?.can.manage);
    if (c.sector === government.SECTOR) return Boolean(government.memberOf(actorId)?.can.manage);
    if (c.sector === court.SECTOR) return Boolean(court.memberOf(actorId)?.can.manage);
    return managers(c).includes(String(actorId));
}

// Membre de CETTE entreprise : { company, isBoss, isLead } (isLead = patron ou responsable)
function requireWorker(actorId, companyId) {
    const c = requireCompany(companyId);
    const m = company.membershipOf(actorId);
    if (!m || m.company.id !== c.id) throw new CompanyError("Tu ne travailles pas dans cette entreprise.");
    const isBoss = m.role === "boss";
    return { company: c, isBoss, isLead: isLeadOf(actorId, c, isBoss) };
}

function requireLead(actorId, companyId) {
    const a = requireWorker(actorId, companyId);
    if (!a.isLead) throw new CompanyError("Réservé au patron et aux responsables qu'il a choisis.");
    return a;
}

function setManager({ actorId, companyId, memberId, on }) {
    const a = requireWorker(actorId, companyId);
    if (!a.isBoss) throw new CompanyError("Seul le patron choisit les responsables.");
    if (a.company.sector === HOSPITAL) throw new CompanyError("À l'hôpital, la direction dépend des postes (onglet Hôpital).");
    if (a.company.sector === police.SECTOR) throw new CompanyError("Au VDPD, la direction dépend des grades (app Équipe du VDPD).");
    if (a.company.sector === government.SECTOR) throw new CompanyError("Au gouvernement, la direction dépend des postes (app Membres).");
    if (a.company.sector === court.SECTOR) throw new CompanyError("À la cour, la direction dépend des postes (app La cour).");
    const own = OWN_MANAGERS[a.company.sector];
    if (own) return own.set({ actorId, companyId, memberId, on });
    const id = String(memberId || "");
    if (!company.getEmployees(a.company.id).some((e) => e.discord_id === id)) throw new CompanyError("Ce joueur ne travaille pas chez toi.");
    return transaction(() => {
        const list = storedManagers(a.company.id);
        if (on && !list.includes(id)) {
            if (list.length >= MAX_MANAGERS) throw new CompanyError(`${MAX_MANAGERS} responsables au maximum.`);
            db.prepare("INSERT INTO trade_managers (company_id, discord_id, named_at) VALUES (?, ?, ?) ON CONFLICT(company_id, discord_id) DO UPDATE SET named_at = excluded.named_at")
                .run(a.company.id, id, Date.now());
        }
        if (!on) db.prepare("DELETE FROM trade_managers WHERE company_id = ? AND discord_id = ?").run(a.company.id, id);
        if (on !== list.includes(id)) company.log(a.company.id, "role", { actorId, targetId: id, note: on ? "Responsable" : "Employé" });
        return { name: company.nameOf(id) || "", on };
    });
}

/* ---------- Caisse ---------- */

const balanceOf = (c) => (c.sector === HOSPITAL ? hospitalFunds.balanceOf(c.id) : invoices.balanceOf(c.id));

// delta en $ (à appeler dans une transaction)
function moveFunds(c, delta, kind, label, actorId) {
    const move = c.sector === HOSPITAL ? hospitalFunds.moveRaw : invoices.moveFunds;
    if (delta) move(c.id, delta * 100, kind, label, actorId);
}

function cashView(actorId, companyId) {
    const a = requireLead(actorId, companyId);
    const own = a.company.sector === HOSPITAL;
    return {
        isBoss: a.isBoss && !own, elsewhere: own ? "L'argent se met et se reprend dans Hôpital, partie Gestion." : "",
        balance: balanceOf(a.company), ledger: own ? hospitalFunds.ledger(a.company.id, 40) : invoices.ledger(a.company.id),
        options: a.isBoss && !own ? invoices.payOptions(actorId) : null
    };
}

/* ---------- Catalogue ---------- */

const nameOfItem = (id) => getItem(id)?.name || id;
const usedCategories = (list) => CATEGORIES.filter((c) => list.some((e) => e.category === c.id)).map(({ id, name }) => ({ id, name }));

function itemOut(itemId) {
    const item = getItem(itemId);
    const category = categoryOf(item);
    return { id: itemId, name: item.name, category: category.id, categoryName: category.name, weight: item.weight, stackable: Boolean(item.stackable) };
}

// Tout ce que le secteur vend, avec les choix de la direction
function entries(c) {
    const offers = market.offersOf(c.sector).filter((o) => getItem(o.itemId));
    if (!offers.length) return [];
    const own = new Map(db.prepare("SELECT * FROM trade_catalogue WHERE company_id = ?").all(c.id).map((r) => [r.item_id, r]));
    const prices = new Map(invoices.companyPrices(c).map((p) => [p.itemId, p]));
    return offers.map((o) => {
        const p = prices.get(o.itemId);
        const row = own.get(o.itemId);
        return {
            ...itemOut(o.itemId), price: p.price, advised: p.advised, ownPrice: p.own,
            description: row?.description || getItem(o.itemId).description || "", hidden: Boolean(row?.hidden),
            clients: o.clients, only: o.only, onlyName: o.only ? getSector(o.only)?.name || "" : "", pro: o.to.length > 0
        };
    });
}

const stockMap = (companyId) => new Map(company.getStock(companyId).map((s) => [s.item_id, s.quantity]));

// Un produit réservé (armes de la police) n'est visible et vendu qu'aux membres de ce secteur
const mayBuy = (entry, discordId) => !entry.only || company.membershipOf(discordId)?.company.sector === entry.only;

// Ce que voit un joueur : ni les quantités, ni ce qui est retiré ou réservé à d'autres
function customerCatalogue(actorId, companyId) {
    const c = requireCompany(companyId);
    const works = company.membershipOf(actorId)?.company.id === c.id;
    if (!c.is_open && !works) throw new CompanyError(`${c.name} est fermé pour le moment.`);
    const list = entries(c).filter((e) => e.clients && !e.hidden && mayBuy(e, actorId)).map(({ hidden, advised, ownPrice, clients, pro, ...shown }) => shown);
    if (!list.length) throw new CompanyError(`${c.name} n'a pas de catalogue pour les clients.`);
    return { company: { id: c.id, name: c.name, sector: c.sector || "" }, categories: usedCategories(list), items: list };
}

// price : null = revenir au prix conseillé ; champs absents = inchangés
function editEntry({ actorId, companyId, itemId, price, description, hidden }) {
    const a = requireLead(actorId, companyId);
    const find = () => entries(a.company).find((e) => e.id === String(itemId || ""));
    const now = find();
    if (!now) throw new CompanyError("Ton entreprise ne vend pas ce produit.");
    if (price !== undefined) invoices.setCompanyPrices({ actorId, companyId, values: { [now.id]: price }, access: requireLead });
    if (description !== undefined || hidden !== undefined) {
        const next = { description: description === undefined ? now.description : String(description || "").trim().slice(0, DESCRIPTION_MAX), hidden: hidden === undefined ? now.hidden : Boolean(hidden) };
        transaction(() => {
            db.prepare(`INSERT INTO trade_catalogue (company_id, item_id, description, hidden) VALUES (?, ?, ?, ?)
                ON CONFLICT(company_id, item_id) DO UPDATE SET description = excluded.description, hidden = excluded.hidden`)
                .run(a.company.id, now.id, next.description, next.hidden ? 1 : 0);
            if (next.hidden !== now.hidden) company.log(a.company.id, "catalogue", { actorId, note: `${now.name} ${next.hidden ? "retiré" : "ajouté"}` });
        });
    }
    return find();
}

/* ---------- Fournisseurs ---------- */

// Le grossiste : imports du secteur, et produits d'un secteur absent de la ville
function wholesaler(c, all = company.listCompanies()) {
    const list = Object.entries(market.importsOf(c.sector)).map(([itemId, price]) => ({ ...itemOut(itemId), price: npcFirms.importPrice(itemId, price), shortage: false, crisis: npcFirms.shortageOf(itemId)?.firm || "", helps: npcFirms.helpedBy(itemId) }));
    const have = new Set(list.map((i) => i.id));
    const present = new Set(all.filter((x) => x.id !== c.id).flatMap((x) => market.offersFor(x.sector, c.sector).map((o) => o.itemId)));
    for (const sector of market.suppliersOf(c.sector)) {
        const prices = new Map(invoices.prices(sector).map((p) => [p.itemId, p.price]));
        for (const { itemId } of market.offersFor(sector, c.sector)) {
            if (have.has(itemId) || present.has(itemId) || !getItem(itemId)) continue;
            have.add(itemId);
            list.push({ ...itemOut(itemId), price: Math.ceil(prices.get(itemId) * getSetting("shortage_percent") / 100), shortage: true });
        }
    }
    return list;
}

function offersOfSupplier(supplier, c) {
    const allowed = new Set(market.offersFor(supplier.sector, c.sector).map((o) => o.itemId));
    if (!allowed.size) return [];
    const stock = stockMap(supplier.id);
    return entries(supplier).filter((e) => allowed.has(e.id) && !e.hidden)
        .map(({ id, name, category, categoryName, weight, stackable, price, description }) => ({ id, name, category, categoryName, weight, stackable, price, description, stock: stock.get(id) || 0 }));
}

function suppliers(c) {
    const all = company.listCompanies();
    const list = all.filter((x) => x.id !== c.id).map((x) => ({
        id: x.id, name: x.name, sector: x.sector || "", trade: getSector(x.sector)?.name || "", open: Boolean(x.is_open), items: offersOfSupplier(x, c)
    })).filter((x) => x.items.length);
    const imports = wholesaler(c, all);
    if (imports.length) list.push({ id: WHOLESALER, name: WHOLESALER_NAME, sector: "wholesaler", trade: "Import", open: true, items: imports.map((i) => ({ ...i, stock: null })) });
    return list;
}

/* ---------- Commandes ---------- */

const linesText = (lines) => lines.map((l) => `${l.quantity} × ${l.name}`).join(", ").slice(0, 280);
const supplierName = (id) => (id === WHOLESALER ? WHOLESALER_NAME : company.getCompany(id)?.name || "Entreprise fermée");

function cleanLines(lines, offers) {
    const list = Array.isArray(lines) ? lines : [];
    if (!list.length) throw new CompanyError("Choisis au moins un produit.");
    if (list.length > MAX_LINES) throw new CompanyError(`${MAX_LINES} produits au plus par commande.`);
    const byId = new Map(offers.map((o) => [o.id, o]));
    const seen = new Set();
    return list.map((l) => {
        const offer = byId.get(String(l?.itemId || ""));
        if (!offer) throw new CompanyError("Ce fournisseur ne vend plus ce produit.");
        if (seen.has(offer.id)) throw new CompanyError("Chaque produit ne doit apparaître qu'une fois.");
        seen.add(offer.id);
        const quantity = Number(l.quantity);
        if (!Number.isInteger(quantity) || quantity < 1 || quantity > MAX_QUANTITY) throw new CompanyError(`${offer.name} : quantité entre 1 et ${MAX_QUANTITY}.`);
        return { itemId: offer.id, name: offer.name, quantity, price: offer.price };
    });
}

// total : ce que l'acheteur a vu à l'écran (un prix a pu changer entre-temps)
function order({ actorId, companyId, supplierId, lines, total, note = "" }) {
    const a = requireLead(actorId, companyId);
    const id = Number(supplierId);
    const imported = id === WHOLESALER;
    const supplier = imported ? null : requireCompany(id);
    if (supplier?.id === a.company.id) throw new CompanyError("Tu ne peux pas commander chez toi.");
    const clean = cleanLines(lines, imported ? wholesaler(a.company) : offersOfSupplier(supplier, a.company));
    const sum = clean.reduce((s, l) => s + l.quantity * l.price, 0);
    if (sum > MAX_TOTAL) throw new CompanyError(`Une commande ne peut pas dépasser ${bank.formatMoney(MAX_TOTAL * 100)}.`);
    if (total !== undefined && Number(total) !== sum) throw new CompanyError("Les prix viennent de changer : vérifie ta commande et renvoie-la.");
    const weight = clean.reduce((s, l) => s + inv.rowWeight(l.itemId, l.quantity), 0);
    if (weight > company.MAX_WEIGHT) throw new CompanyError(`Cette commande pèse ${inv.formatWeight(weight)} : ton stockage n'accepte que ${inv.formatWeight(company.MAX_WEIGHT)}.`);
    return transaction(() => {
        const name = supplierName(id);
        moveFunds(a.company, -sum, "order", `Commande chez ${name}`, actorId);
        if (imported) npcFund.wholesaleRaw(sum * 100);      // le grossiste, ce sont les entreprises des PNJ
        if (imported) npcFirms.boughtRaw(clean);
        const now = Date.now();
        const row = db.prepare("INSERT INTO trade_orders (buyer_id, supplier_id, actor_id, lines, total, note, status, created_at, eta) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
            .run(a.company.id, id, String(actorId), JSON.stringify(clean), sum, String(note || "").trim().slice(0, NOTE_MAX),
                imported ? "shipped" : "pending", now, imported ? now + getSetting("import_minutes") * 60_000 : 0);
        company.log(a.company.id, "order", { actorId, note: `${name} : ${linesText(clean)}` });
        if (supplier) company.log(supplier.id, "order_received", { note: `${a.company.name} : ${linesText(clean)}` });
        return { id: Number(row.lastInsertRowid), supplier: name, supplierBossId: supplier?.boss_id || null, buyer: a.company.name, total: sum, imported, text: linesText(clean) };
    });
}

function pendingOrder(orderId, side, companyId) {
    const o = db.prepare("SELECT * FROM trade_orders WHERE id = ?").get(Number(orderId));
    if (!o || o[side] !== Number(companyId)) throw new CompanyError("Commande introuvable.");
    if (o.status !== "pending") throw new CompanyError(o.status === "shipped" || o.status === "delivered" ? "Cette commande est déjà partie." : "Cette commande est déjà close.");
    return o;
}

// Ferme une commande pas encore partie et rend l'argent bloqué (dans une transaction)
function refund(o, status, { actorId = "", answer = "" } = {}) {
    db.prepare("UPDATE trade_orders SET status = ?, answer = ?, closed_at = ? WHERE id = ?").run(status, answer, Date.now(), o.id);
    const buyer = company.getCompany(o.buyer_id);
    if (!buyer) return;
    moveFunds(buyer, o.total, "order_refund", `Commande n° ${o.id} remboursée (${supplierName(o.supplier_id)})`, actorId);
    company.log(buyer.id, "order_cancel", { actorId: actorId || null, note: `Commande n° ${o.id}, ${supplierName(o.supplier_id)}` });
}

function cancelOrder({ actorId, companyId, orderId }) {
    const a = requireLead(actorId, companyId);
    return transaction(() => {
        const o = pendingOrder(orderId, "buyer_id", a.company.id);
        refund(o, "cancelled", { actorId });
        return { id: o.id, supplier: supplierName(o.supplier_id) };
    });
}

// Préparer une commande sort du stock : mêmes droits qu'un retrait
function requireShipper(actorId, companyId) {
    const a = requireWorker(actorId, companyId);
    if (!a.isLead && !a.company.withdraw_open) throw new CompanyError("Le patron a bloqué les retraits du stockage pour les employés.");
    return a;
}

function ship({ actorId, companyId, orderId }) {
    const a = requireShipper(actorId, companyId);
    return transaction(() => {
        const o = pendingOrder(orderId, "supplier_id", a.company.id);
        const buyer = company.getCompany(o.buyer_id);
        if (!buyer) throw new CompanyError("L'entreprise qui a commandé n'existe plus.");
        const lines = JSON.parse(o.lines);
        const stock = stockMap(a.company.id);
        const missing = lines.filter((l) => (stock.get(l.itemId) || 0) < l.quantity).map((l) => `${l.quantity - (stock.get(l.itemId) || 0)} × ${l.name}`);
        if (missing.length) throw new CompanyError(`Il manque dans ton stock : ${missing.join(", ")}.`);
        for (const l of lines) metal.takeStock(a.company.id, l.itemId, l.quantity);
        const eta = Date.now() + getSetting("delivery_minutes") * 60_000;
        db.prepare("UPDATE trade_orders SET status = 'shipped', eta = ? WHERE id = ?").run(eta, o.id);
        moveFunds(a.company, o.total, "sale", `Commande n° ${o.id} de ${buyer.name}`, actorId);
        company.log(a.company.id, "order_shipped", { actorId, note: `${buyer.name} : ${linesText(lines)}` });
        return { id: o.id, buyer: buyer.name, buyerBossId: buyer.boss_id, supplier: a.company.name, total: o.total, eta };
    });
}

function refuse({ actorId, companyId, orderId, answer = "" }) {
    const a = requireShipper(actorId, companyId);
    return transaction(() => {
        const o = pendingOrder(orderId, "supplier_id", a.company.id);
        const text = String(answer || "").trim().slice(0, NOTE_MAX);
        refund(o, "refused", { actorId, answer: text });
        const buyer = company.getCompany(o.buyer_id);
        company.log(a.company.id, "order_refused", { actorId, note: `Commande n° ${o.id}, ${buyer?.name || ""}` });
        return { id: o.id, buyer: buyer?.name || "", buyerBossId: buyer?.boss_id || null, supplier: a.company.name, answer: text };
    });
}

// Range les livraisons arrivées et rembourse les commandes d'un fournisseur disparu.
// Appelé à chaque lecture et par une horloge (startClock) : le stock se remplit même
// si personne n'ouvre la tablette. companyId absent = toute la ville.
function receive(companyId = null, now = Date.now()) {
    const mine = companyId === null ? "" : `AND buyer_id = ${Number(companyId)}`;
    const due = db.prepare(`SELECT id FROM trade_orders WHERE status = 'shipped' AND eta <= ? ${mine} ORDER BY eta, id`).all(now);
    const orphans = db.prepare(`SELECT id FROM trade_orders WHERE status = 'pending' ${mine}
        AND (supplier_id NOT IN (SELECT id FROM rp_companies) OR buyer_id NOT IN (SELECT id FROM rp_companies))`).all();
    const load = (id, status) => db.prepare("SELECT * FROM trade_orders WHERE id = ? AND status = ?").get(id, status);
    for (const { id } of orphans) transaction(() => { const o = load(id, "pending"); if (o) refund(o, "cancelled", { answer: "Entreprise fermée" }); });
    for (const { id } of due) {
        try {
            transaction(() => {
                const o = load(id, "shipped");
                if (!o) return;
                if (company.getCompany(o.buyer_id)) {
                    const lines = JSON.parse(o.lines);
                    for (const l of lines) company.addToStock(o.buyer_id, l.itemId, l.quantity);
                    company.log(o.buyer_id, "delivery", { note: `${supplierName(o.supplier_id)} : ${linesText(lines)}` });
                }
                db.prepare("UPDATE trade_orders SET status = 'delivered', closed_at = ? WHERE id = ?").run(now, o.id);
            });
        } catch (error) {
            // Stockage plein : la livraison attend, elle sera rangée dès qu'il y a de la place
            if (!(error instanceof CompanyError)) throw error;
        }
    }
}

function startClock(everyMs = 30_000) {
    const timer = setInterval(() => {
        try {
            receive();
        } catch (error) {
            console.error("❌ Livraisons entre entreprises :", error);
        }
    }, everyMs);
    timer.unref();
    return timer;
}

function ordersOf(companyId, side, now) {
    const other = side === "buyer_id" ? "supplier_id" : "buyer_id";
    return db.prepare(`SELECT * FROM trade_orders WHERE ${side} = ? ORDER BY status IN ('pending', 'shipped') DESC, id DESC LIMIT 40`).all(Number(companyId)).map((o) => ({
        id: o.id, company: supplierName(o[other]), lines: JSON.parse(o.lines), total: o.total, note: o.note, answer: o.answer,
        status: o.status, createdAt: o.created_at, eta: o.eta || null, closedAt: o.closed_at || null, by: company.nameOf(o.actor_id) || "",
        waiting: o.status === "shipped" && o.eta <= now      // arrivée, mais le stockage est plein
    }));
}

const pendingRequests = (companyId) => db.prepare("SELECT COUNT(*) AS n FROM trade_orders WHERE supplier_id = ? AND status = 'pending'").get(Number(companyId)).n;

/* ---------- Ce que la tablette affiche ---------- */

function workView(actorId, companyId) {
    const a = requireWorker(actorId, companyId);
    receive(a.company.id);
    const c = a.company;
    const now = Date.now();
    const stock = company.stockSummary(c.id);
    const count = new Map(stock.slots.map((s) => [s.item_id, s.quantity]));
    const items = entries(c).map((e) => ({ ...e, stock: count.get(e.id) || 0 }));
    const byRole = [HOSPITAL, police.SECTOR, government.SECTOR, court.SECTOR].includes(c.sector);     // direction selon les postes ou les grades
    const chosen = byRole ? [] : managers(c);
    return {
        company: { id: c.id, name: c.name, sector: c.sector || "", open: Boolean(c.is_open) },
        me: { isBoss: a.isBoss, isLead: a.isLead, canTake: a.isBoss || Boolean(c.withdraw_open), canShip: a.isLead || Boolean(c.withdraw_open) },
        now,
        items, categories: usedCategories(items),
        stock: {
            weight: stock.weight, maxWeight: stock.maxWeight,
            slots: stock.slots.map((s) => ({ ...itemOut(s.item_id), stockId: s.id, itemId: s.item_id, quantity: s.quantity, cash: Boolean(s.item.cash), weight: inv.rowWeight(s.item_id, s.quantity) }))
        },
        suppliers: suppliers(c),
        orders: ordersOf(c.id, "buyer_id", now),
        requests: ordersOf(c.id, "supplier_id", now),
        balance: a.isLead ? balanceOf(c) : null,
        deliveryMinutes: getSetting("delivery_minutes"), importMinutes: getSetting("import_minutes"),
        descriptionMax: DESCRIPTION_MAX, noteMax: NOTE_MAX, maxLines: MAX_LINES,
        makes: Object.keys(market.recipesOf(c.sector)).length > 0,
        team: a.isBoss && !byRole ? company.getEmployees(c.id).map((e) => ({ id: e.discord_id, name: company.nameOf(e.discord_id) || "Inconnu", manager: chosen.includes(e.discord_id) })) : [],
        maxManagers: OWN_MANAGERS[c.sector]?.max || MAX_MANAGERS
    };
}

/* ---------- Factures : chaque secteur vend avec sa caisse ---------- */

for (const sector of Object.keys(market.MARKET)) {
    // Déjà vendeurs, avec leurs propres règles : ferme (plus bas), métallurgie, concessionnaire
    if ([farm.SECTOR, metal.SECTOR, dealership.SECTOR].includes(sector)) continue;
    invoices.registerSeller(sector, {
        products: Object.fromEntries(market.offersOf(sector).map((o) => [o.itemId, o.price])),
        trade: getSector(sector)?.name || "Entreprise",
        access: sector === HOSPITAL ? () => { throw new CompanyError("L'hôpital facture depuis son onglet Hôpital, ou l'app Factures de sa tablette."); } : requireWorker,
        moveFunds: sector === HOSPITAL ? hospitalFunds.moveRaw : null
    });
}

// La ferme garde ses produits ; ses responsables ont maintenant les droits de la direction
invoices.registerSeller(farm.SECTOR, { products: invoices.PRODUCTS, trade: "Exploitation agricole", access: requireWorker });

// Prix conseillés de ces secteurs (staff) ; ferme et métallurgie ont déjà leur page
const pricedSectors = () => Object.keys(market.MARKET).filter((s) => ![farm.SECTOR, metal.SECTOR].includes(s) && market.offersOf(s).length)
    .map((s) => ({ id: s, name: getSector(s)?.name || s, icon: getSector(s)?.icon || "briefcase", prices: invoices.prices(s) }));

function setPrices({ sector, values }) {
    if (!pricedSectors().some((s) => s.id === sector)) throw new CompanyError("Ce secteur n'a pas de prix ici.");
    return invoices.setPrices({ sector, values });
}

module.exports = {
    SETTINGS, MAX_MANAGERS, WHOLESALER, WHOLESALER_NAME, settings, setSettings, getSetting, pricedSectors, setPrices,
    requireCompany, requireWorker, requireLead, managers, setManager, balanceOf, cashView,
    entries, mayBuy, customerCatalogue, editEntry, suppliers, order, cancelOrder, ship, refuse, receive, startClock, pendingRequests, workView, nameOfItem
};
