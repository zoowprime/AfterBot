// =========================================
// CONCESSIONNAIRE — secteur « dealership » : accès, catalogue, parc et commandes
// -----------------------------------------
// - Catalogue : tous les modèles (models.js) y sont dès le départ. La direction (patron et
//   responsables qu'il choisit) retire, remet, change le prix et la description.
//   Les clients voient le catalogue, jamais le parc : customerCatalogue() ne le renvoie pas.
// - Parc : les véhicules prêts à vendre. On les commande depuis la tablette, payés par la
//   caisse de l'entreprise ; ils arrivent après un vrai temps d'attente (2 h).
// - La caisse est celle des factures (src/farm/invoices.js). Vente : sales.js.
// Rien ne tourne en continu : une livraison est rangée à la première lecture après son heure.
// Les valeurs sont des réglages du staff : l'économie n'est pas encore fixée.
// =========================================

const { db, transaction } = require("../database/db");
const company = require("../company/company");
const invoices = require("../farm/invoices");
const { MODELS, CATEGORIES, getModel, labelOf, modelOut } = require("./models");

const { CompanyError } = company;
const SECTOR = "dealership";
const MAX_MANAGERS = 5;
const MAX_PRICE = 50_000_000;       // $
const DESCRIPTION_MAX = 300;

const SETTINGS = {
    delivery_minutes: { label: "Livraison d'une commande (minutes)", value: 120, min: 0, max: 10080 },
    cost_percent: { label: "Prix d'achat du concessionnaire (% du prix conseillé)", value: 70, min: 0, max: 100 },
    max_per_order: { label: "Véhicules par commande (maximum)", value: 5, min: 1, max: 50 },
    max_stock: { label: "Places sur le parc (livraisons comprises)", value: 60, min: 1, max: 1000 }
};

db.exec(`
    CREATE TABLE IF NOT EXISTS dealer_settings (
        key   TEXT PRIMARY KEY,
        value INTEGER NOT NULL
    );
    -- Prix conseillé changé par le staff (sinon : celui de vehicles.json)
    CREATE TABLE IF NOT EXISTS dealer_advised_prices (
        model_id TEXT PRIMARY KEY,
        price    INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS dealer_managers (
        company_id INTEGER NOT NULL,
        discord_id TEXT NOT NULL,
        named_at   INTEGER NOT NULL,
        PRIMARY KEY (company_id, discord_id)
    );
    -- Ce que la direction a changé dans SON catalogue (pas de ligne = modèle affiché, prix conseillé)
    CREATE TABLE IF NOT EXISTS dealer_catalogue (
        company_id  INTEGER NOT NULL,
        model_id    TEXT NOT NULL,
        price       INTEGER,
        description TEXT NOT NULL DEFAULT '',
        hidden      INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (company_id, model_id)
    );
    CREATE TABLE IF NOT EXISTS dealer_stock (
        company_id INTEGER NOT NULL,
        model_id   TEXT NOT NULL,
        quantity   INTEGER NOT NULL CHECK (quantity >= 0),
        PRIMARY KEY (company_id, model_id)
    );
    CREATE TABLE IF NOT EXISTS dealer_orders (
        id         INTEGER PRIMARY KEY AUTOINCREMENT,
        company_id INTEGER NOT NULL,
        actor_id   TEXT NOT NULL,
        model_id   TEXT NOT NULL,
        quantity   INTEGER NOT NULL CHECK (quantity > 0),
        unit_cost  INTEGER NOT NULL,                  -- $
        ordered_at INTEGER NOT NULL,
        eta        INTEGER NOT NULL,
        status     TEXT NOT NULL DEFAULT 'pending'    -- pending | delivered | cancelled
    );
    CREATE INDEX IF NOT EXISTS idx_dealer_orders ON dealer_orders(company_id, status);
`);

/* ---------- Réglages du staff ---------- */

function getSetting(key) {
    const row = db.prepare("SELECT value FROM dealer_settings WHERE key = ?").get(key);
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
            db.prepare("INSERT INTO dealer_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, n);
            changed.push(`${s.label} : ${n}`);
        }
        return changed;
    });
}

function checkPrice(raw, name) {
    const n = Number(raw);
    if (!Number.isInteger(n) || n < 1 || n > MAX_PRICE) throw new CompanyError(`Prix de ${name} : nombre entier entre 1 et ${MAX_PRICE.toLocaleString("fr-FR")} $.`);
    return n;
}

