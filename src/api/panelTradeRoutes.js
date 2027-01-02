// =========================================
// PANEL — TABLETTE DES ENTREPRISES (tous les secteurs)
// -----------------------------------------
//   GET  /api/panel/trade/:companyId/catalogue            joueurs : produits et prix (jamais les quantités), si c'est ouvert
//   GET  /api/panel/trade/:companyId                      équipe : catalogue, stock, fournisseurs, commandes, ventes
//   POST /api/panel/trade/:companyId/catalogue/:itemId    { price, description, hidden }  direction
//   POST /api/panel/trade/:companyId/orders               { supplierId, lines, total, note }  direction (+ /:id/cancel)
//   POST /api/panel/trade/:companyId/requests/:id/:op     fournisseur : ship | refuse { answer }
//   POST /api/panel/trade/:companyId/stock/:op            deposit { slotId, quantity } | withdraw { stockId, quantity }
//   POST /api/panel/trade/:companyId/sales                { buyerId, lines }  (+ /:id/cancel)
//   GET  /api/panel/trade/:companyId/invoices             factures libres (services), tous les métiers
//   POST /api/panel/trade/:companyId/invoices             { buyerId, lines: [{ name, quantity, price }], note }  (+ /:id/cancel)
//   GET  /api/panel/trade/:companyId/cash                 direction : caisse et mouvements
//   POST /api/panel/trade/:companyId/cash/:op             patron : out { amount } | in { amount, method }
//   POST /api/panel/trade/:companyId/managers             { memberId, on }  patron
//   /api/panel/trade/:companyId/account…                  compte bancaire : panelAccountRoutes.js
//   GET  /api/panel/trade/:companyId/workshop             atelier (onglet Actions)
//   POST /api/panel/trade/:companyId/workshop             { itemId }  commencer (+ /:id/finish { score } | /:id/cancel)
// L'acheteur paie par /api/panel/invoices (panelFarmRoutes.js).
// Réglages du staff : /api/panel/staff/trade (panelStaffRoutes.js).
// Les règles sont dans src/trade/. Fermé hors session (rpGate).
// =========================================

const company = require("../company/company");
const inv = require("../inventory/inventory");
const bank = require("../economy/bank");
const invoices = require("../farm/invoices");
const trade = require("../trade/trade");
const sales = require("../trade/sales");
const billing = require("../trade/billing");
const account = require("../trade/account");
const workshop = require("../trade/workshop");
const vitrine = require("../vitrine/vitrine");
const taxi = require("../taxi/taxi");
const ui = require("../utils/embeds").themed("commerce");
const police = require("../police/police");
const dispatch = require("../police/dispatch");
const governmentRoutes = require("./governmentRoutes");
const justiceRoutes = require("./justiceRoutes");
const { sendDm } = require("./panelLog");

// Pastilles de la tablette du VDPD : alertes à valider
const policeSummary = (a) => (a.company.sector === police.SECTOR ? { alerts: dispatch.waiting() } : null);

