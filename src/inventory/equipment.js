// =========================================
// SILHOUETTE DE L'INVENTAIRE — objets portés sur le corps
// -----------------------------------------
// 4 emplacements : tête, visage, torse (gilet pare-balles), dos (sac de sport ou parachute).
// - Un objet du catalogue se porte s'il a « wear: { slot } » (voir catalogue.js)
// - Porté, il quitte les cases de l'inventaire et ne compte plus dans le poids
// - Un seul objet par emplacement : équiper à la place d'un autre remet l'ancien dans l'inventaire
// - Un sac porté donne de la place en plus (bonusWeight / bonusSlots)
// - On ne donne pas et on ne jette pas un objet porté : il faut d'abord le retirer
// La silhouette (homme ou femme) suit le sexe de la carte d'identité.
// =========================================

const { db, transaction } = require("../database/db");
const inv = require("./inventory");

// Ordre d'affichage sur le panel
const SLOTS = [
    { id: "tete", name: "Tête" },
    { id: "visage", name: "Visage" },
    { id: "torse", name: "Torse" },
    { id: "dos", name: "Dos" }
];
const slotName = (id) => SLOTS.find((s) => s.id === id)?.name || id;

const isWearable = (item) => Boolean(item?.wear && SLOTS.some((s) => s.id === item.wear.slot));

// Vérifie que l'inventaire tient dans les limites actuelles (après avoir enlevé un sac)
function checkFits(discordId, message) {
    const { slots, weight, maxWeight, maxSlots } = inv.summary(discordId);
    if (slots.length > maxSlots || weight > maxWeight) throw new inv.InventoryError(message);
}

const bagMessage = (item) =>
    `Sans ${item.name}, ton inventaire déborderait (${inv.MAX_SLOTS} cases et ${inv.formatWeight(inv.MAX_WEIGHT)} sans sac). Range ou jette quelques objets d'abord.`;

// Porte un objet de l'inventaire (slotId = la case de l'inventaire)
function equip({ discordId, slotId }) {
    return transaction(() => {
        const slot = inv.getSlot(discordId, slotId);
        if (!isWearable(slot.item)) throw new inv.InventoryError("Cet objet ne se porte pas.");
        const place = slot.item.wear.slot;
        const before = inv.getWorn(discordId).find((w) => w.slot === place) || null;

        inv.removeFromSlot(slot, 1);
        db.prepare("DELETE FROM inventory_equipment WHERE discord_id = ? AND slot = ?").run(String(discordId), place);
        db.prepare("INSERT INTO inventory_equipment (discord_id, slot, item_id, equipped_at) VALUES (?, ?, ?, ?)")
            .run(String(discordId), place, slot.item_id, Date.now());

        // L'ancien objet de cet emplacement revient dans l'inventaire
        if (before) {
            inv.addRaw(discordId, before.item_id, 1);
            checkFits(discordId, bagMessage(before.item));
            inv.logHistory(discordId, "unequip", before.item_id, 1);
        }
        inv.logHistory(discordId, "equip", slot.item_id, 1);
        return { item: slot.item, slot: place, replaced: before?.item || null };
    });
}

// Enlève l'objet d'un emplacement et le remet dans l'inventaire
function unequip({ discordId, slot }) {
    return transaction(() => {
        const worn = inv.getWorn(discordId).find((w) => w.slot === String(slot));
        if (!worn) throw new inv.InventoryError("Tu ne portes rien à cet endroit.");
        db.prepare("DELETE FROM inventory_equipment WHERE discord_id = ? AND slot = ?").run(String(discordId), worn.slot);
        if (worn.item.wear?.bonusWeight || worn.item.wear?.bonusSlots) checkFits(discordId, bagMessage(worn.item));
        inv.addRaw(discordId, worn.item_id, 1);
        inv.logHistory(discordId, "unequip", worn.item_id, 1);
        return { item: worn.item, slot: worn.slot };
    });
}

// Pour le panel : silhouette (sexe) + les 4 emplacements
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

module.exports = { SLOTS, slotName, isWearable, equip, unequip, bodyOf };
