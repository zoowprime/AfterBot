// =========================================
// COMA ET URGENCES DES MÉDECINS
// -----------------------------------------
//   1. put    un joueur en met un autre dans le coma : l'endroit sur la carte (obligatoire), puis la cause
//   2. list   les membres de l'hôpital voient une alerte verte (onglet Urgences et carte), sans la cause
//   3. take   l'un d'eux la prend en charge : elle quitte la carte de toute l'équipe
//   4. wake   le soignant réveille la personne : son geste part dans le chat RP en la mentionnant, et il
//             reçoit des indices tirés de la cause (clues.js)
// Un coma dure COMA_MS (règlement, 6.1). Sans soignant, l'alerte disparaît et le panel du joueur se rouvre.
// Pendant le coma : panel lisible, téléphone et actions fermés (src/api/rpGate.js).
// La cause, les précisions et l'auteur ne sortent jamais d'ici, sauf dans les logs du staff.
// =========================================

const { db } = require("../database/db");
const company = require("../company/company");
const inv = require("../inventory/inventory");
const presence = require("../session/presence");
const bus = require("../actions/panelBus");
const custody = require("../police/custody");
const hospital = require("./hospital");
const clues = require("./clues");

const { CompanyError } = company;

const COMA_MS = 15 * 60_000;
const NOTE_MS = 3 * 60_000;         // « Tu te réveilles » reste affiché ce temps
const HISTORY_MS = 6 * 3600_000;    // les indices d'un réveil restent dans l'onglet Urgences ce temps
const MAX_HISTORY = 12;
const DETAIL_MAX = 200;
const SCRIPT_MAX = 240;             // comme une action RP (roleplay.js)
const MOST = 5;                     // comas causés par un même joueur en COMA_MS

db.exec(`
    CREATE TABLE IF NOT EXISTS hospital_comas (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        victim_id   TEXT NOT NULL,
        by_id       TEXT NOT NULL,
        cause       TEXT NOT NULL,
        zone        TEXT NOT NULL DEFAULT '',
        detail      TEXT NOT NULL DEFAULT '',
        x           REAL NOT NULL,
        y           REAL NOT NULL,
        place       TEXT NOT NULL DEFAULT '',
        at          INTEGER NOT NULL,
        ends_at     INTEGER NOT NULL,              -- avancé au moment du réveil
        taken_by    TEXT NOT NULL DEFAULT '',
        taken_at    INTEGER NOT NULL DEFAULT 0,
        woken_by    TEXT NOT NULL DEFAULT '',
        released_by TEXT NOT NULL DEFAULT '',      -- staff
        clues       TEXT NOT NULL DEFAULT '[]'
    );
    CREATE INDEX IF NOT EXISTS idx_hospital_comas ON hospital_comas(ends_at);
    CREATE INDEX IF NOT EXISTS idx_hospital_comas_victim ON hospital_comas(victim_id, ends_at);
`);

const nameOf = (id) => company.nameOf(id) || "Ce joueur";
const inMap = (v) => typeof v === "number" && v >= 0 && v <= 1024;

/* ---------- Équipe ---------- */

const workers = () => db.prepare("SELECT id, boss_id FROM rp_companies WHERE sector = ?").all(hospital.SECTOR)
    .flatMap((c) => [c.boss_id, ...company.getEmployees(c.id).map((e) => e.discord_id)]).filter(Boolean);
const onDuty = () => workers().filter((id) => presence.isActive(id));

function medicOf(discordId) {
    const a = hospital.accessOf(discordId);
    return a ? { company: a.company, canWake: Boolean(a.can.firstAid || a.can.medical) } : null;
}
function requireMedic(discordId) {
    const m = medicOf(discordId);
    if (!m) throw new CompanyError("Réservé à l'équipe de l'hôpital.");
    return m;
}

/* ---------- Lecture ---------- */

function activeOf(discordId, now = Date.now()) {
    return db.prepare("SELECT * FROM hospital_comas WHERE victim_id = ? AND ends_at > ? ORDER BY id DESC LIMIT 1").get(String(discordId), now) || null;
}

