// =========================================
// PERSONNAGE DE L'INVENTAIRE — objets portés et sac de sport
// -----------------------------------------
// 4 emplacements autour du personnage : sac, gilet, parachute, accessoire.
// - Un objet du catalogue se porte s'il a « wear: { slot } » (voir catalogue.js)
// - Porté, il quitte les cases de l'inventaire et ne compte plus dans le poids
// - Un seul objet par emplacement : équiper à la place d'un autre remet l'ancien dans l'inventaire
// - On ne donne pas et on ne jette pas un objet porté : il faut d'abord le retirer
//
// Sac de sport (wear.bag) : une fois porté, il s'ouvre sur le panel.
// - 6 cases et 20 kg à lui, EN PLUS des 15 cases / 8 kg de l'inventaire
// - Tant qu'il est porté, faim et soif baissent plus vite (x1,25 vide → x2 plein, voir needsRate)
// - Il ne s'enlève que vide : on ressort les objets ou on vide tout dans le stockage de son entreprise
// Le personnage (homme ou femme) suit le sexe de la carte d'identité.
// =========================================

const { db, transaction } = require("../database/db");
const inv = require("./inventory");
const { getItem } = require("./catalogue");
const cells = require("./cells");
const labels = require("./labels");

// Ordre d'affichage sur le panel (à gauche puis à droite du personnage)
const SLOTS = [
    { id: "sac", name: "Sac" },
    { id: "gilet", name: "Gilet" },
    { id: "parachute", name: "Parachute" },
    { id: "accessoire", name: "Accessoire" }
];
const slotName = (id) => SLOTS.find((s) => s.id === id)?.name || id;

const isWearable = (item) => Boolean(item?.wear && SLOTS.some((s) => s.id === item.wear.slot));

// Faim / soif : vitesse avec le sac (1 sans sac)
const BAG_RATE_EMPTY = 1.25;
const BAG_RATE_FULL = 2;

// ---------- Sac ----------

// Le sac porté : { item, maxSlots, maxWeight } ou null
function wornBag(discordId) {
    const worn = inv.getWorn(discordId).find((w) => w.item.wear?.bag);
    return worn ? { item: worn.item, maxSlots: worn.item.wear.bag.slots, maxWeight: worn.item.wear.bag.maxWeight } : null;
}

function bagRows(discordId) {
    return db.prepare("SELECT * FROM bag_items WHERE discord_id = ? ORDER BY id")
        .all(String(discordId))
        .map((row) => ({ ...row, item: labels.itemOf(row) }))
        .filter((row) => row.item);
}

// Contenu du sac pour le panel (null si aucun sac porté)
function bagOf(discordId) {
    const bag = wornBag(discordId);
    if (!bag) return null;
    const slots = bagRows(discordId);
    return { item: bag.item, slots, weight: inv.totalWeight(slots), maxWeight: bag.maxWeight, maxSlots: bag.maxSlots };
}

// Multiplicateur de faim / soif (lu par src/session/presence.js)
function needsRate(discordId) {
    const bag = bagOf(discordId);
    if (!bag) return 1;
    const load = Math.max(0, Math.min(1, bag.weight / bag.maxWeight));
    return BAG_RATE_EMPTY + (BAG_RATE_FULL - BAG_RATE_EMPTY) * load;
}

// Faim / soif comptées jusqu'à maintenant à l'ancienne vitesse, avant de changer le sac
function settleNeeds(discordId) {
    require("../session/presence").settle(discordId);
}

function requireBag(discordId) {
    const bag = bagOf(discordId);
    if (!bag) throw new inv.InventoryError("Tu ne portes pas de sac.");
    return bag;
}

