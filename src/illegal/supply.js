// =========================================
// ILLÉGAL — commandes des factions au gérant (étape 3)
// -----------------------------------------
// Une faction qui a un business commande ses pièces / matières au gérant qui
// le lui a confié (illegal_factions.business_by) :
//   1. demande    chef ou co-chef : objets de SES recettes seulement, quantités
//   2. devis      le gérant fixe SON prix (sa marge) — ou refuse
//   3. paiement   chef ou co-chef : en liquide → caisse du gérant (dans la tablette)
//   4. import     le gérant lance l'import : il paie le prix « étranger » (réglé par
//                 le staff) depuis sa caisse ; livraison après un délai en temps réel
//   5. récupérer  chef ou co-chef : dans son inventaire ou le stockage de son entreprise
// La faction peut annuler tant qu'elle n'a pas payé. Les membres simples voient la liste.
// Caisse du gérant : argent de l'illégal (paiements des factions, achats à l'étranger).
// Il y dépose du liquide ou en retire. Mode test : import gratuit et immédiat.
// Graines de chanvre et engrais NE s'importent PAS : ils s'achètent à une ferme
// (secteur Ferme, facture papier — choix de Lenzo, voir src/farm/).
// =========================================

const { db, transaction } = require("../database/db");
const inv = require("../inventory/inventory");
const company = require("../company/company");
const { getItem } = require("../inventory/catalogue");
const { formatMoney } = require("../economy/bank");
const npcFund = require("../npc/fund");
const illegal = require("./illegal");
const factions = require("./factions");
const { getBusiness } = require("./businesses");

const { IllegalError, nameOf } = illegal;
const dollars = (n) => formatMoney(Number(n) * 100);
const MAX_PRICE = 10_000_000;

// Prix d'achat à l'étranger (en $ par unité) : valeurs de départ, modifiables par le staff
const DEFAULT_PRICES = {
    carcasse_pistolet: 600, carcasse_smg: 1200, carcasse_pompe: 1500, carcasse_fusil: 2000,
    canon_court: 300, canon_lisse: 600, canon_long: 800, mecanisme_arme: 400, lunette: 900,
    douilles: 80, poudre: 60, fer_traite: 40, cuivre_traite: 45, boulonnerie: 65, cuir: 55, biere: 12,
    sachets_vides: 5, feuilles_coca: 60, solvant: 120, produit_coupe: 50,
    poudre_synthese: 120, sirop_violet: 150, soda: 10
};

// Produits agricoles : achetés aux fermes, jamais importés par le gérant
const FROM_FARM = new Set(["graines_cannabis", "engrais"]);

const STATUS = {
    requested: "Demandée", quoted: "Devis reçu", paid: "Payée", shipping: "En route", arrived: "Arrivée",
    collected: "Récupérée", refused: "Refusée", cancelled: "Annulée"
};
const OPEN = ["requested", "quoted", "paid", "shipping"];

db.exec(`
    CREATE TABLE IF NOT EXISTS illegal_prices (
        item_id TEXT PRIMARY KEY,
        price   INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS illegal_wallets (
        discord_id TEXT PRIMARY KEY,
        balance    INTEGER NOT NULL DEFAULT 0 CHECK (balance >= 0)
    );
    CREATE TABLE IF NOT EXISTS illegal_supply (
        id           INTEGER PRIMARY KEY AUTOINCREMENT,
        faction_id   INTEGER NOT NULL,
        faction_name TEXT NOT NULL,
        manager_id   TEXT NOT NULL,
        items        TEXT NOT NULL,             -- JSON [[itemId, quantité], …]
        price        INTEGER NOT NULL DEFAULT 0, -- prix du gérant ($)
        cost         INTEGER NOT NULL DEFAULT 0, -- prix payé à l'étranger ($)
        status       TEXT NOT NULL DEFAULT 'requested',
        note         TEXT NOT NULL DEFAULT '',
        created_by   TEXT NOT NULL,
        created_at   INTEGER NOT NULL,
        paid_by      TEXT NOT NULL DEFAULT '',
        eta          INTEGER NOT NULL DEFAULT 0,
        collected_by TEXT NOT NULL DEFAULT '',
        collected_to TEXT NOT NULL DEFAULT '',
        updated_at   INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_illegal_supply_f ON illegal_supply(faction_id, id DESC);
    CREATE INDEX IF NOT EXISTS idx_illegal_supply_m ON illegal_supply(manager_id, id DESC);
`);