// Ce que voit le joueur dans le coma
function stateOf(discordId, now = Date.now()) {
    const c = activeOf(discordId, now);
    return c ? { startedAt: c.at, expiresAt: c.ends_at, now, taken: Boolean(c.taken_by), medics: onDuty().length } : null;
}

// Juste après : qui l'a réveillé, ou « personne n'est venu »
function noteOf(discordId, now = Date.now()) {
    const c = db.prepare("SELECT * FROM hospital_comas WHERE victim_id = ? ORDER BY id DESC LIMIT 1").get(String(discordId));
    if (!c || c.released_by || c.ends_at > now || c.ends_at + NOTE_MS <= now) return null;
    return { id: c.id, by: c.woken_by ? nameOf(c.woken_by) : "", expiresAt: c.ends_at + NOTE_MS };
}

// Une urgence, sans la cause. Le nom n'arrive qu'une fois un soignant en route
const out = (c) => ({
    id: c.id, x: c.x, y: c.y, place: c.place, at: c.at, expiresAt: c.ends_at,
    takenBy: c.taken_by ? nameOf(c.taken_by) : "", name: c.taken_by ? nameOf(c.victim_id) : ""
});
const read = (json) => {
    try {
        return JSON.parse(json);
    } catch {
        return [];
    }
};

// L'onglet Urgences et la carte (null si le joueur ne travaille pas à l'hôpital)
function listFor(discordId, now = Date.now()) {
    const m = medicOf(discordId);
    if (!m) return null;
    const me = String(discordId);
    return {
        canWake: m.canWake, script: SCRIPT,
        list: db.prepare("SELECT * FROM hospital_comas WHERE ends_at > ? ORDER BY taken_by != '', ends_at").all(now)
            .filter((c) => c.victim_id !== me).map(out),
        woken: db.prepare("SELECT * FROM hospital_comas WHERE woken_by != '' AND ends_at > ? ORDER BY ends_at DESC LIMIT ?").all(now - HISTORY_MS, MAX_HISTORY)
            .filter((c) => c.victim_id !== me)
            .map((c) => ({ id: c.id, name: nameOf(c.victim_id), place: c.place, by: nameOf(c.woken_by), at: c.ends_at, clues: read(c.clues) }))
    };
}

/* ---------- Mettre dans le coma ---------- */

