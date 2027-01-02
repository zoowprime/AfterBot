// =========================================
// PANEL — CARTE DE LEONIDA
// -----------------------------------------
// Ouverte aussi hors session (rpGate) : on peut la consulter sans être en jeu.
//   GET  /api/panel/map                        icônes, lieux retirés, ce que je peux placer
//   GET  /api/panel/map/points/:id/photo?v=    photo du bâtiment
//   POST /api/panel/map/points                 { link | name, category, state, description, x, y }   staff, ou patron pour son entreprise
//   POST /api/panel/map/points/:id             les champs à changer
//   POST /api/panel/map/points/:id/photo       l'image elle-même (Content-Type image/…), 3 Mo au plus
//   POST /api/panel/map/points/:id/photo/remove
//   POST /api/panel/map/points/:id/delete
//   POST /api/panel/map/hidden                 { id, on }   staff : retirer ou remettre un lieu du jeu
//   POST /api/panel/map/territories            { name, color, factionId, ring }   staff : nouvelle zone en couleur
//   POST /api/panel/map/territories/:id        les champs à changer
//   POST /api/panel/map/territories/:id/delete
// Les règles sont dans src/citymap/citymap.js et src/citymap/territories.js.
// =========================================

const express = require("express");
const map = require("../citymap/citymap");
const territories = require("../citymap/territories");
const { CompanyError } = require("../company/company");
const panelStaff = require("../staff/panelStaff");
const { can } = require("./panelAccess");
const { sendLog } = require("./panelLog");

function registerPanelMapRoutes(app, { panelAuth, client, directory }) {
    const handle = (fn) => async (req, res) => {
        try {
            await fn(req, res, { discordId: req.discordId, staff: can(req.grade, "map") });
        } catch (error) {
            if (error instanceof CompanyError) return res.status(400).json({ error: error.message.replace(/\*\*/g, "") });
            console.error("❌ Erreur carte :", error);
            res.status(500).json({ error: "Erreur du serveur, réessaie." });
        }
    };

    // Salon de logs pour tous, et historique du panel pour le staff
    async function trace(who, title, details) {
        if (who.staff) {
            const m = await directory.member(who.discordId).catch(() => null);
            panelStaff.record({ staffId: who.discordId, staffName: m?.displayName || m?.username || who.discordId, action: "map", details: `${title} : ${details}` });
        }
        sendLog(client, { title: `🗺️ ${title}`, [who.staff ? "staffId" : "memberId"]: who.discordId, fields: [{ name: "Lieu", value: details, inline: true }] });
    }
    const answer = (res, who, message, more = {}) => res.json({ message, ...more, map: map.view(who) });

    app.get("/api/panel/map", panelAuth, handle((req, res, who) => {
        res.json(map.view(who));
    }));

    app.get("/api/panel/map/points/:id/photo", panelAuth, handle((req, res) => {
        const photo = map.getPhoto(req.params.id);
        if (!photo) return res.status(404).json({ error: "Pas de photo." });
        res.setHeader("Cache-Control", "private, max-age=604800, immutable");
        res.setHeader("X-Content-Type-Options", "nosniff");
        res.type(photo.mime).send(Buffer.from(photo.data));
    }));

    app.post("/api/panel/map/points", panelAuth, handle(async (req, res, who) => {
        const point = map.create(who, req.body || {});
        await trace(who, "Icône ajoutée sur la carte", map.nameOf(point));
        answer(res, who, `${map.nameOf(point)} est sur la carte.`, { id: point.id });
    }));

    app.post("/api/panel/map/points/:id", panelAuth, handle(async (req, res, who) => {
        const point = map.edit(who, req.params.id, req.body || {});
        await trace(who, "Icône modifiée sur la carte", map.nameOf(point));
        answer(res, who, `${map.nameOf(point)} : modifié.`, { id: point.id });
    }));

    const raw = express.raw({ type: ["image/jpeg", "image/png", "image/webp"], limit: map.PHOTO_MAX });
    app.post("/api/panel/map/points/:id/photo", panelAuth, raw, handle(async (req, res, who) => {
        const point = map.setPhoto(who, req.params.id, Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0));
        await trace(who, "Photo ajoutée sur la carte", map.nameOf(point));
        answer(res, who, "Photo enregistrée.", { id: point.id });
    }));

    app.post("/api/panel/map/points/:id/photo/remove", panelAuth, handle(async (req, res, who) => {
        const point = map.setPhoto(who, req.params.id, null);
        await trace(who, "Photo retirée de la carte", map.nameOf(point));
        answer(res, who, "Photo retirée.", { id: point.id });
    }));

    app.post("/api/panel/map/points/:id/delete", panelAuth, handle(async (req, res, who) => {
        const point = map.remove(who, req.params.id);
        await trace(who, "Icône retirée de la carte", map.nameOf(point));
        answer(res, who, `${map.nameOf(point)} n'est plus sur la carte.`);
    }));

    app.post("/api/panel/map/hidden", panelAuth, handle(async (req, res, who) => {
        const on = Boolean(req.body?.on);
        map.setHidden(who, req.body?.id, on);
        const name = String(req.body?.name || req.body?.id).slice(0, 80);
        await trace(who, on ? "Lieu du jeu retiré de la carte" : "Lieu du jeu remis sur la carte", name);
        answer(res, who, on ? `${name} n'est plus sur la carte.` : `${name} est de retour sur la carte.`);
    }));

    app.post("/api/panel/map/territories", panelAuth, handle(async (req, res, who) => {
        const zone = territories.create(who, req.body || {});
        await trace(who, "Territoire ajouté sur la carte", zone.name);
        answer(res, who, `${zone.name} est sur la carte.`, { id: zone.id });
    }));

    app.post("/api/panel/map/territories/:id", panelAuth, handle(async (req, res, who) => {
        const zone = territories.edit(who, req.params.id, req.body || {});
        await trace(who, "Territoire modifié sur la carte", zone.name);
        answer(res, who, `${zone.name} : modifié.`, { id: zone.id });
    }));

    app.post("/api/panel/map/territories/:id/delete", panelAuth, handle(async (req, res, who) => {
        const zone = territories.remove(who, req.params.id);
        await trace(who, "Territoire retiré de la carte", zone.name);
        answer(res, who, `${zone.name} n'est plus sur la carte.`);
    }));
}

module.exports = { registerPanelMapRoutes };