function advisedPrices() {
    const saved = new Map(db.prepare("SELECT * FROM dealer_advised_prices").all().map((r) => [r.model_id, r.price]));
    return new Map(MODELS.map((m) => [m.id, saved.get(m.id) ?? m.price]));
}

const advisedList = () => {
    const now = advisedPrices();
    return MODELS.map((m) => ({ id: m.id, name: labelOf(m), price: now.get(m.id), default: m.price }));
};

function setAdvisedPrices({ values }) {
    const changed = [];
    return transaction(() => {
        const now = advisedPrices();
        for (const [id, raw] of Object.entries(values || {})) {
            const m = getModel(id);
            if (!m) continue;
            const n = checkPrice(raw, labelOf(m));
            if (n === now.get(id)) continue;
            db.prepare("INSERT INTO dealer_advised_prices (model_id, price) VALUES (?, ?) ON CONFLICT(model_id) DO UPDATE SET price = excluded.price").run(id, n);
            changed.push(`${labelOf(m)} : ${n} $`);
        }
        return changed;
    });
}

/* ---------- Accès ---------- */

function requireDealership(companyId) {
    const c = company.getCompany(companyId);
    if (!c) throw new CompanyError("Cette entreprise n'existe plus.");
    if (c.sector !== SECTOR) throw new CompanyError("Cette entreprise n'est pas un concessionnaire.");
    return c;
}

// Employés choisis par le patron (un employé licencié puis repris redevient simple employé)
function managers(companyId) {
    return db.prepare(`SELECT d.discord_id AS id FROM dealer_managers d
        JOIN rp_company_members m ON m.discord_id = d.discord_id AND m.company_id = d.company_id AND m.hired_at <= d.named_at
        WHERE d.company_id = ? ORDER BY d.named_at`).all(Number(companyId)).map((r) => r.id);
}

// Membre de CE concessionnaire : { company, isBoss, isLead } (isLead = patron ou responsable)
function requireWorker(actorId, companyId) {
    const c = requireDealership(companyId);
    const m = company.membershipOf(actorId);
    if (!m || m.company.id !== c.id) throw new CompanyError("Tu ne travailles pas dans ce concessionnaire.");
    const isBoss = m.role === "boss";
    return { company: c, isBoss, isLead: isBoss || managers(c.id).includes(String(actorId)) };
}

function requireLead(actorId, companyId) {
    const a = requireWorker(actorId, companyId);
    if (!a.isLead) throw new CompanyError("Réservé au patron et aux responsables qu'il a choisis.");
    return a;
}

function setManager({ actorId, companyId, memberId, on }) {
    const a = requireWorker(actorId, companyId);
    if (!a.isBoss) throw new CompanyError("Seul le patron choisit les responsables.");
    const id = String(memberId || "");
    if (!company.getEmployees(a.company.id).some((e) => e.discord_id === id)) throw new CompanyError("Ce joueur ne travaille pas chez toi.");
    return transaction(() => {
        const list = managers(a.company.id);
        if (on && !list.includes(id)) {
            if (list.length >= MAX_MANAGERS) throw new CompanyError(`${MAX_MANAGERS} responsables au maximum.`);
            db.prepare("INSERT INTO dealer_managers (company_id, discord_id, named_at) VALUES (?, ?, ?) ON CONFLICT(company_id, discord_id) DO UPDATE SET named_at = excluded.named_at")
                .run(a.company.id, id, Date.now());
        }
        if (!on) db.prepare("DELETE FROM dealer_managers WHERE company_id = ? AND discord_id = ?").run(a.company.id, id);
        if (on !== list.includes(id)) company.log(a.company.id, "role", { actorId, targetId: id, note: on ? "Responsable" : "Employé" });
        return { name: company.nameOf(id) || "", on };
    });
}

/* ---------- Catalogue ---------- */

// Tous les modèles, avec les choix de la direction
function entries(companyId) {
    const own = new Map(db.prepare("SELECT * FROM dealer_catalogue WHERE company_id = ?").all(Number(companyId)).map((r) => [r.model_id, r]));
    const advised = advisedPrices();
    return MODELS.map((m) => {
        const row = own.get(m.id);
        return {
            ...modelOut(m),
            price: row?.price ?? advised.get(m.id), advised: advised.get(m.id), ownPrice: row?.price != null,
            description: row?.description || "", hidden: Boolean(row?.hidden)
        };
    });
}

const entryOf = (companyId, modelId) => entries(companyId).find((e) => e.id === String(modelId || "")) || null;
const usedCategories = (list) => CATEGORIES.filter((c) => list.some((e) => e.category === c.id)).map(({ id, name }) => ({ id, name }));

