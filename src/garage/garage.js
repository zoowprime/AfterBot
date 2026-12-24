// =========================================
// GARAGE : poser des customs sur le véhicule d'un joueur
// -----------------------------------------
// 1. Le mécano choisit le modèle, les customs (customs.js), puis saisit la plaque du joueur.
//    Le serveur vérifie que cette plaque est bien sur ce modèle. Les outils s'usent (tools.js).
// 2. Le PROPRIÉTAIRE reçoit une facture (src/farm/invoices.js) : liquide ou Buckme.
// 3. Payée : les customs sont inscrites sur le véhicule. Annulée : usure et fournitures sont rendues.
// Prix : ceux du garage, fixés par le patron et ses responsables (sinon le prix conseillé).
// Une seule custom par catégorie : la nouvelle remplace l'ancienne.
// =========================================

const { db, transaction } = require("../database/db");
const company = require("../company/company");
const inv = require("../inventory/inventory");
const invoices = require("../farm/invoices");
const trade = require("../trade/trade");
const vehicles = require("../dealership/vehicles");
const models = require("../dealership/models");
const customs = require("./customs");
const tools = require("./tools");

const { CompanyError } = company;
const SECTOR = "garage";
const MAX_LINES = 20;
const MAX_PRICE = 100_000;
const COLOR_MAX = 30;

db.exec(`
    -- Prix fixés par la direction du garage (sinon : prix conseillé de customs.js)
    CREATE TABLE IF NOT EXISTS garage_prices (
        company_id INTEGER NOT NULL,
        price_key  TEXT NOT NULL,
        price      INTEGER NOT NULL,
        PRIMARY KEY (company_id, price_key)
    );
    -- Ce qui est monté sur chaque véhicule, une ligne par catégorie
    CREATE TABLE IF NOT EXISTS vehicle_customs (
        vehicle_id   INTEGER NOT NULL,
        category     TEXT NOT NULL,
        option_id    TEXT NOT NULL,
        option_name  TEXT NOT NULL,
        color        TEXT NOT NULL DEFAULT '',
        company_name TEXT NOT NULL DEFAULT '',
        at           INTEGER NOT NULL,
        PRIMARY KEY (vehicle_id, category)
    );
    CREATE TABLE IF NOT EXISTS garage_jobs (
        invoice_id INTEGER PRIMARY KEY,
        company_id INTEGER NOT NULL,
        actor_id   TEXT NOT NULL,
        owner_id   TEXT NOT NULL,
        vehicle_id INTEGER NOT NULL,
        lines      TEXT NOT NULL,                     -- [{ category, name, option, optionName, color, price }]
        spent      TEXT NOT NULL,                     -- { needs, supplies } rendus si le travail est annulé
        total      INTEGER NOT NULL,                  -- $
        status     TEXT NOT NULL DEFAULT 'pending',   -- pending | paid | cancelled
        created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_garage_jobs ON garage_jobs(company_id, invoice_id);
    CREATE INDEX IF NOT EXISTS idx_garage_jobs_v ON garage_jobs(vehicle_id, status);
`);

function requireGarage(a) {
    if (a.company.sector !== SECTOR) throw new CompanyError("Réservé aux garages.");
    return a;
}
const requireWorker = (actorId, companyId) => requireGarage(trade.requireWorker(actorId, companyId));
const requireLead = (actorId, companyId) => requireGarage(trade.requireLead(actorId, companyId));

/* ---------- Prix ---------- */

function prices(companyId) {
    const own = new Map(db.prepare("SELECT * FROM garage_prices WHERE company_id = ?").all(Number(companyId)).map((r) => [r.price_key, r.price]));
    return customs.PRICES.map((p) => ({ ...p, price: own.get(p.key) ?? p.advised, own: own.has(p.key) }));
}

// values : { clé: prix } ; null ou vide = revenir au prix conseillé
function setPrices({ actorId, companyId, values }) {
    const a = requireLead(actorId, companyId);
    return transaction(() => {
        const now = new Map(prices(a.company.id).map((p) => [p.key, p]));
        const changed = [];
        for (const [key, raw] of Object.entries(values || {})) {
            const p = now.get(key);
            if (!p) continue;
            if (raw === null || raw === "" || Number(raw) === p.advised) {
                if (!p.own) continue;
                db.prepare("DELETE FROM garage_prices WHERE company_id = ? AND price_key = ?").run(a.company.id, key);
                changed.push(`${p.name} : prix conseillé`);
                continue;
            }
            const n = Number(raw);
            if (!Number.isInteger(n) || n < 1 || n > MAX_PRICE) throw new CompanyError(`${p.name} : prix entre 1 et ${MAX_PRICE.toLocaleString("fr-FR")} $.`);
            if (n === p.price) continue;
            db.prepare("INSERT INTO garage_prices (company_id, price_key, price) VALUES (?, ?, ?) ON CONFLICT(company_id, price_key) DO UPDATE SET price = excluded.price").run(a.company.id, key, n);
            changed.push(`${p.name} : ${n} $`);
        }
        if (changed.length) company.log(a.company.id, "prices", { actorId, note: changed.join(", ").slice(0, 300) });
        return changed;
    });
}

