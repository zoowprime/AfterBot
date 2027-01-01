// =========================================
// PHOTO DE PROFIL ET MEMOJI
// -----------------------------------------
// Chaque joueur a une image de profil : son Memoji (créé dans le panel ou
// dans Réglages > Mon Memoji) OU la photo de « Ma fiche ». La dernière choisie
// est utilisée. Les autres joueurs la voient dans les notifications, Messages
// et les appels. L'accueil du panel affiche toujours le Memoji.
//
//   GET    /api/panel/memoji         { config, picture }        (panel, même hors session)
//   POST   /api/panel/memoji         { config, image }
//   DELETE /api/panel/memoji
//   GET    /api/panel/memoji/image   mon Memoji en image
//   GET, POST, DELETE /api/memoji    pareil depuis le téléphone
//   GET    /api/picture              mon image de profil actuelle (avec l'image)
//   POST   /api/picture              { photo } photo de « Ma fiche » (null = retirer)
//   GET    /api/pictures/:number     image d'un joueur, par son numéro
//   GET    /api/panel/body-photo     mon personnage détouré (silhouette de l'inventaire)
//   POST   /api/panel/body-photo     { image } déjà détourée par le panel, fond transparent
//   DELETE /api/panel/body-photo     retour à la silhouette dessinée
// =========================================

const { db } = require("../database/db");
const { emit } = require("../api/live");
const { PhoneError, normalizeNumber } = require("./common");

const IMAGE_MAX = 250_000;
// Personnage détouré : en grand dans l'inventaire (la limite des requêtes est de 512 ko)
const BODY_MAX = 400_000;
const CONFIG_MAX = 6_000;
const IMAGE_RULE = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/]+={0,2})$/;

db.exec(`
    CREATE TABLE IF NOT EXISTS player_pictures (
        discord_id     TEXT PRIMARY KEY,
        memoji_config  TEXT,                        -- réglages du Memoji (JSON), pour le modifier plus tard
        memoji_image   TEXT,                        -- image (data:) du Memoji
        photo          TEXT,                        -- photo de « Ma fiche » (data:)
        kind           TEXT,                        -- memoji | photo | NULL (aucune image)
        updated_at     INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS character_cutouts (
        discord_id     TEXT PRIMARY KEY,
        image          TEXT NOT NULL,               -- personnage détouré (data:), fond transparent
        updated_at     INTEGER NOT NULL
    );
`);

const q = {
    get: db.prepare("SELECT * FROM player_pictures WHERE discord_id = ?"),
    // Sans les images : lu à chaque message envoyé
    light: db.prepare(`
        SELECT p.phone_number, pic.updated_at FROM players p
        JOIN player_pictures pic ON pic.discord_id = p.discord_id
        WHERE p.discord_id = ? AND pic.kind IS NOT NULL`),
    byNumber: db.prepare(`
        SELECT pic.* FROM players p JOIN player_pictures pic ON pic.discord_id = p.discord_id
        WHERE p.phone_number = ?`),
    save: db.prepare(`
        INSERT INTO player_pictures (discord_id, memoji_config, memoji_image, photo, kind, updated_at)
        VALUES (:id, :config, :image, :photo, :kind, :at)
        ON CONFLICT(discord_id) DO UPDATE SET memoji_config = excluded.memoji_config, memoji_image = excluded.memoji_image,
            photo = excluded.photo, kind = excluded.kind, updated_at = excluded.updated_at`),
    remove: db.prepare("DELETE FROM player_pictures WHERE discord_id = ?"),
    body: db.prepare("SELECT image FROM character_cutouts WHERE discord_id = ?"),
    bodyAt: db.prepare("SELECT updated_at FROM character_cutouts WHERE discord_id = ?"),
    saveBody: db.prepare(`
        INSERT INTO character_cutouts (discord_id, image, updated_at) VALUES (?, ?, ?)
        ON CONFLICT(discord_id) DO UPDATE SET image = excluded.image,
            updated_at = MAX(excluded.updated_at, character_cutouts.updated_at + 1)`),
    removeBody: db.prepare("DELETE FROM character_cutouts WHERE discord_id = ?")
};

// Refuse tout ce qui n'est pas une petite image PNG, JPEG ou WebP
function cleanImage(value, max = IMAGE_MAX) {
    if (typeof value !== "string" || !IMAGE_RULE.test(value)) throw new PhoneError("Image invalide.");
    if (value.length > max) throw new PhoneError("Image trop lourde.", 413);
    return value;
}

// Les réglages sont relus par l'éditeur, qui ignore ce qu'il ne connaît pas
function cleanConfig(value) {
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new PhoneError("Memoji invalide.");
    const text = JSON.stringify(value);
    if (text.length > CONFIG_MAX) throw new PhoneError("Memoji invalide.");
    return text;
}

function save(discordId, changes) {
    const old = q.get.get(String(discordId));
    const row = {
        config: old?.memoji_config ?? null,
        image: old?.memoji_image ?? null,
        photo: old?.photo ?? null,
        kind: old?.kind ?? null,
        ...changes
    };
    // L'image choisie n'existe plus : on prend l'autre
    if (row.kind === "photo" && !row.photo) row.kind = null;
    if (row.kind === "memoji" && !row.image) row.kind = null;
    if (!row.kind) row.kind = row.image ? "memoji" : row.photo ? "photo" : null;
    // Toujours plus grand que l'ancien : l'adresse de l'image change à chaque fois
    const at = Math.max(Date.now(), (old?.updated_at || 0) + 1);
    q.save.run({ id: String(discordId), config: row.config, image: row.image, photo: row.photo, kind: row.kind, at });
    // Le téléphone du joueur met « Ma fiche » à jour
    emit(String(discordId), "picture", {});
}

