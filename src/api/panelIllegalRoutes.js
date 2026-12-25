// =========================================
// PANEL — ILLÉGAL : la tablette (Métiers → Illégal)
// -----------------------------------------
// Fermé hors session comme tout le RP (rpGate). Les règles sont dans src/illegal/illegal.js.
//   GET  /api/panel/illegal                           ce que je vois : gérant ? tablettes, offres reçues, boutique du gérant
//   GET  /api/panel/illegal/people?q=                 joueurs (personnage) à qui vendre une tablette — gérant
//   POST /api/panel/illegal/orders                    { quantity, itemId }    commander à l'étranger (sans itemId : des tablettes) — gérant
//   POST /api/panel/illegal/orders/:id/collect        { to: inventory|company } récupérer une livraison arrivée
//   POST /api/panel/illegal/offers                    { buyerId, price }      proposer une tablette à un joueur — gérant
//   POST /api/panel/illegal/offers/:id/:op            accept | decline (acheteur) · cancel (vendeur)
//   POST /api/panel/illegal/faction                   { name }                créer sa faction (tablette sur soi)
//   POST /api/panel/illegal/faction/invites           { playerId }            recruter (chef, co-chef ; le joueur doit avoir sa tablette)
//   POST /api/panel/illegal/faction/invites/:id/:op   accept | decline (invité) · cancel (chef, co-chef)
//   POST /api/panel/illegal/faction/members/:id/:op   role { role: colead|member } · lead (passer la main) — chef ; kick — chef, co-chef
//   POST /api/panel/illegal/faction/leave             quitter (pas le chef)
//   POST /api/panel/illegal/faction/dissolve          { confirmName }         chef
//   POST /api/panel/illegal/factions/:id/business     { business }            gérant : attribuer / retirer un business
//   POST /api/panel/illegal/supply                    { items: [{ itemId, quantity }], note }  faction : demander (chef, co-chef)
//   POST /api/panel/illegal/supply/:id/:op            pay | cancel | collect { to } (faction) · quote { price } | refuse { reason } | ship (gérant)
//   POST /api/panel/illegal/craft                     { recipeId, name }      membre : poser les matières sur l'établi
//   POST /api/panel/illegal/craft/:id/finish          { score }               fin du mini-jeu : l'objet arrive
//   POST /api/panel/illegal/craft/:id/cancel                                  abandon : matières rendues
//   POST /api/panel/illegal/wallet/:op                deposit | withdraw { amount }   caisse du gérant
// =========================================