/* ---------- Prix à l'étranger (staff) ---------- */

function priceOf(itemId) {
    const row = db.prepare("SELECT price FROM illegal_prices WHERE item_id = ?").get(itemId);
    return row ? row.price : DEFAULT_PRICES[itemId] ?? 0;
}

// Tous les objets qu'une recette demande, avec leur prix à l'étranger
function supplyItems() {
    const ids = new Set(Object.keys(DEFAULT_PRICES));
    for (const b of require("./businesses").BUSINESSES) for (const r of b.recipes) for (const [id] of r.inputs) ids.add(id);
    return [...ids].filter((id) => getItem(id) && !FROM_FARM.has(id)).map((id) => ({ itemId: id, name: getItem(id).name, price: priceOf(id), default: DEFAULT_PRICES[id] ?? 0 }));
}

function setPrices({ values, staffId }) {
    const allowed = new Set(supplyItems().map((i) => i.itemId));
    const changed = [];
    return transaction(() => {
        for (const [id, raw] of Object.entries(values || {})) {
            if (!allowed.has(id)) continue;
            const n = Number(raw);
            if (!Number.isInteger(n) || n < 0 || n > 1_000_000) throw new IllegalError(`${getItem(id).name} : prix entre 0 et 1 000 000 $.`);
            if (n === priceOf(id)) continue;
            db.prepare("INSERT INTO illegal_prices (item_id, price) VALUES (?, ?) ON CONFLICT(item_id) DO UPDATE SET price = excluded.price").run(id, n);
            changed.push(`${getItem(id).name} : ${n} $`);
        }
        if (changed.length) illegal.log("prices", { actorId: staffId, note: changed.join(" · ") });
        return changed;
    });
}

/* ---------- Caisse du gérant ---------- */

function balanceOf(discordId) {
    return db.prepare("SELECT balance FROM illegal_wallets WHERE discord_id = ?").get(String(discordId))?.balance || 0;
}

function moveWallet(discordId, delta) {
    const now = balanceOf(discordId) + delta;
    if (now < 0) throw new IllegalError(`Ta caisse n'a que ${dollars(balanceOf(discordId))}.`);
    db.prepare(`INSERT INTO illegal_wallets (discord_id, balance) VALUES (?, ?)
        ON CONFLICT(discord_id) DO UPDATE SET balance = excluded.balance`).run(String(discordId), now);
    return now;
}

function amountOf(value) {
    const n = Number(value);
    if (!Number.isInteger(n) || n < 1 || n > MAX_PRICE) throw new IllegalError("Montant invalide.");
    return n;
}

const wrapInv = (fn) => {
    try {
        return fn();
    } catch (error) {
        if (error instanceof inv.InventoryError || error instanceof company.CompanyError) throw new IllegalError(error.message);
        throw error;
    }
};

// Le gérant dépose du liquide dans sa caisse…
function walletDeposit({ managerId, amount }) {
    if (!illegal.isManager(managerId)) throw new IllegalError("Réservé au gérant illégal.");
    const n = amountOf(amount);
    return transaction(() => {
        const cash = inv.countOf(managerId, "argent");
        if (cash < n) throw new IllegalError(`Tu n'as que ${dollars(cash)} en liquide sur toi.`);
        inv.removeByItem(managerId, "argent", n);
        inv.logHistory(managerId, "illegal_wallet_in", "argent", n);
        illegal.log("wallet_in", { actorId: managerId, amount: n });
        return { balance: moveWallet(managerId, n), amount: n };
    });
}

// …ou en retire en liquide
function walletWithdraw({ managerId, amount }) {
    const n = amountOf(amount);
    return transaction(() => {
        const balance = moveWallet(managerId, -n);
        wrapInv(() => inv.addRaw(managerId, "argent", n));
        inv.logHistory(managerId, "illegal_wallet_out", "argent", n);
        illegal.log("wallet_out", { actorId: managerId, amount: n });
        return { balance, amount: n };
    });
}

/* ---------- Lecture ---------- */

