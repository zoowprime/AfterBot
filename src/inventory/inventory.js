// =========================================
// INVENTAIRE — toutes les règles (cases, poids, donner, jeter, utiliser)
// -----------------------------------------
// Les commandes et les boutons passent TOUS par ce fichier.
// - 15 cases maximum, 8 kg maximum
// - objet empilable : une seule case avec une quantité (xN)
// - objet unique : une case par objet
// - argent liquide : ne pèse rien jusqu'à 2 500 $, puis 0,1 kg par 1 000 $
// - objet jeté : récupérable 10 minutes, seulement par celui qui l'a jeté
// =========================================

const { db, transaction } = require("../database/db");
const bank = require("../economy/bank");
const { getItem, ITEMS } = require("./catalogue");
const cells = require("./cells");
const labels = require("./labels");
const receipts = require("./receipts");
const bus = require("../actions/panelBus");

const MAX_SLOTS = 15;
const MAX_WEIGHT = 8000;            // grammes
const CASH_FREE = 2500;             // $ qui ne pèsent rien
const CASH_GRAMS_PER_1000 = 100;    // 0,1 kg par tranche de 1 000 $ au-dessus
const DROP_MINUTES = 10;
const MAX_QUANTITY = 1_000_000;

// Erreur « normale » : le message est montré au joueur
class InventoryError extends Error {}

db.exec(`
    -- Personnage RP (créé une seule fois par /personnage)
    CREATE TABLE IF NOT EXISTS characters (
        discord_id   TEXT PRIMARY KEY,
        first_name   TEXT NOT NULL,
        last_name    TEXT NOT NULL,
        nationality  TEXT NOT NULL,
        sex          TEXT NOT NULL,
        birthplace   TEXT NOT NULL,
        age          INTEGER NOT NULL,
        photo        BLOB,
        created_at   INTEGER NOT NULL
    );

    -- Une ligne = une case de l'inventaire
    CREATE TABLE IF NOT EXISTS inventory_items (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        discord_id  TEXT NOT NULL,
        item_id     TEXT NOT NULL,
        quantity    INTEGER NOT NULL CHECK (quantity > 0),
        added_at    INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_inv_owner ON inventory_items(discord_id, id);

    -- Objets jetés, récupérables pendant 10 minutes par leur propriétaire
    CREATE TABLE IF NOT EXISTS dropped_items (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        discord_id  TEXT NOT NULL,
        item_id     TEXT NOT NULL,
        quantity    INTEGER NOT NULL CHECK (quantity > 0),
        dropped_at  INTEGER NOT NULL,
        expires_at  INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_drop_owner ON dropped_items(discord_id, expires_at);

    -- Objets portés sur la silhouette (un par emplacement, voir src/inventory/equipment.js)
    CREATE TABLE IF NOT EXISTS inventory_equipment (
        discord_id  TEXT NOT NULL,
        slot        TEXT NOT NULL,      -- sac | gilet | parachute | accessoire
        item_id     TEXT NOT NULL,
        equipped_at INTEGER NOT NULL,
        PRIMARY KEY (discord_id, slot)
    );

    -- Contenu du sac de sport porté (6 cases, 20 kg à part, voir src/inventory/equipment.js)
    CREATE TABLE IF NOT EXISTS bag_items (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        discord_id  TEXT NOT NULL,
        item_id     TEXT NOT NULL,
        quantity    INTEGER NOT NULL CHECK (quantity > 0),
        added_at    INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_bag_owner ON bag_items(discord_id, id);

    -- Anciens noms d'emplacements (1re version de la silhouette)
    UPDATE OR IGNORE inventory_equipment SET slot = 'gilet' WHERE slot = 'torse';
    UPDATE OR IGNORE inventory_equipment SET slot = 'sac' WHERE slot = 'dos' AND item_id = 'sac_sport';
    UPDATE OR IGNORE inventory_equipment SET slot = 'parachute' WHERE slot = 'dos' AND item_id = 'parachute';
    UPDATE OR IGNORE inventory_equipment SET slot = 'accessoire' WHERE slot IN ('tete', 'visage');
    -- Ce qui n'a pas trouvé de place revient dans l'inventaire
    INSERT INTO inventory_items (discord_id, item_id, quantity, added_at)
        SELECT discord_id, item_id, 1, equipped_at FROM inventory_equipment WHERE slot IN ('tete', 'visage', 'torse', 'dos');
    DELETE FROM inventory_equipment WHERE slot IN ('tete', 'visage', 'torse', 'dos');

    -- Historique de tous les mouvements
    CREATE TABLE IF NOT EXISTS inventory_history (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        discord_id  TEXT NOT NULL,
        action      TEXT NOT NULL,      -- give_out | give_in | drop | recover | use | cash_withdraw | cash_deposit | staff_add | staff_remove | staff_clear | character
        item_id     TEXT NOT NULL DEFAULT '',
        quantity    INTEGER NOT NULL DEFAULT 0,
        other_id    TEXT,
        by_id       TEXT,
        at          INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_invhist_owner ON inventory_history(discord_id, at DESC);
`);
cells.setup(); // place de chaque objet (colonne « cell »)
for (const table of ["inventory_items", "bag_items", "dropped_items", "inventory_equipment"]) labels.addColumn(table); // nom donné par le joueur