function registerPanelTradeRoutes(app, { panelAuth, client }) {
    const handle = (fn) => async (req, res) => {
        try {
            await fn(req, res, { actorId: req.discordId, companyId: Number(req.params.companyId) });
        } catch (error) {
            if (error instanceof company.CompanyError || error instanceof inv.InventoryError || error instanceof bank.BankError) {
                return res.status(400).json({ error: error.message.replace(/\*\*/g, "") });
            }
            console.error("❌ Erreur commerce panel :", error);
            res.status(500).json({ error: "Erreur du serveur, réessaie." });
        }
    };
    const root = "/api/panel/trade/:companyId";
    const unknown = (res) => res.status(404).json({ error: "Action inconnue." });
    const view = (who) => {
        const a = trade.requireWorker(who.actorId, who.companyId);
        return { ...trade.workView(who.actorId, who.companyId), sales: sales.salesOf(who.actorId, a), sells: sales.sellsToPlayers(a.company.sector), maxSaleLines: sales.MAX_LINES, clientOrders: vitrine.received(a.company.id), taxi: taxi.summary(a), police: policeSummary(a), government: governmentRoutes.summary({ ...a, actorId: who.actorId }), justice: justiceRoutes.summary(a.company, who.actorId), buckme: account.summary(who.actorId, who.companyId) };
    };
    const dm = (id, title, text) => (id ? sendDm(client, id, { embeds: [ui.info(title, text)] }).catch(() => false) : false);

    app.get(`${root}/catalogue`, panelAuth, handle(async (req, res, who) => {
        res.json(trade.customerCatalogue(who.actorId, who.companyId));
    }));

    app.get(root, panelAuth, handle(async (req, res, who) => {
        res.json(view(who));
    }));

    app.post(`${root}/catalogue/:itemId`, panelAuth, handle(async (req, res, who) => {
        const { price, description, hidden } = req.body || {};
        const e = trade.editEntry({ ...who, itemId: req.params.itemId, price, description, hidden });
        const message = hidden === undefined ? `${e.name} : modifié.` : hidden ? `${e.name} est retiré du catalogue.` : `${e.name} est dans le catalogue.`;
        res.json({ message, view: view(who) });
    }));

    /* ---------- Commandes entre entreprises ---------- */

    app.post(`${root}/orders`, panelAuth, handle(async (req, res, who) => {
        const b = req.body || {};
        const out = trade.order({ ...who, supplierId: b.supplierId, lines: b.lines, total: b.total, note: b.note });
        dm(out.supplierBossId, "📦 Nouvelle commande", `**${out.buyer}** te commande : ${out.text}.\nRéponds depuis ta tablette, app Commandes.`);
        res.json({ message: out.imported ? "Commande passée : le grossiste est en route." : `Commande envoyée à ${out.supplier}.`, view: view(who) });
    }));

    app.post(`${root}/orders/:id/cancel`, panelAuth, handle(async (req, res, who) => {
        const out = trade.cancelOrder({ ...who, orderId: req.params.id });
        res.json({ message: `Commande chez ${out.supplier} annulée. La caisse est remboursée.`, view: view(who) });
    }));

    app.post(`${root}/requests/:id/:op`, panelAuth, handle(async (req, res, who) => {
        if (req.params.op === "ship") {
            const out = trade.ship({ ...who, orderId: req.params.id });
            dm(out.buyerBossId, "🚚 Commande expédiée", `**${out.supplier}** a expédié ta commande n° ${out.id}.`);
            return res.json({ message: `Commande de ${out.buyer} expédiée : ${bank.formatMoney(out.total * 100)} dans la caisse.`, view: view(who) });
        }
        if (req.params.op === "refuse") {
            const out = trade.refuse({ ...who, orderId: req.params.id, answer: req.body?.answer });
            dm(out.buyerBossId, "📦 Commande refusée", `**${out.supplier}** a refusé ta commande n° ${out.id}. Ta caisse est remboursée.${out.answer ? `\n${out.answer}` : ""}`);
            return res.json({ message: `Commande de ${out.buyer} refusée, sa caisse est remboursée.`, view: view(who) });
        }
        unknown(res);
    }));

    /* ---------- Stock ---------- */

    app.post(`${root}/stock/:op`, panelAuth, handle(async (req, res, who) => {
        trade.requireWorker(who.actorId, who.companyId);
        const b = req.body || {};
        const quantity = Math.floor(Number(b.quantity) || 1);
        if (req.params.op === "deposit") {
            const out = company.deposit({ discordId: who.actorId, slotId: Number(b.slotId), quantity });
            return res.json({ message: `${out.quantity} × ${out.item.name} dans le stock.`, view: view(who) });
        }
        if (req.params.op === "withdraw") {
            const out = company.withdraw({ discordId: who.actorId, stockId: Number(b.stockId), quantity });
            return res.json({ message: `${out.quantity} × ${out.item.name} dans ton inventaire.`, view: view(who) });
        }
        unknown(res);
    }));

    /* ---------- Vente aux joueurs ---------- */

    app.post(`${root}/sales`, panelAuth, handle(async (req, res, who) => {
        const out = sales.sell({ ...who, buyerId: req.body?.buyerId, lines: req.body?.lines });
        res.json({ message: `Facture remise à ${out.invoice.buyer}. Dès le paiement, les produits vont dans son inventaire.`, view: view(who) });
    }));

    app.post(`${root}/sales/:id/cancel`, panelAuth, handle(async (req, res, who) => {
        invoices.cancel({ ...who, invoiceId: req.params.id });
        res.json({ message: "Vente annulée : les produits sont de retour dans le stock.", view: view(who) });
    }));

    /* ---------- Factures libres (services) ---------- */

    app.get(`${root}/invoices`, panelAuth, handle(async (req, res, who) => {
        res.json(billing.view(who.actorId, who.companyId));
    }));

    app.post(`${root}/invoices`, panelAuth, handle(async (req, res, who) => {
        const b = req.body || {};
        const out = billing.create({ ...who, buyerId: b.buyerId, lines: b.lines, note: b.note });
        res.json({ message: `Facture ${out.number} remise à ${out.buyer} : elle s'affiche sur son écran.`, billing: billing.view(who.actorId, who.companyId) });
    }));

    app.post(`${root}/invoices/:id/cancel`, panelAuth, handle(async (req, res, who) => {
        billing.cancel({ ...who, invoiceId: req.params.id });
        res.json({ message: "Facture annulée.", billing: billing.view(who.actorId, who.companyId) });
    }));

    /* ---------- Direction ---------- */

    app.get(`${root}/cash`, panelAuth, handle(async (req, res, who) => {
        res.json(trade.cashView(who.actorId, who.companyId));
    }));

    app.post(`${root}/cash/:op`, panelAuth, handle(async (req, res, who) => {
        trade.requireWorker(who.actorId, who.companyId);
        const { amount, method } = req.body || {};
        if (req.params.op === "out") {
            const out = invoices.payout({ ...who, amount });
            return res.json({ message: `${bank.formatMoney(out.amount)} versés sur ton compte Buckme.`, cash: trade.cashView(who.actorId, who.companyId), view: view(who) });
        }
        if (req.params.op === "in") {
            const out = invoices.addFunds({ ...who, amount, method: String(method || "") });
            return res.json({ message: `${bank.formatMoney(out.amount)} ajoutés à la caisse.`, cash: trade.cashView(who.actorId, who.companyId), view: view(who) });
        }
        unknown(res);
    }));

    app.post(`${root}/managers`, panelAuth, handle(async (req, res, who) => {
        const out = trade.setManager({ ...who, memberId: req.body?.memberId, on: Boolean(req.body?.on) });
        res.json({ message: out.on ? `${out.name} est maintenant responsable.` : `${out.name} n'est plus responsable.`, view: view(who) });
    }));

    /* ---------- Atelier ---------- */

    app.get(`${root}/workshop`, panelAuth, handle(async (req, res, who) => {
        res.json(workshop.view(who.actorId, who.companyId));
    }));

    app.post(`${root}/workshop`, panelAuth, handle(async (req, res, who) => {
        res.json({ craft: workshop.start({ ...who, itemId: req.body?.itemId }) });
    }));

    app.post(`${root}/workshop/:id/:op`, panelAuth, handle(async (req, res, who) => {
        const at = { ...who, id: req.params.id };
        if (req.params.op === "finish") {
            const out = workshop.finish({ ...at, score: req.body?.score });
            return res.json({ message: `${out.outputs[0].quantity} × ${out.name} dans le stock de l'entreprise.` });
        }
        if (req.params.op === "cancel") {
            workshop.cancel(at);
            return res.json({ message: "Fabrication annulée : les matières sont de retour dans le stock." });
        }
        unknown(res);
    }));
}

module.exports = { registerPanelTradeRoutes };
