// =========================================
// SESSIONS ANNONCÉES — base de données
// -----------------------------------------
// Rien à voir avec src/session/ (présence en ville) : ici, ce sont les
// sessions annoncées avec /session et les votes des joueurs.
// =========================================

const { db } = require("../database/db");

db.exec(`
    CREATE TABLE IF NOT EXISTS planned_sessions (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        channel_id  TEXT NOT NULL,
        message_id  TEXT,
        title       TEXT NOT NULL,
        note        TEXT NOT NULL DEFAULT '',
        starts_at   INTEGER NOT NULL,
        status      TEXT NOT NULL DEFAULT 'open',   -- open, started, cancelled
        created_by  TEXT NOT NULL,
        created_at  INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS planned_session_votes (
        session_id  INTEGER NOT NULL REFERENCES planned_sessions(id) ON DELETE CASCADE,
        user_id     TEXT NOT NULL,
        choice      TEXT NOT NULL,                  -- present, absent
        voted_at    INTEGER NOT NULL,
        PRIMARY KEY (session_id, user_id)
    );
`);

const find = (id) => db.prepare("SELECT * FROM planned_sessions WHERE id = ?").get(Number(id)) || null;

function create({ channelId, title, note, startsAt, createdBy }) {
    const { lastInsertRowid } = db.prepare(`INSERT INTO planned_sessions
        (channel_id, title, note, starts_at, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?)`)
        .run(String(channelId), title, note, startsAt, String(createdBy), Date.now());
    return find(lastInsertRowid);
}

const setMessage = (id, messageId) => db.prepare("UPDATE planned_sessions SET message_id = ? WHERE id = ?").run(String(messageId), id);
const remove = (id) => db.prepare("DELETE FROM planned_sessions WHERE id = ?").run(id);

// Vrai si la session était encore ouverte
const close = (id, status) => db.prepare("UPDATE planned_sessions SET status = ? WHERE id = ? AND status = 'open'").run(status, id).changes > 0;

const due = (now = Date.now()) => db.prepare("SELECT * FROM planned_sessions WHERE status = 'open' AND message_id IS NOT NULL AND starts_at <= ?").all(now);

// Vrai si le vote a changé quelque chose
function vote(id, userId, choice) {
    return db.prepare(`INSERT INTO planned_session_votes (session_id, user_id, choice, voted_at) VALUES (?, ?, ?, ?)
        ON CONFLICT (session_id, user_id) DO UPDATE SET choice = excluded.choice, voted_at = excluded.voted_at
        WHERE choice <> excluded.choice`).run(id, String(userId), choice, Date.now()).changes > 0;
}

// Dans l'ordre des votes
function votes(id) {
    const rows = db.prepare("SELECT user_id, choice FROM planned_session_votes WHERE session_id = ? ORDER BY voted_at, rowid").all(id);
    const of = (choice) => rows.filter((r) => r.choice === choice).map((r) => r.user_id);
    return { present: of("present"), absent: of("absent") };
}

module.exports = { find, create, setMessage, remove, close, due, vote, votes };
