// =========================================
// VDPD : TABLETTE DES AGENTS, CARTE, RADIO
// -----------------------------------------
//   GET  /api/panel/police                          tout l'accueil de la tablette (grade, équipe, cellules, avis, compte…)
//   GET  /api/panel/police/search?q=                personnes (nom, numéro) et plaques
//   GET  /api/panel/police/people/:id               identité, véhicules, casier judiciaire
//   GET  /api/panel/police/people/:id/photo         photo d'identité
//   POST /api/panel/police/people/:id/:op           cuff | uncuff | frisk | jail { minutes, reason } | release
//                                                   fine { amount, reason } | record { kind, title, detail } | wanted { on, reason }
//   POST /api/panel/police/records/:id/erase        effacer une ligne
//   POST /api/panel/police/alerts/:id/validate      le cercle arrête de clignoter pour tout le monde
//   GET  /api/panel/police/evidence                 dépôt des saisies, casier de l'agent, son inventaire
//   POST /api/panel/police/evidence                 { slotId, quantity, suspectId, note }
//   POST /api/panel/police/evidence/:id/:op         take | return | destroy | bank
//   POST /api/panel/police/locker/:op               in | out { id, quantity }
//   POST /api/panel/police/ranks                    { memberId, rank }
//   POST /api/panel/police/transfer                 { targetId, amount, note }  virement depuis le compte
//   POST /api/panel/police/trace                    { number }  ·  POST …/trace/:id/answer (celui qui est tracé) | stop
//   GET  /api/panel/police/radio?session=&after=&known=   canaux, journal, messages techniques (attend un changement)
//   POST /api/panel/police/radio/:op                join { channel, session } | leave { session } | talk { on } | say { code, text } | signal { to, data }
// Règles : src/police/. Fermé hors session (rpGate).
// =========================================

const company = require("../company/company");
const inv = require("../inventory/inventory");
const bank = require("../economy/bank");
const bus = require("../actions/panelBus");
const frisk = require("../actions/frisk");
const police = require("../police/police");
const dispatch = require("../police/dispatch");
const custody = require("../police/custody");
const files = require("../police/files");
const evidence = require("../police/evidence");
const trace = require("../police/trace");
const account = require("../police/account");
const radio = require("../police/radio");
const { MIRANDA, CODES } = require("../police/codes");
const laws = require("../government/laws");
const calls = require("../phone/calls");
const { PhoneError } = require("../phone/common");
const live = require("./live");
const ui = require("../utils/embeds");
const { sendLog, sendDm } = require("./panelLog");

const COLOR = 0x3b6fd4;
const RADIO_WAIT_MS = 20_000;