// Ce que voit un client : ni le parc, ni les prix d'achat, ni ce qui est retiré
function customerCatalogue(actorId, companyId) {
    const c = requireDealership(companyId);
    const works = company.membershipOf(actorId)?.company.id === c.id;
    if (!c.is_open && !works) throw new CompanyError(`${c.name} est fermé pour le moment.`);
    const list = entries(c.id).filter((e) => !e.hidden)
        .map(({ hidden, advised, ownPrice, ...shown }) => shown);
    return { company: { id: c.id, name: c.name }, categories: usedCategories(list), vehicles: list };
}

// price : null = revenir au prix conseillé ; champs absents = inchangés
function editEntry({ actorId, companyId, modelId, price, description, hidden }) {
    const a = requireLead(actorId, companyId);
    return transaction(() => {
        const now = entryOf(a.company.id, modelId);
        if (!now) throw new CompanyError("Ce véhicule n'existe pas.");
        const next = {
            price: price === undefined ? (now.ownPrice ? now.price : null) : price === null || price === "" ? null : checkPrice(price, now.label),
            description: description === undefined ? now.description : String(description || "").trim().slice(0, DESCRIPTION_MAX),
            hidden: hidden === undefined ? now.hidden : Boolean(hidden)
        };
        db.prepare(`INSERT INTO dealer_catalogue (company_id, model_id, price, description, hidden) VALUES (?, ?, ?, ?, ?)
            ON CONFLICT(company_id, model_id) DO UPDATE SET price = excluded.price, description = excluded.description, hidden = excluded.hidden`)
            .run(a.company.id, now.id, next.price, next.description, next.hidden ? 1 : 0);
        const note = next.hidden !== now.hidden
            ? `${now.label} ${next.hidden ? "retiré" : "ajouté"}`
            : `${now.label} : ${(next.price ?? now.advised).toLocaleString("fr-FR")} $`;
        company.log(a.company.id, "catalogue", { actorId, note });
        return entryOf(a.company.id, now.id);
    });
}

/* ---------- Parc ---------- */

const stockOf = (companyId) => new Map(db.prepare("SELECT model_id, quantity FROM dealer_stock WHERE company_id = ? AND quantity > 0").all(Number(companyId)).map((r) => [r.model_id, r.quantity]));

// Ajoute ou retire du parc (à appeler dans une transaction)
function moveStock(companyId, modelId, delta) {
    const have = stockOf(companyId).get(modelId) || 0;
    if (have + delta < 0) throw new CompanyError("Ce véhicule n'est plus sur le parc.");
    db.prepare("INSERT INTO dealer_stock (company_id, model_id, quantity) VALUES (?, ?, ?) ON CONFLICT(company_id, model_id) DO UPDATE SET quantity = excluded.quantity")
        .run(Number(companyId), modelId, have + delta);
}

/* ---------- Commandes ---------- */

// Range sur le parc les commandes arrivées
function receive(companyId, now = Date.now()) {
    const due = "SELECT * FROM dealer_orders WHERE company_id = ? AND status = 'pending' AND eta <= ? ORDER BY eta, id";
    if (!db.prepare(due).get(Number(companyId), now)) return;
    transaction(() => {
        for (const o of db.prepare(due).all(Number(companyId), now)) {
            moveStock(o.company_id, o.model_id, o.quantity);
            db.prepare("UPDATE dealer_orders SET status = 'delivered' WHERE id = ?").run(o.id);
            company.log(o.company_id, "delivery", { note: `${o.quantity} × ${nameOfModel(o.model_id)}` });
        }
    });
}

const nameOfModel = (id) => (getModel(id) ? labelOf(getModel(id)) : id);
const costOf = (advised) => Math.round(advised * getSetting("cost_percent") / 100);
const pendingCount = (companyId) => db.prepare("SELECT COALESCE(SUM(quantity), 0) AS n FROM dealer_orders WHERE company_id = ? AND status = 'pending'").get(Number(companyId)).n;
const parkedCount = (companyId) => [...stockOf(companyId).values()].reduce((s, n) => s + n, 0);

