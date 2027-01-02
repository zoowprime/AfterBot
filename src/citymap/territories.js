// =========================================
// CARTE DE LEONIDA — les territoires en couleur
// -----------------------------------------
// Une zone = un nom, une couleur, un contour (liste de points) et, s'il y en a un, son groupe illégal.
// - Le staff (permission « map ») les dessine sur la carte du panel.
// - Seuls le staff et les membres d'un groupe illégal (factions.js) les voient.
//   Pour tous les autres, le serveur n'envoie rien du tout : citymap.view() n'ajoute même pas la liste.
// Coordonnées : comme les icônes, de 0 à 1024, x vers la droite, y vers le bas.
// =========================================

const { db, transaction } = require("../database/db");
const { CompanyError } = require("../company/company");
const factions = require("../illegal/factions");

const SIZE = 1024;
const NAME_MAX = 40;
const MIN_POINTS = 3;
const MAX_POINTS = 400;
const MAX_TERRITORIES = 200;

db.exec(`
    CREATE TABLE IF NOT EXISTS map_territories (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        name        TEXT NOT NULL,
        color       TEXT NOT NULL,                 -- #rrggbb
        faction_id  INTEGER,                       -- NULL : pas de groupe
        ring        TEXT NOT NULL,                 -- JSON : [[x, y], ...], sans répéter le premier point
        created_at  INTEGER NOT NULL,
        created_by  TEXT NOT NULL DEFAULT ''
    );
`);

const canSee = (who) => Boolean(who.staff || factions.membershipOf(who.discordId));

/* ---------- Lecture ---------- */

function out(row) {
    // Groupe dissous : la zone reste, sans groupe
    const faction = row.faction_id ? factions.getFaction(row.faction_id) : null;
    return { id: row.id, name: row.name, color: row.color, factionId: faction?.id ?? null, group: faction?.name || "", ring: JSON.parse(row.ring) };
}

// Ce qui s'ajoute à la réponse de la carte : rien pour un joueur sans groupe
function viewFor(who) {
    if (!canSee(who)) return {};
    const territories = db.prepare("SELECT * FROM map_territories ORDER BY name COLLATE NOCASE, id").all().map(out);
    return who.staff ? { territories, groups: factions.listFactions().map(({ id, name }) => ({ id, name })) } : { territories };
}

/* ---------- Écriture (staff) ---------- */

function requireStaff(who) {
    if (!who.staff) throw new CompanyError("Seul le staff peut dessiner les territoires.");
}

function requireRow(id) {
    const row = db.prepare("SELECT * FROM map_territories WHERE id = ?").get(Number(id));
    if (!row) throw new CompanyError("Ce territoire n'est plus sur la carte.");
    return row;
}

function cleanName(value) {
    const name = String(value ?? "").replace(/\s+/g, " ").trim().slice(0, NAME_MAX);
    if (name.length < 2) throw new CompanyError("Donne un nom à ce territoire (2 caractères minimum).");
    return name;
}

function cleanColor(value) {
    const color = String(value || "").toLowerCase();
    if (!/^#[0-9a-f]{6}$/.test(color)) throw new CompanyError("Choisis une couleur.");
    return color;
}

function cleanFaction(value) {
    if (value === null || value === "") return null;
    const faction = factions.getFaction(value);
    if (!faction) throw new CompanyError("Ce groupe n'existe plus.");
    return faction.id;
}

function cleanRing(value) {
    if (!Array.isArray(value) || value.length < MIN_POINTS) throw new CompanyError("Pose au moins 3 points pour faire une zone.");
    if (value.length > MAX_POINTS) throw new CompanyError(`${MAX_POINTS} points maximum par zone.`);
    const ring = value.map((point) => {
        const good = Array.isArray(point) && point.length === 2 && point.every((n) => typeof n === "number" && n >= 0 && n <= SIZE);
        if (!good) throw new CompanyError("Un point est en dehors de la carte.");
        return point.map((n) => Math.round(n * 100) / 100);
    });
    return JSON.stringify(ring);
}

function create(who, { name, color, factionId = null, ring } = {}) {
    requireStaff(who);
    return transaction(() => {
        if (db.prepare("SELECT COUNT(*) AS n FROM map_territories").get().n >= MAX_TERRITORIES) throw new CompanyError(`${MAX_TERRITORIES} territoires maximum sur la carte.`);
        const info = db.prepare("INSERT INTO map_territories (name, color, faction_id, ring, created_at, created_by) VALUES (?, ?, ?, ?, ?, ?)")
            .run(cleanName(name), cleanColor(color), cleanFaction(factionId), cleanRing(ring), Date.now(), String(who.discordId));
        return requireRow(info.lastInsertRowid);
    });
}

// Seuls les champs envoyés changent
function edit(who, id, { name, color, factionId, ring } = {}) {
    requireStaff(who);
    return transaction(() => {
        const row = requireRow(id);
        db.prepare("UPDATE map_territories SET name = ?, color = ?, faction_id = ?, ring = ? WHERE id = ?").run(
            name === undefined ? row.name : cleanName(name),
            color === undefined ? row.color : cleanColor(color),
            factionId === undefined ? row.faction_id : cleanFaction(factionId),
            ring === undefined ? row.ring : cleanRing(ring),
            row.id
        );
        return requireRow(row.id);
    });
}

function remove(who, id) {
    requireStaff(who);
    const row = requireRow(id);
    db.prepare("DELETE FROM map_territories WHERE id = ?").run(row.id);
    return row;
}

module.exports = { viewFor, create, edit, remove };