// ---------- Outils ----------

const formatCount = (n) => Number(n).toLocaleString("fr-FR").replace(/ | /g, " ");

function formatWeight(grams) {
    const kg = grams / 1000;
    return `${kg.toLocaleString("fr-FR", { minimumFractionDigits: 0, maximumFractionDigits: 2 })} kg`;
}

// Poids d'une case (grammes)
function rowWeight(itemId, quantity) {
    const item = getItem(itemId);
    if (!item) return 0;
    if (item.cash) {
        const extra = Math.max(0, quantity - CASH_FREE);
        return Math.ceil(extra * CASH_GRAMS_PER_1000 / 1000);
    }
    return item.weight * quantity;
}

function checkQuantity(quantity) {
    if (!Number.isSafeInteger(quantity) || quantity <= 0) throw new InventoryError("Quantité invalide.");
    if (quantity > MAX_QUANTITY) throw new InventoryError("Quantité trop grande.");
}

function requireItem(itemId) {
    const item = getItem(itemId);
    if (!item) throw new InventoryError("Cet objet n'existe pas dans le catalogue.");
    return item;
}

function log(discordId, action, itemId, quantity, otherId = null, byId = null) {
    db.prepare(`
        INSERT INTO inventory_history (discord_id, action, item_id, quantity, other_id, by_id, at)
        VALUES (?, ?, ?, ?, ?, ?, ?)`).run(String(discordId), action, itemId || "", quantity || 0,
        otherId ? String(otherId) : null, byId ? String(byId) : null, Date.now());
}

// Un téléphone ou une tablette a changé de main : son propriétaire est prévenu (src/phone/)
const phoneMoved = (itemId) => {
    if (String(itemId).startsWith("afterphone:")) require("../phone/handsets").moved(itemId);
    if (String(itemId).startsWith("afterpad:")) require("../phone/tablets").moved(itemId);
};

// ---------- Lecture ----------

// Les cases du joueur, dans l'ordre d'arrivée. Chaque case : { id, item_id, quantity, cell, item }
function getSlots(discordId) {
    return db.prepare("SELECT * FROM inventory_items WHERE discord_id = ? ORDER BY id")
        .all(String(discordId))
        .map((row) => ({ ...row, item: labels.itemOf(row) }))
        .filter((row) => row.item); // un objet retiré du catalogue n'apparaît plus
}

function getSlot(discordId, slotId) {
    const row = db.prepare("SELECT * FROM inventory_items WHERE id = ? AND discord_id = ?")
        .get(Number(slotId), String(discordId));
    if (!row || !getItem(row.item_id)) throw new InventoryError("Cet objet n'est plus dans ton inventaire.");
    return { ...row, item: labels.itemOf(row) };
}

