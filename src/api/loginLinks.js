// =========================================
// LIENS DE CONNEXION À USAGE UNIQUE
// -----------------------------------------
// /telephone donne au joueur un bouton « Ouvrir mon téléphone » avec un
// lien personnel : il le connecte directement, sans passer par l'écran
// Discord (pratique sur mobile, où l'app Discord perd souvent la connexion).
// Le lien ne marche qu'une fois et expire au bout de 15 minutes.
// =========================================

const crypto = require("crypto");
const { db } = require("../database/db");

const LINK_MINUTES = 15;

db.exec(`
    CREATE TABLE IF NOT EXISTS login_links (
        token_hash  TEXT PRIMARY KEY,
        discord_id  TEXT NOT NULL,
        expires_at  INTEGER NOT NULL
    );
`);

const sha256 = (text) => crypto.createHash("sha256").update(text).digest("hex");

// Crée un lien personnel pour ce joueur
function createLoginLink(phoneUrl, discordId) {
    const token = crypto.randomBytes(24).toString("base64url");
    db.prepare("DELETE FROM login_links WHERE expires_at < ?").run(Date.now());
    db.prepare("INSERT INTO login_links (token_hash, discord_id, expires_at) VALUES (?, ?, ?)")
        .run(sha256(token), String(discordId), Date.now() + LINK_MINUTES * 60_000);
    return `${phoneUrl}/api/auth/link?t=${token}`;
}

// Utilise le lien (une seule fois). Renvoie l'id Discord, ou null.
function useLoginLink(token) {
    if (!token) return null;
    const hash = sha256(String(token));
    const row = db.prepare("SELECT * FROM login_links WHERE token_hash = ?").get(hash);
    db.prepare("DELETE FROM login_links WHERE token_hash = ?").run(hash);
    if (!row || row.expires_at < Date.now()) return null;
    return row.discord_id;
}

module.exports = { createLoginLink, useLoginLink, LINK_MINUTES };