function order({ actorId, companyId, modelId, quantity }) {
    const a = requireLead(actorId, companyId);
    const m = getModel(modelId);
    if (!m) throw new CompanyError("Ce véhicule n'existe pas.");
    const n = Number(quantity);
    const max = getSetting("max_per_order");
    if (!Number.isInteger(n) || n < 1 || n > max) throw new CompanyError(`Entre 1 et ${max} véhicules par commande.`);
    receive(a.company.id);
    return transaction(() => {
        const free = getSetting("max_stock") - parkedCount(a.company.id) - pendingCount(a.company.id);
        if (n > free) throw new CompanyError(free > 0 ? `Il ne reste que ${free} place(s) sur le parc.` : "Le parc est plein, livraisons comprises.");
        const cost = costOf(advisedPrices().get(m.id));
        if (cost) invoices.moveFunds(a.company.id, -cost * n * 100, "order", `Commande : ${n} × ${labelOf(m)}`, actorId);
        const now = Date.now();
        const eta = now + getSetting("delivery_minutes") * 60_000;
        const id = Number(db.prepare("INSERT INTO dealer_orders (company_id, actor_id, model_id, quantity, unit_cost, ordered_at, eta) VALUES (?, ?, ?, ?, ?, ?, ?)")
            .run(a.company.id, String(actorId), m.id, n, cost, now, eta).lastInsertRowid);
        company.log(a.company.id, "order", { actorId, note: `${n} × ${labelOf(m)}` });
        return { id, label: labelOf(m), quantity: n, total: cost * n, eta };
    });
}

// Annuler avant l'arrivée : la caisse est remboursée
function cancelOrder({ actorId, companyId, orderId }) {
    const a = requireLead(actorId, companyId);
    receive(a.company.id);
    return transaction(() => {
        const o = db.prepare("SELECT * FROM dealer_orders WHERE id = ? AND company_id = ?").get(Number(orderId), a.company.id);
        if (!o) throw new CompanyError("Commande introuvable.");
        if (o.status !== "pending") throw new CompanyError(o.status === "delivered" ? "Cette commande est déjà arrivée." : "Cette commande est déjà annulée.");
        db.prepare("UPDATE dealer_orders SET status = 'cancelled' WHERE id = ?").run(o.id);
        if (o.unit_cost) invoices.moveFunds(a.company.id, o.unit_cost * o.quantity * 100, "order_refund", `Commande annulée : ${o.quantity} × ${nameOfModel(o.model_id)}`, actorId);
        company.log(a.company.id, "order_cancel", { actorId, note: `${o.quantity} × ${nameOfModel(o.model_id)}` });
        return { label: nameOfModel(o.model_id), quantity: o.quantity };
    });
}

function orders(companyId) {
    return db.prepare("SELECT * FROM dealer_orders WHERE company_id = ? ORDER BY status = 'pending' DESC, id DESC LIMIT 40").all(Number(companyId)).map((o) => ({
        id: o.id, modelId: o.model_id, label: nameOfModel(o.model_id), quantity: o.quantity, total: o.unit_cost * o.quantity,
        orderedAt: o.ordered_at, eta: o.eta, status: o.status, by: company.nameOf(o.actor_id) || ""
    }));
}

/* ---------- Tablette de l'équipe ---------- */

function workView(actorId, companyId) {
    const a = requireWorker(actorId, companyId);
    receive(a.company.id);
    const stock = stockOf(a.company.id);
    const list = entries(a.company.id).map((e) => ({ ...e, stock: stock.get(e.id) || 0, cost: a.isLead ? costOf(e.advised) : null }));
    const chosen = managers(a.company.id);
    return {
        company: { id: a.company.id, name: a.company.name, open: Boolean(a.company.is_open) },
        me: { isBoss: a.isBoss, isLead: a.isLead },
        now: Date.now(),
        categories: usedCategories(list),
        vehicles: list,
        parked: parkedCount(a.company.id), coming: pendingCount(a.company.id), maxStock: getSetting("max_stock"),
        maxPerOrder: getSetting("max_per_order"), deliveryMinutes: getSetting("delivery_minutes"),
        descriptionMax: DESCRIPTION_MAX,
        orders: orders(a.company.id),
        team: a.isBoss ? company.getEmployees(a.company.id).map((e) => ({ id: e.discord_id, name: company.nameOf(e.discord_id) || "Inconnu", manager: chosen.includes(e.discord_id) })) : [],
        maxManagers: MAX_MANAGERS
    };
}

module.exports = {
    SECTOR, SETTINGS, MAX_PRICE, getSetting, settings, setSettings, advisedList, setAdvisedPrices, checkPrice,
    MAX_MANAGERS, managers, requireWorker, requireLead, setManager, entries, entryOf, customerCatalogue, editEntry,
    stockOf, moveStock, receive, order, cancelOrder, workView, nameOfModel
};