function totalWeight(slots) {
    return slots.reduce((sum, s) => sum + rowWeight(s.item_id, s.quantity), 0);
}

// Objets portés sur la silhouette : [{ slot, item_id, item }]
function getWorn(discordId) {
    return db.prepare("SELECT * FROM inventory_equipment WHERE discord_id = ?")
        .all(String(discordId))
        .map((row) => ({ ...row, item: labels.itemOf(row) }))
        .filter((row) => row.item);
}

// Limites du joueur : 15 cases et 8 kg, plus ce que donne un sac porté
function limitsOf(discordId, worn = getWorn(discordId)) {
    return {
        maxWeight: MAX_WEIGHT + worn.reduce((sum, w) => sum + (w.item.wear?.bonusWeight || 0), 0),
        maxSlots: MAX_SLOTS + worn.reduce((sum, w) => sum + (w.item.wear?.bonusSlots || 0), 0)
    };
}

function summary(discordId) {
    const slots = getSlots(discordId);
    return { slots, weight: totalWeight(slots), ...limitsOf(discordId) };
}

function countOf(discordId, itemId) {
    return db.prepare("SELECT COALESCE(SUM(quantity), 0) AS n FROM inventory_items WHERE discord_id = ? AND item_id = ?")
        .get(String(discordId), itemId).n;
}

// ---------- Ajouter / retirer (sans transaction : à appeler dans une transaction) ----------

// Ajoute un objet en vérifiant la place et le poids. who = « Tu » ou le nom du joueur (messages d'erreur)
// cell : case voulue (facultatif ; sinon la première libre) ; label : nom donné par un joueur (labels.js)
function addRaw(discordId, itemId, quantity, who = "Tu", cell = null, label = "") {
    const item = requireItem(itemId);
    checkQuantity(quantity);
    if (itemId === "afterphone") throw new InventoryError("Un téléphone appartient toujours à un joueur.");
    if (itemId === "afterpad") throw new InventoryError("Un AfterPad appartient toujours à un joueur.");
    if (item.serial && !itemId.includes(":")) throw new InventoryError("Cet objet va avec un véhicule ou un logement : il est remis à la vente.");
    phoneMoved(itemId);
    const slots = getSlots(discordId);
    const stack = labels.stackIn(slots, itemId, label);

    const { maxWeight, maxSlots } = limitsOf(discordId);

    const newSlots = item.stackable ? (stack ? 0 : 1) : quantity;
    if (slots.length + newSlots > maxSlots) {
        throw new InventoryError(who === "Tu"
            ? `Ton inventaire est plein (${maxSlots} cases maximum).`
            : `L'inventaire de ${who} est plein (${maxSlots} cases maximum).`);
    }

    const before = totalWeight(slots);
    const after = stack
        ? before - rowWeight(itemId, stack.quantity) + rowWeight(itemId, stack.quantity + quantity)
        : before + rowWeight(itemId, quantity);
    if (after > maxWeight) {
        throw new InventoryError(who === "Tu"
            ? `C'est trop lourd : tu porterais ${formatWeight(after)} sur ${formatWeight(maxWeight)} maximum.`
            : `C'est trop lourd pour ${who} : il porterait ${formatWeight(after)} sur ${formatWeight(maxWeight)} maximum.`);
    }

    const now = Date.now();
    if (stack) {
        db.prepare("UPDATE inventory_items SET quantity = quantity + ? WHERE id = ?").run(quantity, stack.id);
    } else if (item.stackable) {
        db.prepare("INSERT INTO inventory_items (discord_id, item_id, quantity, added_at, cell, label) VALUES (?, ?, ?, ?, ?, ?)")
            .run(String(discordId), itemId, quantity, now, cells.freeCell("inventory_items", discordId, cell, maxSlots), label);
    } else {
        const insert = db.prepare("INSERT INTO inventory_items (discord_id, item_id, quantity, added_at, cell, label) VALUES (?, ?, 1, ?, ?, ?)");
        for (let i = 0; i < quantity; i++) insert.run(String(discordId), itemId, now, cells.freeCell("inventory_items", discordId, cell, maxSlots), label);
    }
}