const saveMemoji = (discordId, { config, image } = {}) =>
    save(discordId, { config: cleanConfig(config), image: cleanImage(image), kind: "memoji" });
const removeMemoji = (discordId) => save(discordId, { config: null, image: null });
const savePhoto = (discordId, photo) =>
    save(discordId, photo ? { photo: cleanImage(photo), kind: "photo" } : { photo: null });

// Personnage supprimé par le staff : son image part avec lui
function removePictures(discordId) {
    q.remove.run(String(discordId));
    q.removeBody.run(String(discordId));
}

// ---------- Personnage détouré (silhouette de l'inventaire) ----------

function saveBodyPhoto(discordId, image) {
    // Le JPEG n'a pas de transparence : ce ne serait pas un personnage détouré
    if (typeof image === "string" && image.startsWith("data:image/jpeg")) throw new PhoneError("Image invalide.");
    q.saveBody.run(String(discordId), cleanImage(image, BODY_MAX), Date.now());
}

const removeBodyPhoto = (discordId) => q.removeBody.run(String(discordId));

// null = pas de photo : le panel dessine la silhouette
function bodyPhotoUrl(discordId) {
    const row = q.bodyAt.get(String(discordId));
    return row ? `/api/panel/body-photo?v=${row.updated_at}` : null;
}

// ---------- Lecture ----------

// Adresse de l'image d'un joueur pour les autres téléphones (null = pas d'image)
function pictureUrl(discordId) {
    const row = q.light.get(String(discordId));
    return row ? `/api/pictures/${row.phone_number}?v=${row.updated_at}` : null;
}

// Petit rond de l'accueil du panel : seulement le Memoji
function memojiUrl(discordId) {
    const row = q.get.get(String(discordId));
    return row?.memoji_image ? `/api/panel/memoji/image?v=${row.updated_at}` : null;
}

function memojiOut(discordId) {
    const row = q.get.get(String(discordId));
    return {
        config: row?.memoji_config ? JSON.parse(row.memoji_config) : null,
        url: memojiUrl(discordId),
        kind: row?.kind || null
    };
}

function pictureOut(discordId) {
    const row = q.get.get(String(discordId));
    return {
        kind: row?.kind || null,
        version: row?.updated_at || 0,
        image: row?.kind === "memoji" ? row.memoji_image : row?.kind === "photo" ? row.photo : null
    };
}

function sendImage(res, dataUrl) {
    const match = IMAGE_RULE.exec(dataUrl || "");
    if (!match) return res.status(404).json({ error: "Pas de photo." });
    // L'adresse change à chaque nouvelle image (?v=) : on peut la garder en cache
    res.setHeader("Cache-Control", "private, max-age=604800, immutable");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.type(match[1]).send(Buffer.from(match[2], "base64"));
}

// ---------- Adresses ----------

function registerPictureRoutes(app, { auth, panelAuth, handle }) {
    // Mêmes actions depuis le panel et depuis le téléphone
    for (const [path, guard, idOf] of [
        ["/api/panel/memoji", panelAuth, (req) => req.discordId],
        ["/api/memoji", auth, (req) => req.player.discord_id]
    ]) {
        app.get(path, guard, (req, res) => res.json(memojiOut(idOf(req))));
        app.post(path, guard, handle((req, res) => {
            saveMemoji(idOf(req), req.body || {});
            res.json(memojiOut(idOf(req)));
        }));
        app.delete(path, guard, handle((req, res) => {
            removeMemoji(idOf(req));
            res.json(memojiOut(idOf(req)));
        }));
    }
    app.get("/api/panel/memoji/image", panelAuth, (req, res) => {
        sendImage(res, q.get.get(String(req.discordId))?.memoji_image);
    });

    app.get("/api/panel/body-photo", panelAuth, (req, res) => sendImage(res, q.body.get(String(req.discordId))?.image));
    app.post("/api/panel/body-photo", panelAuth, handle((req, res) => {
        saveBodyPhoto(req.discordId, req.body?.image);
        res.json({ photo: bodyPhotoUrl(req.discordId) });
    }));
    app.delete("/api/panel/body-photo", panelAuth, handle((req, res) => {
        removeBodyPhoto(req.discordId);
        res.json({ photo: null });
    }));

    app.get("/api/picture", auth, (req, res) => res.json(pictureOut(req.player.discord_id)));
    app.post("/api/picture", auth, handle((req, res) => {
        savePhoto(req.player.discord_id, req.body?.photo);
        res.json(pictureOut(req.player.discord_id));
    }));
    app.get("/api/pictures/:number", auth, (req, res) => {
        const row = q.byNumber.get(normalizeNumber(req.params.number) || "");
        sendImage(res, row?.kind === "memoji" ? row.memoji_image : row?.kind === "photo" ? row.photo : null);
    });
}

module.exports = { registerPictureRoutes, saveMemoji, removeMemoji, savePhoto, removePictures, pictureUrl, memojiUrl, memojiOut, pictureOut, bodyPhotoUrl };