function registerPoliceRoutes(app, { panelAuth, client }) {
    const handle = (fn) => async (req, res) => {
        try {
            await fn(req, res, req.discordId);
        } catch (error) {
            if (error instanceof company.CompanyError || error instanceof inv.InventoryError || error instanceof bank.BankError || error instanceof PhoneError) {
                return res.status(400).json({ error: error.message.replace(/\*\*/g, "") });
            }
            console.error("❌ Erreur VDPD :", error);
            res.status(500).json({ error: "Erreur du serveur, réessaie." });
        }
    };
    const root = "/api/panel/police";
    const unknown = (res) => res.status(404).json({ error: "Action inconnue." });
    const usd = (n) => bank.formatMoney(n * 100);
    const log = (title, actorId, fields = []) => sendLog(client, { title: `👮 ${title}`, color: COLOR, memberId: actorId, fields: fields.map(([name, value]) => ({ name, value: String(value), inline: true })) }).catch(() => false);
    const dm = (id, title, text) => sendDm(client, id, { embeds: [ui.info(title, text)] }).catch(() => false);
    const mention = (id, name) => `<@${id}> (${name})`;

    function home(id) {
        const a = police.requireAgent(id);
        return {
            now: Date.now(), me: { id: a.id, name: company.nameOf(a.id) || "", rank: a.rank, label: a.label, level: a.level, isBoss: a.isBoss, can: a.can, jailMax: custody.jailLimit(a) },
            company: { id: a.company.id, name: a.company.name },
            ranks: police.RANKS, team: police.team(), cells: custody.cells(), cuffed: custody.cuffed(), wanted: files.wanted(),
            alerts: dispatch.listFor(id), traces: trace.mine(id), account: account.view(id), cuffs: inv.countOf(id, custody.CUFFS),
            miranda: MIRANDA, codes: CODES, laws: laws.articles()
        };
    }
    const done = (res, id, message, more = {}) => res.json({ ok: true, message, ...more, home: home(id) });

    app.get(root, panelAuth, handle((req, res, id) => {
        res.json(home(id));
    }));

    /* ---------- Personnes ---------- */

    app.get(`${root}/search`, panelAuth, handle((req, res, id) => {
        res.json(files.search(id, req.query.q));
    }));
    app.get(`${root}/people/:id`, panelAuth, handle((req, res, id) => {
        res.json(files.profile(id, req.params.id));
    }));
    app.get(`${root}/people/:id/photo`, panelAuth, handle((req, res, id) => {
        const photo = files.photoOf(id, req.params.id);
        if (!photo) return res.status(404).json({ error: "Pas de photo." });
        const data = Buffer.from(photo);
        res.setHeader("Cache-Control", "private, max-age=300");
        res.setHeader("X-Content-Type-Options", "nosniff");
        res.type(data[0] === 0xff ? "image/jpeg" : data.subarray(0, 4).toString("latin1") === "RIFF" ? "image/webp" : "image/png").send(data);
    }));

    app.post(`${root}/people/:id/:op`, panelAuth, handle((req, res, id) => {
        const b = req.body || {};
        const who = { actorId: id, targetId: req.params.id };
        const reply = (message) => done(res, id, message, { profile: files.profile(id, req.params.id) });
        switch (req.params.op) {
            case "cuff": {
                const out = custody.cuff(who);
                calls.dropFor(out.id);
                live.emit(out.id, "bank", {}); // son téléphone revérifie son état tout de suite
                log("Joueur menotté", id, [["Suspect", mention(out.id, out.name)]]);
                return reply(`${out.name} est menotté.`);
            }
            case "uncuff": {
                const out = custody.uncuff(who);
                log("Menottes retirées", id, [["Suspect", mention(out.id, out.name)]]);
                return reply(`${out.name} n'est plus menotté. La paire est de retour dans ton inventaire.`);
            }
            case "frisk": {
                police.requireAgent(id, "cuff");
                const forced = Boolean(custody.cuffsOf(req.params.id));
                const f = frisk.ask({ discordId: id, targetId: req.params.id, forced });
                return reply(forced ? `Fouille de ${f.targetName} ouverte.` : `Demande de fouille envoyée à ${f.targetName}.`);
            }
            case "jail": {
                const out = custody.jail({ ...who, minutes: b.minutes, reason: b.reason });
                calls.dropFor(out.id);
                log("Mise en cellule", id, [["Suspect", mention(out.id, out.name)], ["Durée", `${out.minutes} min`], ["Motif", out.reason]]);
                dm(out.id, "🔒 Mise en cellule", `Motif : ${out.reason}\nFin <t:${Math.floor(out.endsAt / 1000)}:R>. Ton panel et ton téléphone sont bloqués jusque-là.`);
                return reply(`${out.name} est en cellule pour ${out.minutes} min.`);
            }
            case "release": {
                const out = custody.release(who);
                log("Libération", id, [["Suspect", mention(out.id, out.name)]]);
                return reply(`${out.name} est libre.`);
            }
            case "fine": {
                const out = files.fine({ ...who, amount: b.amount, reason: b.reason });
                bus.notify(out.id);
                log("Amende", id, [["Personne", mention(out.id, out.name)], ["Montant", usd(out.amount)], ["Motif", out.reason]]);
                dm(out.id, "🧾 Amende du VDPD", `${usd(out.amount)} : ${out.reason}\nElle se paie depuis ton panel ou ton téléphone, comme une facture.`);
                return reply(`Amende de ${usd(out.amount)} remise à ${out.name}.`);
            }
            case "record": {
                const out = files.add({ ...who, kind: b.kind, title: b.title, detail: b.detail });
                return reply(`${out.kindLabel} : c'est au casier de ${out.name}.`);
            }
            case "wanted": {
                const out = files.setWanted({ ...who, reason: b.reason, on: Boolean(b.on) });
                dispatch.refresh();
                return reply(out.on ? `${out.name} est recherché.` : `${out.name} n'est plus recherché.`);
            }
            default: return unknown(res);
        }
    }));

    app.post(`${root}/records/:id/erase`, panelAuth, handle((req, res, id) => {
        const out = files.erase({ actorId: id, recordId: req.params.id });
        log("Casier judiciaire effacé", id, [["Personne", mention(out.targetId, out.name)], ["Ligne", out.title]]);
        done(res, id, "Ligne effacée du casier.", { profile: files.profile(id, out.targetId) });
    }));

    app.post(`${root}/alerts/:id/validate`, panelAuth, handle((req, res, id) => {
        const alert = dispatch.validate({ actorId: id, alertId: req.params.id });
        res.json({ ok: true, message: `${alert.title} : pris en charge par ${alert.doneBy}.`, alert, alerts: dispatch.listFor(id) });
    }));

    /* ---------- Saisies et casiers ---------- */

    const pocketsOf = (id) => inv.getSlots(id).filter((s) => !s.item.document)
        .map((s) => ({ id: s.id, itemId: s.item_id, name: s.item.name, quantity: s.quantity, stackable: Boolean(s.item.stackable), cash: Boolean(s.item.cash) }));
    const depot = (id) => {
        police.requireAgent(id, "evidence");
        return { items: evidence.list(), history: evidence.history(), locker: evidence.locker(id), pockets: pocketsOf(id) };
    };
    const what = (o) => (o.cash || o.item?.cash ? usd(o.quantity) : `${o.quantity} × ${o.name || o.item.name}`);

    app.get(`${root}/evidence`, panelAuth, handle((req, res, id) => {
        res.json(depot(id));
    }));
    app.post(`${root}/evidence`, panelAuth, handle((req, res, id) => {
        const b = req.body || {};
        const out = evidence.deposit({ actorId: id, slotId: b.slotId, quantity: b.quantity, suspectId: b.suspectId, note: b.note });
        log("Saisie déposée", id, [["Objet", what(out)]]);
        res.json({ ok: true, message: `${what(out)} au dépôt des saisies.`, depot: depot(id) });
    }));
    app.post(`${root}/evidence/:id/:op`, panelAuth, handle((req, res, id) => {
        const op = req.params.op;
        const out = evidence.settle({ actorId: id, evidenceId: req.params.id, op });
        const text = { take: "sorti du dépôt", return: `rendu à ${out.toName}`, destroy: "détruit", bank: "versé sur le compte du VDPD" }[op];
        log("Saisie sortie du dépôt", id, [["Objet", what(out)], ["Devenir", text]]);
        res.json({ ok: true, message: `${what(out)} : ${text}.`, depot: depot(id) });
    }));
    app.post(`${root}/locker/:op`, panelAuth, handle((req, res, id) => {
        if (!["in", "out"].includes(req.params.op)) return unknown(res);
        const out = evidence.lockerMove({ actorId: id, op: req.params.op, id: req.body?.id, quantity: req.body?.quantity });
        res.json({ ok: true, message: `${what(out)} ${req.params.op === "in" ? "dans ton casier" : "dans ton inventaire"}.`, depot: depot(id) });
    }));

    /* ---------- Direction ---------- */

    app.post(`${root}/ranks`, panelAuth, handle((req, res, id) => {
        const out = police.setRank({ actorId: id, memberId: req.body?.memberId, rank: req.body?.rank });
        log("Nouveau grade", id, [["Agent", mention(out.id, out.name)], ["Grade", out.label]]);
        dm(out.id, out.up ? "🎖️ Promotion au VDPD" : "🎖️ Nouveau grade au VDPD", `Ton grade est maintenant **${out.label}**.`);
        done(res, id, `${out.name} est maintenant ${out.label}.`);
    }));
    app.post(`${root}/transfer`, panelAuth, handle((req, res, id) => {
        const out = account.transfer({ actorId: id, targetId: req.body?.targetId, amount: req.body?.amount, note: req.body?.note });
        live.emit(out.id, "bank", {});
        log("Virement du VDPD", id, [["Vers", mention(out.id, out.name)], ["Montant", usd(out.amount)]]);
        done(res, id, `${usd(out.amount)} versés à ${out.name}.`);
    }));

    /* ---------- Traçage ---------- */

    app.post(`${root}/trace`, panelAuth, handle((req, res, id) => {
        const t = trace.start({ actorId: id, number: req.body?.number });
        log("Téléphone tracé", id, [["Numéro", t.number], ["Porté par", mention(t.holderId, company.nameOf(t.holderId) || "")]]);
        dm(t.holderId, "📡 Partage ta position dans GTA 6", "Le VDPD localise le téléphone que tu as sur toi. Ouvre ton panel pour confirmer. C'est une consigne hors RP : ton personnage n'en sait rien.");
        done(res, id, `Recherche du signal du ${t.number}…`);
    }));
    app.post(`${root}/trace/:id/:op`, panelAuth, handle((req, res, id) => {
        if (req.params.op === "answer") {
            trace.answer({ discordId: id, id: req.params.id });
            return res.json({ ok: true });
        }
        if (req.params.op !== "stop") return unknown(res);
        trace.stop({ actorId: id, id: req.params.id });
        return done(res, id, "Traçage arrêté.");
    }));

    /* ---------- Radio ---------- */

    app.get(`${root}/radio`, panelAuth, handle(async (req, res, id) => {
        const ask = { actorId: id, session: String(req.query.session || ""), after: Number(req.query.after) || 0 };
        radio.view(ask); // droits vérifiés, présence notée
        if (radio.upToDate(id, req.query.known, ask.after)) await bus.wait([radio.topic(id)], res, RADIO_WAIT_MS);
        if (res.destroyed) return;
        res.json(radio.view(ask));
    }));
    app.post(`${root}/radio/:op`, panelAuth, handle((req, res, id) => {
        const b = req.body || {};
        const op = req.params.op;
        if (op === "join") radio.join({ actorId: id, channel: b.channel, session: b.session });
        else if (op === "leave") radio.leave({ actorId: id, session: String(b.session || "") });
        else if (op === "talk") radio.talk({ actorId: id, on: Boolean(b.on) });
        else if (op === "say") radio.say({ actorId: id, code: b.code, text: b.text });
        else if (op === "signal") radio.signal({ actorId: id, to: b.to, data: b.data });
        else return unknown(res);
        res.json({ ok: true });
    }));
}

module.exports = { registerPoliceRoutes };
