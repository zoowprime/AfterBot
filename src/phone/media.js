// =========================================
// PHOTOS ET VIDÉOS DU TÉLÉPHONE (Snapmatic)
// -----------------------------------------
// Les fichiers sont rangés sur le disque du serveur, à côté de la base :
// /var/data/media sur Render (MEDIA_DIR pour choisir un autre dossier).
// Photos : 6 Mo max (déjà réduites par le téléphone). Vidéos : 60 Mo max.
// Un fichier qui ne sert plus (story expirée, instantané vu, publication
// supprimée, téléversement abandonné) est effacé par le ménage horaire.
// =========================================

const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const express = require("express");
const { db } = require("../database/db");
const { PhoneError } = require("./common");

const IMAGE_MAX = 6 * 1024 * 1024;
const VIDEO_MAX = 60 * 1024 * 1024;
const TYPES = {
    "image/jpeg": "image", "image/png": "image", "image/webp": "image", "image/gif": "image",
    "video/mp4": "video", "video/quicktime": "video", "video/webm": "video"
};

const dbPath = process.env.DATABASE_PATH || "";
const mediaDir = process.env.MEDIA_DIR
    || (dbPath && dbPath !== ":memory:" ? path.join(path.dirname(dbPath), "media")
        : dbPath === ":memory:" ? path.join(os.tmpdir(), "afterbot-media-test")
            : path.join(__dirname, "..", "..", "database", "media"));
fs.mkdirSync(mediaDir, { recursive: true });

db.exec(`
    CREATE TABLE IF NOT EXISTS media (
        id          TEXT PRIMARY KEY,
        owner_id    TEXT NOT NULL,
        kind        TEXT NOT NULL,       -- image | video
        mime        TEXT NOT NULL,
        size        INTEGER NOT NULL,
        created_at  INTEGER NOT NULL
    );
`);

const fileOf = (id) => path.join(mediaDir, id);
const validId = (id) => /^[a-f0-9]{32}$/.test(String(id || ""));

function getMedia(id) {
    return validId(id) ? db.prepare("SELECT * FROM media WHERE id = ?").get(id) || null : null;
}

// Vérifie qu'un média envoyé par le téléphone existe et appartient au joueur
function ownMedia(owner, media) {
    const row = getMedia(media?.id);
    if (!row || row.owner_id !== String(owner)) throw new PhoneError("Photo ou vidéo introuvable, renvoyez-la.");
    return { kind: row.kind, id: row.id };
}

function deleteMedia(id) {
    if (!validId(id)) return;
    db.prepare("DELETE FROM media WHERE id = ?").run(id);
    fs.rm(fileOf(id), { force: true }, () => {});
}

// Ménage : fichiers d'il y a plus d'une heure que plus rien n'utilise
const USES = [
    "SELECT 1 FROM snap_posts WHERE media_id = ?",
    "SELECT 1 FROM snap_stories WHERE media_id = ?",
    "SELECT 1 FROM snap_snaps WHERE media_id = ?",
    "SELECT 1 FROM snap_chat_messages WHERE media_id = ?",
    "SELECT 1 FROM snap_chat_members WHERE wallpaper_media = ?"
];
function sweep() {
    try {
        const uses = USES.map((sql) => db.prepare(sql));
        const old = db.prepare("SELECT id FROM media WHERE created_at < ?").all(Date.now() - 3600_000);
        for (const { id } of old) {
            if (!uses.some((stmt) => stmt.get(id))) deleteMedia(id);
        }
    } catch (error) {
        console.error("❌ Ménage des médias :", error.message);
    }
}

function registerMediaRoutes(app, { auth, handle }) {
    const raw = express.raw({ type: Object.keys(TYPES), limit: VIDEO_MAX });

    app.post("/api/media", auth, raw, handle((req, res) => {
        const mime = String(req.get("content-type") || "").split(";")[0].trim().toLowerCase();
        const kind = TYPES[mime];
        if (!kind || !Buffer.isBuffer(req.body) || !req.body.length) throw new PhoneError("Choisis une photo ou une vidéo.");
        if (kind === "image" && req.body.length > IMAGE_MAX) throw new PhoneError("Photo trop lourde.");
        const id = crypto.randomBytes(16).toString("hex");
        fs.writeFileSync(fileOf(id), req.body);
        db.prepare("INSERT INTO media (id, owner_id, kind, mime, size, created_at) VALUES (?, ?, ?, ?, ?, ?)")
            .run(id, req.player.discord_id, kind, mime, req.body.length, Date.now());
        res.json({ id, kind });
    }));

    app.get("/api/media/:id", auth, (req, res) => {
        const row = getMedia(req.params.id);
        if (!row || !fs.existsSync(fileOf(row.id))) return res.status(404).json({ error: "Média expiré." });
        res.setHeader("Cache-Control", "private, max-age=86400, immutable");
        res.type(row.mime);
        res.sendFile(fileOf(row.id));
    });

    setInterval(sweep, 3600_000).unref();
}

module.exports = { registerMediaRoutes, ownMedia, deleteMedia, getMedia, sweep };
