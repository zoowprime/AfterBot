// =========================================
// PANEL : BRAQUAGES (onglet Actions)
// -----------------------------------------
// Fermé hors session comme tout le RP (rpGate). Les règles sont dans src/heist/.
//   GET  /api/panel/heist                 les lieux, ou mon braquage en cours
//   POST /api/panel/heist                 { place, onSite: true }   lancer
//   POST /api/panel/heist/join            { code, onSite: true }    rejoindre une équipe
//   POST /api/panel/heist/pawn            { pawn, item, quantity, onSite: true }   revendre des bijoux ou des objets volés
//   POST /api/panel/heist/:id/:op         search { spot } · search-end { spot } · open { target, method }
//                                         finish { target, score | code } · drop · leave
// Braquage : l'alarme part ALARM_MS après le début, même si l'équipe est déjà loin.
// Cambriolage : même adresses, une fois entré par un contact (panelContactRoutes.js) ; l'heure de l'alarme bouge.
// =========================================

const heist = require("../heist/heist");
const street = require("../illegal/street");
const { placeOf } = require("../heist/places");
const { IllegalError } = require("../illegal/illegal");
const { formatMoney } = require("../economy/bank");
const bus = require("../actions/panelBus");
const dispatch = require("../police/dispatch");
const ui = require("../utils/embeds");
const { sendLog, sendDm } = require("./panelLog");
const { registerPanelContactRoutes } = require("./panelContactRoutes");

const usd = (n) => formatMoney(n * 100);

function registerPanelHeistRoutes(app, { panelAuth, client }) {
    const handle = (fn) => async (req, res) => {
        try {
            await fn(req, res);
        } catch (error) {
            if (error instanceof IllegalError) return res.status(400).json({ error: error.message });
            console.error("❌ Erreur braquage :", error);
            res.status(500).json({ error: "Erreur du serveur, réessaie." });
        }
    };

    // Policiers en jeu : carte en direct sur le panel et message privé
    function warnPolice(id) {
        const h = heist.byId(id);
        const a = heist.alertOut(h);
        const title = a.kind === "burglary" ? "Cambriolage signalé" : a.door ? "Salle des coffres forcée" : "Braquage en cours";
        const place = placeOf(h.place);
        dispatch.raise({ kind: a.kind, ref: `heist:${h.id}`, title, detail: `${a.sectorName}, ${a.area}`, spot: { x: place.x, y: place.y, name: a.sectorName } });
        for (const officer of street.policeOnDuty()) {
            bus.notify(officer);
            sendDm(client, officer, { embeds: [ui.info(`🚨 ${title}`,
                `**${a.sectorName}**, ${a.area}\n${a.type}. ${a.kind === "burglary" ? "Appel reçu" : "Alarme déclenchée"} <t:${Math.floor(a.at / 1000)}:t>.`)] });
        }
    }

    const later = (at, fn) => setTimeout(() => {
        try {
            fn();
        } catch (error) {
            console.error("❌ Erreur braquage (minuterie) :", error);
        }
    }, Math.max(0, at - Date.now())).unref();

    function logEnd(id) {
        const h = heist.byId(id);
        sendLog(client, { title: heist.isHome(h) ? "🏠 Cambriolage terminé" : "🏦 Braquage terminé", color: 0x2b2d42, memberId: h.leader, fields: [
            { name: "Lieu", value: placeOf(h.place).name, inline: true },
            { name: "Butin", value: `${usd(h.cash)}${h.jewels ? `, ${h.jewels} bijoux` : ""}${h.goods ? `, ${h.goods} objets` : ""}`, inline: true },
            { name: "Équipe", value: heist.crewOf(id).map((c) => `<@${c.discord_id}>`).join(", "), inline: false }] }).catch(() => false);
    }
    // Alarme et fin de temps
    // Une alerte à venir, qui peut avancer : seul le dernier rendez-vous compte, et elle ne part qu'une fois
    const waiting = new Map(); // nom → { at, timer }
    function watch(name, at, fn) {
        const old = waiting.get(name);
        if (!at || old?.at === at || (old && old.at <= Date.now())) return;
        clearTimeout(old?.timer);
        waiting.set(name, { at, timer: later(at, fn) });
    }
    const watchAlarm = (h) => watch(`heist:${h.id}`, heist.alarmOf(h), () => {
        if (heist.alarmed(heist.byId(h.id))) warnPolice(h.id);
    });
    function schedule(h) {
        if (heist.alarmOf(h) > Date.now()) watchAlarm(h);
        later(h.ends_at, () => {
            if (!heist.byId(h.id).closed_at) logEnd(h.id);
            waiting.delete(`heist:${h.id}`);
        });
    }
    for (const h of heist.running()) schedule(h); // après un redémarrage du bot

    const onSite = (req) => {
        if (req.body?.onSite !== true) throw new IllegalError("Confirme que tu es bien sur place en jeu.");
    };
    const state = (req) => heist.view(req.discordId);

    app.get("/api/panel/heist", panelAuth, handle((req, res) => {
        res.json(state(req));
    }));

    app.post("/api/panel/heist", panelAuth, handle((req, res) => {
        onSite(req);
        const h = heist.start({ discordId: req.discordId, place: req.body?.place, police: street.policeOnDuty().length });
        schedule(h);
        const place = placeOf(h.place);
        sendLog(client, { title: "🏦 Braquage en cours", color: 0x2b2d42, memberId: req.discordId, fields: [
            { name: "Lieu annoncé", value: `${place.name} (${place.area})`, inline: true },
            { name: "À vérifier", value: "L'équipe doit être sur place en jeu.", inline: false }] }).catch(() => false);
        res.json({ ok: true, ...state(req) });
    }));

    app.post("/api/panel/heist/join", panelAuth, handle((req, res) => {
        onSite(req);
        heist.join({ discordId: req.discordId, code: req.body?.code });
        res.json({ ok: true, ...state(req) });
    }));

    app.post("/api/panel/heist/pawn", panelAuth, handle((req, res) => {
        onSite(req);
        const out = heist.pawn({ discordId: req.discordId, pawn: req.body?.pawn, item: req.body?.item, quantity: req.body?.quantity });
        res.json({ ok: true, message: `${out.quantity} × ${out.name} : ${usd(out.total)}.`, total: out.total, ...state(req) });
    }));

    app.post("/api/panel/heist/:id/:op", panelAuth, handle((req, res) => {
        const b = req.body || {};
        const args = { discordId: req.discordId, heistId: req.params.id };
        const op = req.params.op;
        let out = {};
        if (op === "search") out = { ms: heist.search({ ...args, spot: b.spot }).ms };
        else if (op === "search-end") out = { found: heist.searchEnd({ ...args, spot: b.spot }).found };
        else if (op === "open") {
            const { heist: h, game } = heist.open({ ...args, target: b.target, method: b.method });
            if (heist.isHome(h)) watchAlarm(h);
            out = { game };
        }
        else if (op === "finish") {
            const { heist: h, ...result } = heist.finish({ ...args, target: b.target, score: b.score, code: b.code });
            if (heist.isHome(h)) watchAlarm(h);
            else if (result.door) warnPolice(h.id);
            out = { result };
        } else if (op === "drop") heist.drop(args);
        else if (op === "leave") {
            if (heist.leave(args).over) logEnd(Number(req.params.id));
        } else return res.status(404).json({ error: "Adresse inconnue." });
        res.json({ ok: true, ...out, ...state(req) });
    }));

    registerPanelContactRoutes(app, { panelAuth, client, handle, onSite, usd, watch, watchHeist: schedule });
}

module.exports = { registerPanelHeistRoutes };
