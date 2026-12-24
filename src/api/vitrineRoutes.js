// =========================================
// VITRINE — app du téléphone et commandes des clients sur les tablettes
// -----------------------------------------
// Téléphone :
//   GET  /api/vitrine                      entreprises, mes commandes, mon compte Buckme
//   GET  /api/vitrine/companies/:id        catalogue (jamais les quantités)
//   POST /api/vitrine/companies/:id/order  { lines, total, note, color }
//   POST /api/vitrine/orders/:id/:op       cancel | pay
//   GET  /api/vitrine/work                 acheter pour mon entreprise : fournisseurs et commandes
//   POST /api/vitrine/work/order           { supplierId, lines, total, note }  direction
//   POST /api/vitrine/work/orders/:id/cancel
// Tablettes (la tablette relit ensuite ses propres données) :
//   POST /api/panel/vitrine/:companyId/orders/:id/:op   prepare { plate, color } | refuse { answer }
// Règles : src/vitrine/vitrine.js. Fermé hors session (rpGate).
// =========================================

const company = require("../company/company");
const inv = require("../inventory/inventory");
const bank = require("../economy/bank");
const trade = require("../trade/trade");
const vitrine = require("../vitrine/vitrine");
const live = require("./live");
const ui = require("../utils/embeds").themed("commerce");
const { sendDm } = require("./panelLog");

function registerVitrineRoutes(app, { auth, panelAuth, client }) {
    const handle = (fn) => async (req, res) => {
        try {
            await fn(req, res);
        } catch (error) {
            if (error instanceof company.CompanyError || error instanceof inv.InventoryError || error instanceof bank.BankError) {
                return res.status(400).json({ error: error.message.replace(/\*\*/g, "") });
            }
            console.error("❌ Erreur Vitrine :", error);
            res.status(500).json({ error: "Erreur du serveur, réessaie." });
        }
    };
    const unknown = (res) => res.status(404).json({ error: "Action inconnue." });
    const dm = (id, title, text) => { if (id) sendDm(client, id, { embeds: [ui.info(title, text)] }).catch(() => false); };
    const home = (id) => ({ companies: vitrine.companies(id), orders: vitrine.mine(id), wallet: vitrine.wallet(id), works: Boolean(company.membershipOf(id)) });

    /* ---------- Téléphone ---------- */

    app.get("/api/vitrine", auth, handle((req, res) => {
        res.json(home(req.player.discord_id));
    }));

    app.get("/api/vitrine/companies/:id", auth, handle((req, res) => {
        res.json(vitrine.catalogue(req.player.discord_id, req.params.id));
    }));

    app.post("/api/vitrine/companies/:id/order", auth, handle((req, res) => {
        const { lines, total, note, color } = req.body || {};
        const id = req.player.discord_id;
        const out = vitrine.order({ customerId: id, companyId: req.params.id, lines, total, note, color });
        live.emit(out.teamIds, "vitrine", { title: `Commande pour ${out.company}`, body: `${out.customer} : ${out.text}` });
        dm(out.bossId, "🛍️ Commande d'un client", `**${out.customer}** commande chez **${out.company}** : ${out.text}.\nRéponds depuis la tablette de l'entreprise.`);
        res.json({ message: `Commande envoyée à ${out.company}.`, home: home(id) });
    }));

    app.post("/api/vitrine/orders/:id/:op", auth, handle((req, res) => {
        const who = { customerId: req.player.discord_id, orderId: req.params.id };
        if (req.params.op === "cancel") {
            vitrine.cancel(who);
            return res.json({ message: "Commande annulée.", home: home(who.customerId) });
        }
        if (req.params.op === "pay") {
            vitrine.pay(who);
            live.emit(who.customerId, "bank", {});
            return res.json({ message: String(who.orderId).startsWith("p") ? "Payé. Tes clés sont dans ton inventaire." : "Payé. Ta commande est dans ton inventaire.", home: home(who.customerId) });
        }
        unknown(res);
    }));

    app.get("/api/vitrine/work", auth, handle((req, res) => {
        res.json({ work: vitrine.work(req.player.discord_id) });
    }));

    // La caisse d'une entreprise ne se dépense pas avec un téléphone volé
    const ownPhone = (req, res, next) => (req.stolen ? res.status(403).json({ error: "Impossible depuis le téléphone de quelqu'un d'autre." }) : next());
    const workplace = (id) => {
        const m = company.membershipOf(id);
        if (!m) throw new company.CompanyError("Tu n'as pas d'entreprise.");
        return { actorId: id, companyId: m.company.id };
    };

    app.post("/api/vitrine/work/order", auth, ownPhone, handle((req, res) => {
        const who = workplace(req.player.discord_id);
        const b = req.body || {};
        const out = trade.order({ ...who, supplierId: b.supplierId, lines: b.lines, total: b.total, note: b.note });
        dm(out.supplierBossId, "📦 Nouvelle commande", `**${out.buyer}** te commande : ${out.text}.\nRéponds depuis ta tablette, app Commandes.`);
        res.json({ message: out.imported ? "Commande passée : le grossiste est en route." : `Commande envoyée à ${out.supplier}.`, work: vitrine.work(who.actorId) });
    }));

    app.post("/api/vitrine/work/orders/:id/cancel", auth, ownPhone, handle((req, res) => {
        const who = workplace(req.player.discord_id);
        trade.cancelOrder({ ...who, orderId: req.params.id });
        res.json({ message: "Commande annulée. La caisse est remboursée.", work: vitrine.work(who.actorId) });
    }));

    /* ---------- Tablettes ---------- */

    app.post("/api/panel/vitrine/:companyId/orders/:id/:op", panelAuth, handle((req, res) => {
        const who = { actorId: req.discordId, companyId: Number(req.params.companyId), orderId: req.params.id };
        const b = req.body || {};
        if (req.params.op === "prepare") {
            const out = vitrine.prepare({ ...who, plate: b.plate, color: b.color });
            const text = `Ta commande est prête : ${out.text}. Il reste à payer ${bank.formatMoney(out.total * 100)}`;
            live.emit(out.customerId, "vitrine", { title: out.company, body: `${text}.` });
            dm(out.customerId, "🛍️ Commande prête", `**${out.company}** : ${text}, dans l'app Vitrine ou avec la facture reçue sur le panel.`);
            return res.json({ message: `Facture remise à ${out.customer}. Dès le paiement, la commande arrive dans son inventaire.` });
        }
        if (req.params.op === "refuse") {
            const out = vitrine.refuse({ ...who, answer: b.answer });
            const text = `Ta commande est refusée.${out.answer ? ` ${out.answer}` : ""}`;
            live.emit(out.customerId, "vitrine", { title: out.company, body: text });
            dm(out.customerId, "🛍️ Commande refusée", `**${out.company}** : ${text}`);
            return res.json({ message: `Commande de ${out.customer} refusée.` });
        }
        unknown(res);
    }));
}

module.exports = { registerVitrineRoutes };
