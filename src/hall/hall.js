// =========================================
// HALL OF FAME DU WIKI
// -----------------------------------------
// Les personnages qui ont marqué le RP et dont l'histoire est terminée.
// Tout le monde peut lire, même sans connexion. Le staff (permission « hall »,
// modérateur et plus) ajoute, modifie, range et retire les fiches depuis le panel.
// - hall_people : une fiche, avec son ordre et le cadrage de la photo (0 à 100).
// - hall_photos : la photo, déjà réduite par le navigateur.
// =========================================

const { db, transaction } = require("../database/db");

const NAME_MAX = 60;
const ROLE_MAX = 80;
const TEXT_MAX = 5000;
const PHOTO_MAX = 3 * 1024 * 1024;
const ENDS = ["Mort RP", "Arrêt du personnage"];

// Erreur « normale » : le message est montré au staff
class HallError extends Error {}

db.exec(`
    CREATE TABLE IF NOT EXISTS hall_people (
        id           INTEGER PRIMARY KEY AUTOINCREMENT,
        name         TEXT NOT NULL,
        role         TEXT NOT NULL DEFAULT '',
        ending       TEXT NOT NULL,
        text         TEXT NOT NULL,
        focus_x      REAL NOT NULL DEFAULT 50,
        focus_y      REAL NOT NULL DEFAULT 20,
        position     INTEGER NOT NULL,
        created_at   INTEGER NOT NULL,
        created_by   TEXT NOT NULL DEFAULT ''
    );
    CREATE TABLE IF NOT EXISTS hall_photos (
        person_id    INTEGER PRIMARY KEY,
        mime         TEXT NOT NULL,
        data         BLOB NOT NULL,
        version      INTEGER NOT NULL
    );
`);

/* ---------- Lecture ---------- */

function list() {
    return db.prepare(`
        SELECT p.*, f.version FROM hall_people p LEFT JOIN hall_photos f ON f.person_id = p.id ORDER BY p.position, p.id`)
        .all().map((p) => ({
            id: p.id, name: p.name, role: p.role, end: p.ending, text: p.text, focus: [p.focus_x, p.focus_y],
            photo: p.version ? `/api/hall/${p.id}/photo?v=${p.version}` : null
        }));
}

const getPhoto = (id) => db.prepare("SELECT mime, data FROM hall_photos WHERE person_id = ?").get(Number(id)) || null;

function get(id) {
    const row = db.prepare("SELECT * FROM hall_people WHERE id = ?").get(Number(id));
    if (!row) throw new HallError("Cette fiche n'existe plus.");
    return row;
}

/* ---------- Écriture ---------- */

const line = (value, max) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, max);

function clean({ name, role, end, text, focus } = {}) {
    const out = {
        name: line(name, NAME_MAX), role: line(role, ROLE_MAX), end: String(end || ""),
        text: String(text ?? "").replace(/\r/g, "").trim().slice(0, TEXT_MAX)
    };
    if (out.name.length < 2) throw new HallError("Écris le nom du personnage.");
    if (!ENDS.includes(out.end)) throw new HallError("Choisis comment son histoire s'est terminée.");
    if (out.text.length < 10) throw new HallError("Écris sa description (10 caractères minimum).");
    const side = (n, or) => (Number.isFinite(n) ? Math.round(Math.min(100, Math.max(0, n)) * 10) / 10 : or);
    out.x = side(focus?.[0], 50);
    out.y = side(focus?.[1], 20);
    return out;
}

function create(by, fields) {
    const f = clean(fields);
    return transaction(() => {
        const { next } = db.prepare("SELECT COALESCE(MAX(position), 0) + 1 AS next FROM hall_people").get();
        const info = db.prepare(`
            INSERT INTO hall_people (name, role, ending, text, focus_x, focus_y, position, created_at, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
            .run(f.name, f.role, f.end, f.text, f.x, f.y, next, Date.now(), String(by));
        return get(info.lastInsertRowid);
    });
}

function edit(id, fields) {
    const row = get(id);
    const f = clean(fields);
    db.prepare("UPDATE hall_people SET name = ?, role = ?, ending = ?, text = ?, focus_x = ?, focus_y = ? WHERE id = ?")
        .run(f.name, f.role, f.end, f.text, f.x, f.y, row.id);
    return get(row.id);
}

// Échange sa place avec la fiche d'avant (up) ou d'après
function move(id, up) {
    return transaction(() => {
        const row = get(id);
        const ids = db.prepare("SELECT id FROM hall_people ORDER BY position, id").all().map((p) => p.id);
        const from = ids.indexOf(row.id);
        const to = from + (up ? -1 : 1);
        if (to < 0 || to >= ids.length) return row;
        [ids[from], ids[to]] = [ids[to], ids[from]];
        const put = db.prepare("UPDATE hall_people SET position = ? WHERE id = ?");
        ids.forEach((personId, i) => put.run(i + 1, personId));
        return row;
    });
}

function remove(id) {
    return transaction(() => {
        const row = get(id);
        db.prepare("DELETE FROM hall_photos WHERE person_id = ?").run(row.id);
        db.prepare("DELETE FROM hall_people WHERE id = ?").run(row.id);
        return row;
    });
}

// Le type vient du contenu du fichier, jamais de ce qu'annonce le navigateur
function mimeOf(data) {
    if (!Buffer.isBuffer(data) || data.length <= 12) return null;
    if (data.readUIntBE(0, 3) === 0xffd8ff) return "image/jpeg";
    if (data.readUInt32BE(0) === 0x89504e47) return "image/png";
    if (data.toString("latin1", 0, 4) === "RIFF" && data.toString("latin1", 8, 12) === "WEBP") return "image/webp";
    return null;
}

// data : Buffer, ou null pour retirer la photo
function setPhoto(id, data) {
    const row = get(id);
    if (data === null) {
        db.prepare("DELETE FROM hall_photos WHERE person_id = ?").run(row.id);
        return row;
    }
    const mime = mimeOf(data);
    if (!mime) throw new HallError("Choisis une image (PNG, JPG ou WebP).");
    const old = db.prepare("SELECT version FROM hall_photos WHERE person_id = ?").get(row.id);
    // Toujours plus grand que l'ancien : l'adresse change à chaque nouvelle photo
    const version = Math.max(Date.now(), (old?.version || 0) + 1);
    db.prepare("INSERT INTO hall_photos (person_id, mime, data, version) VALUES (?, ?, ?, ?) ON CONFLICT(person_id) DO UPDATE SET mime = excluded.mime, data = excluded.data, version = excluded.version")
        .run(row.id, mime, data, version);
    return row;
}

module.exports = { HallError, ENDS, PHOTO_MAX, LIMITS: { name: NAME_MAX, role: ROLE_MAX, text: TEXT_MAX }, list, getPhoto, create, edit, move, remove, setPhoto };