function put({ actorId, targetId, spot, cause, zone = "", detail = "", now = Date.now() }) {
    const by = String(actorId);
    const id = String(targetId || "");
    if (!inv.getCharacter(by)) throw new CompanyError("Crée d'abord ton personnage.");
    if (!inv.getCharacter(id)) throw new CompanyError("Choisis le joueur à mettre dans le coma.");
    if (id === by) throw new CompanyError("Tu ne peux pas te mettre toi-même dans le coma.");
    if (!presence.isActive(id, now)) throw new CompanyError(`${nameOf(id)} n'est pas en jeu en ce moment.`);
    if (custody.jailOf(id, now)) throw new CompanyError(`${nameOf(id)} est en cellule.`);
    if (activeOf(id, now)) throw new CompanyError(`${nameOf(id)} est déjà dans le coma.`);
    if (!spot || !inMap(spot.x) || !inMap(spot.y)) throw new CompanyError("Place d'abord l'endroit sur la carte.");
    const c = clues.causeOf(cause);
    if (!c) throw new CompanyError("Choisis la raison du coma.");
    const text = String(detail || "").replace(/\s+/g, " ").trim().slice(0, DETAIL_MAX);
    if (c.id === "other" && text.length < 5) throw new CompanyError("Explique la raison du coma en quelques mots.");
    const z = c.zone ? clues.zoneOf(zone) : null;
    const recent = db.prepare("SELECT COUNT(*) AS n FROM hospital_comas WHERE by_id = ? AND at > ?").get(by, now - COMA_MS).n;
    if (recent >= MOST) throw new CompanyError(`${MOST} comas au plus en 15 minutes. Contacte le staff si c'est une grosse scène.`);
    const rowId = Number(db.prepare("INSERT INTO hospital_comas (victim_id, by_id, cause, zone, detail, x, y, place, at, ends_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
        .run(id, by, c.id, z?.id || "", text, spot.x, spot.y, String(spot.name || "").trim().slice(0, 80) || "Leonida", now, now + COMA_MS).lastInsertRowid);
    const medics = onDuty().filter((m) => m !== id);
    bus.notify(id, by, ...medics);
    return { id: rowId, victimId: id, name: nameOf(id), cause: c.label, zone: z?.label || "", detail: text, place: getRow(rowId).place, medics: medics.length, endsAt: now + COMA_MS };
}

/* ---------- Côté soignants ---------- */

const getRow = (id) => db.prepare("SELECT * FROM hospital_comas WHERE id = ?").get(Number(id)) || null;

function requireActive(id, actorId, now) {
    const c = getRow(id);
    if (!c || c.ends_at <= now) throw new CompanyError(c?.woken_by ? "Cette personne est déjà réveillée." : "Cette urgence est terminée.");
    if (c.victim_id === String(actorId)) throw new CompanyError("Tu ne peux pas t'occuper de ta propre urgence.");
    return c;
}

// Prise en charge : l'alerte quitte la carte de toute l'équipe. Deux clics en même temps : le premier compte
function take({ actorId, id, now = Date.now() }) {
    requireMedic(actorId);
    const c = requireActive(id, actorId, now);
    db.prepare("UPDATE hospital_comas SET taken_by = ?, taken_at = ? WHERE id = ? AND taken_by = ''").run(String(actorId), now, c.id);
    bus.notify(c.victim_id, ...onDuty());
    return out(getRow(c.id));
}

const SCRIPT = "s’agenouille, prend le pouls, dégage les voies respiratoires et parle doucement jusqu’à ce que les yeux s’ouvrent.";

// text : ce que fait le soignant, montré à tout le monde dans le chat RP (/do) avec le nom du patient
function wake({ actorId, id, text, random, now = Date.now() }) {
    const m = requireMedic(actorId);
    if (!m.canWake) throw new CompanyError("Seuls les médecins, infirmiers et ambulanciers réveillent un patient.");
    const c = requireActive(id, actorId, now);
    const script = String(text ?? SCRIPT).replace(/\s+/g, " ").trim();
    if (script.length < 10) throw new CompanyError("Décris ce que fait ton personnage (10 caractères minimum).");
    if (script.length > SCRIPT_MAX) throw new CompanyError(`${SCRIPT_MAX} caractères maximum.`);
    const found = clues.make({ cause: c.cause, zone: c.zone, detail: c.detail, random });
    const done = db.prepare(`UPDATE hospital_comas SET ends_at = ?, woken_by = ?, clues = ?,
        taken_at = CASE WHEN taken_by = '' THEN ? ELSE taken_at END, taken_by = CASE WHEN taken_by = '' THEN ? ELSE taken_by END
        WHERE id = ? AND woken_by = '' AND ends_at > ?`).run(now, String(actorId), JSON.stringify(found), now, String(actorId), c.id, now);
    if (!done.changes) throw new CompanyError("Cette personne est déjà réveillée.");
    bus.notify(c.victim_id, ...onDuty());
    return { id: c.id, victimId: c.victim_id, name: nameOf(c.victim_id), by: nameOf(actorId), place: c.place, text: script, clues: found };
}

/* ---------- Staff ---------- */

// Met fin au coma sans soignant. Retour : vrai si le joueur était dans le coma
function releaseByStaff(discordId, staffId, now = Date.now()) {
    const c = activeOf(discordId, now);
    if (!c) return false;
    db.prepare("UPDATE hospital_comas SET ends_at = ?, released_by = ? WHERE id = ?").run(now, String(staffId), c.id);
    bus.notify(c.victim_id, ...onDuty());
    return true;
}

// Personnage supprimé (staff). Sans transaction.
function forgetRaw(discordId) {
    db.prepare("DELETE FROM hospital_comas WHERE victim_id = ?").run(String(discordId));
}

module.exports = { COMA_MS, NOTE_MS, DETAIL_MAX, SCRIPT, SCRIPT_MAX, MOST, onDuty, medicOf, activeOf, stateOf, noteOf, listFor, put, take, wake, releaseByStaff, forgetRaw };
