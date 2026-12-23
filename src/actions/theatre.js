// =========================================
// BLOC OPÉRATOIRE EN DIRECT — inviter un joueur à regarder l'opération
// -----------------------------------------
// Le chirurgien mentionne le joueur concerné (le patient, un proche…). Son panel
// lui demande s'il veut voir l'opération ; s'il accepte, elle se rejoue chez lui
// en direct : le panel du chirurgien envoie ses gestes par petits paquets, le
// panel du spectateur les rejoue dans la même scène 3D.
// Le direct est seulement un AFFICHAGE : le résultat vient toujours de
// src/hospital/surgery.js, qui note les gestes envoyés à la fin.
// Gardé en mémoire : après un redémarrage du bot, l'opération se reprend
// (surgery.current) mais il faut réinviter.
// =========================================

const { db } = require("../database/db");
const company = require("../company/company");
const surgery = require("../hospital/surgery");
const presence = require("../session/presence");
const inv = require("../inventory/inventory");
const bus = require("./panelBus");

const { CompanyError } = company;

const MAX_GUESTS = 5;
const MAX_EVENTS = 4000;            // par phase
const KEEP_ENDED_MS = 90_000;       // le résultat reste visible un moment pour les spectateurs
const LOST_MS = 16 * 60_000;        // chirurgien parti sans rien dire (surgery.js abandonne à 15 min)
const STAGES = ["intro", "play", "between", "sending"];
const PHASES = 3;

const rooms = new Map(); // id de l'opération -> salle
let version = Date.now();

const nameOf = (id) => company.nameOf(id) || "Inconnu";

function touch(room) {
    version += 1;
    room.version = version;
    room.at = Date.now();
    bus.wake(`theatre:${room.id}`);
}

function sweep(now = Date.now()) {
    for (const room of rooms.values()) {
        if (room.ended ? now - room.endedAt > KEEP_ENDED_MS : now - room.at > LOST_MS) {
            rooms.delete(room.id);
            for (const g of room.guests.values()) bus.notify(g.id);
        }
    }
}

function requirePlaying(actorId, companyId, surgeryId) {
    const s = db.prepare("SELECT * FROM hospital_surgery WHERE id = ? AND company_id = ? AND actor_id = ? AND status = 'playing'")
        .get(Number(surgeryId), Number(companyId), String(actorId));
    if (!s) throw new CompanyError("Cette opération est terminée.");
    return s;
}

const guestsOut = (room) => [...(room?.guests.values() || [])].map((g) => ({ id: g.id, name: g.name, status: g.status, patient: g.patient }));

function invite({ actorId, companyId, surgeryId, playerIds }) {
    sweep();
    const s = requirePlaying(actorId, companyId, surgeryId);
    const ids = [...new Set((Array.isArray(playerIds) ? playerIds : []).map(String))].slice(0, MAX_GUESTS);
    const file = db.prepare("SELECT patient_id, patient_name FROM hospital_patients WHERE id = ?").get(s.file_id);
    let room = rooms.get(s.id);
    if (!room) {
        room = {
            id: s.id,
            surgeonId: String(actorId),
            surgeon: nameOf(actorId),
            hospital: company.getCompany(s.company_id)?.name || "Hôpital",
            patient: file?.patient_name || "Patient",
            operation: surgery.options().find((o) => o.id === s.operation)?.name || "Opération",
            params: JSON.parse(s.params),
            guests: new Map(),
            step: 0,
            stage: "intro",
            phases: Array.from({ length: PHASES }, () => ({ events: [], t: 0, done: false })),
            ended: null,
            endedAt: 0,
            at: Date.now(),
            version: 0
        };
    }
    const skipped = [];
    const added = [];
    for (const id of ids) {
        const c = inv.getCharacter(id);
        if (!c || id === String(actorId)) continue;
        const name = inv.fullName(c);
        if (!presence.isActive(id)) {
            skipped.push(name);
            continue;
        }
        const known = room.guests.get(id);
        if (known && ["pending", "watching"].includes(known.status)) continue;
        if (!known && room.guests.size >= MAX_GUESTS) throw new CompanyError(`${MAX_GUESTS} spectateurs au maximum.`);
        room.guests.set(id, { id, name, status: "pending", patient: id === file?.patient_id });
        added.push(id);
    }
    if (room.guests.size) rooms.set(room.id, room);
    if (added.length) touch(room);
    bus.notify(...added);
    return { guests: guestsOut(room), added: added.length, skipped };
}

const num = (v, lo, hi) => {
    const n = Number(v);
    return Number.isFinite(n) ? Math.max(lo, Math.min(hi, Math.round(n))) : null;
};

// Un geste : [t, "m"|"d", x, y] pointeur bougé / appuyé · [t, "u"] relâché · [t, "k", touche] flèche
function cleanEvent(e) {
    if (!Array.isArray(e)) return null;
    const t = num(e[0], 0, 600_000);
    if (t === null) return null;
    if (e[1] === "u") return [t, "u"];
    if (e[1] === "k") return surgery.KEYS.includes(e[2]) ? [t, "k", e[2]] : null;
    if (e[1] !== "m" && e[1] !== "d") return null;
    const x = num(e[2], -2000, 3000);
    const y = num(e[3], -2000, 3000);
    return x === null || y === null ? null : [t, e[1], x, y];
}

