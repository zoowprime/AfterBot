// =========================================
// PANEL — ESPACE MÉTALLURGIE (entreprise du secteur « metallurgy »)
// -----------------------------------------
//   GET  /api/panel/metal/:companyId                     atelier : matières, attente, recettes, caisses, dernières étapes
//   POST /api/panel/metal/:companyId/jobs                { kind: harvest | refine | smelt, target, quantity } → { id, params }
//   POST /api/panel/metal/:companyId/jobs/:id/finish     { gestures } → score, quantité rangée dans le stockage
//   POST /api/panel/metal/:companyId/jobs/:id/abandon    les matières reviennent dans le stockage
//   POST /api/panel/metal/:companyId/packs/:packId       { quantity }  assembler un kit ou une caisse
//   GET  /api/panel/metal/:companyId/lead?period=        direction : coffre, co-patrons, classement (week | month | all), prix
//   POST /api/panel/metal/:companyId/vault/:op           { itemId, quantity }  store | release | take
//   POST /api/panel/metal/:companyId/deputies            { memberId, on }  patron : nommer ou retirer un co-patron
//   POST /api/panel/metal/:companyId/prices              { values: { objet: prix ou null } }  direction
//   GET  /api/panel/metal/:companyId/sales               caisse, factures, prix de l'entreprise
//   POST /api/panel/metal/:companyId/invoices            { buyerId, lines, note }  (+ /:id/cancel)
//   POST /api/panel/metal/:companyId/payout              { amount }  patron : caisse → son Buckme
// L'acheteur paie par /api/panel/invoices (panelFarmRoutes.js).
// Réglages du staff : /api/panel/staff/metal (panelStaffRoutes.js).
// Les règles sont dans src/metal/. Fermé hors session (rpGate).
// =========================================

const company = require("../company/company");
const inv = require("../inventory/inventory");
const bank = require("../economy/bank");
const invoices = require("../farm/invoices");
const metal = require("../metal/metal");
const work = require("../metal/work");
const depot = require("../metal/depot");

function registerPanelMetalRoutes(app, { panelAuth }) {
    const handle = (fn) => async (req, res) => {
        try {
            await fn(req, res, { actorId: req.discordId, companyId: Number(req.params.companyId) });
        } catch (error) {
            if (error instanceof company.CompanyError || error instanceof inv.InventoryError || error instanceof bank.BankError) {
                return res.status(400).json({ error: error.message.replace(/\*\*/g, "") });
            }
            console.error("❌ Erreur métallurgie panel :", error);
            res.status(500).json({ error: "Erreur du serveur, réessaie." });
        }
    };
    const root = "/api/panel/metal/:companyId";
    const unknown = (res) => res.status(404).json({ error: "Action inconnue." });

    app.get(root, panelAuth, handle(async (req, res, who) => {
        const a = metal.requireWorker(who.actorId, who.companyId);
        res.json({
            company: { id: a.company.id, name: a.company.name },
            me: { isBoss: a.isBoss, isLead: a.isLead },
            ...work.view(who.actorId, who.companyId),
            packs: depot.packsView(a.company.id),
            maxPacks: depot.MAX_PACKS
        });
    }));

    /* ---------- Étapes ---------- */

    app.post(`${root}/jobs`, panelAuth, handle(async (req, res, who) => {
        const { kind, target, quantity } = req.body || {};
        res.json(work.start({ ...who, kind, target, quantity }));
    }));

    app.post(`${root}/jobs/:id/:op`, panelAuth, handle(async (req, res, who) => {
        if (req.params.op === "finish") return res.json(work.finish({ ...who, id: req.params.id, gestures: req.body?.gestures }));
        if (req.params.op === "abandon") {
            const out = work.abandon({ ...who, id: req.params.id });
            return res.json({ ...out, message: out.returned ? "Étape abandonnée : les matières sont de retour dans le stockage." : "Étape abandonnée." });
        }
        unknown(res);
    }));

    app.post(`${root}/packs/:packId`, panelAuth, handle(async (req, res, who) => {
        const out = depot.assemble({ ...who, packId: req.params.packId, quantity: req.body?.quantity });
        res.json({ ...out, message: `${out.quantity} × ${out.itemName} dans le stockage.` });
    }));

    /* ---------- Direction ---------- */

    const leadView = (who, period) => {
        const a = metal.requireLead(who.actorId, who.companyId);
        const list = metal.deputies(a.company.id);
        return {
            isBoss: a.isBoss,
            vault: depot.vaultView(a.company.id),
            maxDeputies: metal.MAX_DEPUTIES,
            employees: company.getEmployees(a.company.id).map((e) => ({ id: e.discord_id, name: company.nameOf(e.discord_id) || "Inconnu", deputy: list.includes(e.discord_id) })),
            ranking: work.ranking(a.company.id, String(period || "week")),
            prices: invoices.companyPrices(a.company)
        };
    };

    app.get(`${root}/lead`, panelAuth, handle(async (req, res, who) => {
        res.json(leadView(who, req.query.period));
    }));

    app.post(`${root}/vault/:op`, panelAuth, handle(async (req, res, who) => {
        const out = depot.moveVault({ ...who, op: req.params.op, itemId: req.body?.itemId, quantity: req.body?.quantity });
        const where = { store: "rangé dans le coffre", release: "remis dans le stockage", take: "pris dans ton inventaire" }[req.params.op];
        res.json({ message: `${out.quantity} × ${out.itemName} : ${where}.` });
    }));

    app.post(`${root}/deputies`, panelAuth, handle(async (req, res, who) => {
        const out = metal.setDeputy({ ...who, memberId: req.body?.memberId, on: Boolean(req.body?.on) });
        res.json({ message: out.on ? `${out.name} est maintenant co-patron.` : `${out.name} n'est plus co-patron.` });
    }));

    app.post(`${root}/prices`, panelAuth, handle(async (req, res, who) => {
        const changed = invoices.setCompanyPrices({ ...who, values: req.body?.values });
        res.json({ message: changed.length ? "Tes prix sont enregistrés." : "Rien n'a changé." });
    }));

    /* ---------- Ventes ---------- */

    app.get(`${root}/sales`, panelAuth, handle(async (req, res, who) => {
        res.json(invoices.companyView(who.actorId, who.companyId));
    }));

    app.post(`${root}/invoices`, panelAuth, handle(async (req, res, who) => {
        const b = req.body || {};
        const out = invoices.create({ ...who, buyerId: b.buyerId, lines: b.lines, note: b.note });
        const message = out.paper
            ? `Facture ${out.number} remise à ${out.buyer} : elle s'affiche sur son écran.`
            : `Facture ${out.number} créée, mais l'inventaire de ${out.buyer} est plein : pas de papier, elle s'affiche quand même sur son écran.`;
        res.json({ ...out, message });
    }));

    app.post(`${root}/invoices/:id/cancel`, panelAuth, handle(async (req, res, who) => {
        res.json({ ...invoices.cancel({ ...who, invoiceId: req.params.id }), message: "Facture annulée." });
    }));

    app.post(`${root}/payout`, panelAuth, handle(async (req, res, who) => {
        const out = invoices.payout({ ...who, amount: req.body?.amount });
        res.json({ ...out, message: `${bank.formatMoney(out.amount)} versés sur ton compte Buckme.` });
    }));
}

module.exports = { registerPanelMetalRoutes };
