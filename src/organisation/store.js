// Organisation du Discord : ce que le bot a créé, la sauvegarde et les rôles donnés

const { db } = require("../database/db");

db.exec(`
    -- key : clé du plan (accueil, illegalInfos…), « role:… », « message:… » ou « active »
    CREATE TABLE IF NOT EXISTS discord_items (
        key    TEXT PRIMARY KEY,
        value  TEXT NOT NULL
    );
    -- Une seule sauvegarde : le serveur tel qu'il était avant le premier rangement
    CREATE TABLE IF NOT EXISTS discord_backup (
        id     INTEGER PRIMARY KEY CHECK (id = 1),
        data   TEXT NOT NULL,
        at     INTEGER NOT NULL
    );
    -- Rôles de pôle donnés par le bot : il ne retire jamais un rôle donné à la main
    CREATE TABLE IF NOT EXISTS discord_role_grants (
        discord_id  TEXT NOT NULL,
        role_key    TEXT NOT NULL,
        PRIMARY KEY (discord_id, role_key)
    );
    CREATE TABLE IF NOT EXISTS discord_copatrons (
        company_id  INTEGER PRIMARY KEY,
        discord_id  TEXT NOT NULL
    );
`);

const get = (key) => db.prepare("SELECT value FROM discord_items WHERE key = ?").get(key)?.value || null;
const set = (key, value) => db.prepare("INSERT INTO discord_items (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value").run(key, String(value));
const unset = (key) => db.prepare("DELETE FROM discord_items WHERE key = ?").run(key);

const backup = () => {
    const row = db.prepare("SELECT * FROM discord_backup WHERE id = 1").get();
    return row ? { at: row.at, ...JSON.parse(row.data) } : null;
};
const saveBackup = (data, now = Date.now()) => db.prepare("INSERT INTO discord_backup (id, data, at) VALUES (1, ?, ?)").run(JSON.stringify(data), now);
const clearBackup = () => db.prepare("DELETE FROM discord_backup").run();

const grants = () => db.prepare("SELECT discord_id AS id, role_key AS role FROM discord_role_grants").all();
const addGrant = (id, role) => db.prepare("INSERT OR IGNORE INTO discord_role_grants (discord_id, role_key) VALUES (?, ?)").run(id, role);
const removeGrant = (id, role) => db.prepare("DELETE FROM discord_role_grants WHERE discord_id = ? AND role_key = ?").run(id, role);

const isActive = () => get("active") === "1";

module.exports = { get, set, unset, backup, saveBackup, clearBackup, grants, addGrant, removeGrant, isActive };
