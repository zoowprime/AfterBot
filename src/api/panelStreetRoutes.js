// =========================================
// PANEL — VENTE DE DROGUE DANS LA RUE (depuis l'inventaire)
// -----------------------------------------
// Fermé hors session comme tout le RP (rpGate). Les règles sont dans src/illegal/street.js.
// Les prix et la demande ne sortent jamais d'ici : le joueur les découvre en vendant.
//   GET  /api/panel/street                  les secteurs (nom seulement) et les durées
//   POST /api/panel/street                  { slotId, sector, spot: { x, y, name }, onSite: true }   chercher un client
//   GET  /api/panel/street/:id              où en est la vente
//   POST /api/panel/street/:id/finish       échange terminé : 1 unité en moins, argent reçu
//   POST /api/panel/street/:id/cancel       partir
// =========================================

const street = require("../illegal/street");
const { IllegalError } = require("../illegal/illegal");
const { formatMoney } = require("../economy/bank");
const bus = require("../actions/panelBus");
const dispatch = require("../police/dispatch");
const ui = require("../utils/embeds");
const { sendLog, sendDm } = require("./panelLog");
const { panelInventory } = require("./panelRoutes");

function registerPanelStreetRoutes(app, { panelAuth, client }) {
    const handle = (fn) => async (req, res) => {
        try {
            await fn(req, res);
        } catch (error) {
            if (error instanceof IllegalError) return res.status(400).json({ error: error.message });
            console.error("❌ Erreur vente de rue :", error);
            res.status(500).json({ error: "Erreur du serveur, réessaie." });
        }
    };

    // Policiers en jeu : carte en direct sur le panel à chaque vente, et message privé
    // et le point exact sur leur carte
    function warnPolice(alert, sector, spot) {
        dispatch.raise({ kind: "sale", ref: `sale:${sector}`, title: "Vente de drogue", detail: `Secteur ${alert.sectorName}`, spot, now: alert.at });
        for (const id of street.policeOnDuty()) {
            bus.notify(id);
            if (!alert.dm) continue;
            sendDm(client, id, { embeds: [ui.info("🚨 Vente de drogue signalée",
                `Une vente vient d'avoir lieu à **${alert.sectorName}**, <t:${Math.floor(alert.at / 1000)}:t>.\n${alert.count} ventes signalées dans ce secteur.`)] });
        }
    }

    app.get("/api/panel/street", panelAuth, handle((req, res) => {
        res.json({ sectors: street.sectors(), searchMs: street.SEARCH_MS, dealMs: street.DEAL_MS });
    }));

    app.post("/api/panel/street", panelAuth, handle((req, res) => {
        if (req.body?.onSite !== true) throw new IllegalError("Confirme que tu es bien sur place en jeu.");
        const { sale, firstHere } = street.start({ discordId: req.discordId, slotId: req.body?.slotId, sector: req.body?.sector, spot: street.cleanSpot(req.body?.spot) });
        // Le staff peut aller vérifier que le vendeur est vraiment dans la zone
        if (firstHere) {
            sendLog(client, { title: "💊 Vente de drogue en cours", color: 0x2b2d42, memberId: req.discordId, fields: [
                { name: "Secteur annoncé", value: sale.sectorName, inline: true },
                { name: "Produit", value: sale.name, inline: true },
                { name: "À vérifier", value: "Le joueur doit être sur place en jeu et ne pas bouger.", inline: false }] }).catch(() => false);
        }
        res.json({ ok: true, sale });
    }));

    app.get("/api/panel/street/:id", panelAuth, handle((req, res) => {
        res.json({ sale: street.state({ discordId: req.discordId, saleId: req.params.id }) });
    }));

    app.post("/api/panel/street/:id/:op", panelAuth, handle((req, res) => {
        const args = { discordId: req.discordId, saleId: req.params.id };
        if (req.params.op === "cancel") {
            street.cancel(args);
            return res.json({ ok: true });
        }
        if (req.params.op !== "finish") return res.status(404).json({ error: "Adresse inconnue." });
        const { sale, left, alert, spot } = street.finish(args);
        if (alert) warnPolice(alert, sale.sector, spot);
        res.json({ ok: true, message: `Vendu : 1 × ${sale.name} pour ${formatMoney(sale.price * 100)}.`, sale, left, inventory: panelInventory(req.discordId) });
    }));
}

module.exports = { registerPanelStreetRoutes };