// Ajoute dans le sac en vérifiant ses 6 cases et ses 20 kg (cell : case voulue, facultatif ; label : son nom)
function addToBag(discordId, itemId, quantity, cell = null, label = "") {
    const bag = requireBag(discordId);
    const item = getItem(itemId);
    const stack = labels.stackIn(bag.slots, itemId, label);
    const newSlots = item.stackable ? (stack ? 0 : 1) : quantity;
    if (bag.slots.length + newSlots > bag.maxSlots) {
        throw new inv.InventoryError(`Ton sac est plein (${bag.maxSlots} cases).`);
    }
    const after = stack
        ? bag.weight - inv.rowWeight(itemId, stack.quantity) + inv.rowWeight(itemId, stack.quantity + quantity)
        : bag.weight + inv.rowWeight(itemId, quantity);
    if (after > bag.maxWeight) {
        throw new inv.InventoryError(`Trop lourd pour le sac : ${inv.formatWeight(after)} sur ${inv.formatWeight(bag.maxWeight)} maximum.`);
    }
    const now = Date.now();
    if (stack) {
        db.prepare("UPDATE bag_items SET quantity = quantity + ? WHERE id = ?").run(quantity, stack.id);
    } else if (item.stackable) {
        db.prepare("INSERT INTO bag_items (discord_id, item_id, quantity, added_at, cell, label) VALUES (?, ?, ?, ?, ?, ?)")
            .run(String(discordId), itemId, quantity, now, cells.freeCell("bag_items", discordId, cell, bag.maxSlots), label);
    } else {
        const insert = db.prepare("INSERT INTO bag_items (discord_id, item_id, quantity, added_at, cell, label) VALUES (?, ?, 1, ?, ?, ?)");
        for (let i = 0; i < quantity; i++) insert.run(String(discordId), itemId, now, cells.freeCell("bag_items", discordId, cell, bag.maxSlots), label);
    }
}

function bagRow(discordId, bagSlotId) {
    const row = bagRows(discordId).find((r) => r.id === Number(bagSlotId));
    if (!row) throw new inv.InventoryError("Cet objet n'est plus dans ton sac.");
    return row;
}

function removeFromBag(row, quantity) {
    if (!Number.isSafeInteger(quantity) || quantity <= 0) throw new inv.InventoryError("Quantité invalide.");
    if (quantity > row.quantity) throw new inv.InventoryError(`Il n'y a que ${inv.formatCount(row.quantity)} ${row.item.name} dans ton sac.`);
    inv.phoneMoved(row.item_id);
    if (quantity === row.quantity) db.prepare("DELETE FROM bag_items WHERE id = ?").run(row.id);
    else db.prepare("UPDATE bag_items SET quantity = quantity - ? WHERE id = ?").run(quantity, row.id);
}

// Range un objet du sac dans une autre case du sac (occupée : échange)
function moveInBag({ discordId, bagSlotId, to }) {
    return transaction(() => {
        const bag = requireBag(discordId);
        const row = bagRow(discordId, bagSlotId);
        if (!Number.isInteger(to) || to < 0 || to >= bag.maxSlots) throw new inv.InventoryError("Cette case n'existe pas.");
        cells.moveRow("bag_items", row, to);
        return { item: row.item, cell: to };
    });
}

// Inventaire → sac (to : case du sac voulue, facultatif)
function putInBag({ discordId, slotId, quantity = 1, to = null }) {
    settleNeeds(discordId);
    return transaction(() => {
        const slot = inv.getSlot(discordId, slotId);
        if (slot.item.document) throw new inv.InventoryError("Tes papiers restent dans ton inventaire.");
        if (slot.item.wear?.bag) throw new inv.InventoryError("Un sac dans un sac ? Non.");
        const qty = slot.item.stackable ? quantity : 1;
        inv.removeFromSlot(slot, qty);
        addToBag(discordId, slot.item_id, qty, to, slot.label);
        inv.logHistory(discordId, "bag_in", slot.item_id, qty);
        return { item: slot.item, quantity: qty };
    });
}

// Sac → inventaire (limites de l'inventaire : 15 cases, 8 kg ; to : case voulue, facultatif)
function takeFromBag({ discordId, bagSlotId, quantity = 1, to = null }) {
    settleNeeds(discordId);
    return transaction(() => {
        requireBag(discordId);
        const row = bagRow(discordId, bagSlotId);
        const qty = row.item.stackable ? quantity : 1;
        removeFromBag(row, qty);
        inv.addRaw(discordId, row.item_id, qty, "Tu", to, row.label);
        inv.logHistory(discordId, "bag_out", row.item_id, qty);
        return { item: row.item, quantity: qty };
    });
}