const { db } = require("../database/db");
const illegal = require("../illegal/illegal");
const factions = require("../illegal/factions");
const supply = require("../illegal/supply");
const craft = require("../illegal/craft");
const { formatMoney } = require("../economy/bank");
const { sendDm, sendLog } = require("./panelLog");
const ui = require("../utils/embeds").themed("reseau");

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
    // Tout ce que la tablette affiche : gérant, tablettes, offres, faction, invitations
    function full(id) {
        const out = { me: String(id), ...illegal.overview(id), ...factions.view(id) };
        if (out.faction) {
            const f = factions.getFaction(out.faction.id);
            Object.assign(out.faction, supply.factionView(f), craft.view(id, f));
        }
        if (out.manager) Object.assign(out, supply.managerView(id));
        return out;
    }

    app.get("/api/panel/illegal", panelAuth, handle(async (req, res) => {
        res.json(full(req.discordId));
    }));

    app.get("/api/panel/illegal/people", panelAuth, handle(async (req, res) => {
        const fm = factions.membershipOf(req.discordId);
        if (!illegal.isManager(req.discordId) && !(fm && fm.role !== "member")) throw new illegal.IllegalError("Réservé au gérant illégal et aux chefs de faction.");
        const q = String(req.query.q || "").trim().slice(0, 50);
        if (q.length < 2) return res.json({ people: [] });
        const like = `%${q.replace(/[%_]/g, "")}%`;
        const rows = db.prepare("SELECT discord_id, first_name, last_name FROM characters WHERE (first_name || ' ' || last_name) LIKE ? OR last_name LIKE ? ORDER BY last_name LIMIT 15").all(like, like);
        res.json({ people: rows.filter((r) => r.discord_id !== req.discordId).map((r) => ({ id: r.discord_id, name: `${r.first_name} ${r.last_name}` })) });
    }));

    app.post("/api/panel/illegal/orders", panelAuth, handle(async (req, res) => {
        const { itemId, quantity } = req.body || {};
        const order = itemId ? illegal.orderGoods({ managerId: req.discordId, itemId, quantity }) : illegal.orderTablets({ managerId: req.discordId, quantity });
        logIt({ title: "🕶️ Illégal : commande à l'étranger", memberId: req.discordId, fields: [
            { name: "Commande", value: `${order.quantity} × ${order.item}`, inline: true },
            { name: "Payé en liquide", value: dollars(order.total), inline: true },
            { name: "Arrivée", value: `<t:${Math.floor(order.eta / 1000)}:R>`, inline: true }
        ] });
        res.json({ ok: true, message: `Commande passée : ${order.quantity} × ${order.item}, livraison ${order.eta > Date.now() ? "en route" : "arrivée"}.`, order, ...full(req.discordId) });
    }));

    app.post("/api/panel/illegal/orders/:id/collect", panelAuth, handle(async (req, res) => {
        const out = illegal.collect({ managerId: req.discordId, orderId: req.params.id, to: req.body?.to === "company" ? "company" : "inventory" });
        logIt({ title: "🕶️ Illégal : livraison récupérée", memberId: req.discordId, fields: [
            { name: "Livraison", value: `${out.quantity} × ${out.item}`, inline: true },
            { name: "Rangées dans", value: out.place, inline: true }
        ] });
        res.json({ ok: true, message: `${out.quantity} × ${out.item} : rangé dans ${out.place}.`, ...full(req.discordId) });
    }));

    app.post("/api/panel/illegal/offers", panelAuth, handle(async (req, res) => {
        const offer = illegal.offerTablet({ sellerId: req.discordId, buyerId: String(req.body?.buyerId || ""), price: req.body?.price });
        await sendDm(client, offer.buyerId, { embeds: [ui.info("📱 Une offre t'attend",
            `**${offer.seller}** te propose une tablette pour **${dollars(offer.price)}** en liquide.\nRéponds depuis le panel, onglet **Métiers → Illégal** (${illegal.OFFER_MINUTES} min).`)] }).catch(() => false);
        logIt({ title: "🕶️ Illégal : tablette proposée", memberId: req.discordId, fields: [
            { name: "Acheteur", value: `<@${offer.buyerId}> (${offer.buyer})`, inline: true },
            { name: "Prix", value: dollars(offer.price), inline: true }
        ] });
        res.json({ ok: true, message: `Offre envoyée à ${offer.buyer}.`, ...full(req.discordId) });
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
        res.json({ ok: true, message, ...full(req.discordId) });
    }));

    /* ---------- Factions ---------- */

    app.post("/api/panel/illegal/faction", panelAuth, handle(async (req, res) => {
        const f = factions.create({ discordId: req.discordId, name: req.body?.name });
        logIt({ title: "🕶️ Illégal : faction créée", memberId: req.discordId, fields: [{ name: "Faction", value: f.name, inline: true }] });
        res.json({ ok: true, message: `Faction « ${f.name} » créée. Tu en es le chef.`, ...full(req.discordId) });
    }));

    app.post("/api/panel/illegal/faction/invites", panelAuth, handle(async (req, res) => {
        const inv = factions.invite({ actorId: req.discordId, targetId: req.body?.playerId });
        await sendDm(client, inv.playerId, { embeds: [ui.info("🕶️ Invitation", `**${inv.by}** t'invite dans la faction **${inv.faction}**.\nRéponds depuis ta tablette (panel, Métiers → Illégal) dans l'heure.`)] }).catch(() => false);
        res.json({ ok: true, message: `Invitation envoyée à ${inv.player}.`, ...full(req.discordId) });
    }));

    app.post("/api/panel/illegal/faction/invites/:id/:op", panelAuth, handle(async (req, res) => {
        const op = req.params.op;
        let message;
        if (op === "accept" || op === "decline") {
            const out = factions.answerInvite({ discordId: req.discordId, inviteId: req.params.id, accept: op === "accept" });
            message = out.accepted ? `Bienvenue dans « ${out.faction.name} ».` : "Invitation refusée.";
            if (out.accepted) {
                logIt({ title: "🕶️ Illégal : nouveau membre", memberId: req.discordId, fields: [{ name: "Faction", value: out.faction.name, inline: true }] });
            }
        } else if (op === "cancel") {
            factions.cancelInvite({ actorId: req.discordId, inviteId: req.params.id });
            message = "Invitation annulée.";
        } else {
            return res.status(404).json({ error: "Adresse inconnue." });
        }
        res.json({ ok: true, message, ...full(req.discordId) });
    }));

    app.post("/api/panel/illegal/faction/members/:id/:op", panelAuth, handle(async (req, res) => {
        const target = String(req.params.id);
        const op = req.params.op;
        let message;
        if (op === "role") {
            const out = factions.setRole({ actorId: req.discordId, targetId: target, role: req.body?.role });
            message = out.role === "colead" ? `${illegal.nameOf(target)} est maintenant co-chef.` : `${illegal.nameOf(target)} redevient membre.`;
        } else if (op === "lead") {
            factions.transferLead({ actorId: req.discordId, targetId: target });
            message = `${illegal.nameOf(target)} est le nouveau chef. Tu deviens co-chef.`;
        } else if (op === "kick") {
            const out = factions.kick({ actorId: req.discordId, targetId: target });
            message = `${illegal.nameOf(target)} est exclu de la faction.`;
            await sendDm(client, target, { embeds: [ui.info("🕶️ Faction", `Tu as été exclu de **${out.faction.name}**.`)] }).catch(() => false);
        } else {
            return res.status(404).json({ error: "Adresse inconnue." });
        }
        res.json({ ok: true, message, ...full(req.discordId) });
    }));

    app.post("/api/panel/illegal/faction/leave", panelAuth, handle(async (req, res) => {
        const out = factions.leave({ discordId: req.discordId });
        res.json({ ok: true, message: `Tu as quitté « ${out.faction.name} ».`, ...full(req.discordId) });
    }));

    app.post("/api/panel/illegal/faction/dissolve", panelAuth, handle(async (req, res) => {
        const out = factions.dissolve({ actorId: req.discordId, confirmName: req.body?.confirmName });
        logIt({ title: "🕶️ Illégal : faction dissoute", memberId: req.discordId, fields: [
            { name: "Faction", value: out.faction.name, inline: true }, { name: "Membres", value: String(out.members.length), inline: true }] });
        res.json({ ok: true, message: `Faction « ${out.faction.name} » dissoute.`, ...full(req.discordId) });
    }));

    app.post("/api/panel/illegal/factions/:id/business", panelAuth, handle(async (req, res) => {
        const out = factions.setBusiness({ managerId: req.discordId, factionId: req.params.id, business: String(req.body?.business || "") });
        logIt({ title: "🕶️ Illégal : business attribué", memberId: req.discordId, fields: [
            { name: "Faction", value: out.faction.name, inline: true }, { name: "Business", value: out.business ? out.business.name : "Aucun", inline: true }] });
        for (const m of factions.members(out.faction.id).filter((x) => x.role !== "member")) {
            await sendDm(client, m.id, { embeds: [ui.info("🕶️ Business", out.business
                ? `Le gérant confie le business **${out.business.name}** à **${out.faction.name}**. Les recettes sont dans ta tablette.`
                : `Le gérant retire le business de **${out.faction.name}**.`)] }).catch(() => false);
        }
        res.json({ ok: true, message: out.business ? `Business « ${out.business.name} » confié à ${out.faction.name}.` : `Business retiré à ${out.faction.name}.`, ...full(req.discordId) });
    }));

    /* ---------- Commandes des factions au gérant ---------- */

    // Prévient le gérant ou les chefs de la faction (MP)
    async function tell(ids, title, text) {
        for (const id of ids) await sendDm(client, id, { embeds: [ui.info(title, text)] }).catch(() => false);
    }
    const factionHeads = (factionId) => factions.members(factionId).filter((m) => m.role !== "member").map((m) => m.id);

    app.post("/api/panel/illegal/supply", panelAuth, handle(async (req, res) => {
        const order = supply.request({ actorId: req.discordId, items: req.body?.items, note: req.body?.note });
        const managerId = factions.getFaction(order.factionId).business_by;
        await tell([managerId], "🕶️ Nouvelle commande", `**${order.faction}** te commande ${order.units} unité(s). Fais ton devis depuis ta tablette (app Commandes).`);
        logIt({ title: "🕶️ Illégal : commande de faction", memberId: req.discordId, fields: [
            { name: "Faction", value: order.faction, inline: true },
            { name: "Produits", value: order.items.map((i) => `${i.quantity} × ${i.name}`).join("\n").slice(0, 1000), inline: false }] });
        res.json({ ok: true, message: "Commande envoyée au gérant. Attends son devis.", ...full(req.discordId) });
    }));

    app.post("/api/panel/illegal/supply/:id/:op", panelAuth, handle(async (req, res) => {
        const id = req.params.id;
        const op = req.params.op;
        let message;
        if (op === "quote") {
            const o = supply.quote({ managerId: req.discordId, orderId: id, price: req.body?.price });
            message = `Devis envoyé : ${dollars(o.price)}.`;
            await tell(factionHeads(o.factionId), "🕶️ Devis reçu", `Le gérant propose ta commande pour **${dollars(o.price)}** en liquide. Paie-la depuis ta tablette (Faction → Commandes).`);
        } else if (op === "refuse") {
            const o = supply.refuse({ managerId: req.discordId, orderId: id, reason: req.body?.reason });
            message = "Commande refusée.";
            await tell(factionHeads(o.factionId), "🕶️ Commande refusée", `Le gérant refuse ta commande${o.note ? ` : « ${o.note} »` : "."}`);
        } else if (op === "pay") {
            const o = supply.pay({ actorId: req.discordId, orderId: id });
            message = `Commande payée (${dollars(o.price)}). Le gérant doit lancer l'import.`;
            await tell([factions.getFaction(o.factionId)?.business_by].filter(Boolean), "🕶️ Commande payée", `**${o.faction}** a payé ${dollars(o.price)} (dans ta caisse). Lance l'import depuis ta tablette.`);
            logIt({ title: "🕶️ Illégal : commande payée", memberId: req.discordId, fields: [{ name: "Faction", value: o.faction, inline: true }, { name: "Montant", value: dollars(o.price), inline: true }] });
        } else if (op === "cancel") {
            supply.cancel({ actorId: req.discordId, orderId: id });
            message = "Commande annulée.";
        } else if (op === "ship") {
            const o = supply.ship({ managerId: req.discordId, orderId: id });
            message = o.eta > Date.now() ? "Import lancé : livraison en route." : "Import lancé : déjà arrivé.";
            await tell(factionHeads(o.factionId), "🕶️ Commande en route", `Ta commande arrive <t:${Math.floor(o.eta / 1000)}:R>. Récupère-la depuis ta tablette.`);
            logIt({ title: "🕶️ Illégal : import lancé", memberId: req.discordId, fields: [{ name: "Faction", value: o.faction, inline: true }, { name: "Coût à l'étranger", value: dollars(o.cost), inline: true }] });
        } else if (op === "collect") {
            const out = supply.collect({ actorId: req.discordId, orderId: id, to: req.body?.to === "company" ? "company" : "inventory" });
            message = `Commande rangée dans : ${out.place}.`;
        } else {
            return res.status(404).json({ error: "Adresse inconnue." });
        }
        res.json({ ok: true, message, ...full(req.discordId) });
    }));

    /* ---------- Fabrication ---------- */

    app.post("/api/panel/illegal/craft", panelAuth, handle(async (req, res) => {
        const c = craft.start({ discordId: req.discordId, recipeId: req.body?.recipeId, name: req.body?.name });
        res.json({ ok: true, craft: c, ...full(req.discordId) });
    }));

    app.post("/api/panel/illegal/craft/:id/:op", panelAuth, handle(async (req, res) => {
        const op = req.params.op;
        if (op === "finish") {
            const c = craft.finish({ discordId: req.discordId, craftId: req.params.id, score: req.body?.score });
            logIt({ title: "🕶️ Illégal : fabrication", memberId: req.discordId, fields: [
                { name: "Produit", value: c.outputs.map((o) => `${o.quantity} × ${o.name}`).join(", "), inline: true },
                { name: "Qualité", value: `${c.quality} (${c.score})`, inline: true }] });
            return res.json({ ok: true, message: `Fabriqué : ${c.outputs.map((o) => `${o.quantity} × ${o.name}`).join(", ")}. Qualité ${c.quality.toLowerCase()}.`, craft: c, ...full(req.discordId) });
        }
        if (op === "cancel") {
            craft.cancel({ discordId: req.discordId, craftId: req.params.id });
            return res.json({ ok: true, message: "Fabrication annulée : matières rendues.", ...full(req.discordId) });
        }
        res.status(404).json({ error: "Adresse inconnue." });
    }));

    app.post("/api/panel/illegal/wallet/:op", panelAuth, handle(async (req, res) => {
        const op = req.params.op;
        if (op !== "deposit" && op !== "withdraw") return res.status(404).json({ error: "Adresse inconnue." });
        const out = op === "deposit"
            ? supply.walletDeposit({ managerId: req.discordId, amount: req.body?.amount })
            : supply.walletWithdraw({ managerId: req.discordId, amount: req.body?.amount });
        res.json({ ok: true, message: `${op === "deposit" ? "Déposé" : "Retiré"} : ${dollars(out.amount)}. Caisse : ${dollars(out.balance)}.`, ...full(req.discordId) });
    }));
}

module.exports = { registerPanelIllegalRoutes };
