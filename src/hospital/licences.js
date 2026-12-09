// =========================================
// LICENCES MÉDICALES — documents officiels délivrés par le gouvernement
// -----------------------------------------
// - Médecin / chirurgien : « Licence d'exercer la médecine » (obligatoire pour soigner)
// - Infirmier(e)         : « Autorisation d'exercer » (soins infirmiers)
// - Ambulancier, secrétaire, directeur : aucun document (formation interne)
// Il n'y a pas encore de gouvernement joué : c'est le staff qui délivre,
// suspend, rétablit ou retire les licences (panel, fiche du joueur).
// La licence est aussi un papier de l'inventaire : elle se montre à un
// contrôle comme la carte d'identité. Suspendue : le papier reste mais porte
// le tampon « SUSPENDUE ». Retirée : le papier disparaît.
// Une licence est liée au personnage : un reset du personnage l'annule.
// =========================================

const { db, transaction } = require("../database/db");
const inv = require("../inventory/inventory");

class LicenceError extends Error {}

const KINDS = {
    doctor: {
        id: "doctor",
        itemId: "licence_medecin",
        prefix: "LM",
        title: "Licence d'exercer la médecine",
        short: "Licence médicale",
        holder: "Médecin · Chirurgien"
    },
    nurse: {
        id: "nurse",
        itemId: "autorisation_infirmier",
        prefix: "AE",
        title: "Autorisation d'exercer les soins infirmiers",
        short: "Autorisation IDE",
        holder: "Infirmier(e) diplômé(e) d'État"
    }
};
const BY_ITEM = new Map(Object.values(KINDS).map((k) => [k.itemId, k]));

const STATUS_LABELS = { active: "Valide", suspended: "Suspendue", revoked: "Retirée" };
const REASON_MAX = 200;

db.exec(`
    CREATE TABLE IF NOT EXISTS medical_licences (
        id                    INTEGER PRIMARY KEY AUTOINCREMENT,
        discord_id            TEXT NOT NULL,
        kind                  TEXT NOT NULL,                 -- doctor | nurse
        number                TEXT NOT NULL DEFAULT '',
        status                TEXT NOT NULL DEFAULT 'active', -- active | suspended | revoked
        character_created_at  INTEGER NOT NULL,              -- le personnage au moment de la délivrance
        issued_at             INTEGER NOT NULL,
        issued_by             TEXT NOT NULL DEFAULT '',
        status_at             INTEGER NOT NULL,
        status_by             TEXT NOT NULL DEFAULT '',
        status_reason         TEXT NOT NULL DEFAULT ''
    );
    CREATE INDEX IF NOT EXISTS idx_medical_licences_player ON medical_licences(discord_id, kind, id DESC);
`);

function kindOf(kind) {
    const k = KINDS[String(kind)];
    if (!k) throw new LicenceError("Type de licence inconnu.");
    return k;
}

// La licence actuelle du joueur pour ce type (null si aucune ou si elle date d'un ancien personnage)
function current(discordId, kind) {
    const character = inv.getCharacter(discordId);
    if (!character) return null;
    const row = db.prepare("SELECT * FROM medical_licences WHERE discord_id = ? AND kind = ? ORDER BY id DESC LIMIT 1")
        .get(String(discordId), String(kind));
    if (!row || row.character_created_at !== character.created_at) return null;
    return row;
}

function view(row) {
    if (!row) return null;
    const k = KINDS[row.kind];
    return {
        id: row.id,
        kind: row.kind,
        title: k?.title || row.kind,
        short: k?.short || row.kind,
        number: row.number,
        status: row.status,
        statusLabel: STATUS_LABELS[row.status] || row.status,
        valid: row.status === "active",
        issuedAt: row.issued_at,
        statusAt: row.status_at,
        reason: row.status_reason
    };
}

// Toutes les licences actuelles du joueur : { doctor: {...} | null, nurse: {...} | null }
function licencesOf(discordId) {
    const out = {};
    for (const k of Object.keys(KINDS)) out[k] = view(current(discordId, k));
    return out;
}

// Peut-il exercer ? (licence valide de ce type)
function isLicensed(discordId, kind) {
    return current(discordId, kind)?.status === "active";
}

function cleanReason(reason, required) {
    const clean = String(reason || "").replace(/\s+/g, " ").trim().slice(0, REASON_MAX);
    if (required && clean.length < 3) throw new LicenceError("Indique le motif.");
    return clean;
}

// Délivrer (ou redélivrer après un retrait)
function issue({ discordId, kind, staffId }) {
    const k = kindOf(kind);
    return transaction(() => {
        const character = inv.getCharacter(discordId);
        if (!character) throw new LicenceError("Ce joueur n'a pas de personnage.");
        const now = current(discordId, k.id);
        if (now && now.status !== "revoked") {
            throw new LicenceError(now.status === "active"
                ? `Ce joueur a déjà sa ${k.short.toLowerCase()} (n° ${now.number}).`
                : `Sa ${k.short.toLowerCase()} est suspendue : rétablis-la plutôt que d'en créer une nouvelle.`);
        }
        const at = Date.now();
        const { lastInsertRowid } = db.prepare(`
            INSERT INTO medical_licences (discord_id, kind, status, character_created_at, issued_at, issued_by, status_at, status_by)
            VALUES (?, ?, 'active', ?, ?, ?, ?, ?)`)
            .run(String(discordId), k.id, character.created_at, at, String(staffId || ""), at, String(staffId || ""));
        const number = `${k.prefix}-${new Date(at).getFullYear()}-${String(lastInsertRowid).padStart(4, "0")}`;
        db.prepare("UPDATE medical_licences SET number = ? WHERE id = ?").run(number, lastInsertRowid);
        if (!inv.countOf(discordId, k.itemId)) inv.addRaw(discordId, k.itemId, 1, inv.fullName(character));
        inv.logHistory(discordId, "licence_issue", k.itemId, 1, null, staffId);
        return view(current(discordId, k.id));
    });
}

// status : suspended (suspendre) | active (rétablir) | revoked (retirer)
function setStatus({ discordId, kind, status, reason, staffId }) {
    const k = kindOf(kind);
    if (!STATUS_LABELS[status]) throw new LicenceError("Action inconnue.");
    return transaction(() => {
        const row = current(discordId, k.id);
        if (!row || row.status === "revoked") throw new LicenceError(`Ce joueur n'a pas de ${k.short.toLowerCase()}.`);
        if (row.status === status) throw new LicenceError(`Cette licence est déjà ${STATUS_LABELS[status].toLowerCase()}.`);
        const clean = cleanReason(reason, status !== "active");
        db.prepare("UPDATE medical_licences SET status = ?, status_at = ?, status_by = ?, status_reason = ? WHERE id = ?")
            .run(status, Date.now(), String(staffId || ""), clean, row.id);
        // Retirée : le papier est confisqué
        if (status === "revoked") {
            const have = inv.countOf(discordId, k.itemId);
            if (have) inv.removeByItem(discordId, k.itemId, have);
        }
        inv.logHistory(discordId, `licence_${status}`, k.itemId, 1, null, staffId);
        return view(db.prepare("SELECT * FROM medical_licences WHERE id = ?").get(row.id));
    });
}

// Pour dessiner le papier : la licence liée à l'objet de l'inventaire (null si ce n'est pas une licence)
function licenceForItem(discordId, itemId) {
    const k = BY_ITEM.get(String(itemId));
    if (!k) return null;
    const row = current(discordId, k.id);
    return { kind: k, licence: row };
}

module.exports = { KINDS, STATUS_LABELS, LicenceError, licencesOf, isLicensed, issue, setStatus, licenceForItem, view };