// Sac d'un joueur fouillé → inventaire de celui qui fouille (accord vérifié dans src/actions/frisk.js)
function takeFromBagOf({ fromId, toId, bagSlotId, quantity }) {
    settleNeeds(fromId);
    return transaction(() => {
        const row = bagRow(fromId, bagSlotId);
        const qty = row.item.stackable ? quantity : 1;
        removeFromBag(row, qty);
        inv.addRaw(toId, row.item_id, qty, "Tu", null, row.label);
        inv.logHistory(fromId, "frisk_out", row.item_id, qty, toId);
        inv.logHistory(toId, "frisk_in", row.item_id, qty, fromId);
        return { item: row.item, quantity: qty };
    });
}

// Tout le sac → stockage de son entreprise (src/company/company.js)
function emptyBagToCompany({ discordId }) {
    settleNeeds(discordId);
    const company = require("../company/company");
    return transaction(() => {
        const out = company.depositMany({ discordId, rows: requireBag(discordId).slots, source: "bag" });
        db.prepare("DELETE FROM bag_items WHERE discord_id = ?").run(String(discordId));
        for (const r of out.items) inv.phoneMoved(r.item_id);
        return out;
    });
}

// ---------- Porter / retirer ----------

// Porte un objet de l'inventaire (slotId = la case de l'inventaire)
function equip({ discordId, slotId }) {
    settleNeeds(discordId);
    return transaction(() => {
        const slot = inv.getSlot(discordId, slotId);
        if (!isWearable(slot.item)) throw new inv.InventoryError("Cet objet ne se porte pas.");
        const place = slot.item.wear.slot;
        const before = inv.getWorn(discordId).find((w) => w.slot === place) || null;
        if (before?.item.wear?.bag && bagRows(discordId).length) {
            throw new inv.InventoryError(`Vide d'abord ton ${before.item.name.toLowerCase()} avant d'en porter un autre.`);
        }

        inv.removeFromSlot(slot, 1);
        db.prepare("DELETE FROM inventory_equipment WHERE discord_id = ? AND slot = ?").run(String(discordId), place);
        db.prepare("INSERT INTO inventory_equipment (discord_id, slot, item_id, equipped_at, label) VALUES (?, ?, ?, ?, ?)")
            .run(String(discordId), place, slot.item_id, Date.now(), slot.label);

        // L'ancien objet de cet emplacement revient dans l'inventaire, à la place du nouveau
        if (before) {
            inv.addRaw(discordId, before.item_id, 1, "Tu", slot.cell, before.label);
            inv.logHistory(discordId, "unequip", before.item_id, 1);
        }
        inv.logHistory(discordId, "equip", slot.item_id, 1);
        return { item: slot.item, slot: place, replaced: before?.item || null };
    });
}

// Enlève l'objet d'un emplacement et le remet dans l'inventaire (to : case voulue, facultatif)
function unequip({ discordId, slot, to = null }) {
    settleNeeds(discordId);
    return transaction(() => {
        const worn = inv.getWorn(discordId).find((w) => w.slot === String(slot));
        if (!worn) throw new inv.InventoryError("Tu ne portes rien à cet endroit.");
        if (worn.item.wear?.bag && bagRows(discordId).length) {
            throw new inv.InventoryError(`Vide d'abord ton ${worn.item.name.toLowerCase()} : ressors les objets ou dépose tout dans le stockage de ton entreprise.`);
        }
        db.prepare("DELETE FROM inventory_equipment WHERE discord_id = ? AND slot = ?").run(String(discordId), worn.slot);
        inv.addRaw(discordId, worn.item_id, 1, "Tu", to, worn.label);
        inv.logHistory(discordId, "unequip", worn.item_id, 1);
        return { item: worn.item, slot: worn.slot };
    });
}

// Pour le panel : personnage (sexe) + les 4 emplacements
function bodyOf(discordId) {
    const character = inv.getCharacter(discordId);
    const worn = inv.getWorn(discordId);
    return {
        sex: character?.sex === "Femme" ? "Femme" : "Homme",
        slots: SLOTS.map((s) => {
            const w = worn.find((x) => x.slot === s.id);
            return { id: s.id, name: s.name, item: w ? w.item : null };
        })
    };
}

module.exports = {
    SLOTS, slotName, isWearable, equip, unequip, bodyOf,
    bagOf, needsRate, moveInBag, putInBag, takeFromBag, takeFromBagOf, emptyBagToCompany,
    BAG_RATE_EMPTY, BAG_RATE_FULL
};
