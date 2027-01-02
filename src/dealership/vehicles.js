// =========================================
// VÉHICULES DES JOUEURS — registre, clés, carte grise et coffre
// -----------------------------------------
// Registre : une ligne par véhicule vendu (plaque unique, propriétaire, modèle, vendeur, prix).
//   Le nom du propriétaire est relu à chaque fois sur son personnage.
// Clés « cle_vehicule:<n°> » : s'empilent, se donnent, se volent. Carte grise « carte_grise:<n°> » :
//   un papier, il se montre mais ne se donne pas.
// Coffre : le propriétaire, ou celui qui a une clé sur lui, l'ouvre et le ferme. Fermé, on ne voit
//   rien et on ne prend rien. Cases et poids selon la catégorie (models.js).
//   On charge depuis son inventaire ou directement depuis le stockage de son entreprise
//   (les caisses de la métallurgie sont trop lourdes pour les poches).
// =========================================

const { db, transaction } = require("../database/db");
const inv = require("../inventory/inventory");
const company = require("../company/company");
const { getItem, baseId, setVariant } = require("../inventory/catalogue");
const labels = require("../inventory/labels");
const { getModel, trunkOf, modelOut } = require("./models");

const { InventoryError } = inv;
const KEY = "cle_vehicule";
const PAPER = "carte_grise";
const KEYS_SOLD = 2;

db.exec(`
    CREATE TABLE IF NOT EXISTS rp_vehicles (
        id           INTEGER PRIMARY KEY AUTOINCREMENT,
        plate        TEXT NOT NULL,
        plate_key    TEXT NOT NULL UNIQUE,         -- sans espace : « AB 123 » = « AB123 »
        model_id     TEXT NOT NULL,
        model_name   TEXT NOT NULL,
        category     TEXT NOT NULL DEFAULT '',
        color        TEXT NOT NULL DEFAULT '',
        owner_id     TEXT NOT NULL,
        company_id   INTEGER,
        company_name TEXT NOT NULL DEFAULT '',
        seller_id    TEXT NOT NULL DEFAULT '',
        price        INTEGER NOT NULL DEFAULT 0,   -- $
        sold_at      INTEGER NOT NULL,
        trunk_open   INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS idx_rp_vehicles_owner ON rp_vehicles(owner_id);
    CREATE TABLE IF NOT EXISTS vehicle_trunk (
        id         INTEGER PRIMARY KEY AUTOINCREMENT,
        vehicle_id INTEGER NOT NULL,
        item_id    TEXT NOT NULL,
        quantity   INTEGER NOT NULL CHECK (quantity > 0)
    );
    CREATE INDEX IF NOT EXISTS idx_vehicle_trunk ON vehicle_trunk(vehicle_id, id);
`);
labels.addColumn("vehicle_trunk");

const plateKey = (plate) => String(plate || "").replace(/ /g, "");
const getVehicle = (id) => db.prepare("SELECT * FROM rp_vehicles WHERE id = ?").get(Number(id)) || null;
const plateTaken = (plate) => Boolean(db.prepare("SELECT 1 FROM rp_vehicles WHERE plate_key = ?").get(plateKey(plate)));

/* ---------- Clés et papiers ---------- */

const variant = (label, more) => (n) => {
    const v = getVehicle(n);
    return v ? { name: `${label} · ${v.plate}`, description: `${v.model_name}, plaque ${v.plate}. ${more}` } : {};
};
setVariant(KEY, variant("Clé", "Celui qui l'a sur lui peut ouvrir et fermer le coffre."));
setVariant(PAPER, variant("Carte grise", "Elle se montre, mais ne se donne pas et ne se jette pas."));

// { id, plate, label } du véhicule d'une clé ou d'une carte grise (null pour un autre objet)
function describeItem(itemId) {
    if (![KEY, PAPER].includes(baseId(itemId))) return null;
    const v = getVehicle(String(itemId).split(":")[1]);
    return v ? { id: v.id, plate: v.plate, label: v.model_name } : null;
}
const ofPaper = (itemId) => (/^carte_grise:\d+$/.test(String(itemId)) ? getVehicle(String(itemId).split(":")[1]) : null);

/* ---------- Registre ---------- */