// Remis d'office, même si l'inventaire est plein (papiers et clés d'un véhicule). Sans transaction.
function grantRaw(discordId, itemId, quantity = 1) {
    requireItem(itemId);
    db.prepare("INSERT INTO inventory_items (discord_id, item_id, quantity, added_at, cell) VALUES (?, ?, ?, ?, ?)")
        .run(String(discordId), itemId, quantity, Date.now(), cells.freeCell("inventory_items", discordId));
}

// Retire une quantité d'une case précise
function removeFromSlot(slot, quantity) {
    checkQuantity(quantity);
    if (quantity > slot.quantity) {
        throw new InventoryError(`Tu n'as que ${formatCount(slot.quantity)} ${slot.item.name}.`);
    }
    phoneMoved(slot.item_id);
    if (quantity === slot.quantity) {
        db.prepare("DELETE FROM inventory_items WHERE id = ?").run(slot.id);
    } else {
        db.prepare("UPDATE inventory_items SET quantity = quantity - ? WHERE id = ?").run(quantity, slot.id);
    }
}

// Retire une quantité d'un objet, toutes cases confondues (staff, argent). Ceux qui ont un nom partent en dernier
function removeByItem(discordId, itemId, quantity, message) {
    checkQuantity(quantity);
    const have = countOf(discordId, itemId);
    if (have < quantity) throw new InventoryError(message || `Il n'y a que ${formatCount(have)} × ${getItem(itemId)?.name || itemId}.`);
    let left = quantity;
    const rows = db.prepare("SELECT * FROM inventory_items WHERE discord_id = ? AND item_id = ? ORDER BY label != '', id DESC")
        .all(String(discordId), itemId);
    for (const row of rows) {
        if (left <= 0) break;
        const take = Math.min(left, row.quantity);
        removeFromSlot({ ...row, item: getItem(itemId) }, take);
        left -= take;
    }
}

// ---------- Actions des joueurs ----------

// Range un objet dans une autre case (case occupée : les deux objets échangent leur place)
function move({ discordId, slotId, to }) {
    return transaction(() => {
        const slot = getSlot(discordId, slotId);
        if (!Number.isInteger(to) || to < 0 || to >= limitsOf(discordId).maxSlots) throw new InventoryError("Cette case n'existe pas.");
        cells.moveRow("inventory_items", slot, to);
        return { item: slot.item, cell: to };
    });
}

// Renomme un objet à soi (name vide : il reprend son vrai nom). Une pile est renommée en entier.
// from : « inv » (id = la case), « bag » (id = la case du sac) ou « worn » (id = l'emplacement : sac, gilet…)
function rename({ discordId, from = "inv", id, name }) {
    const label = labels.cleanLabel(name, (message) => new InventoryError(message));
    const who = String(discordId);
    return transaction(() => {
        const row = from === "worn"
            ? db.prepare("SELECT * FROM inventory_equipment WHERE discord_id = ? AND slot = ?").get(who, String(id))
            : db.prepare(`SELECT * FROM ${from === "bag" ? "bag_items" : "inventory_items"} WHERE discord_id = ? AND id = ?`).get(who, Number(id));
        const before = row && labels.itemOf(row);
        if (!before) throw new InventoryError("Cet objet n'est plus sur toi.");
        if (from === "worn") {
            db.prepare("UPDATE inventory_equipment SET label = ? WHERE discord_id = ? AND slot = ?").run(label, who, row.slot);
        } else {
            const table = from === "bag" ? "bag_items" : "inventory_items";
            // Une autre pile du même objet porte déjà ce nom : les deux n'en font plus qu'une
            const others = db.prepare(`SELECT * FROM ${table} WHERE discord_id = ? AND id != ?`).all(who, row.id);
            const same = labels.stackIn(others, row.item_id, label);
            if (same) db.prepare(`DELETE FROM ${table} WHERE id = ?`).run(same.id);
            db.prepare(`UPDATE ${table} SET label = ?, quantity = quantity + ? WHERE id = ?`).run(label, same?.quantity || 0, row.id);
        }
        log(who, "rename", row.item_id, row.quantity || 1);
        return { before, item: labels.itemOf({ ...row, label }) };
    });
}

