// =========================================
// CARTE DE LEONIDA — les icônes posées par le staff et les patrons
// -----------------------------------------
// Le fond de carte, les noms des quartiers et les lieux du jeu (banques, boutiques…) sont des
// fichiers d'AfterPhone (public/map/). Ici, seulement ce qui change :
// - map_points : une icône. Elle est reliée à une entreprise (link « company:<id> »),
//   ou c'est un lieu libre du staff (link NULL) avec son propre nom et son propre statut.
//   Entreprise : le nom et ouvert / fermé viennent toujours de l'entreprise (une icône au plus).
// - map_photos : la photo du bâtiment, envoyée à la main.
// - map_hidden : lieux du jeu retirés de la carte par le staff.
// Droits : le staff gère tout (permission « map ») ; un patron gère l'icône de SON entreprise.
// Coordonnées : de 0 à 1024, x vers la droite, y vers le bas.
// =========================================

const { db, transaction } = require("../database/db");
const company = require("../company/company");
const territories = require("./territories");

const { CompanyError } = company;
const SIZE = 1024;
const NAME_MAX = 60;
const DESCRIPTION_MAX = 600;
const PHOTO_MAX = 3 * 1024 * 1024;

// Même liste que src/panel/map/categories.js côté AfterPhone
const CATEGORIES = [
    "company", "government", "police", "fire", "hospital", "bank", "atm", "clothes", "shoes", "hair", "tattoo", "gym",
    "jewelry", "pawn", "electronics", "guns", "grocery", "liquor", "gas", "food", "bar", "hotel", "cars", "garage",
    "transport", "leisure", "landmark", "farm", "metal", "estate", "taxi"
];
// Institutions : un patron ne les choisit que si c'est vraiment son secteur
const OFFICIAL = ["government", "police", "fire", "hospital", "bank"];
const OF_SECTOR = {
    hospital: "hospital", government: "government", police: "police", bank: "bank", farm: "farm", metallurgy: "metal", liquor: "liquor",
    store247: "grocery", fastfood: "food", gunshop: "guns", garage: "garage", dealership: "cars", realestate: "estate", taxi: "taxi"
};
const STATES = ["", "open", "closed"];

db.exec(`
    CREATE TABLE IF NOT EXISTS map_points (
        id           INTEGER PRIMARY KEY AUTOINCREMENT,
        link         TEXT UNIQUE,                       -- company:<id> | NULL (lieu libre)
        name         TEXT NOT NULL DEFAULT '',          -- lieu libre seulement
        category     TEXT NOT NULL,
        state        TEXT NOT NULL DEFAULT '',          -- lieu libre seulement : '' | open | closed
        description  TEXT NOT NULL DEFAULT '',
        x            REAL NOT NULL,
        y            REAL NOT NULL,
        created_at   INTEGER NOT NULL,
        created_by   TEXT NOT NULL DEFAULT ''
    );
    CREATE TABLE IF NOT EXISTS map_photos (
        point_id     INTEGER PRIMARY KEY,
        mime         TEXT NOT NULL,
        data         BLOB NOT NULL,
        version      INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS map_hidden (
        place_id     TEXT PRIMARY KEY,
        at           INTEGER NOT NULL
    );
`);

const text = (value, max) => String(value ?? "").replace(/\r/g, "").trim().slice(0, max);

/* ---------- Entreprise derrière une icône ---------- */

// { name, open, sector, activity, companyId } ou null si l'entreprise n'existe plus
function linked(link) {
    // Icône de l'ancienne banque automatique : gardée telle quelle jusqu'à la création de l'entreprise (bankTeam.js)
    if (link === "bank") return { name: "Banque Winchester", open: false, sector: "bank", activity: "Comptes, cartes, crédits et services aux entreprises.", companyId: null };
    const id = /^company:(\d+)$/.exec(String(link || ""))?.[1];
    const c = id ? company.getCompany(Number(id)) : null;
    return c ? { name: c.name, open: Boolean(c.is_open), sector: c.sector || "", activity: c.activity || "", companyId: c.id } : null;
}

function bossCompany(discordId) {
    const m = company.membershipOf(discordId);
    return m?.role === "boss" ? m.company : null;
}

/* ---------- Lecture ---------- */