/* ---------- Véhicules ---------- */

const mounted = (vehicleId) => db.prepare("SELECT * FROM vehicle_customs WHERE vehicle_id = ?").all(Number(vehicleId))
    .map((r) => ({ category: r.category, name: customs.getCategory(r.category)?.name || r.category, option: r.option_id, optionName: r.option_name, color: r.color, garage: r.company_name, at: r.at }));

function byPlate(plate) {
    const v = db.prepare("SELECT * FROM rp_vehicles WHERE plate_key = ?").get(vehicles.plateKey(String(plate || "").toUpperCase().slice(0, 20)));
    if (!v) throw new CompanyError("Aucun véhicule n'a cette plaque.");
    return v;
}

// Ce que le garage peut faire sur ce modèle, avec SES prix
function modelView({ actorId, companyId, modelId }) {
    const a = requireWorker(actorId, companyId);
    const model = models.getModel(modelId);
    if (!model) throw new CompanyError("Ce modèle n'existe pas.");
    const price = new Map(prices(a.company.id).map((p) => [p.key, p.price]));
    return {
        model: { ...models.modelOut(model), specialist: customs.specialistOf(model.id), known: customs.hasData(model.id) },
        groups: customs.GROUPS,
        categories: customs.customsOf(model.id).map((c) => ({ ...c, options: c.options.map((o) => ({ id: o.id, name: o.name, price: price.get(o.priceKey) })) })),
        stockPrice: price.get(customs.STOCK_ID), stockId: customs.STOCK_ID, maxLines: MAX_LINES, colorMax: COLOR_MAX
    };
}

function plateView({ actorId, companyId, plate }) {
    requireWorker(actorId, companyId);
    const v = byPlate(plate);
    return { plate: v.plate, modelId: v.model_id, label: v.model_name, color: v.color, owner: company.nameOf(v.owner_id) || "Inconnu", mounted: mounted(v.id) };
}

/* ---------- Poser des customs ---------- */

function cleanLines(lines, view, on) {
    const list = Array.isArray(lines) ? lines : [];
    if (!list.length) throw new CompanyError("Choisis au moins une custom.");
    if (list.length > MAX_LINES) throw new CompanyError(`${MAX_LINES} customs au plus à la fois.`);
    const seen = new Set();
    return list.map((l) => {
        const c = view.categories.find((x) => x.id === String(l?.category || ""));
        if (!c) throw new CompanyError("Cette custom n'existe pas sur ce véhicule.");
        if (seen.has(c.id)) throw new CompanyError("Une seule custom par catégorie.");
        seen.add(c.id);
        const base = { category: c.id, name: c.name };
        if (l.option === customs.STOCK_ID) {
            if (!on.some((m) => m.category === c.id)) throw new CompanyError(`${c.name} : déjà d'origine.`);
            return { ...base, option: customs.STOCK_ID, optionName: "D'origine", color: "", price: view.stockPrice };
        }
        const o = c.options.find((x) => x.id === String(l.option || ""));
        if (!o) throw new CompanyError(`${c.name} : ce choix n'existe pas sur ce véhicule.`);
        const color = c.color ? String(l.color || "").trim().replace(/\s+/g, " ").slice(0, COLOR_MAX) : "";
        if (c.color && !c.colorFree && !color) throw new CompanyError(`${c.name} : indique la couleur.`);
        return { ...base, option: o.id, optionName: o.name, color, price: o.price };
    });
}

function needsOf(lines) {
    const needs = {};
    const supplies = {};
    for (const l of lines) {
        const c = customs.getCategory(l.category);
        needs[c.tool] = (needs[c.tool] || 0) + 1;
        if (c.kit && l.option !== customs.STOCK_ID) supplies[c.kit] = (supplies[c.kit] || 0) + 1;
        if (c.bolts) supplies.boulonnerie = 1;      // un lot par passage au garage
    }
    return { needs, supplies };
}

const lineText = (l) => `${l.name} : ${l.optionName}${l.color ? `, ${l.color}` : ""}`;