// Passe un objet d'un joueur à un autre (sans transaction). who : « Tu » si c'est celui qui
// reçoit qui agit (fouille), sinon son nom ; actions : lignes d'historique [qui perd, qui reçoit]
function transferRaw({ fromId, toId, slotId, quantity, who, actions }) {
    const slot = getSlot(fromId, slotId);
    const qty = slot.item.stackable ? quantity : 1;
    removeFromSlot(slot, qty);
    addRaw(toId, slot.item_id, qty, who, null, slot.label);
    log(fromId, actions[0], slot.item_id, qty, toId);
    log(toId, actions[1], slot.item_id, qty, fromId);
    return { item: slot.item, quantity: qty };
}

function give({ fromId, toId, slotId, quantity }) {
    if (String(fromId) === String(toId)) throw new InventoryError("Tu ne peux pas te donner un objet à toi-même.");
    const receiver = getCharacter(toId);
    if (!receiver) throw new InventoryError("Ce joueur n'a pas encore de personnage (à créer sur le panel).");
    const giver = getCharacter(fromId);
    const out = transaction(() => {
        const slot = getSlot(fromId, slotId);
        if (slot.item.document) throw new InventoryError("Tes papiers ne se donnent pas : utilise « Utiliser » pour les montrer.");
        const moved = transferRaw({ fromId, toId, slotId, quantity, who: fullName(receiver), actions: ["give_out", "give_in"] });
        receipts.add({ toId, fromName: giver && fullName(giver), itemId: slot.item_id, item: moved.item, quantity: moved.quantity });
        return { ...moved, receiver };
    });
    bus.notify(toId); // son panel affiche « Un tel t'a donné … » tout de suite
    return out;
}

// Prendre un objet à un joueur fouillé (l'accord et la durée sont vérifiés dans src/actions/frisk.js)
function takeFrom({ fromId, toId, slotId, quantity }) {
    return transaction(() => {
        if (getSlot(fromId, slotId).item.document) throw new InventoryError("Ses papiers se regardent mais ne se prennent pas.");
        return transferRaw({ fromId, toId, slotId, quantity, who: "Tu", actions: ["frisk_out", "frisk_in"] });
    });
}

function drop({ discordId, slotId, quantity }) {
    return transaction(() => {
        const slot = getSlot(discordId, slotId);
        if (slot.item.document) throw new InventoryError("Tes papiers ne se jettent pas.");
        const qty = slot.item.stackable ? quantity : 1;
        removeFromSlot(slot, qty);
        const now = Date.now();
        const expiresAt = now + DROP_MINUTES * 60_000;
        db.prepare("INSERT INTO dropped_items (discord_id, item_id, quantity, dropped_at, expires_at, label) VALUES (?, ?, ?, ?, ?, ?)")
            .run(String(discordId), slot.item_id, qty, now, expiresAt, slot.label);
        log(discordId, "drop", slot.item_id, qty);
        return { item: slot.item, quantity: qty, expiresAt };
    });
}

// Efface les objets jetés dont le délai est passé
function cleanupDrops() {
    return Number(db.prepare("DELETE FROM dropped_items WHERE expires_at <= ?").run(Date.now()).changes);
}

function getDrops(discordId) {
    cleanupDrops();
    return db.prepare("SELECT * FROM dropped_items WHERE discord_id = ? ORDER BY dropped_at DESC")
        .all(String(discordId))
        .map((row) => ({ ...row, item: labels.itemOf(row) }))
        .filter((row) => row.item);
}

