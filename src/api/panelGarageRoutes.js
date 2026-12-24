// =========================================
// PANEL : CUSTOMS DU GARAGE (apps « Customs » et « Tarifs » de la tablette)
// -----------------------------------------
//   GET  /api/panel/garage/:companyId                  outils et usure, travaux, prix (direction)
//   GET  /api/panel/garage/:companyId/models           tous les modèles de véhicules
//   GET  /api/panel/garage/:companyId/models/:modelId  customs de ce modèle, aux prix du garage
//   GET  /api/panel/garage/:companyId/plates/:plate    véhicule d'une plaque et ce qui est monté dessus
//   POST /api/panel/garage/:companyId/jobs             { modelId, plate, lines, total }  (+ /:id/cancel)
//   POST /api/panel/garage/:companyId/prices           { values }  patron et responsables
// Les règles sont dans src/garage/. Fermé hors session (rpGate).
// =========================================

const company = require("../company/company");
const inv = require("../inventory/inventory");
const bank = require("../economy/bank");
const invoices = require("../farm/invoices");
const garage = require("../garage/garage");

function registerPanelGarageRoutes(app, { panelAuth }) {
    const handle = (fn) => async (req, res) => {
        try {
            await fn(req, res, { actorId: req.discordId, companyId: Number(req.params.companyId) });
        } catch (error) {
            if (error instanceof company.CompanyError || error instanceof inv.InventoryError || error instanceof bank.BankError) {
                return res.status(400).json({ error: error.message.replace(/\*\*/g, "") });
            }
            console.error("❌ Erreur garage panel :", error);
            res.status(500).json({ error: "Erreur du serveur, réessaie." });
        }
    };
    const root = "/api/panel/garage/:companyId";
    const view = (who) => garage.workView(who.actorId, who.companyId);

    app.get(root, panelAuth, handle(async (req, res, who) => {
        res.json(view(who));
    }));

    app.get(`${root}/models`, panelAuth, handle(async (req, res, who) => {
        view(who);      // réservé à l'équipe du garage
        res.json(garage.catalogue());
    }));

    app.get(`${root}/models/:modelId`, panelAuth, handle(async (req, res, who) => {
        res.json(garage.modelView({ ...who, modelId: req.params.modelId }));
    }));

    app.get(`${root}/plates/:plate`, panelAuth, handle(async (req, res, who) => {
        res.json(garage.plateView({ ...who, plate: req.params.plate }));
    }));

    app.post(`${root}/jobs`, panelAuth, handle(async (req, res, who) => {
        const { modelId, plate, lines, total } = req.body || {};
        const out = garage.apply({ ...who, modelId, plate, lines, total });
        const broken = out.broken.length ? ` À remplacer : ${out.broken.join(", ")}.` : "";
        res.json({ message: `Facture remise à ${out.invoice.buyer}. Dès le paiement, les customs sont sur ${out.plate}.${broken}`, garage: view(who) });
    }));

    app.post(`${root}/jobs/:id/cancel`, panelAuth, handle(async (req, res, who) => {
        view(who);
        invoices.cancel({ ...who, invoiceId: req.params.id });
        res.json({ message: "Travail annulé : l'usure des outils et les fournitures sont rendues.", garage: view(who) });
    }));

    app.post(`${root}/prices`, panelAuth, handle(async (req, res, who) => {
        const changed = garage.setPrices({ ...who, values: req.body?.values });
        res.json({ message: changed.length ? `${changed.length} prix modifié${changed.length > 1 ? "s" : ""}.` : "Aucun prix n'a changé.", garage: view(who) });
    }));
}

module.exports = { registerPanelGarageRoutes };
