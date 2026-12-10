// =========================================
// PANEL — ESPACE FERME (entreprise du secteur « farm »)
// -----------------------------------------
//   GET  /api/panel/farm/:companyId                         stock agricole, compostage (mon lot, temps d'attente, derniers lots)
//   POST /api/panel/farm/:companyId/compost/start           → { id, params } du mini-jeu (reprend mon lot en cours)
//   POST /api/panel/farm/:companyId/compost/:id/finish      { gestures: { mix, turn, bag } } → score, sacs d'engrais
//   POST /api/panel/farm/:companyId/compost/:id/abandon
//   POST /api/panel/farm/:companyId/fields/:slot/plant      { crop }  semer (1 sac d'engrais de la ferme)
//   POST /api/panel/farm/:companyId/fields/:slot/clear      nettoyer une parcelle pourrie (patron : arracher)
//   POST /api/panel/farm/:companyId/fields/:slot/harvest    → { id, params } du mini-jeu Récolte
//   POST /api/panel/farm/:companyId/bake/start              → { id, params } du mini-jeu Fournil (blé retiré du stockage)
//   POST /api/panel/farm/:companyId/games/:id/finish        { gestures } → score, quantité rangée
//   POST /api/panel/farm/:companyId/games/:id/abandon
//   POST /api/panel/farm/:companyId/animals/:species/:op     feed | water | clean | breed | collect (→ mini-jeu œufs, traite, tonte)
//   POST /api/panel/farm/:companyId/animals/butcher/:id      patron → mini-jeu Découpe
//   POST /api/panel/farm/:companyId/herd/:id/finish|abandon  fin d'une partie de l'élevage
//   GET  /api/panel/farm/:companyId/sales                   caisse, journal (patron), factures, prix conseillés
//   POST /api/panel/farm/:companyId/invoices                { buyerId, lines: [{ itemId, quantity, price }], note }
//   POST /api/panel/farm/:companyId/invoices/:id/cancel
//   POST /api/panel/farm/:companyId/payout                  { amount }  patron : caisse → son Buckme
//   GET  /api/panel/invoices                                mes factures de ferme (acheteur) + moyens de paiement
//   POST /api/panel/invoices/:id/pay                        { method: cash | buckme | pro | imperial }
//   POST /api/panel/invoices/:id/dismiss                    fermer la fenêtre (la facture reste à payer)
// Réglages du staff : /api/panel/staff/farm (panelStaffRoutes.js).
// Les règles sont dans src/farm/. Fermé hors session (rpGate).
// =========================================

const company = require("../company/company");
const farm = require("../farm/farm");
const compost = require("../farm/compost");
const crops = require("../farm/crops");
const invoices = require("../farm/invoices");
const livestock = require("../farm/livestock");
const inv = require("../inventory/inventory");
const bank = require("../economy/bank");
const { getItem } = require("../inventory/catalogue");

// Produits agricoles affichés dans l'espace Ferme (les autres objets restent dans l'onglet Stock)
const FARM_ITEMS = ["engrais", "fumier", "graines_cannabis", "tomate", "salade", "oignon", "ble", "pain", "oeuf", "lait", "laine", "cuir", "viande_volaille", "viande_porc", "viande_boeuf", "viande_mouton"];