function recover({ discordId, dropId }) {
    return transaction(() => {
        cleanupDrops();
        const row = db.prepare("SELECT * FROM dropped_items WHERE id = ? AND discord_id = ?").get(Number(dropId), String(discordId));
        if (!row) throw new InventoryError("Trop tard : cet objet a disparu.");
        addRaw(discordId, row.item_id, row.quantity, "Tu", null, row.label);
        db.prepare("DELETE FROM dropped_items WHERE id = ?").run(row.id);
        log(discordId, "recover", row.item_id, row.quantity);
        return { item: labels.itemOf(row), quantity: row.quantity };
    });
}

// Utiliser : nourriture/boisson => 1 unité en moins. Les papiers se montrent (voir showDocument).
function consume({ discordId, slotId }) {
    return transaction(() => {
        const slot = getSlot(discordId, slotId);
        if (slot.item.use?.kind !== "consume") throw new InventoryError("Cet objet ne s'utilise pas comme ça.");
        removeFromSlot(slot, 1);
        log(discordId, "use", slot.item_id, 1);
        return { item: slot.item, left: slot.quantity - 1 };
    });
}

// Ouvrir une caisse : elle disparaît, son contenu arrive dans l'inventaire
function openPack({ discordId, slotId }) {
    return transaction(() => {
        const slot = getSlot(discordId, slotId);
        if (slot.item.use?.kind !== "pack") throw new InventoryError("Cet objet ne s'ouvre pas.");
        removeFromSlot(slot, 1);
        log(discordId, "open_pack", slot.item_id, 1);
        for (const [id, quantity] of slot.item.use.content) {
            addRaw(discordId, id, quantity);
            log(discordId, "pack_content", id, quantity);
        }
        return { item: slot.item, content: slot.item.use.content.map(([id, quantity]) => ({ item: getItem(id), quantity })) };
    });
}

// ---------- Argent liquide ----------

// account : "buckme" (par défaut), "pro" ou "imperial" (distributeur : ATM du panel)
function withdrawCash({ discordId, dollars, account = "buckme" }) {
    checkQuantity(dollars);
    return transaction(() => {
        const target = bank.cashMovement({ discordId, amountCents: dollars * 100, withdraw: true, account });
        addRaw(discordId, "argent", dollars);
        log(discordId, "cash_withdraw", "argent", dollars);
        return { cash: countOf(discordId, "argent"), player: bank.getPlayer(discordId), target };
    });
}

function depositCash({ discordId, dollars, account = "buckme" }) {
    checkQuantity(dollars);
    return transaction(() => {
        const have = countOf(discordId, "argent");
        removeByItem(discordId, "argent", dollars, `Tu n'as que ${bank.formatMoney(have * 100)} en liquide sur toi.`);
        const target = bank.cashMovement({ discordId, amountCents: dollars * 100, withdraw: false, account });
        log(discordId, "cash_deposit", "argent", dollars);
        return { cash: countOf(discordId, "argent"), player: bank.getPlayer(discordId), target };
    });
}

// Retrait avec une carte IMPERIAL NOIR (compte Imperial rattaché) ou
// IMPERIAL SOVEREIGN (compte de l'entreprise) => liquide
// family : 'noir' (défaut) | 'sovereign' | 'buckme' (ORIGIN, ÉCLIPSE, ATELIER)
function withdrawCashImperialCard({ discordId, cardId, dollars, sovereign = false, family = sovereign ? "sovereign" : "noir" }) {
    checkQuantity(dollars);
    const cards = require({ sovereign: "../economy/imperialSovereign", buckme: "../economy/bankCards" }[family] || "../economy/imperialCards");
    return transaction(() => {
        const { card, owner } = cards.withdrawInside({ cardId, holderId: discordId, amountCents: dollars * 100 });
        addRaw(discordId, "argent", dollars);
        log(discordId, "cash_withdraw", "argent", dollars);
        return { cash: countOf(discordId, "argent"), card, owner };
    });
}

