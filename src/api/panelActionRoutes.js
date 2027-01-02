// =========================================
// PANEL — ONGLET ACTIONS
// -----------------------------------------
//   GET  /api/panel/actions                    ce que j'ai le droit de voir (mon entreprise, ma faction)
//   POST /api/panel/npc-requests/:id/:op       répondre à un PNJ : accept, refuse, counter { price }, finish, drop
//   GET  /api/panel/rp/live?after=             chat RP + objets reçus + invitations au bloc + alertes du VDPD (attend un changement, 25 s max)
//   POST /api/panel/received/:id/close         fermer « Un tel t'a donné … » (la croix)
//   GET  /api/panel/rp/people                  joueurs en jeu qu'on peut mentionner
//   POST /api/panel/rp/messages                { kind: me|do, text, targetId? }
//   POST /api/panel/frisk                      { targetId }  demander à fouiller un joueur
//   GET  /api/panel/frisk/:id                  son inventaire (s'il a accepté)
//   POST /api/panel/frisk/:id/:op              accept | decline (cible) · close (les deux)
//                                              take { from: pockets|bag, slotId, quantity, seize? } (seize : au dépôt des saisies du VDPD) | look { slotId } (celui qui fouille)
//   GET  /api/panel/theatre/:id?after=&step=&from=   suivre une opération en direct (attend un changement)
//   POST /api/panel/theatre/:id/:op            accept | decline (aussi pour arrêter de regarder)
// Le côté chirurgien (inviter, envoyer ses gestes) est dans panelHospitalRoutes.js.
// Fermé hors session comme tout le RP (rpGate).
// =========================================

const fs = require("fs");
const path = require("path");
const { CompanyError } = require("../company/company");
const { actionsOf } = require("../actions/access");
const roleplay = require("../actions/roleplay");
const theatre = require("../actions/theatre");
const frisk = require("../actions/frisk");
const bus = require("../actions/panelBus");
const street = require("../illegal/street");
const police = require("../police/police");
const dispatch = require("../police/dispatch");
const custody = require("../police/custody");
const coma = require("../hospital/coma");
const trace = require("../police/trace");
const evidence = require("../police/evidence");
const news = require("../government/news");
const npcRequests = require("../npc/requests");
const inv = require("../inventory/inventory");
const receipts = require("../inventory/receipts");
const { categoryOf } = require("../inventory/catalogue");
const { formatMoney } = require("../economy/bank");
const panelShows = require("./panelShows");
const { sendLog } = require("./panelLog");

const ICONS = path.join(__dirname, "..", "..", "assets", "inventory", "icons");
// « afterphone:12 » (objet avec une identité) : l'icône est celle d'« afterphone »
const iconOf = (itemId) => {
    const id = String(itemId).split(":")[0];
    return fs.existsSync(path.join(ICONS, `${id}.png`)) ? id : null;
};

const itemOut = (s) => ({
    id: s.id, itemId: s.item_id, name: s.item.name, quantity: s.quantity ?? 1, icon: iconOf(s.item_id),
    category: categoryOf(s.item).name, weight: inv.rowWeight(s.item_id, s.quantity ?? 1),
    cash: Boolean(s.item.cash), stackable: Boolean(s.item.stackable), document: Boolean(s.item.document)
});

