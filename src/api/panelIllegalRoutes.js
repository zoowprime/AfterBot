// =========================================
// PANEL — ILLÉGAL : la tablette (Métiers → Illégal)
// -----------------------------------------
// Fermé hors session comme tout le RP (rpGate). Les règles sont dans src/illegal/illegal.js.
//   GET  /api/panel/illegal                           ce que je vois : gérant ? tablettes, offres reçues, boutique du gérant
//   GET  /api/panel/illegal/people?q=                 joueurs (personnage) à qui vendre une tablette — gérant
//   POST /api/panel/illegal/orders                    { quantity }            commander des tablettes à l'étranger — gérant
//   POST /api/panel/illegal/orders/:id/collect        { to: inventory|company } récupérer une livraison arrivée
//   POST /api/panel/illegal/offers                    { buyerId, price }      proposer une tablette à un joueur — gérant
//   POST /api/panel/illegal/offers/:id/:op            accept | decline (acheteur) · cancel (vendeur)
// =========================================

const { db } = require("../database/db");
const illegal = require("../illegal/illegal");
const { formatMoney } = require("../economy/bank");
const { sendDm, sendLog } = require("./panelLog");
const ui = require("../utils/embeds");

const dollars = (n) => formatMoney(Number(n) * 100);
const DARK = 0x2b2d42;

function registerPanelIllegalRoutes(app, { panelAuth, client }) {
    const handle = (fn) => async (req, res) => {
        try {
            await fn(req, res);
        } catch (error) {
            if (error instanceof illegal.IllegalError) return res.status(400).json({ error: error.message.replace(/\*\*/g, "") });
            console.error("❌ Erreur illégal panel :", error);
            res.status(500).json({ error: "Erreur du serveur, réessaie." });
        }
    };
    const logIt = (payload) => sendLog(client, { color: DARK, ...payload }).catch(() => false);

    app.get("/api/panel/illegal", panelAuth, handle(async (req, res) => {
        res.json(illegal.overview(req.discordId));
    }));

    app.get("/api/panel/illegal/people", panelAuth, handle(async (req, res) => {
        if (!illegal.isManager(req.discordId)) throw new illegal.IllegalError("Réservé au gérant illégal.");
        const q = String(req.query.q || "").trim().slice(0, 50);
        if (q.length < 2) return res.json({ people: [] });
        const like = `%${q.replace(/[%_]/g, "")}%`;
        const rows = db.prepare("SELECT discord_id, first_name, last_name FROM characters WHERE (first_name || ' ' || last_name) LIKE ? OR last_name LIKE ? ORDER BY last_name LIMIT 15").all(like, like);
        res.json({ people: rows.filter((r) => r.discord_id !== req.discordId).map((r) => ({ id: r.discord_id, name: `${r.first_name} ${r.last_name}` })) });
    }));

    app.post("/api/panel/illegal/orders", panelAuth, handle(async (req, res) => {
        const order = illegal.orderTablets({ managerId: req.discordId, quantity: req.body?.quantity });
        logIt({ title: "🕶️ Illégal : commande de tablettes", memberId: req.discordId, fields: [
            { name: "Commande", value: `${order.quantity} × ${order.item}`, inline: true },
            { name: "Payé en liquide", value: dollars(order.total), inline: true },
            { name: "Arrivée", value: `<t:${Math.floor(order.eta / 1000)}:R>`, inline: true }
        ] });
        res.json({ ok: true, message: `Commande passée : ${order.quantity} tablette(s), livraison ${order.eta > Date.now() ? "en route" : "arrivée"}.`, order, ...illegal.overview(req.discordId) });
    }));

    app.post("/api/panel/illegal/orders/:id/collect", panelAuth, handle(async (req, res) => {
        const out = illegal.collect({ managerId: req.discordId, orderId: req.params.id, to: req.body?.to === "company" ? "company" : "inventory" });
        logIt({ title: "🕶️ Illégal : livraison récupérée", memberId: req.discordId, fields: [
            { name: "Tablettes", value: String(out.quantity), inline: true },
            { name: "Rangées dans", value: out.place, inline: true }
        ] });
        res.json({ ok: true, message: `${out.quantity} tablette(s) rangée(s) dans : ${out.place}.`, ...illegal.overview(req.discordId) });
    }));

    app.post("/api/panel/illegal/offers", panelAuth, handle(async (req, res) => {
        const offer = illegal.offerTablet({ sellerId: req.discordId, buyerId: String(req.body?.buyerId || ""), price: req.body?.price });
        await sendDm(client, offer.buyerId, { embeds: [ui.info("📱 Une offre t'attend",
            `**${offer.seller}** te propose une tablette pour **${dollars(offer.price)}** en liquide.\nRéponds depuis le panel, onglet **Métiers → Illégal** (${illegal.OFFER_MINUTES} min).`)] }).catch(() => false);
        logIt({ title: "🕶️ Illégal : tablette proposée", memberId: req.discordId, fields: [
            { name: "Acheteur", value: `<@${offer.buyerId}> (${offer.buyer})`, inline: true },
            { name: "Prix", value: dollars(offer.price), inline: true }
        ] });
        res.json({ ok: true, message: `Offre envoyée à ${offer.buyer}.`, ...illegal.overview(req.discordId) });
    }));

    app.post("/api/panel/illegal/offers/:id/:op", panelAuth, handle(async (req, res) => {
        const op = req.params.op;
        let offer;
        let message;
        if (op === "accept") {
            offer = illegal.acceptOffer({ buyerId: req.discordId, offerId: req.params.id });
            message = `Tablette achetée à ${offer.seller} pour ${dollars(offer.price)}.`;
            await sendDm(client, offer.sellerId, { embeds: [ui.success("📱 Tablette vendue", `**${offer.buyer}** a accepté ton offre : tu reçois **${dollars(offer.price)}** en liquide.`)] }).catch(() => false);
            logIt({ title: "🕶️ Illégal : tablette vendue", memberId: offer.sellerId, fields: [
                { name: "Acheteur", value: `<@${offer.buyerId}> (${offer.buyer})`, inline: true },
                { name: "Prix", value: dollars(offer.price), inline: true }
            ] });
        } else if (op === "decline") {
            offer = illegal.declineOffer({ buyerId: req.discordId, offerId: req.params.id });
            message = "Offre refusée.";
            await sendDm(client, offer.sellerId, { embeds: [ui.info("📱 Offre refusée", `**${offer.buyer}** a refusé ta tablette.`)] }).catch(() => false);
        } else if (op === "cancel") {
            offer = illegal.cancelOffer({ sellerId: req.discordId, offerId: req.params.id });
            message = "Offre annulée.";
        } else {
            return res.status(404).json({ error: "Adresse inconnue." });
        }
        res.json({ ok: true, message, ...illegal.overview(req.discordId) });
    }));
}

module.exports = { registerPanelIllegalRoutes };
