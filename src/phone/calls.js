// =========================================
// APPELS VOCAUX ET AIRDROP ENTRE JOUEURS
// -----------------------------------------
// Appels : la voix passe directement d'un navigateur à l'autre (WebRTC).
// Le serveur ne fait que la « mise en relation » : il fait sonner l'autre
// téléphone et transmet les messages techniques (offre, réponse, ICE).
// Serveurs STUN/TURN : variables TURN_URLS, TURN_USERNAME, TURN_CREDENTIAL
// (facultatives ; sans TURN, certains réseaux 4G peuvent bloquer la voix).
//
// Numéro de service (911, 912 : services.js) : il sonne chez tous les membres du service en jeu, le premier
// qui décroche a l'appel et ça s'arrête chez les autres. Celui qui appelle ne voit que le service.
//
// AirDrop : envoie une fiche contact à un autre joueur (par son numéro).
// =========================================

const crypto = require("crypto");
const { db } = require("../database/db");
const bank = require("../economy/bank");
const { emit, isOnline } = require("../api/live");
const { PhoneError, playerByNumber, cleanText } = require("./common");
const { pictureUrl } = require("./pictures");
const services = require("./services");

const RING_MS = 35_000;
const MAX_CALL_MS = 3 * 3600_000;
const PHOTO_MAX = 250_000;

db.exec(`
    CREATE TABLE IF NOT EXISTS call_log (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        caller_id   TEXT NOT NULL REFERENCES players(discord_id) ON DELETE CASCADE,
        callee_id   TEXT NOT NULL REFERENCES players(discord_id) ON DELETE CASCADE,
        status      TEXT NOT NULL,          -- answered | missed | declined
        duration    INTEGER NOT NULL DEFAULT 0,
        at          INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_call_log_caller ON call_log(caller_id, at DESC);
    CREATE INDEX IF NOT EXISTS idx_call_log_callee ON call_log(callee_id, at DESC);
    CREATE TABLE IF NOT EXISTS phone_prefs (
        discord_id          TEXT PRIMARY KEY REFERENCES players(discord_id) ON DELETE CASCADE,
        recents_cleared_at  INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS airdrops (
        id       INTEGER PRIMARY KEY AUTOINCREMENT,
        from_id  TEXT NOT NULL REFERENCES players(discord_id) ON DELETE CASCADE,
        to_id    TEXT NOT NULL REFERENCES players(discord_id) ON DELETE CASCADE,
        card     TEXT NOT NULL,
        at       INTEGER NOT NULL
    );
`);

// Appels passés à un service : son numéro (sinon vide)
if (!db.prepare("PRAGMA table_info(call_log)").all().some((c) => c.name === "service")) {
    db.exec("ALTER TABLE call_log ADD COLUMN service TEXT NOT NULL DEFAULT ''");
}

// ---------- Appels en cours (en mémoire) ----------

// to : celui qui est appelé. Service : vide tant que personne n'a décroché, et ringing = ceux chez qui ça sonne
const calls = new Map(); // id -> { id, from, to, service, ringing, state, at, answeredAt, timer }

const calledIds = (c) => (c.to ? [c.to.discord_id] : c.ringing);
const busy = (discordId) =>
    [...calls.values()].some((c) => c.from.discord_id === discordId || calledIds(c).includes(discordId));

function iceServers() {
    const list = [{ urls: ["stun:stun.l.google.com:19302", "stun:stun1.l.google.com:19302"] }];
    const urls = String(process.env.TURN_URLS || "").split(",").map((u) => u.trim()).filter(Boolean);
    if (urls.length) {
        list.push({ urls, username: process.env.TURN_USERNAME || "", credential: process.env.TURN_CREDENTIAL || "" });
    }
    return list;
}