// Le panel du chirurgien envoie où il en est et ses derniers gestes ; il reçoit qui regarde
function push({ actorId, companyId, surgeryId, step, stage, t, events, done }) {
    const room = rooms.get(Number(surgeryId));
    if (!room || room.ended) {
        requirePlaying(actorId, companyId, surgeryId);
        return { guests: [] };
    }
    if (room.surgeonId !== String(actorId)) throw new CompanyError("Ce n'est pas ton opération.");
    const at = num(step, 0, PHASES - 1) ?? room.step;
    // Opération reprise depuis le début : les phases recommencent
    if (at < room.step) room.phases.forEach((p, i) => i >= at && Object.assign(p, { events: [], t: 0, done: false }));
    room.step = at;
    const phase = room.phases[at];
    if (STAGES.includes(stage)) {
        // La même phase rejouée (page rechargée) : on repart de zéro
        if (stage === "intro" && phase.t > 0) Object.assign(phase, { events: [], t: 0, done: false });
        room.stage = stage;
    }
    for (const e of (Array.isArray(events) ? events : []).slice(0, 500)) {
        const clean = cleanEvent(e);
        if (clean && phase.events.length < MAX_EVENTS) phase.events.push(clean);
    }
    phase.t = Math.max(phase.t, num(t, 0, 600_000) ?? 0);
    if (done) phase.done = true;
    touch(room);
    return { guests: guestsOut(room) };
}

// Fin de l'opération (appelé par la route, avec le résultat calculé par surgery.js)
function end(surgeryId, result) {
    const room = rooms.get(Number(surgeryId));
    if (!room || room.ended) return;
    room.ended = result
        ? { status: result.status, statusLabel: result.statusLabel, score: result.score, detail: result.detail, died: result.died }
        : { status: "abandoned", statusLabel: "Opération interrompue" };
    room.endedAt = Date.now();
    touch(room);
    for (const g of room.guests.values()) {
        if (g.status === "pending") g.status = "missed";
        bus.notify(g.id);
    }
}

/* ---------- Côté spectateur ---------- */

function guestRoom(discordId, surgeryId) {
    sweep();
    const room = rooms.get(Number(surgeryId));
    const guest = room?.guests.get(String(discordId));
    if (!guest) throw new CompanyError("Cette opération n'est plus visible.");
    return { room, guest };
}

function answer({ discordId, surgeryId, op }) {
    const { room, guest } = guestRoom(discordId, surgeryId);
    if (op === "accept") {
        if (room.ended) throw new CompanyError("L'opération est déjà terminée.");
        guest.status = "watching";
    } else if (op === "decline") {
        guest.status = guest.status === "watching" ? "left" : "declined";
    } else {
        throw new CompanyError("Action inconnue.");
    }
    touch(room);
    bus.notify(guest.id);
    return guest.status;
}

// Invitations à afficher sur le panel d'un joueur
function invitesOf(discordId) {
    sweep();
    const id = String(discordId);
    return [...rooms.values()]
        .filter((r) => !r.ended && ["pending", "watching"].includes(r.guests.get(id)?.status))
        .map((r) => ({
            id: r.id, surgeon: r.surgeon, hospital: r.hospital, operation: r.operation, patient: r.patient,
            forMe: r.guests.get(id).patient, watching: r.guests.get(id).status === "watching"
        }));
}

// Ce que voit le spectateur. from = gestes déjà reçus pour la phase « step »
function watch({ discordId, surgeryId, step = -1, from = 0 }) {
    const { room, guest } = guestRoom(discordId, surgeryId);
    if (guest.status !== "watching") throw new CompanyError("Tu ne regardes pas cette opération.");
    const same = Number(step) === room.step;
    const phase = room.phases[room.step];
    // from plus grand que ce qu'on a : la phase a recommencé, on renvoie tout
    const start = same && Number(from) <= phase.events.length ? Math.max(0, Number(from) || 0) : 0;
    return {
        version: room.version,
        id: room.id, surgeon: room.surgeon, hospital: room.hospital, patient: room.patient, operation: room.operation,
        params: room.params,
        step: room.step, stage: room.stage, t: phase.t, done: phase.done,
        from: start, events: phase.events.slice(start),
        // Fin des gestes de la phase d'avant (le spectateur a une seconde de retard)
        previous: !same && room.step > 0 && Number(step) === room.step - 1
            ? { events: room.phases[room.step - 1].events.slice(Math.max(0, Number(from) || 0)), t: room.phases[room.step - 1].t }
            : null,
        ended: room.ended,
        guests: guestsOut(room)
    };
}

const roomVersion = (surgeryId) => rooms.get(Number(surgeryId))?.version ?? -1;
const reset = () => rooms.clear();

module.exports = { MAX_GUESTS, invite, push, end, answer, invitesOf, watch, roomVersion, sweep, reset };