function rowOf(id) {
    const row = db.prepare("SELECT * FROM illegal_supply WHERE id = ?").get(Number(id));
    if (!row) throw new IllegalError("Commande introuvable.");
    return row;
}

const statusOf = (row, now = Date.now()) => (row.status === "shipping" && now >= row.eta ? "arrived" : row.status);

function orderOut(row, { forManager = false } = {}) {
    const items = JSON.parse(row.items);
    const status = statusOf(row);
    const out = {
        id: row.id,
        faction: row.faction_name,
        factionId: row.faction_id,
        manager: nameOf(row.manager_id),
        items: items.map(([id, q]) => ({ itemId: id, name: getItem(id)?.name || id, quantity: q })),
        units: items.reduce((s, [, q]) => s + q, 0),
        price: row.price,
        status,
        statusLabel: STATUS[status],
        note: row.note,
        by: nameOf(row.created_by),
        createdAt: row.created_at,
        paidBy: row.paid_by ? nameOf(row.paid_by) : "",
        eta: row.eta,
        collectedBy: row.collected_by ? nameOf(row.collected_by) : "",
        collectedTo: row.collected_to,
        updatedAt: row.updated_at
    };
    if (forManager) {
        // Le gérant voit ce que lui coûtera l'import (la faction ne le voit jamais)
        out.cost = row.status === "requested" || row.status === "quoted" || row.status === "paid"
            ? items.reduce((s, [id, q]) => s + priceOf(id) * q, 0)
            : row.cost;
    }
    return out;
}

function factionOrders(factionId, limit = 30) {
    return db.prepare("SELECT * FROM illegal_supply WHERE faction_id = ? ORDER BY id DESC LIMIT ?").all(Number(factionId), limit).map((r) => orderOut(r));
}

function managerOrders(managerId, limit = 40) {
    return db.prepare(`SELECT * FROM illegal_supply WHERE manager_id = ?
        ORDER BY (status IN ('requested', 'paid')) DESC, id DESC LIMIT ?`).all(String(managerId), limit).map((r) => orderOut(r, { forManager: true }));
}

// Ce qu'une faction peut commander : les objets demandés par les recettes de son business
function catalogueFor(faction) {
    const b = getBusiness(faction?.business);
    if (!b) return [];
    const ids = [...new Set(b.recipes.flatMap((r) => r.inputs.map(([id]) => id)))];
    // Les produits fabriqués par la faction elle-même (ex. cocaïne pure) ne se commandent pas
    const made = new Set(b.recipes.flatMap((r) => r.outputs.map(([id]) => id)));
    return ids.filter((id) => !made.has(id) && getItem(id) && !FROM_FARM.has(id)).map((id) => ({ itemId: id, name: getItem(id).name }));
}

// Ce que le business de la faction doit acheter à une ferme
function farmNeedsFor(faction) {
    const b = getBusiness(faction?.business);
    if (!b) return [];
    const ids = [...new Set(b.recipes.flatMap((r) => r.inputs.map(([id]) => id)))];
    return ids.filter((id) => FROM_FARM.has(id) && getItem(id)).map((id) => ({ itemId: id, name: getItem(id).name }));
}

/* ---------- 1. Demande (faction) ---------- */