function logCall(call, status) {
    const duration = call.answeredAt ? Math.round((Date.now() - call.answeredAt) / 1000) : 0;
    try {
        // Service sans réponse : la ligne ne concerne que celui qui a appelé
        db.prepare("INSERT INTO call_log (caller_id, callee_id, status, duration, at, service) VALUES (?, ?, ?, ?, ?, ?)")
            .run(call.from.discord_id, (call.to || call.from).discord_id, status, duration, call.at, call.service?.number || "");
    } catch {
        // Un des deux joueurs a été réinitialisé pendant l'appel : rien à noter
    }
    emit([call.from.discord_id, ...calledIds(call)], "recents", {});
}

const serviceOut = (call) => (call.service ? { number: call.service.number, name: services.nameOf(call.service) } : undefined);

// Téléphone et AfterPad sonnent ensemble : dès que l'un répond ou refuse, l'autre se tait
const elsewhere = (discordId, call) => emit(discordId, "call", { kind: "elsewhere", callId: call.id });

// Termine un appel ; reason : ended | declined | missed | busy
function finish(call, reason, byId) {
    if (!calls.has(call.id)) return;
    calls.delete(call.id);
    clearTimeout(call.timer);
    const status = call.answeredAt ? "answered" : reason === "declined" ? "declined" : "missed";
    logCall(call, status);
    const data = { kind: "ended", callId: call.id, reason: call.answeredAt ? "ended" : reason };
    emit([call.from.discord_id, ...calledIds(call)].filter((id) => id !== byId), "call", data);
    if (byId) elsewhere(byId, call);
    if (status === "missed" && !call.service) {
        emit(call.to.discord_id, "call", { kind: "missed", callId: call.id, from: call.from.phone_number, avatar: pictureUrl(call.from.discord_id) });
    }
    if (status !== "answered" && call.service) missedService(call.from, call.service);
}

// Personne n'a répondu : l'appel manqué s'écrit dans la discussion du service, toute l'équipe le voit
function missedService(from, service) {
    require("./messages").missedCall(from, service);
}

function startServiceCall(me, service) {
    if (!services.exists(service)) throw new PhoneError("Ce service n'existe pas encore en ville.");
    if (busy(me.discord_id)) throw new PhoneError("Un appel est déjà en cours.");
    const duty = services.onDuty(service).filter((id) => id !== me.discord_id && isOnline(id));
    const ringing = duty.filter((id) => !busy(id));
    const call = { id: crypto.randomBytes(9).toString("base64url"), from: me, to: null, service, ringing, state: "ringing", at: Date.now() };
    if (!ringing.length) {
        logCall(call, "missed");
        missedService(me, service);
        return { status: duty.length ? "busy" : "unavailable", service: serviceOut(call) };
    }
    calls.set(call.id, call);
    call.timer = setTimeout(() => finish(call, "missed"), RING_MS);
    emit(ringing, "call", { kind: "incoming", callId: call.id, from: me.phone_number, avatar: pictureUrl(me.discord_id), service: serviceOut(call) });
    return { status: "ringing", callId: call.id, service: serviceOut(call) };
}

function startCall(me, number) {
    const service = services.byNumber(number);
    if (service) return startServiceCall(me, service);
    const to = playerByNumber(number);
    if (to.discord_id === me.discord_id) throw new PhoneError("Vous ne pouvez pas vous appeler vous-même.");
    if (busy(me.discord_id)) throw new PhoneError("Un appel est déjà en cours.");

    const call = { id: crypto.randomBytes(9).toString("base64url"), from: me, to, state: "ringing", at: Date.now() };
    // Téléphone éteint ou déjà en ligne : l'appel n'aboutit pas
    if (!isOnline(to.discord_id) || busy(to.discord_id)) {
        const reason = busy(to.discord_id) ? "busy" : "unavailable";
        logCall(call, "missed");
        emit(to.discord_id, "call", { kind: "missed", callId: call.id, from: me.phone_number, avatar: pictureUrl(me.discord_id) });
        return { status: reason, avatar: pictureUrl(to.discord_id) };
    }
    calls.set(call.id, call);
    call.timer = setTimeout(() => finish(call, "missed"), RING_MS);
    emit(to.discord_id, "call", { kind: "incoming", callId: call.id, from: me.phone_number, avatar: pictureUrl(me.discord_id) });
    return { status: "ringing", callId: call.id, avatar: pictureUrl(to.discord_id) };
}

