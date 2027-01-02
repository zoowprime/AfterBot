// =========================================
// PANEL — MES VÉHICULES (onglet Actions) : coffre à ouvrir, fermer, remplir
// -----------------------------------------
//   GET  /api/panel/vehicles              mes véhicules et ceux dont j'ai une clé
//   GET  /api/panel/vehicles/:id          customs montées, coffre (null s'il est fermé), mon inventaire, stockage de mon entreprise
//   POST /api/panel/vehicles/:id/open     { open }
//   POST /api/panel/vehicles/:id/move     { from, to, slotId, quantity }   (me | trunk | company)
// Les règles sont dans src/dealership/vehicles.js. Fermé hors session (rpGate).
// =========================================

const company = require("../company/company");
const inv = require("../inventory/inventory");
const vehicles = require("../dealership/vehicles");
const garage = require("../garage/garage");
const { baseId } = require("../inventory/catalogue");
const { itemOf } = require("../inventory/labels");

function registerPanelVehicleRoutes(app, { panelAuth }) {
    const handle = (fn) => async (req, res) => {
        try {
            await fn(req, res, { discordId: req.discordId, vehicleId: Number(req.params.id) });
        } catch (error) {
            if (error instanceof company.CompanyError || error instanceof inv.InventoryError) {
                return res.status(400).json({ error: error.message.replace(/\*\*/g, "") });
            }
            console.error("❌ Erreur véhicules panel :", error);
            res.status(500).json({ error: "Erreur du serveur, réessaie." });
        }
    };

    const slotOut = (s) => ({
        id: s.id, itemId: s.item_id, icon: baseId(s.item_id), name: s.item.name, quantity: s.quantity,
        weight: inv.rowWeight(s.item_id, s.quantity), cash: Boolean(s.item.cash), stackable: Boolean(s.item.stackable)
    });

    function out(who) {
        const v = vehicles.view(who);
        const me = inv.summary(who.discordId);
        return {
            vehicle: v.vehicle,
            customs: garage.mounted(v.vehicle.id),
            trunk: v.trunk ? { ...v.trunk, rows: undefined, slots: v.trunk.rows.map((r) => slotOut({ ...r, item: itemOf(r) })) } : null,
            // Les papiers restent sur soi : on ne les propose pas
            me: { weight: me.weight, maxWeight: me.maxWeight, maxSlots: me.maxSlots, used: me.slots.length, slots: me.slots.filter((s) => !s.item.document).map(slotOut) },
            company: v.company ? { ...v.company, slots: v.company.slots.map(slotOut) } : null
        };
    }

    app.get("/api/panel/vehicles", panelAuth, handle(async (req, res) => {
        res.json({ vehicles: vehicles.mine(req.discordId) });
    }));

    app.get("/api/panel/vehicles/:id", panelAuth, handle(async (req, res, who) => {
        res.json(out(who));
    }));

    app.post("/api/panel/vehicles/:id/open", panelAuth, handle(async (req, res, who) => {
        vehicles.setOpen({ ...who, open: Boolean(req.body?.open) });
        res.json(out(who));
    }));

    app.post("/api/panel/vehicles/:id/move", panelAuth, handle(async (req, res, who) => {
        const { from, to, slotId, quantity } = req.body || {};
        vehicles.move({ ...who, from, to, slotId, quantity });
        res.json(out(who));
    }));
}

module.exports = { registerPanelVehicleRoutes };