function registerPanelActionRoutes(app, { panelAuth, client }) {
    const handle = (fn) => async (req, res) => {
        try {
            await fn(req, res);
        } catch (error) {
            if (error instanceof roleplay.RoleplayError || error instanceof CompanyError || error instanceof inv.InventoryError) {
                return res.status(400).json({ error: error.message.replace(/\*\*/g, "") });
            }
            console.error("❌ Erreur actions panel :", error);
            res.status(500).json({ error: "Erreur du serveur, réessaie." });
        }
    };

    app.get("/api/panel/actions", panelAuth, handle(async (req, res) => {
        res.json(actionsOf(req.discordId));
    }));

    /* ---------- Chat des actions RP ---------- */

    // Position du joueur : « messages.demandes qui le concernent »
    const cursorOf = (id) => `${roleplay.cursor()}.${bus.versionOf(id)}`;

    app.get("/api/panel/rp/live", panelAuth, handle(async (req, res) => {
        const id = req.discordId;
        if (req.query.after === cursorOf(id)) await bus.wait(["rp", `player:${id}`], res);
        if (res.destroyed) return;
        const invites = theatre.invitesOf(id);
        const current = frisk.stateOf(id);
        res.json({ cursor: cursorOf(id), now: Date.now(), me: id, lifeMs: roleplay.LIFE_MS, messages: roleplay.active(), invites, frisk: current, alerts: street.alertsFor(id),
            // VDPD : cercles de la carte (null si je ne suis pas de la police), menottes et cellule, traçage de mon téléphone
            dispatch: police.isPolice(id) ? dispatch.listFor(id) : null, custody: custody.stateOf(id), traced: trace.targeting(id),
            // Hôpital : urgences vertes (null si je n'y travaille pas), mon coma, et qui vient de me réveiller
            emergencies: coma.listFor(id), coma: coma.stateOf(id), awake: coma.noteOf(id),
            // Annonces du gouvernement et nouvelles lois
            news: news.fresh(),
            // PNJ de Leonida qui ont besoin de mon entreprise
            requests: npcRequests.liveFor(id),
            // Objets donnés par d'autres joueurs, tant qu'ils n'ont pas appuyé sur la croix
            received: receipts.pending(id).map((r) => ({ ...r, icon: iconOf(r.itemId) })) });
    }));

    app.post("/api/panel/received/:id/close", panelAuth, handle(async (req, res) => {
        // Fermé aussi sur ses autres écrans
        if (receipts.close(req.discordId, req.params.id)) bus.notify(req.discordId);
        res.json({ ok: true });
    }));

    const REQUEST_OPS = ["accept", "refuse", "counter", "finish", "drop"];
    app.post("/api/panel/npc-requests/:id/:op", panelAuth, handle(async (req, res) => {
        if (!REQUEST_OPS.includes(req.params.op)) return res.status(404).json({ error: "Action inconnue." });
        res.json({ ok: true, message: npcRequests[req.params.op]({ actorId: req.discordId, id: req.params.id, price: req.body?.price }) });
    }));

    app.get("/api/panel/rp/people", panelAuth, handle(async (req, res) => {
        res.json({ people: roleplay.people(req.discordId) });
    }));

    app.post("/api/panel/rp/messages", panelAuth, handle(async (req, res) => {
        const b = req.body || {};
        const message = roleplay.say({ discordId: req.discordId, kind: b.kind, text: b.text, targetId: b.targetId || null });
        res.json({ ok: true, message });
    }));

    /* ---------- Fouille ---------- */

    function friskOut(discordId, id) {
        const v = frisk.view({ discordId, id });
        return {
            id: v.frisk.id, name: v.frisk.targetName, expiresAt: v.frisk.expiresAt, now: Date.now(),
            pockets: v.slots.map(itemOut),
            worn: v.worn.map((w) => ({ itemId: w.item_id, name: w.item.name, icon: iconOf(w.item_id) })),
            canSeize: police.isPolice(discordId),
            bag: v.bag ? { name: v.bag.item.name, items: v.bag.slots.map(itemOut) } : null
        };
    }

    app.post("/api/panel/frisk", panelAuth, handle(async (req, res) => {
        const f = frisk.ask({ discordId: req.discordId, targetId: req.body?.targetId });
        res.json({ ok: true, id: f.id, message: `Demande envoyée à ${f.targetName}.` });
    }));

    app.get("/api/panel/frisk/:id", panelAuth, handle(async (req, res) => {
        res.json(friskOut(req.discordId, req.params.id));
    }));

    app.post("/api/panel/frisk/:id/:op", panelAuth, handle(async (req, res) => {
        const args = { discordId: req.discordId, id: req.params.id };
        const b = req.body || {};
        const op = req.params.op;
        if (op === "accept" || op === "decline") {
            frisk.answer({ ...args, accept: op === "accept" });
            return res.json({ ok: true });
        }
        if (op === "close") {
            frisk.close(args);
            return res.json({ ok: true });
        }
        if (op === "look") {
            const d = frisk.documentOf({ ...args, slotId: b.slotId });
            panelShows.add({ targetId: req.discordId, docId: d.itemId, ownerId: d.frisk.target, ownerName: d.frisk.targetName });
            return res.json({ ok: true });
        }
        if (op !== "take") return res.status(404).json({ error: "Adresse inconnue." });
        const out = frisk.take({ ...args, from: b.from, slotId: b.slotId, quantity: b.quantity });
        const seized = b.seize && police.isPolice(req.discordId)
            ? evidence.depositSeized({ actorId: req.discordId, itemId: out.itemId, label: out.item.label, quantity: out.quantity, suspectId: out.frisk.target }) : null;
        const what = out.item.cash ? formatMoney(out.quantity * 100) : `${inv.formatCount(out.quantity)} × ${out.item.name}`;
        sendLog(client, {
            title: "🖐️ Objet pris pendant une fouille", memberId: req.discordId,
            fields: [
                { name: "📦 Objet", value: `${out.item.emoji} ${what}`, inline: true },
                { name: "🎯 Pris à", value: `<@${out.frisk.target}> (${out.frisk.targetName})`, inline: true }
            ]
        }).catch(() => false);
        res.json({ ok: true, message: seized ? `${what} : au dépôt des saisies.` : `Tu prends ${what}.`, frisk: friskOut(req.discordId, req.params.id) });
    }));

    /* ---------- Opération en direct (spectateur) ---------- */

    app.get("/api/panel/theatre/:id", panelAuth, handle(async (req, res) => {
        const id = Number(req.params.id);
        const args = { discordId: req.discordId, surgeryId: id, step: req.query.step ?? -1, from: req.query.from ?? 0 };
        theatre.watch(args); // droit de regarder vérifié avant d'attendre
        if (Number(req.query.after) === theatre.roomVersion(id)) await bus.wait([`theatre:${id}`], res);
        if (res.destroyed) return;
        res.json(theatre.watch(args));
    }));

    app.post("/api/panel/theatre/:id/:op", panelAuth, handle(async (req, res) => {
        res.json({ ok: true, status: theatre.answer({ discordId: req.discordId, surgeryId: req.params.id, op: req.params.op }) });
    }));
}

module.exports = { registerPanelActionRoutes };