// Inscrit le véhicule vendu et remet clés et carte grise (dans une transaction)
function register({ plate, model, color, ownerId, company: c, sellerId, price }) {
    const id = Number(db.prepare(`INSERT INTO rp_vehicles
        (plate, plate_key, model_id, model_name, category, color, owner_id, company_id, company_name, seller_id, price, sold_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(plate, plateKey(plate), model.id, model.label, model.category, color, String(ownerId), c.id, c.name, String(sellerId), price, Date.now()).lastInsertRowid);
    for (const [item, n] of [[PAPER, 1], [KEY, KEYS_SOLD]]) {
        inv.grantRaw(ownerId, `${item}:${id}`, n);
        inv.logHistory(ownerId, "vehicle_bought", `${item}:${id}`, n, String(c.id));
    }
    return getVehicle(id);
}

// Véhicules vendus, du plus récent au plus ancien. query : plaque, modèle ou nom du propriétaire
function registry({ companyId = null, query = "", limit = 100 } = {}) {
    const q = String(query || "").trim().toLowerCase().slice(0, 60);
    const like = `%${q.replace(/[\\%_]/g, "\\$&")}%`;
    return db.prepare(`SELECT v.*, c.first_name, c.last_name FROM rp_vehicles v
        LEFT JOIN characters c ON c.discord_id = v.owner_id
        WHERE (?1 IS NULL OR v.company_id = ?1)
          AND (?2 = '' OR lower(v.plate) LIKE ?3 ESCAPE '\\' OR lower(v.plate_key) LIKE ?3 ESCAPE '\\' OR lower(v.model_name) LIKE ?3 ESCAPE '\\'
               OR lower(COALESCE(c.first_name, '') || ' ' || COALESCE(c.last_name, '')) LIKE ?3 ESCAPE '\\')
        ORDER BY v.id DESC LIMIT ?4`).all(companyId === null ? null : Number(companyId), q, like, limit)
        .map((v) => ({
            id: v.id, plate: v.plate, modelId: v.model_id, label: v.model_name, category: v.category, color: v.color,
            owner: v.first_name ? `${v.first_name} ${v.last_name}` : "Inconnu", company: v.company_name,
            seller: company.nameOf(v.seller_id) || "", price: v.price, soldAt: v.sold_at
        }));
}

/* ---------- Accès ---------- */

// Clé dans l'inventaire ou dans le sac porté
function holdsKey(discordId, vehicleId) {
    const item = `${KEY}:${vehicleId}`;
    return ["inventory_items", "bag_items"].some((t) => db.prepare(`SELECT 1 FROM ${t} WHERE discord_id = ? AND item_id = ?`).get(String(discordId), item));
}

function requireAccess(discordId, vehicleId) {
    const v = getVehicle(vehicleId);
    if (!v || (v.owner_id !== String(discordId) && !holdsKey(discordId, v.id))) throw new InventoryError("Il te faut une clé de ce véhicule.");
    return v;
}

const trunkRows = (vehicleId) => db.prepare("SELECT * FROM vehicle_trunk WHERE vehicle_id = ? ORDER BY id").all(vehicleId).filter((r) => getItem(r.item_id));
const weightOf = (rows) => rows.reduce((s, r) => s + inv.rowWeight(r.item_id, r.quantity), 0);
const limitsOf = (v) => trunkOf(getModel(v.model_id) || { category: v.category });

function vehicleOut(v, discordId) {
    const model = getModel(v.model_id);
    const shown = model ? modelOut(model) : null;
    const own = v.owner_id === String(discordId);
    return {
        id: v.id, plate: v.plate, modelId: v.model_id, label: v.model_name, category: v.category, categoryName: shown?.categoryName || "",
        color: v.color, own, owner: own ? "" : company.nameOf(v.owner_id) || "", soldAt: v.sold_at, dealer: v.company_name,
        keys: inv.countOf(discordId, `${KEY}:${v.id}`), open: Boolean(v.trunk_open), ...limitsOf(v)
    };
}

// Mes véhicules, puis ceux dont j'ai une clé
function mine(discordId) {
    const id = String(discordId);
    return db.prepare(`SELECT * FROM rp_vehicles WHERE owner_id = ?1
        OR '${KEY}:' || id IN (SELECT item_id FROM inventory_items WHERE discord_id = ?1 UNION SELECT item_id FROM bag_items WHERE discord_id = ?1)
        ORDER BY owner_id = ?1 DESC, id DESC`).all(id).map((v) => vehicleOut(v, id));
}

/* ---------- Coffre ---------- */

function setOpen({ discordId, vehicleId, open }) {
    const v = requireAccess(discordId, vehicleId);
    db.prepare("UPDATE rp_vehicles SET trunk_open = ? WHERE id = ?").run(open ? 1 : 0, v.id);
    return vehicleOut({ ...v, trunk_open: open ? 1 : 0 }, discordId);
}

// Stockage de mon entreprise (null sans entreprise). canTake : le patron peut bloquer les retraits
function companyStock(discordId) {
    const m = company.membershipOf(discordId);
    if (!m) return null;
    return { id: m.company.id, name: m.company.name, canTake: m.role === "boss" || Boolean(m.company.withdraw_open), slots: company.getStock(m.company.id) };
}

function view({ discordId, vehicleId }) {
    const v = requireAccess(discordId, vehicleId);
    const rows = v.trunk_open ? trunkRows(v.id) : [];
    return {
        vehicle: vehicleOut(v, discordId),
        // Coffre fermé : on ne sait pas ce qu'il contient
        trunk: v.trunk_open ? { rows, weight: weightOf(rows), ...limitsOf(v) } : null,
        company: companyStock(discordId)
    };
}

function addToTrunk(v, item, n) {
    const label = item.label || "";
    const row = labels.stackIn(trunkRows(v.id), item.id, label);
    if (row) db.prepare("UPDATE vehicle_trunk SET quantity = quantity + ? WHERE id = ?").run(n, row.id);
    else {
        const insert = db.prepare("INSERT INTO vehicle_trunk (vehicle_id, item_id, quantity, label) VALUES (?, ?, ?, ?)");
        if (item.stackable) insert.run(v.id, item.id, n, label);
        else {
            if (n > limitsOf(v).maxSlots) throw new InventoryError(`Le coffre est plein (${limitsOf(v).maxSlots} cases maximum).`);
            for (let i = 0; i < n; i++) insert.run(v.id, item.id, 1, label);
        }
    }
    const rows = trunkRows(v.id);
    const { maxSlots, maxWeight } = limitsOf(v);
    if (rows.length > maxSlots) throw new InventoryError(`Le coffre est plein (${maxSlots} cases maximum).`);
    const weight = weightOf(rows);
    if (weight > maxWeight) throw new InventoryError(`Trop lourd pour ce coffre : ${inv.formatWeight(weight)} sur ${inv.formatWeight(maxWeight)} maximum.`);
}

// from / to : « me » (mon inventaire), « trunk » (le coffre), « company » (stockage de mon entreprise).
// L'un des deux est toujours le coffre. slotId : la case de départ.
function move({ discordId, vehicleId, from, to, slotId, quantity }) {
    const sides = ["me", "company"];
    if (!(from === "trunk" && sides.includes(to)) && !(to === "trunk" && sides.includes(from))) throw new InventoryError("Déplacement impossible.");
    return transaction(() => {
        const v = requireAccess(discordId, vehicleId);
        if (!v.trunk_open) throw new InventoryError("Le coffre est fermé.");
        const m = from === "company" || to === "company" ? company.membershipOf(discordId) : null;
        if ((from === "company" || to === "company") && !m) throw new InventoryError("Tu n'as pas d'entreprise.");
        const note = `Coffre ${v.plate}`;
        let row;
        if (from === "me") row = inv.getSlot(discordId, slotId);
        else if (from === "company") row = company.getStockRow(m.company.id, slotId);
        else {
            row = trunkRows(v.id).find((r) => r.id === Number(slotId));
            if (!row) throw new InventoryError("Cet objet n'est plus dans le coffre.");
            row = { ...row, item: labels.itemOf(row) };
        }
        if (row.item.document) throw new InventoryError("Tes papiers restent sur toi.");
        const n = row.item.stackable ? Number(quantity) : 1;
        if (!Number.isSafeInteger(n) || n < 1) throw new InventoryError("Quantité invalide.");
        if (n > row.quantity) throw new InventoryError(`Il n'y en a que ${inv.formatCount(row.quantity)}.`);

        // Départ
        if (from === "me") {
            inv.removeFromSlot(row, n);
            inv.logHistory(discordId, "trunk_in", row.item_id, n, String(v.id));
        } else if (from === "company") {
            if (m.role !== "boss" && !m.company.withdraw_open) throw new InventoryError("Le patron a bloqué les retraits du stockage pour les employés.");
            company.takeFromStock(row, n);
            company.log(m.company.id, "withdraw", { actorId: discordId, itemId: row.item_id, quantity: n, note });
        } else if (n === row.quantity) db.prepare("DELETE FROM vehicle_trunk WHERE id = ?").run(row.id);
        else db.prepare("UPDATE vehicle_trunk SET quantity = quantity - ? WHERE id = ?").run(n, row.id);

        // Arrivée
        if (to === "trunk") addToTrunk(v, row.item, n);
        else if (to === "me") {
            inv.addRaw(discordId, row.item_id, n, "Tu", null, row.label);
            inv.logHistory(discordId, "trunk_out", row.item_id, n, String(v.id));
        } else {
            company.addToStock(m.company.id, row.item_id, n);
            company.log(m.company.id, "deposit", { actorId: discordId, itemId: row.item_id, quantity: n, note });
        }
        return { itemName: row.item.name, quantity: n };
    });
}

module.exports = { KEY, PAPER, KEYS_SOLD, plateKey, plateTaken, getVehicle, describeItem, ofPaper, register, registry, holdsKey, mine, setOpen, view, move };