function removeRaw(id) {
    db.prepare("DELETE FROM map_photos WHERE point_id = ?").run(id);
    db.prepare("DELETE FROM map_points WHERE id = ?").run(id);
}

// who : { discordId, staff }
function view(who) {
    const mine = bossCompany(who.discordId);
    const photos = new Map(db.prepare("SELECT point_id, version FROM map_photos").all().map((p) => [p.point_id, p.version]));
    const points = [];
    for (const row of db.prepare("SELECT * FROM map_points ORDER BY id").all()) {
        const c = row.link ? linked(row.link) : null;
        // Entreprise fermée définitivement : son icône part avec elle
        if (row.link && !c) {
            removeRaw(row.id);
            continue;
        }
        points.push({
            id: row.id, link: row.link, companyId: c?.companyId ?? null, category: row.category, x: row.x, y: row.y,
            name: c ? c.name : row.name,
            state: c ? (c.open ? "open" : "closed") : row.state,
            description: row.description, activity: c?.activity || "",
            photo: photos.has(row.id) ? `/api/panel/map/points/${row.id}/photo?v=${photos.get(row.id)}` : null,
            canEdit: who.staff || Boolean(mine && c?.companyId === mine.id)
        });
    }
    const placed = new Set(points.map((p) => p.link).filter(Boolean));
    const option = (link) => {
        const c = linked(link);
        return { link, name: c.name, category: OF_SECTOR[c.sector] || "company", activity: c.activity };
    };
    return {
        points,
        hidden: db.prepare("SELECT place_id FROM map_hidden").all().map((r) => r.place_id),
        staff: who.staff,
        // Le patron : son entreprise, et si elle est déjà sur la carte
        mine: mine ? { ...option(`company:${mine.id}`), pointId: points.find((p) => p.companyId === mine.id)?.id ?? null } : null,
        // Le staff : les entreprises qui n'ont pas encore d'icône
        companies: who.staff ? company.listCompanies().map((c) => `company:${c.id}`).filter((l) => !placed.has(l)).map(option) : [],
        limits: { name: NAME_MAX, description: DESCRIPTION_MAX },
        // Territoires : présents seulement pour le staff et les membres d'un groupe illégal
        ...territories.viewFor(who)
    };
}

function getPhoto(id) {
    return db.prepare("SELECT mime, data FROM map_photos WHERE point_id = ?").get(Number(id)) || null;
}

/* ---------- Écriture ---------- */

function requirePoint(who, id) {
    const row = db.prepare("SELECT * FROM map_points WHERE id = ?").get(Number(id));
    const c = row?.link ? linked(row.link) : null;
    if (!row || (row.link && !c)) throw new CompanyError("Cette icône n'est plus sur la carte.");
    if (!who.staff && bossCompany(who.discordId)?.id !== (c?.companyId ?? 0)) throw new CompanyError("Seuls le staff et le patron de l'entreprise peuvent modifier cette icône.");
    return { ...row, company: c };
}

function cleanSpot(value) {
    const n = typeof value === "number" ? value : NaN;
    if (!(n >= 0 && n <= SIZE)) throw new CompanyError("Choisis un endroit sur la carte.");
    return Math.round(n * 100) / 100;
}

function cleanCategory(who, value, c) {
    const category = String(value || (c ? OF_SECTOR[c.sector] || "company" : ""));
    if (!CATEGORIES.includes(category)) throw new CompanyError("Choisis une icône.");
    if (!who.staff && OFFICIAL.includes(category) && OF_SECTOR[c?.sector] !== category) throw new CompanyError("Cette icône est réservée aux services publics et à la banque.");
    return category;
}

function cleanName(value) {
    const name = text(value, NAME_MAX).replace(/\s+/g, " ");
    if (name.length < 2) throw new CompanyError("Donne un nom à ce lieu (2 caractères minimum).");
    return name;
}

function cleanState(value) {
    if (!STATES.includes(value)) throw new CompanyError("Statut inconnu.");
    return value;
}

