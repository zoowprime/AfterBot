// =========================================
// APPELS VOCAUX ET AIRDROP ENTRE JOUEURS
// -----------------------------------------
// Appels : la voix passe directement d'un navigateur à l'autre (WebRTC).
// Le serveur ne fait que la « mise en relation » : il fait sonner l'autre
// téléphone et transmet les messages techniques (offre, réponse, ICE).
// Serveurs STUN/TURN : variables TURN_URLS, TURN_USERNAME, TURN_CREDENTIAL
// (facultatives ; sans TURN, certains réseaux 4G peuvent bloquer la voix).
//
// AirDrop : envoie une fiche contact à un autre joueur (par son numéro).
// =========================================

const crypto = require("crypto");
const { db } = require("../database/db");
const bank = require("../economy/bank");
const { emit, isOnline } = require("../api/live");
const { PhoneError, playerByNumber, cleanText } = require("./common");
const { pictureUrl } = require("./pictures");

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

// ---------- Appels en cours (en mémoire) ----------

const calls = new Map(); // id -> { id, from, to, state, at, answeredAt, timer }

const busy = (discordId) =>
    [...calls.values()].some((c) => c.from.discord_id === discordId || c.to.discord_id === discordId);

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
        db.prepare("INSERT INTO call_log (caller_id, callee_id, status, duration, at) VALUES (?, ?, ?, ?, ?)")
            .run(call.from.discord_id, call.to.discord_id, status, duration, call.at);
    } catch {
        // Un des deux joueurs a été réinitialisé pendant l'appel : rien à noter
    }
    emit([call.from.discord_id, call.to.discord_id], "recents", {});
}

// Termine un appel ; reason : ended | declined | missed | busy
function finish(call, reason, byId) {
    if (!calls.has(call.id)) return;
    calls.delete(call.id);
    clearTimeout(call.timer);
    const status = call.answeredAt ? "answered" : reason === "declined" ? "declined" : "missed";
    logCall(call, status);
    const data = { kind: "ended", callId: call.id, reason: call.answeredAt ? "ended" : reason };
    emit([call.from.discord_id, call.to.discord_id].filter((id) => id !== byId), "call", data);
    if (status === "missed") {
        emit(call.to.discord_id, "call", { kind: "missed", callId: call.id, from: call.from.phone_number, avatar: pictureUrl(call.from.discord_id) });
    }
}

function startCall(me, number) {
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
    if (!call || (call.from.discord_id !== me.discord_id && call.to.discord_id !== me.discord_id)) {
        throw new PhoneError("Cet appel est terminé.", 404);
    }
    return call;
}

const otherOf = (call, me) => (call.from.discord_id === me.discord_id ? call.to : call.from);

function answer(me, id) {
    const call = requireCall(me, id);
    if (call.to.discord_id !== me.discord_id) throw new PhoneError("Ce n'est pas votre appel.");
    if (call.state !== "ringing") return;
    call.state = "active";
    call.answeredAt = Date.now();
    clearTimeout(call.timer);
    call.timer = setTimeout(() => finish(call, "ended"), MAX_CALL_MS);
    emit(call.from.discord_id, "call", { kind: "answered", callId: call.id });
}

function hangUp(me, id) {
    const call = calls.get(String(id));
    if (!call) return;
    if (call.from.discord_id !== me.discord_id && call.to.discord_id !== me.discord_id) return;
    const declined = call.state === "ringing" && call.to.discord_id === me.discord_id;
    finish(call, declined ? "declined" : "missed", me.discord_id);
}

function signal(me, id, payload) {
    const call = requireCall(me, id);
    const text = JSON.stringify(payload ?? null);
    if (text.length > 30_000) throw new PhoneError("Signal trop gros.");
    emit(otherOf(call, me).discord_id, "call", { kind: "signal", callId: call.id, signal: payload });
}

// Appel qui sonne pour moi (si le téléphone vient de se rouvrir)
function ringingFor(me) {
    const call = [...calls.values()].find((c) => c.to.discord_id === me.discord_id && c.state === "ringing");
    return call ? { callId: call.id, from: call.from.phone_number, avatar: pictureUrl(call.from.discord_id) } : null;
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
                number: out ? l.callee_number : l.caller_number,
                picture: pictureUrl(out ? l.callee_id : l.caller_id),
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

module.exports = { registerCallRoutes };
