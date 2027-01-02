// =========================================
// VDPD : MENOTTES ET CELLULE
// -----------------------------------------
// Menottes : l'agent en porte une paire (objet « menottes », fabriqué par la métallurgie). Elle quitte son
//   inventaire quand il menotte, et revient à l'agent qui démenotte. Menotté, un joueur voit son panel mais
//   ne peut plus rien y faire et son téléphone est fermé (src/api/rpGate.js) ; un agent peut le fouiller
//   sans demander. Des menottes oubliées tombent au bout de CUFF_MS.
// Cellule : l'agent choisit la durée. Panel et téléphone sont fermés jusqu'à la fin, même si le joueur
//   quitte le jeu : le temps est réel. Chaque mise en cellule s'écrit au casier judiciaire (files.js).
// =========================================

const { db, transaction } = require("../database/db");
const company = require("../company/company");
const inv = require("../inventory/inventory");
const presence = require("../session/presence");
const bus = require("../actions/panelBus");
const police = require("./police");

const { CompanyError } = company;
const CUFFS = "menottes";
const CUFF_MS = 45 * 60_000;
const JAIL_MIN = 1;
const JAIL_MAX = { officer: 60, detective: 60 };    // minutes ; sergent et plus : JAIL_TOP
const JAIL_TOP = 180;

db.exec(`
    CREATE TABLE IF NOT EXISTS police_cuffs (
        discord_id TEXT PRIMARY KEY,
        agent_id   TEXT NOT NULL,
        at         INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS police_jail (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        discord_id  TEXT NOT NULL,
        agent_id    TEXT NOT NULL,
        reason      TEXT NOT NULL,
        started_at  INTEGER NOT NULL,
        ends_at     INTEGER NOT NULL,
        released_by TEXT NOT NULL DEFAULT ''
    );
    CREATE INDEX IF NOT EXISTS idx_police_jail ON police_jail(discord_id, ends_at);
`);
// Numéro du jugement (src/justice/judgments.js) quand c'est une peine du tribunal, sinon 0
try {
    db.exec("ALTER TABLE police_jail ADD COLUMN judgment INTEGER NOT NULL DEFAULT 0");
} catch {
    // colonne déjà là
}

const nameOf = (id) => company.nameOf(id) || "Ce joueur";
const jailLimit = (agent) => JAIL_MAX[agent.rank] || JAIL_TOP;

/* ---------- Lecture ---------- */

function cuffsOf(discordId, now = Date.now()) {
    return db.prepare("SELECT * FROM police_cuffs WHERE discord_id = ? AND at > ?").get(String(discordId), now - CUFF_MS) || null;
}
function jailOf(discordId, now = Date.now()) {
    return db.prepare("SELECT * FROM police_jail WHERE discord_id = ? AND ends_at > ? ORDER BY ends_at DESC LIMIT 1").get(String(discordId), now) || null;
}
// Ce que le panel du joueur affiche
function stateOf(discordId, now = Date.now()) {
    const j = jailOf(discordId, now);
    const c = cuffsOf(discordId, now);
    return {
        jail: j ? { endsAt: j.ends_at, startedAt: j.started_at, reason: j.reason, agent: nameOf(j.agent_id), now } : null,
        cuffed: Boolean(c)
    };
}

function suspect(actorId, targetId) {
    const id = String(targetId || "");
    if (!inv.getCharacter(id)) throw new CompanyError("Choisis un joueur.");
    if (id === String(actorId)) throw new CompanyError("Tu ne peux pas faire ça sur toi-même.");
    return id;
}
function present(id) {
    if (!presence.isActive(id)) throw new CompanyError(`${nameOf(id)} n'est pas en jeu.`);
}

/* ---------- Menottes ---------- */

function cuff({ actorId, targetId, now = Date.now() }) {
    police.requireAgent(actorId, "cuff");
    const id = suspect(actorId, targetId);
    present(id);
    if (cuffsOf(actorId, now)) throw new CompanyError("Tu es toi-même menotté.");
    if (jailOf(id, now)) throw new CompanyError(`${nameOf(id)} est déjà en cellule.`);
    if (cuffsOf(id, now)) throw new CompanyError(`${nameOf(id)} est déjà menotté.`);
    return transaction(() => {
        if (inv.countOf(actorId, CUFFS) < 1) throw new CompanyError("Tu n'as pas de menottes sur toi. Prends-en une paire dans le stock du VDPD.");
        inv.removeByItem(actorId, CUFFS, 1);
        inv.logHistory(actorId, "cuff", CUFFS, 1, id);
        db.prepare("INSERT OR REPLACE INTO police_cuffs (discord_id, agent_id, at) VALUES (?, ?, ?)").run(id, String(actorId), now);
        bus.notify(id, String(actorId));
        return { id, name: nameOf(id) };
    });
}

// Sans transaction : la paire revient à l'agent, même si son inventaire est plein
function removeCuffsRaw(discordId, toAgentId) {
    const row = cuffsOf(discordId);
    db.prepare("DELETE FROM police_cuffs WHERE discord_id = ?").run(String(discordId));
    if (row && toAgentId) {
        inv.grantRaw(toAgentId, CUFFS, 1);
        inv.logHistory(toAgentId, "uncuff", CUFFS, 1, String(discordId));
    }
    bus.notify(String(discordId));
    return Boolean(row);
}