function create(who, { link, name, category, state = "", description, x, y } = {}) {
    return transaction(() => {
        const to = link ? String(link) : null;
        if (!to && !who.staff) throw new CompanyError("Seul le staff peut ajouter un lieu.");
        const c = to ? linked(to) : null;
        if (to && !c) throw new CompanyError("Cette entreprise n'existe plus.");
        if (to && !who.staff && bossCompany(who.discordId)?.id !== (c.companyId ?? 0)) throw new CompanyError("Seul le patron peut placer son entreprise sur la carte.");
        if (to === "bank") throw new CompanyError("Place l'entreprise de la banque : elle est dans la liste.");
        if (to && db.prepare("SELECT 1 FROM map_points WHERE link = ?").get(to)) throw new CompanyError(`${c.name} est déjà sur la carte : modifie son icône.`);
        const info = db.prepare(`
            INSERT INTO map_points (link, name, category, state, description, x, y, created_at, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
            .run(to, c ? "" : cleanName(name), cleanCategory(who, category, c), c ? "" : cleanState(state), text(description, DESCRIPTION_MAX), cleanSpot(x), cleanSpot(y), Date.now(), String(who.discordId));
        return requirePoint(who, info.lastInsertRowid);
    });
}

// Seuls les champs envoyés changent (déplacer : { x, y })
function edit(who, id, { name, category, state, description, x, y } = {}) {
    return transaction(() => {
        const row = requirePoint(who, id);
        const next = {
            name: name === undefined || row.link ? row.name : cleanName(name),
            category: category === undefined || category === row.category ? row.category : cleanCategory(who, category, row.company),
            state: state === undefined || row.link ? row.state : cleanState(state),
            description: description === undefined ? row.description : text(description, DESCRIPTION_MAX),
            x: x === undefined ? row.x : cleanSpot(x),
            y: y === undefined ? row.y : cleanSpot(y)
        };
        db.prepare("UPDATE map_points SET name = ?, category = ?, state = ?, description = ?, x = ?, y = ? WHERE id = ?")
            .run(next.name, next.category, next.state, next.description, next.x, next.y, row.id);
        return requirePoint(who, row.id);
    });
}

function remove(who, id) {
    return transaction(() => {
        const row = requirePoint(who, id);
        removeRaw(row.id);
        return row;
    });
}

// Le type vient du contenu du fichier, jamais de ce qu'annonce le navigateur
function mimeOf(data) {
    if (data.length > 12 && data.readUIntBE(0, 3) === 0xffd8ff) return "image/jpeg";
    if (data.length > 12 && data.readUInt32BE(0) === 0x89504e47) return "image/png";
    if (data.length > 12 && data.toString("latin1", 0, 4) === "RIFF" && data.toString("latin1", 8, 12) === "WEBP") return "image/webp";
    return null;
}

// data : Buffer, ou null pour retirer la photo
function setPhoto(who, id, data) {
    const row = requirePoint(who, id);
    if (data === null) {
        db.prepare("DELETE FROM map_photos WHERE point_id = ?").run(row.id);
        return row;
    }
    const mime = Buffer.isBuffer(data) ? mimeOf(data) : null;
    if (!mime) throw new CompanyError("Choisis une image (PNG, JPG ou WebP).");
    const old = db.prepare("SELECT version FROM map_photos WHERE point_id = ?").get(row.id);
    // Toujours plus grand que l'ancien : l'adresse change à chaque nouvelle photo
    const version = Math.max(Date.now(), (old?.version || 0) + 1);
    db.prepare("INSERT INTO map_photos (point_id, mime, data, version) VALUES (?, ?, ?, ?) ON CONFLICT(point_id) DO UPDATE SET mime = excluded.mime, data = excluded.data, version = excluded.version")
        .run(row.id, mime, data, version);
    return row;
}

// Lieu du jeu (public/map/places.json côté AfterPhone) : le retirer de la carte ou le remettre
function setHidden(who, placeId, on) {
    if (!who.staff) throw new CompanyError("Seul le staff peut retirer un lieu du jeu.");
    const id = String(placeId || "");
    if (!/^[A-Za-z0-9-]{1,60}$/.test(id)) throw new CompanyError("Lieu inconnu.");
    if (on) db.prepare("INSERT OR IGNORE INTO map_hidden (place_id, at) VALUES (?, ?)").run(id, Date.now());
    else db.prepare("DELETE FROM map_hidden WHERE place_id = ?").run(id);
}

const nameOf = (row) => row.company?.name || row.name;

module.exports = { CATEGORIES, PHOTO_MAX, view, getPhoto, create, edit, remove, setPhoto, setHidden, nameOf };
