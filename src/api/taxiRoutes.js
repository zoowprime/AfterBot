// =========================================
// RYDEME — app du téléphone et tablette des chauffeurs
// -----------------------------------------
// Téléphone :
//   GET  /api/taxi                       la compagnie, ma course, mes anciennes courses
//   POST /api/taxi/quote                 { from, to }  distance, prix et trajet
//   POST /api/taxi/rides                 { from, to, note, total }  commander
//   POST /api/taxi/rides/:id/:op         cancel | pay | rate { stars }
// Tablette :
//   GET  /api/panel/taxi/:companyId                  service, courses, tarifs, ma semaine
//   GET  /api/panel/taxi/:companyId/ranking          direction : classement (semaine, mois, depuis le début)
//   POST /api/panel/taxi/:companyId/quote            { from, to }
//   POST /api/panel/taxi/:companyId/duty             { on, vehicleId }
//   POST /api/panel/taxi/:companyId/fares            { values }  direction
//   POST /api/panel/taxi/:companyId/rides            { clientId, from, to, total }  course au compteur
//   POST /api/panel/taxi/:companyId/rides/:id/:op    accept | arrive | start | finish | release | cancel
// from, to : { x, y, name }, un point de la carte de Leonida.
// Règles : src/taxi/taxi.js. Fermé hors session (rpGate).
// =========================================

const company = require("../company/company");
const inv = require("../inventory/inventory");
const bank = require("../economy/bank");
const taxi = require("../taxi/taxi");
const live = require("./live");
const ui = require("../utils/embeds").themed("commerce");
const { sendDm } = require("./panelLog");

const kmText = (meters) => `${(meters / 1000).toLocaleString("fr-FR", { minimumFractionDigits: 1, maximumFractionDigits: 1 })} km`;