function requireCall(me, id) {
    const call = calls.get(String(id));
    if (!call || (call.from.discord_id !== me.discord_id && !calledIds(call).includes(me.discord_id))) {
        throw new PhoneError("Cet appel est terminé.", 404);
    }
    return call;
}

const otherOf = (call, me) => (call.from.discord_id === me.discord_id ? call.to : call.from);

function answer(me, id) {
    const call = requireCall(me, id);
    if (!calledIds(call).includes(me.discord_id)) throw new PhoneError("Ce n'est pas votre appel.");
    if (call.state !== "ringing") return;
    if (call.service) {
        // Le premier qui décroche a l'appel : ça s'arrête chez les autres
        const others = call.ringing.filter((id) => id !== me.discord_id);
        call.to = me;
        emit(others, "call", { kind: "ended", callId: call.id, reason: "taken" });
    }
    call.state = "active";
    call.answeredAt = Date.now();
    clearTimeout(call.timer);
    call.timer = setTimeout(() => finish(call, "ended"), MAX_CALL_MS);
    emit(call.from.discord_id, "call", { kind: "answered", callId: call.id });
    elsewhere(me.discord_id, call);
}

function hangUp(me, id) {
    const call = calls.get(String(id));
    if (!call) return;
    if (call.from.discord_id !== me.discord_id && !calledIds(call).includes(me.discord_id)) return;
    // Un membre du service refuse : ça continue de sonner chez les autres
    if (call.service && call.state === "ringing" && call.from.discord_id !== me.discord_id) {
        call.ringing = call.ringing.filter((id) => id !== me.discord_id);
        if (!call.ringing.length) finish(call, "missed");
        return;
    }
    const declined = call.state === "ringing" && call.to?.discord_id === me.discord_id;
    finish(call, declined ? "declined" : "missed", me.discord_id);
}

function signal(me, id, payload) {
    const call = requireCall(me, id);
    if (!call.to) return;
    const text = JSON.stringify(payload ?? null);
    if (text.length > 30_000) throw new PhoneError("Signal trop gros.");
    emit(otherOf(call, me).discord_id, "call", { kind: "signal", callId: call.id, signal: payload });
}

// Appel qui sonne pour moi (si le téléphone vient de se rouvrir)
function ringingFor(me) {
    const call = [...calls.values()].find((c) => c.state === "ringing" && calledIds(c).includes(me.discord_id));
    return call ? { callId: call.id, from: call.from.phone_number, avatar: pictureUrl(call.from.discord_id), service: serviceOut(call) } : null;
}

// Mis en cellule ou menotté : son appel s'arrête
function dropFor(discordId) {
    for (const call of [...calls.values()]) {
        if (call.from.discord_id === String(discordId) || calledIds(call).includes(String(discordId))) hangUp({ discord_id: String(discordId) }, call.id);
    }
    emit(String(discordId), "call", { kind: "dropped" });
}

function recents(me) {
    const cleared = db.prepare("SELECT recents_cleared_at AS t FROM phone_prefs WHERE discord_id = ?").get(me.discord_id)?.t || 0;
    return db.prepare(`
        SELECT l.*, pc.phone_number AS caller_number, pe.phone_number AS callee_number FROM call_log l
        JOIN players pc ON pc.discord_id = l.caller_id
        JOIN players pe ON pe.discord_id = l.callee_id
        WHERE (l.caller_id = ? OR l.callee_id = ?) AND l.at > ?
        ORDER BY l.at DESC LIMIT 100`).all(me.discord_id, me.discord_id, cleared)
        .map((l) => {
            const out = l.caller_id === me.discord_id;
            return {
                id: String(l.id),
                number: out ? l.service || l.callee_number : l.caller_number,
                picture: out && l.service ? null : pictureUrl(out ? l.callee_id : l.caller_id),
                direction: out ? "out" : l.status === "answered" ? "in" : "missed",
                duration: l.duration,
                at: l.at
            };
        });
}