function request({ actorId, items, note = "" }) {
    const m = factions.requireMember(actorId, { manage: true });
    const faction = m.faction;
    if (!getBusiness(faction.business)) throw new IllegalError("Ta faction n'a pas encore de business : demande-le au gérant.");
    const managerId = faction.business_by;
    if (!managerId || !illegal.isManager(managerId)) throw new IllegalError("Le gérant qui t'a confié ce business n'est plus en place. Contacte le staff.");
    const allowed = new Set(catalogueFor(faction).map((i) => i.itemId));
    const list = [];
    for (const line of Array.isArray(items) ? items : []) {
        const id = String(line?.itemId || "");
        const q = Number(line?.quantity);
        if (!q) continue;
        if (FROM_FARM.has(id)) throw new IllegalError(`${getItem(id)?.name || id} : ça s'achète à une ferme, pas au gérant.`);
        if (!allowed.has(id)) throw new IllegalError("Ce produit ne fait pas partie de ton business.");
        if (!Number.isInteger(q) || q < 1) throw new IllegalError("Quantité invalide.");
        const same = list.find((l) => l[0] === id);
        if (same) same[1] += q;
        else list.push([id, q]);
    }
    if (!list.length) throw new IllegalError("Ajoute au moins un produit à la commande.");
    const units = list.reduce((s, [, q]) => s + q, 0);
    const maxUnits = illegal.getSetting("supply_max_units");
    if (units > maxUnits) throw new IllegalError(`${maxUnits} unités maximum par commande.`);
    return transaction(() => {
        const open = db.prepare(`SELECT COUNT(*) AS n FROM illegal_supply WHERE faction_id = ? AND status IN (${OPEN.map(() => "?").join(", ")})`).get(faction.id, ...OPEN).n;
        const maxOpen = illegal.getSetting("supply_max_open");
        if (open >= maxOpen) throw new IllegalError(`${maxOpen} commandes en cours maximum : récupère ou annule une commande d'abord.`);
        const now = Date.now();
        const id = Number(db.prepare(`INSERT INTO illegal_supply (faction_id, faction_name, manager_id, items, note, created_by, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(faction.id, faction.name, managerId, JSON.stringify(list), String(note || "").slice(0, 200), String(actorId), now, now).lastInsertRowid);
        illegal.log("supply_request", { actorId, targetId: managerId, quantity: units, note: faction.name });
        return orderOut(rowOf(id));
    });
}

/* ---------- 2. Devis ou refus (gérant) ---------- */

function managerRow(managerId, orderId) {
    const row = rowOf(orderId);
    if (row.manager_id !== String(managerId)) throw new IllegalError("Cette commande ne t'est pas adressée.");
    return row;
}

function quote({ managerId, orderId, price }) {
    const p = Number(price);
    if (!Number.isInteger(p) || p < 0 || p > MAX_PRICE) throw new IllegalError("Prix invalide.");
    return transaction(() => {
        const row = managerRow(managerId, orderId);
        if (!["requested", "quoted"].includes(row.status)) throw new IllegalError("Cette commande est déjà payée ou close.");
        db.prepare("UPDATE illegal_supply SET price = ?, status = 'quoted', updated_at = ? WHERE id = ?").run(p, Date.now(), row.id);
        illegal.log("supply_quote", { actorId: managerId, amount: p, note: row.faction_name });
        return orderOut(rowOf(row.id), { forManager: true });
    });
}

function refuse({ managerId, orderId, reason = "" }) {
    return transaction(() => {
        const row = managerRow(managerId, orderId);
        if (!["requested", "quoted"].includes(row.status)) throw new IllegalError("Cette commande est déjà payée ou close.");
        db.prepare("UPDATE illegal_supply SET status = 'refused', note = ?, updated_at = ? WHERE id = ?").run(String(reason || "").slice(0, 200), Date.now(), row.id);
        illegal.log("supply_refuse", { actorId: managerId, note: `${row.faction_name}${reason ? ` · ${reason}` : ""}` });
        return orderOut(rowOf(row.id), { forManager: true });
    });
}

/* ---------- 3. Paiement ou annulation (faction) ---------- */

function factionRow(actorId, orderId) {
    const m = factions.requireMember(actorId, { manage: true });
    const row = rowOf(orderId);
    if (row.faction_id !== m.faction.id) throw new IllegalError("Cette commande n'est pas celle de ta faction.");
    return row;
}

function pay({ actorId, orderId }) {
    return transaction(() => {
        const row = factionRow(actorId, orderId);
        if (row.status !== "quoted") throw new IllegalError(row.status === "requested" ? "Attends le devis du gérant." : "Cette commande est déjà payée ou close.");
        if (row.price > 0) {
            const cash = inv.countOf(actorId, "argent");
            if (cash < row.price) throw new IllegalError(`Il faut ${dollars(row.price)} en liquide sur toi (tu as ${dollars(cash)}).`);
            inv.removeByItem(actorId, "argent", row.price);
            inv.logHistory(actorId, "illegal_supply_pay", "argent", row.price, row.manager_id);
            moveWallet(row.manager_id, row.price);
        }
        db.prepare("UPDATE illegal_supply SET status = 'paid', paid_by = ?, updated_at = ? WHERE id = ?").run(String(actorId), Date.now(), row.id);
        illegal.log("supply_pay", { actorId, targetId: row.manager_id, amount: row.price, note: row.faction_name });
        return orderOut(rowOf(row.id));
    });
}

function cancel({ actorId, orderId }) {
    return transaction(() => {
        const row = factionRow(actorId, orderId);
        if (!["requested", "quoted"].includes(row.status)) throw new IllegalError("Une commande payée ne s'annule plus.");
        db.prepare("UPDATE illegal_supply SET status = 'cancelled', updated_at = ? WHERE id = ?").run(Date.now(), row.id);
        illegal.log("supply_cancel", { actorId, note: row.faction_name });
        return orderOut(rowOf(row.id));
    });
}

/* ---------- 4. Import à l'étranger (gérant) ---------- */

function ship({ managerId, orderId }) {
    if (!illegal.isManager(managerId)) throw new IllegalError("Réservé au gérant illégal.");
    const test = illegal.isTest(managerId);
    return transaction(() => {
        const row = managerRow(managerId, orderId);
        if (row.status !== "paid") throw new IllegalError(row.status === "shipping" ? "L'import est déjà en route." : "La faction n'a pas encore payé.");
        const items = JSON.parse(row.items);
        const cost = test ? 0 : items.reduce((s, [id, q]) => s + priceOf(id) * q, 0);
        if (cost > 0) {
            moveWallet(managerId, -cost);
            npcFund.contrabandRaw(cost);
        }
        const now = Date.now();
        const eta = test ? now : now + illegal.getSetting("supply_delay") * 60_000;
        db.prepare("UPDATE illegal_supply SET status = 'shipping', cost = ?, eta = ?, updated_at = ? WHERE id = ?").run(cost, eta, now, row.id);
        illegal.log("supply_ship", { actorId: managerId, amount: cost, note: `${row.faction_name}${test ? " [TEST]" : ""}` });
        return orderOut(rowOf(row.id), { forManager: true });
    });
}

/* ---------- 5. Récupérer (faction) ---------- */

function collect({ actorId, orderId, to = "inventory" }) {
    return transaction(() => {
        const row = factionRow(actorId, orderId);
        if (statusOf(row) !== "arrived") throw new IllegalError(row.status === "shipping" ? "La commande n'est pas encore arrivée." : "Cette commande n'est pas à récupérer.");
        const items = JSON.parse(row.items);
        let place = "inventaire";
        wrapInv(() => {
            if (to === "company") {
                const m = company.membershipOf(actorId);
                if (!m) throw new IllegalError("Tu n'as pas d'entreprise pour stocker la commande.");
                if (m.role !== "boss" && !m.company.withdraw_open) throw new IllegalError("Le patron a bloqué le stockage de l'entreprise.");
                for (const [id, q] of items) company.addToStock(m.company.id, id, q);
                place = `stockage de ${m.company.name}`;
            } else {
                for (const [id, q] of items) {
                    inv.addRaw(actorId, id, q);
                    inv.logHistory(actorId, "illegal_supply_collect", id, q, row.manager_id);
                }
            }
        });
        db.prepare("UPDATE illegal_supply SET status = 'collected', collected_by = ?, collected_to = ?, updated_at = ? WHERE id = ?").run(String(actorId), place, Date.now(), row.id);
        illegal.log("supply_collect", { actorId, quantity: items.reduce((s, [, q]) => s + q, 0), note: `${row.faction_name} · ${place}` });
        return { order: orderOut(rowOf(row.id)), place };
    });
}

/* ---------- Ce que voit la tablette ---------- */

function managerView(managerId) {
    return { wallet: balanceOf(managerId), supply: managerOrders(managerId), delay: illegal.getSetting("supply_delay") };
}

function factionView(faction) {
    return {
        orders: factionOrders(faction.id),
        catalogue: catalogueFor(faction),
        fromFarm: farmNeedsFor(faction),
        maxUnits: illegal.getSetting("supply_max_units")
    };
}

module.exports = {
    STATUS,
    DEFAULT_PRICES,
    priceOf,
    supplyItems,
    setPrices,
    balanceOf,
    walletDeposit,
    walletWithdraw,
    catalogueFor,
    factionOrders,
    managerOrders,
    request,
    quote,
    refuse,
    pay,
    cancel,
    ship,
    collect,
    managerView,
    factionView
};
