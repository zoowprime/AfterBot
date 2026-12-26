// =========================================
// VDPD : RADIO DES AGENTS
// -----------------------------------------
// Des canaux vocaux réservés aux agents en jeu, avec un journal (codes radio et messages courts).
// La voix passe directement d'un navigateur à l'autre (WebRTC, comme les appels de src/phone/calls.js) :
// chaque agent est relié à tous ceux de son canal, et son micro ne s'ouvre que pendant qu'il appuie pour parler.
// Le serveur sait qui est sur quel canal, qui parle, et transmet les messages techniques (signal).
// Un agent menotté, en cellule, hors du jeu ou dont le panel est fermé quitte la radio tout seul.
// Gardé en mémoire : rien n'est enregistré.
// =========================================

const company = require("../company/company");
const bus = require("../actions/panelBus");
const police = require("./police");
const custody = require("./custody");
const { CODES } = require("./codes");

const { CompanyError } = company;
const CHANNELS = [
    { id: "dispatch", name: "Général" },
    { id: "tac1", name: "Intervention 1" },
    { id: "tac2", name: "Intervention 2" },
    { id: "inv", name: "Enquêtes" }
];
const MAX_PER_CHANNEL = 12;         // chaque agent est relié à tous les autres : au-delà, le son saccade
const ALIVE_MS = 45_000;            // panel fermé : plus de nouvelles depuis ce délai
const TALK_MS = 60_000;             // micro resté ouvert par erreur
const LOG_MS = 60 * 60_000;
const LOG_MAX = 60;
const TEXT_MAX = 160;
const SIGNAL_MAX = 30_000;

const members = new Map();          // discordId → { id, name, rank, channel, talkingAt, seenAt, session }
let log = [];                       // { id, channel, agentId, name, rank, code, text, urgent, at }
const signals = new Map();          // discordId → [{ seq, from, session, to, data }]
let seq = Date.now();

const topic = (id) => `radio:${id}`;
const inChannel = (channel) => [...members.values()].filter((m) => m.channel === channel);
// Tous les agents en jeu voient qui est à la radio, même sans y être
const wakeAll = () => { for (const id of new Set([...members.keys(), ...police.onDuty()])) bus.wake(topic(id)); };
let version = Date.now();
const changed = () => { version += 1; wakeAll(); };

function drop(id) {
    const gone = members.delete(String(id));
    signals.delete(String(id));
    return gone;
}

function sweep(now = Date.now()) {
    let any = false;
    const duty = new Set(police.onDuty());
    for (const m of [...members.values()]) {
        if (now - m.seenAt > ALIVE_MS || !duty.has(m.id) || custody.cuffsOf(m.id) || custody.jailOf(m.id)) any = drop(m.id) || any;
        else if (m.talkingAt && now - m.talkingAt > TALK_MS) { m.talkingAt = 0; any = true; }
    }
    const kept = log.filter((l) => now - l.at < LOG_MS).slice(-LOG_MAX);
    log = kept;
    if (any) changed();
}

// session : identifiant de l'onglet ouvert ; rouvrir la radio ailleurs coupe l'ancienne
function join({ actorId, channel, session, now = Date.now() }) {
    const a = police.requireAgent(actorId);
    sweep(now);
    const c = CHANNELS.find((x) => x.id === channel);
    if (!c) throw new CompanyError("Ce canal n'existe pas.");
    if (inChannel(c.id).filter((m) => m.id !== a.id).length >= MAX_PER_CHANNEL) throw new CompanyError(`${c.name} est complet : ${MAX_PER_CHANNEL} agents au maximum.`);
    signals.set(a.id, []);
    members.set(a.id, { id: a.id, name: company.nameOf(a.id) || "Agent", rank: a.label, channel: c.id, talkingAt: 0, seenAt: now, session: String(session || "").slice(0, 40) });
    changed();
    return c;
}
function leave({ actorId, session = "" }) {
    const m = members.get(String(actorId));
    if (m && (!session || m.session === session) && drop(m.id)) changed();
}

function requireMember(actorId) {
    const m = members.get(String(actorId));
    if (!m) throw new CompanyError("Rejoins d'abord un canal.");
    return m;
}
function talk({ actorId, on, now = Date.now() }) {
    const m = requireMember(actorId);
    m.talkingAt = on ? now : 0;
    changed();
}

// code (de la liste CODES) ou texte court. Sans canal rejoint, le message part sur Général.
function say({ actorId, code = "", text = "", now = Date.now() }) {
    const a = police.requireAgent(actorId);
    const c = code ? CODES.find((x) => x.code === code) : null;
    if (code && !c) throw new CompanyError("Ce code radio n'existe pas.");
    const line = String(text || "").replace(/\s+/g, " ").trim().slice(0, TEXT_MAX) || c?.text || "";
    if (!line) throw new CompanyError("Écris un message.");
    const recent = log.filter((l) => l.agentId === a.id && now - l.at < 10_000).length;
    if (recent >= 6) throw new CompanyError("Doucement sur la radio : attends quelques secondes.");
    const entry = { id: ++seq, channel: members.get(a.id)?.channel || CHANNELS[0].id, agentId: a.id, name: company.nameOf(a.id) || "Agent", rank: a.label, code: c?.code || "", text: line, urgent: Boolean(c?.urgent), at: now };
    log = [...log, entry].slice(-LOG_MAX);
    changed();
    return entry;
}

function signal({ actorId, to, data }) {
    const me = requireMember(actorId);
    const other = members.get(String(to));
    if (!other || other.channel !== me.channel) return;
    if (JSON.stringify(data ?? null).length > SIGNAL_MAX) throw new CompanyError("Signal trop gros.");
    const list = signals.get(other.id) || [];
    list.push({ seq: ++seq, from: me.id, session: me.session, to: other.session, data });
    signals.set(other.id, list.slice(-200));
    bus.wake(topic(other.id));
}

// after : dernier signal reçu
function view({ actorId, session = "", after = 0, now = Date.now() }) {
    const a = police.requireAgent(actorId);
    const me = members.get(a.id);
    const mine = Boolean(me) && me.session === session;
    if (mine) me.seenAt = now;
    sweep(now);
    const list = mine ? signals.get(a.id) || [] : [];
    const fresh = list.filter((s) => s.seq > Number(after) && s.to === session);
    if (mine) signals.set(a.id, fresh);
    const channel = mine && members.has(a.id) ? me.channel : "";
    return {
        version, me: a.id, channel, now,
        channels: CHANNELS.map((c) => ({ ...c, members: inChannel(c.id).map((m) => ({ id: m.id, name: m.name, rank: m.rank, session: m.session, talking: Boolean(m.talkingAt) })) })),
        // Le journal de son canal ; une urgence s'entend sur tous
        log: log.filter((l) => l.channel === (channel || CHANNELS[0].id) || l.urgent),
        signals: fresh, last: fresh.length ? fresh[fresh.length - 1].seq : Number(after) || 0
    };
}
const upToDate = (actorId, known, after) => Number(known) === version && !(signals.get(String(actorId)) || []).some((s) => s.seq > Number(after));

const reset = () => { members.clear(); signals.clear(); log = []; };

module.exports = { CHANNELS, MAX_PER_CHANNEL, ALIVE_MS, topic, join, leave, talk, say, signal, view, upToDate, sweep, reset };
