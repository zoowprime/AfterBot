// =========================================
// TEMPS RÉEL DU TÉLÉPHONE (« longue attente »)
// -----------------------------------------
// Chaque téléphone ouvert garde une requête GET /api/live en attente.
// Dès qu'il se passe quelque chose pour ce joueur (message, appel,
// AirDrop, Snapmatic…), la requête répond tout de suite avec l'évènement,
// et le téléphone en relance une autre. Sans évènement, elle répond
// vide au bout de 25 s.
// Fonctionne à travers la redirection /api du site Render (simple HTTP).
// Les évènements restent en mémoire : après un redémarrage du serveur,
// le téléphone recharge simplement tout (reset).
// =========================================

const crypto = require("crypto");

const BOOT = crypto.randomBytes(4).toString("hex");
const WAIT_MS = 25_000;
const KEEP_PER_PLAYER = 200;
const ONLINE_MS = 45_000;

let seq = 0;
const queues = new Map();   // discordId -> [{ seq, type, data }]
const waiters = new Map();  // discordId -> Set(fonction)
const lastSeen = new Map(); // discordId -> date de la dernière requête /live

// Envoie un évènement à un ou plusieurs joueurs (ids Discord)
function emit(ids, type, data = {}) {
    for (const id of new Set([].concat(ids).filter(Boolean).map(String))) {
        seq += 1;
        const queue = queues.get(id) || [];
        queue.push({ seq, type, data });
        if (queue.length > KEEP_PER_PLAYER) queue.splice(0, queue.length - KEEP_PER_PLAYER);
        queues.set(id, queue);
        for (const wake of waiters.get(id) || []) wake();
    }
}

// Joueurs dont le téléphone est ouvert en ce moment
function onlineIds() {
    const now = Date.now();
    const ids = new Set(waiters.keys());
    for (const [id, at] of lastSeen) if (now - at < ONLINE_MS) ids.add(id);
    return [...ids];
}

const isOnline = (id) => onlineIds().includes(String(id));

// Envoie à tous les téléphones ouverts (ex. nouvelle publication Snapmatic)
function emitAll(type, data = {}, exceptId = null) {
    emit(onlineIds().filter((id) => id !== String(exceptId)), type, data);
}

function forget(id) {
    queues.delete(String(id));
    lastSeen.delete(String(id));
}

function registerLiveRoutes(app, { auth }) {
    app.get("/api/live", auth, (req, res) => {
        const id = req.player.discord_id;
        lastSeen.set(id, Date.now());
        const after = Number(req.query.after);
        const queue = queues.get(id) || [];

        // Premier appel, serveur redémarré ou évènements perdus : on repart à zéro
        const oldest = queue.length ? queue[0].seq : seq + 1;
        if (req.query.boot !== BOOT || !Number.isFinite(after) || after > seq || after < oldest - 1) {
            return res.json({ boot: BOOT, cursor: seq, reset: true, events: [] });
        }

        const pending = () => (queues.get(id) || []).filter((e) => e.seq > after);
        if (pending().length) return res.json({ boot: BOOT, cursor: seq, events: pending() });

        let done = false;
        const set = waiters.get(id) || new Set();
        waiters.set(id, set);
        const finish = () => {
            if (done) return;
            done = true;
            clearTimeout(timer);
            set.delete(wake);
            if (!set.size) waiters.delete(id);
            lastSeen.set(id, Date.now());
        };
        // Petit délai : plusieurs évènements à la suite partent ensemble
        const wake = () => setTimeout(() => {
            if (done) return;
            finish();
            res.json({ boot: BOOT, cursor: seq, events: pending() });
        }, 40);
        const timer = setTimeout(() => {
            if (done) return;
            finish();
            res.json({ boot: BOOT, cursor: seq, events: [] });
        }, WAIT_MS);
        set.add(wake);
        res.on("close", finish);
    });
}

module.exports = { emit, emitAll, isOnline, onlineIds, forget, registerLiveRoutes };
