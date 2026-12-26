// =========================================
// PANEL : CONTACTS (onglet Actions) : cambriolages et vols de véhicules
// -----------------------------------------
// Les règles sont dans src/heist/contacts.js. Monté par panelHeistRoutes.js, qui prête ses outils.
//   GET  /api/panel/contacts                 mes contacts et mes coups en cours
//   POST /api/panel/contacts/order           { kind: home | car, tier }   envoyer l'argent, recevoir l'info
//   POST /api/panel/contacts/abandon         { kind }                     laisser tomber (argent perdu)
//   POST /api/panel/contacts/burgle          { onSite: true }             entrer : la suite passe par /api/panel/heist
//   POST /api/panel/contacts/car/:op         begin { onSite } · open { method } · finish { score } · drop · deliver { onSite }
// =========================================

const contacts = require("../heist/contacts");
const { placeOf } = require("../heist/places");
const street = require("../illegal/street");
const { IllegalError } = require("../illegal/illegal");
const dispatch = require("../police/dispatch");
const bus = require("../actions/panelBus");
const ui = require("../utils/embeds");
const { sendLog, sendDm } = require("./panelLog");

function registerPanelContactRoutes(app, { panelAuth, client, handle, onSite, usd, watch, watchHeist }) {
    const DARK = 0x2b2d42;
    const log = (payload) => sendLog(client, { color: DARK, ...payload }).catch(() => false);
    const state = (req) => contacts.view(req.discordId);

    function warnPolice(id) {
        const j = contacts.byId(id);
        const a = contacts.alertOut(j);
        const place = contacts.spotOf(j);
        dispatch.raise({ kind: "car", ref: `car:${id}`, title: "Véhicule volé", detail: `${a.sectorName}, plaque ${a.plate}`, spot: { x: place.x, y: place.y, name: a.area } });
        for (const officer of street.policeOnDuty()) {
            bus.notify(officer);
            sendDm(client, officer, { embeds: [ui.info("🚨 Véhicule volé",
                `**${a.sectorName}**, plaque **${a.plate}**\nVolé ici : ${a.area}. Signalé <t:${Math.floor(a.at / 1000)}:t>.`)] });
        }
    }
    // Le vol est signalé quelques instants après la portière
    const watchCar = (j) => watch(`car:${j.id}`, j.data.alarmAt, () => {
        const now = contacts.byId(j.id);
        if (!contacts.alarmed(now, Date.now())) return;
        warnPolice(j.id);
    });

    app.get("/api/panel/contacts", panelAuth, handle((req, res) => {
        res.json(state(req));
    }));

    app.post("/api/panel/contacts/order", panelAuth, handle((req, res) => {
        const j = contacts.order({ discordId: req.discordId, kind: req.body?.kind, tier: req.body?.tier });
        log({ title: "📇 Contact payé", memberId: req.discordId, fields: [
            { name: "Contact", value: contacts.CONTACTS[j.kind].name, inline: true },
            { name: "Payé en liquide", value: usd(j.price), inline: true }] });
        res.json({ ok: true, ...state(req) });
    }));

    app.post("/api/panel/contacts/abandon", panelAuth, handle((req, res) => {
        contacts.abandon({ discordId: req.discordId, kind: req.body?.kind });
        res.json({ ok: true, ...state(req) });
    }));

    app.post("/api/panel/contacts/burgle", panelAuth, handle((req, res) => {
        onSite(req);
        const h = contacts.burgle({ discordId: req.discordId });
        watchHeist(h);
        const place = placeOf(h.place);
        log({ title: "🏠 Cambriolage en cours", memberId: req.discordId, fields: [
            { name: "Lieu", value: `${place.name} (${place.area})`, inline: true },
            { name: "À vérifier", value: "L'équipe doit être devant en jeu.", inline: false }] });
        res.json({ ok: true, ...state(req) });
    }));

    app.post("/api/panel/contacts/car/:op", panelAuth, handle((req, res) => {
        const b = req.body || {};
        const me = { discordId: req.discordId };
        const op = req.params.op;
        let out = {};
        if (op === "begin") {
            onSite(req);
            const job = contacts.view(req.discordId).contacts.find((c) => c.kind === "car").job;
            contacts.begin(me);
            log({ title: "🚗 Vol de véhicule en cours", memberId: req.discordId, fields: [
                { name: "Véhicule", value: `${job.car.label} (${job.car.plate})`, inline: true },
                { name: "Lieu", value: `${job.place.name} (${job.place.area})`, inline: true },
                { name: "À vérifier", value: "Le joueur doit être sur place en jeu.", inline: false }] });
        } else if (op === "open") out = { game: contacts.open({ ...me, method: b.method }) };
        else if (op === "finish") {
            out = { result: contacts.finish({ ...me, score: b.score }) };
            watchCar(contacts.currentOf(req.discordId, "car"));
        } else if (op === "drop") contacts.drop(me);
        else if (op === "deliver") {
            onSite(req);
            const { job, total, hot, care } = contacts.deliver(me);
            log({ title: "🚗 Véhicule volé livré", memberId: req.discordId, fields: [
                { name: "Plaque", value: job.data.plate, inline: true }, { name: "Vendu", value: usd(total), inline: true }] });
            out = { sold: { total, hot, care } };
        } else throw new IllegalError("Adresse inconnue.");
        res.json({ ok: true, ...out, ...state(req) });
    }));
}

module.exports = { registerPanelContactRoutes };
