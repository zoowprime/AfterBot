// =========================================
// MÉTALLURGIE — assemblage des caisses et coffre de la direction
// -----------------------------------------
// Assemblage : des objets du stockage deviennent un kit ou une caisse, rangé dans
//   le stockage. Une caisse s'ouvre depuis l'inventaire (« Utiliser ») et rend son contenu.
// Coffre de la direction : stockage à part, visible du patron et des co-patrons
//   seulement. Ils y rangent depuis le stockage commun, y remettent, ou prennent
//   directement dans leur inventaire.
// =========================================

const { db, transaction } = require("../database/db");
const company = require("../company/company");
const inv = require("../inventory/inventory");
const { getItem } = require("../inventory/catalogue");
const metal = require("./metal");
const { PACKS } = require("./recipes");

const { CompanyError } = company;
const MAX_PACKS = 10;                  // par assemblage
const VAULT_MAX_WEIGHT = 1_000_000;    // grammes (1 tonne)

db.exec(`
    CREATE TABLE IF NOT EXISTS metal_vault (
        id         INTEGER PRIMARY KEY AUTOINCREMENT,
        company_id INTEGER NOT NULL,
        item_id    TEXT NOT NULL,
        quantity   INTEGER NOT NULL CHECK (quantity > 0),
        UNIQUE (company_id, item_id)
    );
`);

const nameOfItem = (id) => getItem(id)?.name || id;

function checkQuantity(quantity, max) {
    const n = Number(quantity);
    if (!Number.isSafeInteger(n) || n < 1) throw new CompanyError("Quantité invalide.");
    if (n > max) throw new CompanyError(`${max} au maximum.`);
    return n;
}

/* ---------- Assemblage ---------- */

function packsView(companyId) {
    return PACKS.map((p) => ({
        id: p.id, name: nameOfItem(p.id), group: p.group, description: getItem(p.id).description || "", opens: getItem(p.id).use?.kind === "pack",
        stock: metal.stockCount(companyId, p.id),
        cost: p.cost.map(([id, n]) => ({ itemId: id, name: nameOfItem(id), quantity: n, have: metal.stockCount(companyId, id) }))
    }));
}

function assemble({ actorId, companyId, packId, quantity }) {
    const a = metal.requireWorker(actorId, companyId);
    const p = PACKS.find((x) => x.id === packId);
    if (!p) throw new CompanyError("Cette caisse n'existe pas.");
    const n = checkQuantity(quantity, MAX_PACKS);
    return transaction(() => {
        const missing = p.cost.map(([id, q]) => [id, q * n - metal.stockCount(a.company.id, id)]).filter(([, q]) => q > 0);
        if (missing.length) throw new CompanyError(`Il manque dans le stockage : ${missing.map(([id, q]) => `${q} × ${nameOfItem(id)}`).join(", ")}.`);
        for (const [id, q] of p.cost) metal.takeStock(a.company.id, id, q * n);
        company.addToStock(a.company.id, p.id, n);
        company.log(a.company.id, "assemble", { actorId, itemId: p.id, quantity: n });
        return { itemId: p.id, itemName: nameOfItem(p.id), quantity: n };
    });
}

/* ---------- Coffre de la direction ---------- */

function vaultRows(companyId) {
    return db.prepare("SELECT * FROM metal_vault WHERE company_id = ? ORDER BY id").all(Number(companyId)).filter((r) => getItem(r.item_id));
}
const weightOf = (rows) => rows.reduce((s, r) => s + inv.rowWeight(r.item_id, r.quantity), 0);
const slotOut = (r) => ({ itemId: r.item_id, name: nameOfItem(r.item_id), quantity: r.quantity, cash: Boolean(getItem(r.item_id).cash), stackable: Boolean(getItem(r.item_id).stackable), weight: inv.rowWeight(r.item_id, r.quantity) });

function vaultView(companyId) {
    const rows = vaultRows(companyId);
    return { weight: weightOf(rows), maxWeight: VAULT_MAX_WEIGHT, slots: rows.map(slotOut), stock: company.getStock(companyId).map(slotOut) };
}

function takeVault(companyId, itemId, n) {
    const row = db.prepare("SELECT * FROM metal_vault WHERE company_id = ? AND item_id = ?").get(companyId, itemId);
    if (!row || row.quantity < n) throw new CompanyError(`Il n'y a que ${row?.quantity || 0} × ${nameOfItem(itemId)} dans le coffre.`);
    if (row.quantity === n) db.prepare("DELETE FROM metal_vault WHERE id = ?").run(row.id);
    else db.prepare("UPDATE metal_vault SET quantity = quantity - ? WHERE id = ?").run(n, row.id);
}

// op : store (stockage → coffre) | release (coffre → stockage) | take (coffre → mon inventaire)
function moveVault({ actorId, companyId, op, itemId, quantity }) {
    const a = metal.requireLead(actorId, companyId);
    const item = getItem(itemId);
    if (!item) throw new CompanyError("Objet introuvable.");
    const n = checkQuantity(quantity, Number.MAX_SAFE_INTEGER);
    return transaction(() => {
        if (op === "store") {
            const have = metal.stockCount(a.company.id, item.id);
            if (have < n) throw new CompanyError(`Il n'y a que ${have} × ${item.name} dans le stockage.`);
            metal.takeStock(a.company.id, item.id, n);
            db.prepare("INSERT INTO metal_vault (company_id, item_id, quantity) VALUES (?, ?, ?) ON CONFLICT(company_id, item_id) DO UPDATE SET quantity = quantity + excluded.quantity")
                .run(a.company.id, item.id, n);
            if (weightOf(vaultRows(a.company.id)) > VAULT_MAX_WEIGHT) throw new CompanyError(`Le coffre est trop plein (${inv.formatWeight(VAULT_MAX_WEIGHT)} maximum).`);
        } else if (op === "release") {
            takeVault(a.company.id, item.id, n);
            company.addToStock(a.company.id, item.id, n);
        } else if (op === "take") {
            takeVault(a.company.id, item.id, n);
            inv.addRaw(actorId, item.id, n);
            inv.logHistory(actorId, "company_withdraw", item.id, n, String(a.company.id));
        } else throw new CompanyError("Action inconnue.");
        // Pas dans le journal commun (toute l'équipe le lit) : le coffre reste discret
        return { itemName: item.name, quantity: n };
    });
}

module.exports = { MAX_PACKS, VAULT_MAX_WEIGHT, packsView, assemble, vaultView, moveVault };
