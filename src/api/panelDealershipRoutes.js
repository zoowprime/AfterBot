// =========================================
// PANEL — TABLETTE DU CONCESSIONNAIRE (entreprise du secteur « dealership »)
// -----------------------------------------
//   GET  /api/panel/dealership/:companyId/catalogue            clients : modèles et prix (jamais le parc), si c'est ouvert
//   GET  /api/panel/dealership/:companyId                      équipe : modèles, parc, commandes, ventes, responsables
//   POST /api/panel/dealership/:companyId/catalogue/:modelId   { price, description, hidden }  direction
//   POST /api/panel/dealership/:companyId/orders               { modelId, quantity }  direction (+ /:id/cancel)
//   POST /api/panel/dealership/:companyId/sales                { modelId, buyerId, plate, color, price }
//   POST /api/panel/dealership/:companyId/invoices/:id/cancel  annule une vente pas encore payée
//   GET  /api/panel/dealership/:companyId/registry?q=          véhicules vendus par ce concessionnaire
//   GET  /api/panel/dealership/:companyId/cash                 direction : caisse et mouvements
//   POST /api/panel/dealership/:companyId/cash/:op             patron : out { amount } | in { amount, method }
//   POST /api/panel/dealership/:companyId/managers             { memberId, on }  patron
// L'acheteur paie par /api/panel/invoices (panelFarmRoutes.js) ; ses véhicules : panelVehicleRoutes.js.
// Réglages du staff : /api/panel/staff/dealership (panelStaffRoutes.js).
// Les règles sont dans src/dealership/. Fermé hors session (rpGate).
// =========================================

const company = require("../company/company");
const inv = require("../inventory/inventory");
const bank = require("../economy/bank");
const invoices = require("../farm/invoices");
const dealership = require("../dealership/dealership");
const sales = require("../dealership/sales");
const vehicles = require("../dealership/vehicles");
const vitrine = require("../vitrine/vitrine");
const account = require("../trade/account");

function registerPanelDealershipRoutes(app, { panelAuth }) {
    const handle = (fn) => async (req, res) => {
        try {
            await fn(req, res, { actorId: req.discordId, companyId: Number(req.params.companyId) });
        } catch (error) {
            if (error instanceof company.CompanyError || error instanceof inv.InventoryError || error instanceof bank.BankError) {
                return res.status(400).json({ error: error.message.replace(/\*\*/g, "") });
            }
            console.error("❌ Erreur concessionnaire panel :", error);
            res.status(500).json({ error: "Erreur du serveur, réessaie." });
        }
    };
    const root = "/api/panel/dealership/:companyId";
    const view = (who) => {
        const a = dealership.requireWorker(who.actorId, who.companyId);
        return { ...dealership.workView(who.actorId, who.companyId), sales: sales.salesOf(who.actorId, a), colorMax: sales.COLOR_MAX, clientOrders: vitrine.received(a.company.id), buckme: account.summary(who.actorId, who.companyId) };
    };

    app.get(`${root}/catalogue`, panelAuth, handle(async (req, res, who) => {
        res.json(dealership.customerCatalogue(who.actorId, who.companyId));
    }));

    app.get(root, panelAuth, handle(async (req, res, who) => {
        res.json(view(who));
    }));

    app.post(`${root}/catalogue/:modelId`, panelAuth, handle(async (req, res, who) => {
        const { price, description, hidden } = req.body || {};
        const e = dealership.editEntry({ ...who, modelId: req.params.modelId, price, description, hidden });
        const message = hidden === undefined ? `${e.label} : modifié.` : hidden ? `${e.label} est retiré du catalogue.` : `${e.label} est dans le catalogue.`;
        res.json({ message, view: view(who) });
    }));

    app.post(`${root}/orders`, panelAuth, handle(async (req, res, who) => {
        const out = dealership.order({ ...who, modelId: req.body?.modelId, quantity: req.body?.quantity });
        res.json({ message: `Commande passée : ${out.quantity} × ${out.label}.`, view: view(who) });
    }));

    app.post(`${root}/orders/:id/cancel`, panelAuth, handle(async (req, res, who) => {
        const out = dealership.cancelOrder({ ...who, orderId: req.params.id });
        res.json({ message: `Commande annulée : ${out.quantity} × ${out.label}. La caisse est remboursée.`, view: view(who) });
    }));

    app.post(`${root}/sales`, panelAuth, handle(async (req, res, who) => {
        const b = req.body || {};
        const out = sales.sell({ ...who, modelId: b.modelId, buyerId: b.buyerId, plate: b.plate, color: b.color, price: b.price });
        res.json({ message: `Facture remise à ${out.invoice.buyer}. Dès le paiement, les clés et la carte grise de ${out.plate} lui sont données.`, view: view(who) });
    }));

    app.post(`${root}/invoices/:id/cancel`, panelAuth, handle(async (req, res, who) => {
        invoices.cancel({ ...who, invoiceId: req.params.id });
        res.json({ message: "Vente annulée : le véhicule est de retour sur le parc.", view: view(who) });
    }));

    app.get(`${root}/registry`, panelAuth, handle(async (req, res, who) => {
        const a = dealership.requireWorker(who.actorId, who.companyId);
        res.json({ vehicles: vehicles.registry({ companyId: a.company.id, query: req.query.q }) });
    }));

    /* ---------- Direction ---------- */

    const cash = (who) => {
        const a = dealership.requireLead(who.actorId, who.companyId);
        return { isBoss: a.isBoss, balance: invoices.balanceOf(a.company.id), ledger: invoices.ledger(a.company.id), options: a.isBoss ? invoices.payOptions(who.actorId) : null };
    };

    app.get(`${root}/cash`, panelAuth, handle(async (req, res, who) => {
        res.json(cash(who));
    }));

    app.post(`${root}/cash/:op`, panelAuth, handle(async (req, res, who) => {
        dealership.requireWorker(who.actorId, who.companyId);
        const { amount, method } = req.body || {};
        if (req.params.op === "out") {
            const out = invoices.payout({ ...who, amount });
            return res.json({ message: `${bank.formatMoney(out.amount)} versés sur ton compte Buckme.`, cash: cash(who) });
        }
        if (req.params.op === "in") {
            const out = invoices.addFunds({ ...who, amount, method: String(method || "") });
            return res.json({ message: `${bank.formatMoney(out.amount)} ajoutés à la caisse.`, cash: cash(who) });
        }
        res.status(404).json({ error: "Action inconnue." });
    }));

    app.post(`${root}/managers`, panelAuth, handle(async (req, res, who) => {
        const out = dealership.setManager({ ...who, memberId: req.body?.memberId, on: Boolean(req.body?.on) });
        res.json({ message: out.on ? `${out.name} est maintenant responsable.` : `${out.name} n'est plus responsable.`, view: view(who) });
    }));
}

module.exports = { registerPanelDealershipRoutes };
