// =========================================
// STAFF DU PANEL : historique des actions
// -----------------------------------------
// Chaque action staff faite depuis le panel est notée ici
// (en plus du salon de logs Discord). Le ban est un vrai ban Discord
// (voir src/api/panelModeration.js).
// =========================================

const { db } = require("../database/db");

db.exec(`
    CREATE TABLE IF NOT EXISTS staff_actions (
        id           INTEGER PRIMARY KEY AUTOINCREMENT,
        at           INTEGER NOT NULL,
        staff_id     TEXT NOT NULL,
        staff_name   TEXT NOT NULL DEFAULT '',
        action       TEXT NOT NULL,
        target_id    TEXT,
        target_name  TEXT NOT NULL DEFAULT '',
        details      TEXT NOT NULL DEFAULT ''
    );
    CREATE INDEX IF NOT EXISTS idx_staff_actions_at ON staff_actions(at DESC);
    CREATE INDEX IF NOT EXISTS idx_staff_actions_target ON staff_actions(target_id, at DESC);
`);

// Erreur « normale » : le message est montré au staff
class StaffError extends Error {}

// ---------- Historique ----------

function record({ staffId, staffName, action, targetId = null, targetName = "", details = "" }) {
    db.prepare(`
        INSERT INTO staff_actions (at, staff_id, staff_name, action, target_id, target_name, details)
        VALUES (?, ?, ?, ?, ?, ?, ?)`).run(
        Date.now(), String(staffId), String(staffName || ""), action,
        targetId ? String(targetId) : null, String(targetName || ""), String(details || "").slice(0, 500)
    );
}

function history({ targetId = null, limit = 50 } = {}) {
    const n = Math.min(Math.max(Number(limit) || 50, 1), 200);
    return targetId
        ? db.prepare("SELECT * FROM staff_actions WHERE target_id = ? ORDER BY at DESC, id DESC LIMIT ?").all(String(targetId), n)
        : db.prepare("SELECT * FROM staff_actions ORDER BY at DESC, id DESC LIMIT ?").all(n);
}

module.exports = { StaffError, record, history };
