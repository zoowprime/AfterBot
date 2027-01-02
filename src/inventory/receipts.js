// =========================================
// OBJETS REÇUS — « Un tel t'a donné … » sur le panel
// -----------------------------------------
// Chaque don entre joueurs laisse un reçu ici. Le panel de celui qui reçoit
// l'affiche en grand tout de suite (GET /api/panel/rp/live) et il y reste
// jusqu'à ce que le joueur appuie sur la croix. Gardé en base : un
// rechargement du panel ou un redémarrage du bot ne le fait pas disparaître.
// Le nom du donneur et celui de l'objet sont ceux du moment du don.
// =========================================

const { db } = require("../database/db");

const KEEP_MS = 7 * 24 * 3600_000; // jamais ouvert depuis une semaine : effacé
const MAX_SHOWN = 30;

db.exec(`
    CREATE TABLE IF NOT EXISTS item_receipts (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        discord_id  TEXT NOT NULL,      -- celui qui a reçu
        from_name   TEXT NOT NULL,
        item_id     TEXT NOT NULL,
        item_name   TEXT NOT NULL,
        cash        INTEGER NOT NULL DEFAULT 0,
        quantity    INTEGER NOT NULL,
        at          INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_receipts_owner ON item_receipts(discord_id, id);
`);

// Sans transaction : à appeler dans celle du don
function add({ toId, fromName, itemId, item, quantity, now = Date.now() }) {
    db.prepare("DELETE FROM item_receipts WHERE at < ?").run(now - KEEP_MS);
    db.prepare("INSERT INTO item_receipts (discord_id, from_name, item_id, item_name, cash, quantity, at) VALUES (?, ?, ?, ?, ?, ?, ?)")
        .run(String(toId), fromName || "Quelqu'un", itemId, item.name, item.cash ? 1 : 0, quantity, now);
}

// Pas encore fermés, du plus ancien au plus récent
function pending(discordId, now = Date.now()) {
    return db.prepare("SELECT * FROM item_receipts WHERE discord_id = ? AND at >= ? ORDER BY id LIMIT ?")
        .all(String(discordId), now - KEEP_MS, MAX_SHOWN)
        .map((r) => ({ id: r.id, from: r.from_name, itemId: r.item_id, name: r.item_name, cash: Boolean(r.cash), quantity: r.quantity, at: r.at }));
}

// La croix : seulement ses propres reçus
function close(discordId, id) {
    return Number(db.prepare("DELETE FROM item_receipts WHERE id = ? AND discord_id = ?").run(Number(id) || 0, String(discordId)).changes) > 0;
}

const clear = (discordId) => db.prepare("DELETE FROM item_receipts WHERE discord_id = ?").run(String(discordId));

module.exports = { KEEP_MS, add, pending, close, clear };