// ---------- Staff ----------

function staffAdd({ discordId, itemId, quantity, staffId }) {
    const item = requireItem(itemId);
    if (item.document) throw new InventoryError("Les papiers sont créés uniquement à la création du personnage (panel).");
    // Téléphone : un nouvel appareil, avec toutes les données du joueur (l'ancien est bloqué)
    if (item.id.startsWith("afterphone")) {
        const handsets = require("../phone/handsets");
        if (item.id !== handsets.ITEM) throw new InventoryError("Ce téléphone existe déjà.");
        if (quantity !== 1) throw new InventoryError("Un joueur n'a qu'un seul téléphone.");
        if (!bank.getPlayer(discordId)) throw new InventoryError("Ce joueur doit d'abord créer son personnage.");
        if (handsets.statusOf(discordId) === "held") throw new InventoryError("Ce joueur a déjà son téléphone sur lui.");
        return transaction(() => {
            handsets.issueRaw(discordId);
            log(discordId, "staff_add", itemId, 1, null, staffId);
            return { item, quantity };
        });
    }
    // AfterPad : une nouvelle tablette reliée au téléphone du joueur (l'ancienne est bloquée)
    if (item.id.startsWith("afterpad")) {
        const tablets = require("../phone/tablets");
        if (item.id !== tablets.ITEM) throw new InventoryError("Cet AfterPad existe déjà.");
        if (quantity !== 1) throw new InventoryError("Un joueur n'a qu'un seul AfterPad.");
        if (!bank.getPlayer(discordId)) throw new InventoryError("Ce joueur doit d'abord créer son personnage.");
        if (tablets.stateOf(discordId)?.held) throw new InventoryError("Ce joueur a déjà son AfterPad sur lui.");
        return transaction(() => {
            tablets.issueRaw(discordId, null, "ce joueur");
            log(discordId, "staff_add", itemId, 1, null, staffId);
            return { item, quantity };
        });
    }
    return transaction(() => {
        addRaw(discordId, itemId, quantity, "ce joueur");
        log(discordId, "staff_add", itemId, quantity, null, staffId);
        return { item, quantity };
    });
}

function staffRemove({ discordId, itemId, quantity, staffId }) {
    const item = requireItem(itemId);
    return transaction(() => {
        removeByItem(discordId, itemId, quantity);
        log(discordId, "staff_remove", itemId, quantity, null, staffId);
        return { item, quantity };
    });
}

// Vide tout l'inventaire (sauf les papiers et son propre téléphone), ce qui est porté sur la silhouette et les objets jetés
function staffClear({ discordId, staffId }) {
    return transaction(() => {
        const ownPhone = (itemId) => Boolean(require("../phone/handsets").describeFor(discordId, itemId)?.own);
        const slots = getSlots(discordId).filter((s) => !s.item.document && !ownPhone(s.item_id));
        for (const s of slots) db.prepare("DELETE FROM inventory_items WHERE id = ?").run(s.id);
        const worn = getWorn(discordId).map((w) => ({ item_id: w.item_id, quantity: 1, item: w.item }));
        const bag = db.prepare("SELECT * FROM bag_items WHERE discord_id = ?").all(String(discordId))
            .map((r) => ({ ...r, item: labels.itemOf(r) })).filter((r) => r.item);
        // Son téléphone était dans le sac : il revient dans l'inventaire
        for (const r of bag.filter((b) => ownPhone(b.item_id))) {
            db.prepare("INSERT INTO inventory_items (discord_id, item_id, quantity, added_at, cell, label) VALUES (?, ?, 1, ?, ?, ?)")
                .run(String(discordId), r.item_id, Date.now(), cells.freeCell("inventory_items", discordId), r.label);
        }
        worn.push(...bag.filter((b) => !ownPhone(b.item_id)));
        db.prepare("DELETE FROM inventory_equipment WHERE discord_id = ?").run(String(discordId));
        db.prepare("DELETE FROM bag_items WHERE discord_id = ?").run(String(discordId));
        db.prepare("DELETE FROM dropped_items WHERE discord_id = ?").run(String(discordId));
        const removed = [...slots, ...worn];
        for (const r of removed) phoneMoved(r.item_id);
        log(discordId, "staff_clear", "", removed.length, null, staffId);
        return { removed };
    });
}

