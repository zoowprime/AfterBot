// =========================================
// PANEL : COMA ET URGENCES DES MÉDECINS
// -----------------------------------------
//   GET  /api/panel/coma                      causes, endroits du corps, joueurs en jeu
//   POST /api/panel/coma                      { targetId, spot: { x, y, name }, cause, zone, detail }
//   POST /api/panel/emergencies/:id/take      je m'en occupe : l'alerte quitte la carte
//   POST /api/panel/emergencies/:id/wake      { text }  réveiller la personne, et recevoir les indices
// La liste des urgences arrive par le direct (GET /api/panel/rp/live, « emergencies »).
// Règles : src/hospital/coma.js et clues.js. Fermé hors session (rpGate).
// =========================================

const { CompanyError } = require("../company/company");
const coma = require("../hospital/coma");
const clues = require("../hospital/clues");
const roleplay = require("../actions/roleplay");
const calls = require("../phone/calls");
const live = require("./live");
const ui = require("../utils/embeds").themed("hopital");
const { sendLog, sendDm } = require("./panelLog");

const GREEN = 0x2fd47a;

function registerPanelComaRoutes(app, { panelAuth, client }) {
    const handle = (fn) => async (req, res) => {
        try {
            await fn(req, res, req.discordId);
        } catch (error) {
            if (error instanceof CompanyError) return res.status(400).json({ error: error.message.replace(/\*\*/g, "") });
            console.error("❌ Erreur urgences :", error);
            res.status(500).json({ error: "Erreur du serveur, réessaie." });
        }
    };
    const field = (name, value) => ({ name, value: String(value), inline: true });
    const dm = (id, title, text) => sendDm(client, id, { embeds: [ui.info(title, text)] }).catch(() => false);

    app.get("/api/panel/coma", panelAuth, handle((req, res, id) => {
        res.json({ causes: clues.causesOut(), zones: clues.zonesOut(), detailMax: coma.DETAIL_MAX, people: roleplay.people(id).filter((p) => !coma.activeOf(p.id)) });
    }));

    app.post("/api/panel/coma", panelAuth, handle((req, res, id) => {
        const b = req.body || {};
        const c = coma.put({ actorId: id, targetId: b.targetId, spot: b.spot, cause: b.cause, zone: b.zone, detail: b.detail });
        calls.dropFor(c.victimId);
        live.emit(c.victimId, "bank", {}); // son téléphone revérifie son état tout de suite
        sendLog(client, {
            title: "🟢 Joueur mis dans le coma", color: GREEN, memberId: id,
            fields: [
                field("🎯 Victime", `<@${c.victimId}> (${c.name})`), field("📍 Lieu", c.place), field("🩸 Raison", [c.cause, c.zone].filter(Boolean).join(", ")),
                ...(c.detail ? [{ name: "📝 Précisions", value: c.detail, inline: false }] : [])
            ]
        }).catch(() => false);
        dm(c.victimId, "Tu es dans le coma", `Attends les médecins sur place, sans bouger. Fin au plus tard <t:${Math.floor(c.endsAt / 1000)}:R>. Ton téléphone et tes actions sont bloqués jusque-là.`);
        res.json({ ok: true, medics: c.medics, message: c.medics ? `${c.name} est dans le coma. Les médecins sont prévenus.` : `${c.name} est dans le coma. Aucun médecin n'est en jeu pour l'instant.` });
    }));

    app.post("/api/panel/emergencies/:id/take", panelAuth, handle((req, res, id) => {
        const e = coma.take({ actorId: id, id: req.params.id });
        res.json({ ok: true, message: `Urgence prise en charge par ${e.takenBy}.`, emergency: e });
    }));

    app.post("/api/panel/emergencies/:id/wake", panelAuth, handle((req, res, id) => {
        const w = coma.wake({ actorId: id, id: req.params.id, text: req.body?.text });
        // Le geste dans le chat RP : le joueur réveillé est mentionné. Chat plein ou joueur parti : le réveil compte quand même
        try {
            roleplay.say({ discordId: id, kind: "do", text: w.text, targetId: w.victimId });
        } catch (error) {
            if (!(error instanceof roleplay.RoleplayError)) throw error;
        }
        live.emit(w.victimId, "bank", {});
        dm(w.victimId, "Tu te réveilles", `**${w.by}** est à côté de toi. Ton personnage a tout oublié des 15 minutes avant son coma. Retourne sur le panel et joue la suite des soins.`);
        sendLog(client, { title: "🩺 Joueur réveillé du coma", color: GREEN, memberId: id, fields: [field("🧑 Patient", `<@${w.victimId}> (${w.name})`), field("📍 Lieu", w.place)] }).catch(() => false);
        res.json({ ok: true, message: `${w.name} se réveille.`, woken: { id: w.id, name: w.name, clues: w.clues } });
    }));
}

module.exports = { registerPanelComaRoutes };