// ---------- AirDrop ----------

function cleanCard(card) {
    const c = card || {};
    const photo = typeof c.photo === "string" && c.photo.startsWith("data:image/") && c.photo.length <= PHOTO_MAX ? c.photo : null;
    return {
        firstName: cleanText(c.firstName, 40),
        lastName: cleanText(c.lastName, 40),
        company: cleanText(c.company, 60),
        address: cleanText(c.address, 120),
        email: cleanText(c.email, 80),
        phone: cleanText(c.phone, 12),
        photo
    };
}

function airdropSend(me, number, card) {
    const to = playerByNumber(number);
    if (to.discord_id === me.discord_id) throw new PhoneError("C'est votre propre numéro.");
    const clean = cleanCard(card);
    if (!clean.phone) throw new PhoneError("Fiche sans numéro.");
    const pending = db.prepare("SELECT COUNT(*) AS n FROM airdrops WHERE to_id = ?").get(to.discord_id).n;
    if (pending >= 30) throw new PhoneError("Ce joueur a trop de fiches en attente.");
    db.prepare("INSERT INTO airdrops (from_id, to_id, card, at) VALUES (?, ?, ?, ?)")
        .run(me.discord_id, to.discord_id, JSON.stringify(clean), Date.now());
    emit(to.discord_id, "airdrop", { fromName: bank.fullName(me), avatar: pictureUrl(me.discord_id) });
}

function airdropInbox(me) {
    return db.prepare(`
        SELECT a.*, p.phone_number, p.first_name, p.last_name FROM airdrops a
        JOIN players p ON p.discord_id = a.from_id
        WHERE a.to_id = ? ORDER BY a.at`).all(me.discord_id)
        .map((a) => ({
            id: String(a.id),
            from: a.phone_number,
            fromName: `${a.first_name} ${a.last_name}`.trim(),
            card: JSON.parse(a.card),
            at: a.at
        }));
}

// ---------- Adresses /api/calls et /api/airdrop ----------

function registerCallRoutes(app, { auth, handle }) {
    app.get("/api/services", auth, (req, res) => {
        res.json({ services: services.list() });
    });
    app.get("/api/calls/config", auth, (req, res) => {
        res.json({ iceServers: iceServers(), ringing: ringingFor(req.player) });
    });
    app.get("/api/calls/recents", auth, (req, res) => {
        res.json({ recents: recents(req.player) });
    });
    app.delete("/api/calls/recents", auth, (req, res) => {
        db.prepare(`INSERT INTO phone_prefs (discord_id, recents_cleared_at) VALUES (?, ?)
            ON CONFLICT(discord_id) DO UPDATE SET recents_cleared_at = excluded.recents_cleared_at`)
            .run(req.player.discord_id, Date.now());
        res.json({ recents: [] });
    });
    app.post("/api/calls", auth, handle((req, res) => {
        res.json(startCall(req.player, req.body?.number));
    }));
    app.post("/api/calls/:id/answer", auth, handle((req, res) => {
        answer(req.player, req.params.id);
        res.json({ ok: true });
    }));
    app.post("/api/calls/:id/end", auth, handle((req, res) => {
        hangUp(req.player, req.params.id);
        res.json({ ok: true });
    }));
    app.post("/api/calls/:id/signal", auth, handle((req, res) => {
        signal(req.player, req.params.id, req.body?.signal);
        res.json({ ok: true });
    }));

    app.get("/api/airdrop", auth, (req, res) => {
        res.json({ inbox: airdropInbox(req.player) });
    });
    app.post("/api/airdrop", auth, handle((req, res) => {
        airdropSend(req.player, req.body?.to, req.body?.card);
        res.json({ ok: true });
    }));
    app.delete("/api/airdrop/:id", auth, (req, res) => {
        db.prepare("DELETE FROM airdrops WHERE id = ? AND to_id = ?").run(Number(req.params.id), req.player.discord_id);
        res.json({ inbox: airdropInbox(req.player) });
    });
}

module.exports = { registerCallRoutes, dropFor };
