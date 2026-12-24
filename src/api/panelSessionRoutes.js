// =========================================
// PANEL — POINTAGE « EN SESSION » (accueil du panel)
// -----------------------------------------
//   GET  /api/panel/session            mon état : pointé ou non, faim, soif, prochaine question
//   POST /api/panel/session/start      « Je suis en jeu »
//   POST /api/panel/session/stop       « Je quitte »
//   POST /api/panel/session/confirm    « Toujours en jeu ? » → oui
// Ces adresses restent ouvertes hors session (voir rpGate.js).
// Les règles sont dans src/session/presence.js.
// =========================================

const presence = require("../session/presence");
const inv = require("../inventory/inventory");
const ui = require("../utils/embeds").themed("session");
const { sendLog, sendDm } = require("./panelLog");

const SWEEP_MS = 60_000;

const duration = (ms) => {
    const minutes = Math.max(1, Math.round(ms / 60_000));
    const h = Math.floor(minutes / 60);
    return h ? `${h} h ${String(minutes % 60).padStart(2, "0")}` : `${minutes} min`;
};

function registerPanelSessionRoutes(app, { panelAuth, client }) {
    const handle = (fn) => async (req, res) => {
        try {
            await fn(req, res);
        } catch (error) {
            if (error instanceof presence.PresenceError || error instanceof inv.InventoryError) {
                return res.status(400).json({ error: error.message });
            }
            console.error("❌ Erreur pointage :", error);
            res.status(500).json({ error: "Erreur du serveur, réessaie." });
        }
    };
    const rpName = (id) => {
        const c = inv.getCharacter(id);
        return c ? { name: "🪪 Identité RP", value: inv.fullName(c), inline: true } : null;
    };

    app.get("/api/panel/session", panelAuth, handle(async (req, res) => {
        res.json(presence.stateOf(req.discordId));
    }));

    app.post("/api/panel/session/start", panelAuth, handle(async (req, res) => {
        if (!inv.getCharacter(req.discordId)) throw new inv.InventoryError("Crée d'abord ton personnage.");
        if (presence.checkIn(req.discordId)) {
            sendLog(client, { title: "🟢 Arrivée en jeu", memberId: req.discordId, fields: [rpName(req.discordId)] });
        }
        res.json({ ok: true, message: "Tu es en jeu : bon RP !", session: presence.stateOf(req.discordId) });
    }));

    app.post("/api/panel/session/stop", panelAuth, handle(async (req, res) => {
        const ms = presence.checkOut(req.discordId, "manual");
        if (ms !== null) {
            sendLog(client, {
                title: "🔴 Départ du jeu", memberId: req.discordId,
                fields: [rpName(req.discordId), { name: "⏱️ Durée", value: duration(ms), inline: true }]
            });
        }
        res.json({ ok: true, message: "Tu as quitté la session. À bientôt !", session: presence.stateOf(req.discordId) });
    }));

    app.post("/api/panel/session/confirm", panelAuth, handle(async (req, res) => {
        presence.confirm(req.discordId);
        res.json({ ok: true, session: presence.stateOf(req.discordId) });
    }));
}

// Toutes les minutes : rappels, dépointages automatiques, alertes faim / soif (MP Discord)
function runSweep(client, now = Date.now()) {
    const out = presence.sweep(now);
    const time = (ms) => `<t:${Math.floor(ms / 1000)}:t>`;
    for (const a of out.asks) {
        sendDm(client, a.id, { embeds: [ui.warning(
            "🎮 Toujours en jeu ?",
            `Confirme sur le panel After Story avant ${time(a.deadline)}, sinon tu seras dépointé automatiquement et le RP se verrouillera.`
        )] });
    }
    for (const e of out.ended) {
        sendDm(client, e.id, { embeds: [ui.info(
            "🔴 Dépointé automatiquement",
            "Tu n'as pas répondu à « Toujours en jeu ? ». Ta faim et ta soif ne baissent plus. Reclique sur « Je suis en jeu » sur le panel quand tu reviens."
        )] });
        sendLog(client, { title: "🔴 Départ du jeu (pas de réponse)", memberId: e.id, fields: [] });
    }
    for (const l of out.low) {
        sendDm(client, l.id, { embeds: [ui.warning(
            "🍔 Ton personnage a faim ou soif",
            `Faim ${l.hunger} %, soif ${l.thirst} %. Mange ou bois quelque chose depuis ton inventaire sur le panel.`
        )] });
    }
    for (const w of out.weakened) {
        sendDm(client, w.id, { embeds: [ui.warning(
            "😵 Ton personnage est affaibli",
            "Sa faim ou sa soif est à 0 %. Joue-le affaibli en RP (l'hôpital le voit dans ton dossier) et mange ou bois vite depuis ton inventaire."
        )] });
    }
    return out;
}

function startPresenceSweep(client) {
    const timer = setInterval(() => {
        try {
            runSweep(client);
        } catch (error) {
            console.error("❌ Pointage : vérification impossible :", error);
        }
    }, SWEEP_MS);
    timer.unref?.();
    return timer;
}

module.exports = { registerPanelSessionRoutes, startPresenceSweep, runSweep };
