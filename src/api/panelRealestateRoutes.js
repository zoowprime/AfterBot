// =========================================
// PANEL — IMMOBILIER : tablette de l'agence et « Mes propriétés »
// -----------------------------------------
// Agence (secteur « realestate ») :
//   GET  /api/panel/realestate/:companyId/catalogue          clients : biens libres et prix, si c'est ouvert
//   POST /api/panel/realestate/:companyId/ask                clients : { kind: buy | rent | keys | lock, propertyId, quantity, price, note }
//   GET  /api/panel/realestate/:companyId                    équipe : biens, biens du gouvernement, demandes, propriétaires
//   POST /api/panel/realestate/:companyId/state/:id          { total }  direction : acheter au gouvernement
//   POST /api/panel/realestate/:companyId/listing/:id        { sale, rent, forSale, forRent, listing }  direction
//   POST /api/panel/realestate/:companyId/notice/:id         { on }  direction : finir le bail ou le maintenir
//   POST /api/panel/realestate/:companyId/services           { keys, lock }  direction : prix des clés et serrures
//   POST /api/panel/realestate/:companyId/deals              { kind, propertyId, clientId, quantity, price }  facture directe
//   POST /api/panel/realestate/:companyId/deals/:id/:op      prepare { price } | refuse { answer } | cancel
//   POST /api/panel/realestate/:companyId/managers           { memberId, on }  patron
// La caisse, la réserve et les fournisseurs sont ceux de toutes les tablettes (panelTradeRoutes.js).
// Joueur :
//   GET  /api/panel/properties                               mes biens, mes demandes, mes affaires laissées, les agences
//   GET  /api/panel/properties/:id                           stockage, mon inventaire, stockage de mon entreprise
//   POST /api/panel/properties/:id/move                      { from, to, slotId, quantity }   (me | home | company)
//   POST /api/panel/properties/:id/rent                      { method }  payer un loyer en retard
//   POST /api/panel/properties/:id/leave                     { on }  donner ou annuler son congé
//   POST /api/panel/properties/:id/give-up                   rendre son bien au gouvernement
//   POST /api/panel/properties/deals/:id/cancel              annuler une demande
//   POST /api/panel/properties/left/:id                      { quantity }  reprendre une affaire laissée
// Les factures se paient par /api/panel/invoices. Staff : /api/panel/staff/realestate (panelStaffRoutes.js).
// Les règles sont dans src/realestate/. Fermé hors session (rpGate).
// =========================================

const company = require("../company/company");
const inv = require("../inventory/inventory");
const bank = require("../economy/bank");
const invoices = require("../farm/invoices");
const trade = require("../trade/trade");
const account = require("../trade/account");
const re = require("../realestate/realestate");
const deals = require("../realestate/deals");
const storage = require("../realestate/storage");
const { dateText } = require("../realestate/calendar");
const { baseId } = require("../inventory/catalogue");
const { itemOf } = require("../inventory/labels");
const ui = require("../utils/embeds").themed("logement");
const { sendDm } = require("./panelLog");

const usd = (n) => `${n.toLocaleString("fr-FR")} $`;