function registerTaxiRoutes(app, { auth, panelAuth, client }) {
    const handle = (fn) => async (req, res) => {
        try {
            await fn(req, res);
        } catch (error) {
            if (error instanceof company.CompanyError || error instanceof inv.InventoryError || error instanceof bank.BankError) {
                return res.status(400).json({ error: error.message.replace(/\*\*/g, "") });
            }
            console.error("❌ Erreur Rydeme :", error);
            res.status(500).json({ error: "Erreur du serveur, réessaie." });
        }
    };
    const unknown = (res) => res.status(404).json({ error: "Action inconnue." });
    // Notification sur le téléphone ; avec dm, aussi en message Discord
    function tell(ids, title, body, { dm = false } = {}) {
        const list = [].concat(ids).filter(Boolean);
        live.emit(list, "taxi", { title, body });
        if (dm) for (const id of list) sendDm(client, id, { embeds: [ui.info(`🚕 ${title}`, body)] }).catch(() => false);
    }

    /* ---------- Téléphone ---------- */

    const home = (id) => taxi.clientView(id);

    app.get("/api/taxi", auth, handle((req, res) => {
        res.json(home(req.player.discord_id));
    }));

    app.post("/api/taxi/quote", auth, handle((req, res) => {
        res.json(taxi.quote({ from: req.body?.from, to: req.body?.to }));
    }));

    app.post("/api/taxi/rides", auth, handle((req, res) => {
        const { from, to, note, total } = req.body || {};
        const clientId = req.player.discord_id;
        const { ride, driverIds } = taxi.order({ clientId, from, to, note, total });
        tell(driverIds, "Nouvelle course", `${ride.from.name} → ${ride.to.name}, ${kmText(ride.meters)}, ${ride.price} $. À prendre sur la tablette.`, { dm: true });
        res.json({ message: "Commande envoyée aux chauffeurs.", home: home(clientId) });
    }));

    app.post("/api/taxi/rides/:id/:op", auth, handle((req, res) => {
        const who = { clientId: req.player.discord_id, rideId: req.params.id };
        const done = (message) => res.json({ message, home: home(who.clientId) });
        if (req.params.op === "cancel") {
            const out = taxi.cancelByClient(who);
            tell(out.driverId, "Course annulée", `${out.ride.client} a annulé sa course.`, { dm: true });
            return done("Course annulée.");
        }
        if (req.params.op === "pay") {
            const out = taxi.pay(who);
            live.emit([who.clientId, out.driverId], "bank", {});
            tell(out.driverId, "Course payée", `${out.ride.client} a payé ${out.ride.price} $.${out.ride.share ? ` Ta part : ${out.ride.share} $.` : ""}`);
            return done("Course payée. Merci !");
        }
        if (req.params.op === "rate") {
            taxi.rate({ ...who, stars: req.body?.stars });
            return done("Merci pour ta note.");
        }
        unknown(res);
    }));

    /* ---------- Tablette ---------- */

    const root = "/api/panel/taxi/:companyId";
    const who = (req) => ({ actorId: req.discordId, companyId: Number(req.params.companyId) });
    const answer = (req, res, message) => res.json({ message, taxi: taxi.workView(req.discordId, Number(req.params.companyId)) });

    app.get(root, panelAuth, handle((req, res) => {
        res.json(taxi.workView(req.discordId, Number(req.params.companyId)));
    }));

    app.get(`${root}/ranking`, panelAuth, handle((req, res) => {
        res.json(taxi.ranking(who(req)));
    }));

    app.post(`${root}/quote`, panelAuth, handle((req, res) => {
        res.json(taxi.driverQuote({ ...who(req), from: req.body?.from, to: req.body?.to }));
    }));

    app.post(`${root}/duty`, panelAuth, handle((req, res) => {
        const out = taxi.setDuty({ ...who(req), on: Boolean(req.body?.on), vehicleId: req.body?.vehicleId || null });
        answer(req, res, out.on ? `Tu es en service.${out.opened ? " Rydeme est ouvert." : ""}` : "Service terminé.");
    }));

    app.post(`${root}/fares`, panelAuth, handle((req, res) => {
        const changed = taxi.setFares({ ...who(req), values: req.body?.values });
        answer(req, res, changed.length ? "Tarifs enregistrés." : "Rien n'a changé.");
    }));

    app.post(`${root}/rides`, panelAuth, handle((req, res) => {
        const { clientId, from, to, total } = req.body || {};
        const { ride, clientId: id } = taxi.startAtMeter({ ...who(req), clientId, from, to, total });
        tell(id, "Course commencée", `${ride.driver} t'emmène à ${ride.to.name} : ${kmText(ride.meters)}, ${ride.price} $.`);
        answer(req, res, `Course commencée avec ${ride.client}.`);
    }));

    app.post(`${root}/rides/:id/:op`, panelAuth, handle((req, res) => {
        const at = { ...who(req), rideId: req.params.id };
        const { op } = req.params;
        if (op === "accept") {
            const { ride, clientId } = taxi.accept(at);
            const car = ride.car ? ` ${ride.car.label}${ride.car.color ? `, ${ride.car.color.toLowerCase()}` : ""}, plaque ${ride.car.plate}.` : "";
            tell(clientId, "Ton chauffeur arrive", `${ride.driver} vient te chercher à ${ride.from.name}.${car}`, { dm: true });
            live.emit(taxi.onDuty(at.companyId).map((d) => d.discord_id).filter((id) => id !== at.actorId), "taxi", {});
            return answer(req, res, `Course prise : va chercher ${ride.client}.`);
        }
        if (op === "cancel") {
            const { ride, clientId } = taxi.cancelByTeam(at);
            tell(clientId, "Course annulée", `Ta course vers ${ride.to.name} est annulée.`, { dm: true });
            return answer(req, res, "Course annulée.");
        }
        if (!taxi.isStep(op)) return unknown(res);
        const { ride, clientId } = taxi.step({ ...at, op });
        if (op === "arrive") tell(clientId, "Ton chauffeur est là", `${ride.driver} t'attend à ${ride.from.name}.`, { dm: true });
        if (op === "start") tell(clientId, "En route", `Direction ${ride.to.name}.`);
        if (op === "release") tell(clientId, "Changement de chauffeur", "Ton chauffeur ne peut plus venir. On en cherche un autre.");
        if (op === "finish" && ride.status === "billed") tell(clientId, "Tu es arrivé", `Il reste à payer ${ride.price} $, dans l'app Rydeme ou avec la facture reçue sur le panel.`, { dm: true });
        answer(req, res, { arrive: `${ride.client} est prévenu.`, start: "Client à bord, bonne route.", finish: ride.status === "billed" ? `Facture de ${ride.price} $ remise à ${ride.client}.` : ride.reason, release: "Course rendue : elle est de nouveau à prendre." }[op]);
    }));
}

module.exports = { registerTaxiRoutes };
