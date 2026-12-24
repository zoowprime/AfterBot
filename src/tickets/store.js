// =========================================
// TICKETS — état en base
// -----------------------------------------
// L'état (pris en charge, en attente, fermé) est gardé ici et pas dans le sujet
// du salon : Discord limite les changements de sujet à 2 toutes les 10 minutes,
// ce qui bloquait les boutons. Le sujet garde le propriétaire et le motif : il
// sert à retrouver un ticket ouvert avant cette version, ou une base remise à zéro.
// =========================================

const { db } = require("../database/db");

db.exec(`
    CREATE TABLE IF NOT EXISTS tickets (
        channel_id  TEXT PRIMARY KEY,
        user_id     TEXT NOT NULL,
        type        TEXT NOT NULL,
        status      TEXT NOT NULL DEFAULT 'open',   -- open, wait, closed
        claimed_by  TEXT,
        opened_at   INTEGER NOT NULL,
        closed_by   TEXT,
        reason      TEXT
    );
`);

const topicOf = (userId, type) => `TicketUser:${userId} | Motif:${type}`;

function create({ channelId, userId, type }) {
    db.prepare("INSERT OR REPLACE INTO tickets (channel_id, user_id, type, opened_at) VALUES (?, ?, ?, ?)")
        .run(String(channelId), String(userId), type, Date.now());
}

// Ticket d'un salon, ou null si ce salon n'est pas un ticket
function find(channel, closedCategoryId) {
    const read = () => db.prepare("SELECT * FROM tickets WHERE channel_id = ?").get(String(channel.id));
    const row = read();
    if (row) return row;
    const topic = channel.topic || "";
    const userId = /TicketUser:(\d+)/.exec(topic)?.[1];
    if (!userId) return null;
    create({ channelId: channel.id, userId, type: /Motif:(\w+)/.exec(topic)?.[1] || "autre" });
    const closed = closedCategoryId && channel.parentId === closedCategoryId;
    const status = closed ? "closed" : topic.includes("Statut:Attente") ? "wait" : "open";
    if (status !== "open") update(channel.id, { status });
    return read();
}

function update(channelId, changes) {
    const keys = Object.keys(changes);
    db.prepare(`UPDATE tickets SET ${keys.map((k) => `${k} = ?`).join(", ")} WHERE channel_id = ?`)
        .run(...keys.map((k) => changes[k]), String(channelId));
}

const remove = (channelId) => db.prepare("DELETE FROM tickets WHERE channel_id = ?").run(String(channelId));

module.exports = { topicOf, create, find, update, remove };