function uncuff({ actorId, targetId }) {
    police.requireAgent(actorId, "cuff");
    const id = suspect(actorId, targetId);
    if (!cuffsOf(id)) throw new CompanyError(`${nameOf(id)} n'est pas menotté.`);
    return transaction(() => {
        removeCuffsRaw(id, actorId);
        bus.notify(String(actorId));
        return { id, name: nameOf(id) };
    });
}

// Staff : les menottes tombent, la paire est perdue
function uncuffByStaff(discordId) {
    return removeCuffsRaw(discordId, "");
}

/* ---------- Cellule ---------- */

function jail({ actorId, targetId, minutes, reason, now = Date.now() }) {
    const a = police.requireAgent(actorId, "jail");
    const id = suspect(actorId, targetId);
    const n = Number(minutes);
    const max = jailLimit(a);
    const text = String(reason || "").trim().slice(0, 200);
    if (!Number.isInteger(n) || n < JAIL_MIN || n > max) throw new CompanyError(`Durée : entre ${JAIL_MIN} et ${max} minutes avec ton grade.`);
    if (!text) throw new CompanyError("Écris le motif de la mise en cellule.");
    present(id);
    if (jailOf(id, now)) throw new CompanyError(`${nameOf(id)} est déjà en cellule.`);
    const out = transaction(() => {
        removeCuffsRaw(id, actorId);
        const jailId = Number(db.prepare("INSERT INTO police_jail (discord_id, agent_id, reason, started_at, ends_at) VALUES (?, ?, ?, ?, ?)")
            .run(id, String(actorId), text, now, now + n * 60_000).lastInsertRowid);
        require("./files").addRaw({ suspectId: id, agentId: actorId, kind: "jail", title: text, minutes: n, now });
        return { id, jailId, name: nameOf(id), minutes: n, reason: text, endsAt: now + n * 60_000 };
    });
    bus.notify(id, String(actorId));
    return out;
}

// Peine de prison d'un jugement : elle remplace une garde à vue en cours. Droits et durée vérifiés par le tribunal. Sans transaction.
function sentenceRaw({ judgeId, targetId, minutes, reason, judgment, now = Date.now() }) {
    const id = String(targetId);
    // Une autre peine du tribunal en cours : ce qu'il en reste s'ajoute
    const current = jailOf(id, now);
    const rest = current?.judgment ? current.ends_at - now : 0;
    removeCuffsRaw(id, cuffsOf(id, now)?.agent_id || "");
    db.prepare("UPDATE police_jail SET ends_at = ?, released_by = ? WHERE discord_id = ? AND ends_at > ?").run(now, String(judgeId), id, now);
    db.prepare("INSERT INTO police_jail (discord_id, agent_id, reason, started_at, ends_at, judgment) VALUES (?, ?, ?, ?, ?, ?)")
        .run(id, String(judgeId), reason, now, now + minutes * 60_000 + rest, judgment);
    bus.notify(id);
}

// staffId : libération sans être de la police (staff, juge ou caution payée)
function release({ actorId, targetId, staffId = "", now = Date.now() }) {
    if (!staffId) police.requireAgent(actorId, "jail");
    const row = jailOf(targetId, now);
    if (!row) throw new CompanyError(`${nameOf(targetId)} n'est pas en cellule.`);
    if (!staffId && row.judgment) throw new CompanyError(`${nameOf(targetId)} purge une peine du tribunal : seul un juge peut libérer.`);
    db.prepare("UPDATE police_jail SET ends_at = ?, released_by = ? WHERE id = ?").run(now, String(staffId || actorId), row.id);
    bus.notify(row.discord_id, String(actorId || ""));
    return { id: row.discord_id, name: nameOf(row.discord_id) };
}

const cells = (now = Date.now()) => db.prepare("SELECT * FROM police_jail WHERE ends_at > ? ORDER BY ends_at").all(now)
    .map((j) => ({ id: j.discord_id, name: nameOf(j.discord_id), reason: j.reason, agent: nameOf(j.agent_id), endsAt: j.ends_at }));
const cuffed = (now = Date.now()) => db.prepare("SELECT * FROM police_cuffs WHERE at > ? ORDER BY at").all(now - CUFF_MS)
    .map((c) => ({ id: c.discord_id, name: nameOf(c.discord_id), agent: nameOf(c.agent_id), at: c.at }));

// Personnage supprimé (staff). Sans transaction.
function forgetRaw(discordId) {
    db.prepare("DELETE FROM police_cuffs WHERE discord_id = ?").run(String(discordId));
    db.prepare("DELETE FROM police_jail WHERE discord_id = ?").run(String(discordId));
}

module.exports = { CUFFS, CUFF_MS, JAIL_MIN, JAIL_TOP, jailLimit, cuffsOf, jailOf, stateOf, cuff, uncuff, uncuffByStaff, jail, sentenceRaw, release, cells, cuffed, forgetRaw };