// total : ce que le mécano a vu à l'écran (un prix a pu changer entre-temps)
function apply({ actorId, companyId, modelId, plate, lines, total }) {
    const a = requireWorker(actorId, companyId);
    const view = modelView({ actorId, companyId, modelId });
    const v = byPlate(plate);
    if (v.model_id !== view.model.id) throw new CompanyError(`La plaque ${v.plate} est sur un autre modèle : ${v.model_name}.`);
    if (v.owner_id === String(actorId)) throw new CompanyError("C'est ton véhicule : demande à un collègue.");
    if (!inv.getCharacter(v.owner_id)) throw new CompanyError("Le propriétaire de ce véhicule n'a plus de personnage.");
    const clean = cleanLines(lines, view, mounted(v.id));
    const sum = clean.reduce((s, l) => s + l.price, 0);
    if (total !== undefined && Number(total) !== sum) throw new CompanyError("Les prix viennent de changer : vérifie le devis et renvoie-le.");
    if (sum > 1_000_000) throw new CompanyError("Une facture ne peut pas dépasser 1 000 000 $.");
    return transaction(() => {
        const waiting = db.prepare("SELECT company_id FROM garage_jobs WHERE vehicle_id = ? AND status = 'pending'").all(v.id);
        if (waiting.some((j) => company.getCompany(j.company_id))) throw new CompanyError("Ce véhicule a déjà une facture de custom à payer.");
        const spent = needsOf(clean);
        const broken = tools.spend(a.company.id, spent.needs, spent.supplies);
        const invoice = invoices.issue({
            company: a.company, actorId, buyer: v.owner_id, totalDollars: sum, note: `${v.model_name}, plaque ${v.plate}`,
            lines: clean.map((l) => ({ itemId: `custom:${l.category}`, name: lineText(l), quantity: 1, price: l.price }))
        });
        db.prepare("INSERT INTO garage_jobs (invoice_id, company_id, actor_id, owner_id, vehicle_id, lines, spent, total, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
            .run(invoice.id, a.company.id, String(actorId), v.owner_id, v.id, JSON.stringify(clean), JSON.stringify(spent), sum, Date.now());
        return { invoice, plate: v.plate, broken };
    });
}

const pendingOf = (invoice) => db.prepare("SELECT * FROM garage_jobs WHERE invoice_id = ? AND status = 'pending'").get(invoice.id);
const close = (j, status) => db.prepare("UPDATE garage_jobs SET status = ? WHERE invoice_id = ?").run(status, j.invoice_id);

// Facture payée : les customs sont sur le véhicule (même transaction que le paiement)
function paid(invoice) {
    const j = pendingOf(invoice);
    if (!j) return;
    const lines = JSON.parse(j.lines);
    const garage = company.getCompany(j.company_id)?.name || "";
    for (const l of lines) {
        if (l.option === customs.STOCK_ID) {
            db.prepare("DELETE FROM vehicle_customs WHERE vehicle_id = ? AND category = ?").run(j.vehicle_id, l.category);
            continue;
        }
        db.prepare("INSERT OR REPLACE INTO vehicle_customs (vehicle_id, category, option_id, option_name, color, company_name, at) VALUES (?, ?, ?, ?, ?, ?, ?)")
            .run(j.vehicle_id, l.category, l.option, l.optionName, l.color, garage, Date.now());
        // La carte grise et le registre montrent la nouvelle couleur
        if (l.category === "peinture") db.prepare("UPDATE rp_vehicles SET color = ? WHERE id = ?").run(l.color, j.vehicle_id);
    }
    close(j, "paid");
    const v = vehicles.getVehicle(j.vehicle_id);
    company.log(j.company_id, "custom", { actorId: j.actor_id, targetId: j.owner_id, note: `${v?.plate || ""} : ${lines.map(lineText).join(", ")}`.slice(0, 280) });
}

function cancelled(invoice) {
    const j = pendingOf(invoice);
    if (!j) return;
    const { needs, supplies } = JSON.parse(j.spent);
    tools.giveBack(j.company_id, needs, supplies);
    close(j, "cancelled");
}

invoices.onInvoice({ paid, cancelled });

/* ---------- Ce que la tablette affiche ---------- */

function workView(actorId, companyId) {
    const a = requireWorker(actorId, companyId);
    return {
        ...tools.view(a.company.id),
        prices: a.isLead ? prices(a.company.id) : null,
        groups: customs.GROUPS,
        jobs: db.prepare("SELECT * FROM garage_jobs WHERE company_id = ? ORDER BY status = 'pending' DESC, invoice_id DESC LIMIT 40").all(a.company.id).map((j) => {
            const v = vehicles.getVehicle(j.vehicle_id);
            return {
                id: j.invoice_id, plate: v?.plate || "", label: v?.model_name || "", owner: company.nameOf(j.owner_id) || "Inconnu", by: company.nameOf(j.actor_id) || "",
                lines: JSON.parse(j.lines).map(lineText), total: j.total, status: j.status, at: j.created_at,
                canCancel: j.status === "pending" && (a.isLead || j.actor_id === String(actorId))
            };
        })
    };
}

// Liste des modèles pour choisir (la même pour tous les garages)
const catalogue = () => ({ categories: models.CATEGORIES.map(({ id, name }) => ({ id, name })), models: models.MODELS.map((m) => ({ id: m.id, brand: m.brand || "", name: m.name, label: models.labelOf(m), category: m.category })) });

module.exports = { SECTOR, MAX_LINES, prices, setPrices, modelView, plateView, apply, mounted, workView, catalogue };