function registerPanelRealestateRoutes(app, { panelAuth, client }) {
    re.onNotice((id, title, text) => { sendDm(client, id, { embeds: [ui.info(title, text)] }).catch(() => false); });

    const handle = (fn) => async (req, res) => {
        try {
            await fn(req, res, req.params.companyId === undefined
                ? { discordId: req.discordId, propertyId: Number(req.params.id) }
                : { actorId: req.discordId, companyId: Number(req.params.companyId) });
        } catch (error) {
            if (error instanceof company.CompanyError || error instanceof inv.InventoryError || error instanceof bank.BankError) {
                return res.status(400).json({ error: error.message.replace(/\*\*/g, "") });
            }
            console.error("❌ Erreur immobilier panel :", error);
            res.status(500).json({ error: "Erreur du serveur, réessaie." });
        }
    };

    /* ---------- Agence ---------- */

    const root = "/api/panel/realestate/:companyId";
    const view = (who) => ({ ...deals.workView(who.actorId, who.companyId), buckme: account.summary(who.actorId, who.companyId) });

    app.get(`${root}/catalogue`, panelAuth, handle(async (req, res, who) => {
        res.json(re.customerCatalogue(who.actorId, who.companyId));
    }));

    app.post(`${root}/ask`, panelAuth, handle(async (req, res, who) => {
        const { kind, propertyId, quantity, price, note } = req.body || {};
        const out = deals.ask({ clientId: who.actorId, companyId: who.companyId, kind, propertyId, quantity, price, note });
        res.json({ message: `Demande envoyée à ${out.company}. Tu recevras une facture quand elle sera prête.` });
    }));

    app.get(root, panelAuth, handle(async (req, res, who) => {
        res.json(view(who));
    }));

    app.post(`${root}/state/:id`, panelAuth, handle(async (req, res, who) => {
        const out = re.buyFromState({ ...who, propertyId: req.params.id, total: req.body?.total });
        res.json({ message: `${out.name} est à l'agence, pour ${usd(out.cost)}.`, view: view(who) });
    }));

    app.post(`${root}/listing/:id`, panelAuth, handle(async (req, res, who) => {
        const { sale, rent, forSale, forRent, listing } = req.body || {};
        const out = re.editListing({ ...who, propertyId: req.params.id, sale, rent, forSale, forRent, listing });
        res.json({ message: `${out.name} : annonce modifiée.`, view: view(who) });
    }));

    app.post(`${root}/notice/:id`, panelAuth, handle(async (req, res, who) => {
        const out = re.setNotice({ ...who, propertyId: req.params.id, on: Boolean(req.body?.on) });
        res.json({ message: req.body?.on ? `Le bail de ${out.name} s'arrête le ${dateText(out.until)}.` : `Le bail de ${out.name} continue.`, view: view(who) });
    }));

    app.post(`${root}/services`, panelAuth, handle(async (req, res, who) => {
        re.setServicePrices({ ...who, keys: req.body?.keys, lock: req.body?.lock });
        res.json({ message: "Prix enregistrés.", view: view(who) });
    }));

    app.post(`${root}/deals`, panelAuth, handle(async (req, res, who) => {
        const { kind, propertyId, clientId, quantity, price } = req.body || {};
        const out = deals.start({ ...who, kind, propertyId, clientId, quantity, price });
        res.json({ message: `Facture de ${usd(out.total)} remise à ${out.client}.`, view: view(who) });
    }));

    app.post(`${root}/deals/:id/:op`, panelAuth, handle(async (req, res, who) => {
        const at = { ...who, dealId: req.params.id };
        if (req.params.op === "prepare") {
            const out = deals.prepare({ ...at, price: req.body?.price });
            return res.json({ message: `Facture de ${usd(out.total)} remise à ${out.client}.`, view: view(who) });
        }
        if (req.params.op === "refuse") {
            const out = deals.refuse({ ...at, answer: req.body?.answer });
            return res.json({ message: `Demande de ${out.client} refusée.`, view: view(who) });
        }
        if (req.params.op === "cancel") {
            deals.cancelBill(at);
            return res.json({ message: "Facture annulée.", view: view(who) });
        }
        res.status(404).json({ error: "Action inconnue." });
    }));

    app.post(`${root}/managers`, panelAuth, handle(async (req, res, who) => {
        re.requireWorker(who.actorId, who.companyId);
        const out = trade.setManager({ ...who, memberId: req.body?.memberId, on: Boolean(req.body?.on) });
        res.json({ message: out.on ? `${out.name} est maintenant responsable.` : `${out.name} n'est plus responsable.`, view: view(who) });
    }));

    /* ---------- Joueur ---------- */

    const slotOut = (s) => ({
        id: s.id, itemId: s.item_id, icon: baseId(s.item_id), name: s.item.name, quantity: s.quantity,
        weight: inv.rowWeight(s.item_id, s.quantity), cash: Boolean(s.item.cash), stackable: Boolean(s.item.stackable)
    });

    const home = (discordId) => {
        const m = storage.mine(discordId);
        return { ...m, left: m.left.map((r) => ({ ...slotOut(r), from: r.from, until: r.until })), options: invoices.payOptions(discordId), now: Date.now() };
    };

    function inside(who) {
        const v = storage.view(who);
        const me = inv.summary(who.discordId);
        return {
            property: v.property,
            storage: { ...v.storage, rows: undefined, slots: v.storage.rows.map((r) => slotOut({ ...r, item: itemOf(r) })) },
            // Les papiers restent sur soi : on ne les propose pas
            me: { weight: me.weight, maxWeight: me.maxWeight, slots: me.slots.filter((s) => !s.item.document).map(slotOut) },
            company: v.company ? { ...v.company, slots: v.company.slots.map(slotOut) } : null
        };
    }

    app.get("/api/panel/properties", panelAuth, handle(async (req, res) => {
        res.json(home(req.discordId));
    }));

    app.post("/api/panel/properties/deals/:id/cancel", panelAuth, handle(async (req, res) => {
        deals.cancelAsk({ clientId: req.discordId, dealId: req.params.id });
        res.json({ message: "Demande annulée.", home: home(req.discordId) });
    }));

    app.post("/api/panel/properties/left/:id", panelAuth, handle(async (req, res) => {
        const out = storage.takeLeft({ discordId: req.discordId, id: req.params.id, quantity: req.body?.quantity });
        res.json({ message: `Repris : ${out.quantity} × ${out.itemName}.`, home: home(req.discordId) });
    }));

    app.get("/api/panel/properties/:id", panelAuth, handle(async (req, res, who) => {
        res.json(inside(who));
    }));

    app.post("/api/panel/properties/:id/move", panelAuth, handle(async (req, res, who) => {
        const { from, to, slotId, quantity } = req.body || {};
        storage.move({ ...who, from, to, slotId, quantity });
        res.json(inside(who));
    }));

    app.post("/api/panel/properties/:id/rent", panelAuth, handle(async (req, res, who) => {
        const out = re.payRent({ ...who, method: req.body?.method });
        res.json({ message: `Loyer payé jusqu'au ${dateText(out.until)}.`, home: home(who.discordId) });
    }));

    app.post("/api/panel/properties/:id/leave", panelAuth, handle(async (req, res, who) => {
        const on = Boolean(req.body?.on);
        const out = re.setLeaving({ ...who, on });
        res.json({ message: on ? `Tu quittes ${out.name} le ${dateText(out.until)}.` : `Tu gardes ${out.name}.`, home: home(who.discordId) });
    }));

    app.post("/api/panel/properties/:id/give-up", panelAuth, handle(async (req, res, who) => {
        const out = re.giveUp(who);
        res.json({ message: `${out.name} est rendu au gouvernement. Pense à reprendre tes affaires.`, home: home(who.discordId) });
    }));
}

module.exports = { registerPanelRealestateRoutes };
