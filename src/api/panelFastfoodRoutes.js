// =========================================
// PANEL — CUISINE D'UN FAST-FOOD (entreprise du secteur « fastfood »)
// -----------------------------------------
//   GET  /api/panel/fastfood/:companyId                    cuisine : ingrédients, recettes, menus, dernières préparations
//   POST /api/panel/fastfood/:companyId/jobs               { itemId, quantity } → { id, kind, params }
//   POST /api/panel/fastfood/:companyId/jobs/:id/finish    { gestures } → score, quantité rangée dans le stockage
//   POST /api/panel/fastfood/:companyId/jobs/:id/abandon   les ingrédients reviennent dans le stockage
//   POST /api/panel/fastfood/:companyId/prep               { itemId, quantity }  comptoir et menus
// Commandes, ventes et caisse : tablette commune (src/trade/).
// Réglages du staff : /api/panel/staff/fastfood (panelStaffRoutes.js).
// Les règles sont dans src/fastfood/. Fermé hors session (rpGate).
// =========================================

const company = require("../company/company");
const fastfood = require("../fastfood/fastfood");
const kitchen = require("../fastfood/kitchen");

function registerPanelFastfoodRoutes(app, { panelAuth }) {
    const handle = (fn) => async (req, res) => {
        try {
            await fn(req, res, { actorId: req.discordId, companyId: Number(req.params.companyId) });
        } catch (error) {
            if (error instanceof company.CompanyError) {
                return res.status(400).json({ error: error.message.replace(/\*\*/g, "") });
            }
            console.error("❌ Erreur fast-food panel :", error);
            res.status(500).json({ error: "Erreur du serveur, réessaie." });
        }
    };
    const root = "/api/panel/fastfood/:companyId";

    app.get(root, panelAuth, handle(async (req, res, who) => {
        const a = fastfood.requireCook(who.actorId, who.companyId);
        res.json({ company: { id: a.company.id, name: a.company.name }, me: { isBoss: a.isBoss }, ...kitchen.view(who.actorId, who.companyId) });
    }));

    /* ---------- Cuisine ---------- */

    app.post(`${root}/jobs`, panelAuth, handle(async (req, res, who) => {
        const { itemId, quantity } = req.body || {};
        res.json(kitchen.start({ ...who, itemId, quantity }));
    }));

    app.post(`${root}/jobs/:id/finish`, panelAuth, handle(async (req, res, who) => {
        res.json(kitchen.finish({ ...who, id: req.params.id, gestures: req.body?.gestures }));
    }));

    app.post(`${root}/jobs/:id/abandon`, panelAuth, handle(async (req, res, who) => {
        res.json({ ...kitchen.abandon({ ...who, id: req.params.id }), message: "Abandonné : les ingrédients sont de retour dans le stockage." });
    }));

    app.post(`${root}/prep`, panelAuth, handle(async (req, res, who) => {
        const out = kitchen.prepare({ ...who, itemId: req.body?.itemId, quantity: req.body?.quantity });
        res.json({ ...out, message: `${out.quantity} × ${out.itemName} dans le stockage.` });
    }));
}

module.exports = { registerPanelFastfoodRoutes };