function registerPanelFarmRoutes(app, { panelAuth }) {
    const handle = (fn) => async (req, res) => {
        try {
            await fn(req, res);
        } catch (error) {
            if (error instanceof company.CompanyError || error instanceof inv.InventoryError || error instanceof bank.BankError) {
                return res.status(400).json({ error: error.message.replace(/\*\*/g, "") });
            }
            console.error("❌ Erreur ferme panel :", error);
            res.status(500).json({ error: "Erreur du serveur, réessaie." });
        }
    };
    const companyIdOf = (req) => Number(req.params.companyId);

    app.get("/api/panel/farm/:companyId", panelAuth, handle(async (req, res) => {
        const a = farm.requireFarmer(req.discordId, companyIdOf(req));
        res.json({
            company: { id: a.company.id, name: a.company.name },
            me: { role: a.role, isBoss: a.isBoss },
            products: FARM_ITEMS.map((id) => ({ id, name: getItem(id)?.name || id, emoji: getItem(id)?.emoji || "", quantity: farm.stockCount(a.company.id, id) })),
            compost: compost.view(req.discordId, a.company.id),
            fields: crops.view(req.discordId, a.company.id),
            livestock: livestock.view(req.discordId, a.company.id)
        });
    }));

    app.post("/api/panel/farm/:companyId/compost/start", panelAuth, handle(async (req, res) => {
        res.json(compost.start({ actorId: req.discordId, companyId: companyIdOf(req) }));
    }));

    app.post("/api/panel/farm/:companyId/compost/:id/:op", panelAuth, handle(async (req, res) => {
        const args = { actorId: req.discordId, companyId: companyIdOf(req), id: Number(req.params.id) };
        if (req.params.op === "finish") {
            const out = compost.finish({ ...args, gestures: req.body?.gestures });
            const message = out.sacks > 0
                ? `${out.sacks} sac${out.sacks > 1 ? "s" : ""} d'engrais rangé${out.sacks > 1 ? "s" : ""} dans le stockage (score ${out.score}/100).`
                : `Aucun sac rangé (score ${out.score}/100).`;
            const message2 = out.dung ? `${message} (${out.dung} sacs de fumier utilisés.)` : message;
            return res.json({ ...out, message: out.capped ? `${message2} Stock plein : ${out.lost} sac${out.lost > 1 ? "s" : ""} perdu${out.lost > 1 ? "s" : ""}.` : message2 });
        }
        if (req.params.op === "abandon") return res.json({ ...compost.abandon(args), message: "Lot abandonné." });
        res.status(404).json({ error: "Action inconnue." });
    }));

    app.post("/api/panel/farm/:companyId/fields/:slot/:op", panelAuth, handle(async (req, res) => {
        const args = { actorId: req.discordId, companyId: companyIdOf(req), slot: Number(req.params.slot) };
        if (req.params.op === "plant") {
            const out = crops.plant({ ...args, crop: String(req.body?.crop || "") });
            return res.json({ ...out, message: "C'est semé : 1 sac d'engrais utilisé." });
        }
        if (req.params.op === "clear") {
            const out = crops.clear(args);
            return res.json({ ...out, message: out.state === "rotten" ? "Parcelle nettoyée." : "Culture arrachée." });
        }
        if (req.params.op === "harvest") return res.json(crops.harvestStart(args));
        res.status(404).json({ error: "Action inconnue." });
    }));

    app.post("/api/panel/farm/:companyId/bake/start", panelAuth, handle(async (req, res) => {
        res.json(crops.bakeStart({ actorId: req.discordId, companyId: companyIdOf(req) }));
    }));

    app.post("/api/panel/farm/:companyId/games/:id/:op", panelAuth, handle(async (req, res) => {
        const args = { actorId: req.discordId, companyId: companyIdOf(req), id: Number(req.params.id) };
        if (req.params.op === "finish") {
            const out = crops.finish({ ...args, gestures: req.body?.gestures });
            const message = out.amount > 0
                ? `${out.amount} × ${out.itemName} rangé${out.amount > 1 ? "s" : ""} dans le stockage (score ${out.score}/100).`
                : `Rien de bon à ranger (score ${out.score}/100).`;
            return res.json({ ...out, message });
        }
        if (req.params.op === "abandon") return res.json({ ...crops.abandon(args), message: "Partie abandonnée." });
        res.status(404).json({ error: "Action inconnue." });
    }));

    /* ---------- Élevage ---------- */

    app.post("/api/panel/farm/:companyId/animals/butcher/:id", panelAuth, handle(async (req, res) => {
        res.json(livestock.butcherStart({ actorId: req.discordId, companyId: companyIdOf(req), animalId: Number(req.params.id) }));
    }));

    app.post("/api/panel/farm/:companyId/animals/:species/:op", panelAuth, handle(async (req, res) => {
        const args = { actorId: req.discordId, companyId: companyIdOf(req), species: req.params.species };
        const op = req.params.op;
        if (["feed", "water", "clean"].includes(op)) return res.json(livestock.careFor({ ...args, action: op }));
        if (op === "breed") return res.json(livestock.breed(args));
        if (op === "collect") return res.json(livestock.collectStart(args));
        res.status(404).json({ error: "Action inconnue." });
    }));

    app.post("/api/panel/farm/:companyId/herd/:id/:op", panelAuth, handle(async (req, res) => {
        const args = { actorId: req.discordId, companyId: companyIdOf(req), id: Number(req.params.id) };
        if (req.params.op === "finish") {
            const out = livestock.finish({ ...args, gestures: req.body?.gestures });
            const text = out.lots.map((l) => `${l.amount} × ${l.itemName}`).join(", ");
            return res.json({ ...out, message: text ? `${text} rangé dans le stockage (score ${out.score}/100).` : `Rien à ranger (score ${out.score}/100).` });
        }
        if (req.params.op === "abandon") return res.json({ ...livestock.abandon(args), message: "Partie abandonnée." });
        res.status(404).json({ error: "Action inconnue." });
    }));

    /* ---------- Ventes : factures papier ---------- */

    app.get("/api/panel/farm/:companyId/sales", panelAuth, handle(async (req, res) => {
        res.json(invoices.companyView(req.discordId, companyIdOf(req)));
    }));

    app.post("/api/panel/farm/:companyId/invoices", panelAuth, handle(async (req, res) => {
        const b = req.body || {};
        const out = invoices.create({ actorId: req.discordId, companyId: companyIdOf(req), buyerId: b.buyerId, lines: b.lines, note: b.note });
        const message = out.paper
            ? `Facture ${out.number} remise à ${out.buyer} : elle s'affiche sur son écran.`
            : `Facture ${out.number} créée, mais l'inventaire de ${out.buyer} est plein : pas de papier, elle s'affiche quand même sur son écran.`;
        res.json({ ...out, message });
    }));

    app.post("/api/panel/farm/:companyId/invoices/:id/cancel", panelAuth, handle(async (req, res) => {
        res.json({ ...invoices.cancel({ actorId: req.discordId, companyId: companyIdOf(req), invoiceId: req.params.id }), message: "Facture annulée." });
    }));

    app.post("/api/panel/farm/:companyId/payout", panelAuth, handle(async (req, res) => {
        const out = invoices.payout({ actorId: req.discordId, companyId: companyIdOf(req), amount: req.body?.amount });
        res.json({ ...out, message: `${bank.formatMoney(out.amount)} versés sur ton compte Buckme.` });
    }));

    app.get("/api/panel/invoices", panelAuth, handle(async (req, res) => {
        res.json(invoices.mine(req.discordId));
    }));

    app.post("/api/panel/invoices/:id/:op", panelAuth, handle(async (req, res) => {
        if (req.params.op === "dismiss") return res.json(invoices.dismiss({ discordId: req.discordId, invoiceId: req.params.id }));
        if (req.params.op === "pay") {
            const out = invoices.pay({ discordId: req.discordId, invoiceId: req.params.id, method: req.body?.method });
            return res.json({ invoice: out, options: invoices.payOptions(req.discordId), message: `Facture ${out.number} payée (${out.methodLabel}).` });
        }
        res.status(404).json({ error: "Action inconnue." });
    }));
}

module.exports = { registerPanelFarmRoutes, FARM_ITEMS };