// ---------- Personnage (/personnage) ----------

const fullName = (c) => `${c.first_name} ${c.last_name}`.trim();

function getCharacter(discordId) {
    return db.prepare("SELECT * FROM characters WHERE discord_id = ?").get(String(discordId)) || null;
}

// Crée le personnage, la carte d'identité et le permis. Une seule fois (sauf reset staff).
function createCharacter({ discordId, firstName, lastName, nationality, sex, birthplace, age, photo }) {
    return transaction(() => {
        if (getCharacter(discordId)) {
            throw new InventoryError("Tu as déjà créé ton personnage. Seul le staff peut le réinitialiser.");
        }
        db.prepare(`
            INSERT INTO characters (discord_id, first_name, last_name, nationality, sex, birthplace, age, photo, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
            String(discordId), firstName, lastName, nationality, sex, birthplace, age, photo || null, Date.now()
        );
        // Les papiers ne comptent pas dans la limite : on les ajoute même si l'inventaire est plein
        const now = Date.now();
        for (const doc of ["carte_identite", "permis"]) {
            if (!countOf(discordId, doc)) {
                db.prepare("INSERT INTO inventory_items (discord_id, item_id, quantity, added_at, cell) VALUES (?, ?, 1, ?, ?)")
                    .run(String(discordId), doc, now, cells.freeCell("inventory_items", discordId));
            }
        }
        // Le téléphone garde le même nom que le personnage
        if (bank.getPlayer(discordId)) bank.renamePlayer(discordId, firstName, lastName);
        log(discordId, "character", "", 0);
        return getCharacter(discordId);
    });
}

// Reset staff : le joueur pourra refaire /personnage. Ses papiers disparaissent.
// Sans transaction : à appeler dans une transaction (voir company.resetCharacter,
// qui retire aussi le joueur de son entreprise).
function resetCharacterRaw({ discordId, staffId }) {
    const character = getCharacter(discordId);
    if (!character) throw new InventoryError("Ce joueur n'a pas de personnage : il n'y a rien à réinitialiser.");
    db.prepare("DELETE FROM characters WHERE discord_id = ?").run(String(discordId));
    receipts.clear(discordId);
    // Tous les papiers partent avec le personnage (identité, permis, licences médicales)
    const docs = ITEMS.filter((i) => i.document).map((i) => i.id);
    db.prepare(`DELETE FROM inventory_items WHERE discord_id = ? AND item_id IN (${docs.map(() => "?").join(", ")})`).run(String(discordId), ...docs);
    // Son Memoji et sa photo de profil aussi
    require("../phone/pictures").removePictures(discordId);
    log(discordId, "character_reset", "", 0, null, staffId);
    return character;
}

function resetCharacter({ discordId, staffId }) {
    return transaction(() => resetCharacterRaw({ discordId, staffId }));
}

module.exports = {
    InventoryError,
    MAX_SLOTS,
    MAX_WEIGHT,
    DROP_MINUTES,
    formatCount,
    formatWeight,
    rowWeight,
    fullName,
    getSlots,
    getSlot,
    summary,
    totalWeight,
    getWorn,
    limitsOf,
    countOf,
    addRaw,
    grantRaw,
    removeFromSlot,
    removeByItem,
    phoneMoved,
    logHistory: log,
    move,
    rename,
    give,
    takeFrom,
    drop,
    getDrops,
    cleanupDrops,
    recover,
    consume,
    openPack,
    withdrawCash,
    depositCash,
    withdrawCashImperialCard,
    staffAdd,
    staffRemove,
    staffClear,
    getCharacter,
    createCharacter,
    resetCharacter,
    resetCharacterRaw
};
