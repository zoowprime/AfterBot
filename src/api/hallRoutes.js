// =========================================
// HALL OF FAME DU WIKI
// -----------------------------------------
// Tout le monde, même sans connexion :
//   GET  /api/hall                       les fiches, dans l'ordre ; staff : true si je peux les modifier
//   GET  /api/hall/:id/photo?v=
// Staff, modérateur et plus (hors du verrou RP) :
//   POST /api/hall                       { name, role, end, text, focus: [x, y] }
//   POST /api/hall/:id                   les mêmes champs
//   POST /api/hall/:id/photo             l'image elle-même (Content-Type image/…), 3 Mo au plus
//   POST /api/hall/:id/photo/remove
//   POST /api/hall/:id/move              { up }
//   POST /api/hall/:id/delete
// Les règles sont dans src/hall/hall.js.
// =========================================

const express = require("express");
const hall = require("../hall/hall");
const panelStaff = require("../staff/panelStaff");
const { can } = require("./panelAccess");
const { sendLog } = require("./panelLog");

function registerHallRoutes(app, { sessionOf, client, directory }) {
    const isStaff = async (req) => {
        const session = sessionOf(req);
        return session ? can(await directory.staffGrade(session.discord_id), "hall") : false;
    };

    async function staffOnly(req, res, next) {
        const session = sessionOf(req);
        if (!session) return res.status(401).json({ error: "Non connecté." });
        try {
            if (!await isStaff(req)) return res.status(403).json({ error: "Réservé au staff, à partir de modérateur.", code: "forbidden" });
        } catch (error) {
            console.error("❌ Hall of Fame : Discord ne répond pas :", error?.message || error);
            return res.status(503).json({ error: "Discord ne répond pas, réessaie dans un instant." });
        }
        req.discordId = String(session.discord_id);
        next();
    }

    const handle = (fn) => async (req, res) => {
        try {
            await fn(req, res);
        } catch (error) {
            if (error instanceof hall.HallError) return res.status(400).json({ error: error.message });
            console.error("❌ Erreur Hall of Fame :", error);
            res.status(500).json({ error: "Erreur du serveur, réessaie." });
        }
    };

    const view = (staff) => ({ people: hall.list(), staff, ends: hall.ENDS, limits: hall.LIMITS });

    // Salon de logs et historique du panel, puis la liste à jour
    async function answer(req, res, title, person) {
        const m = await directory.member(req.discordId).catch(() => null);
        panelStaff.record({ staffId: req.discordId, staffName: m?.displayName || m?.username || req.discordId, action: "hall", details: `${title} : ${person.name}` });
        sendLog(client, { title: `⭐ Hall of Fame : ${title.toLowerCase()}`, staffId: req.discordId, fields: [{ name: "🎭 Personnage", value: person.name, inline: true }] });
        res.json({ id: person.id, ...view(true) });
    }

    app.get("/api/hall", handle(async (req, res) => {
        // Discord en panne : la page se lit quand même, sans les boutons du staff
        res.json(view(await isStaff(req).catch(() => false)));
    }));

    app.get("/api/hall/:id/photo", handle((req, res) => {
        const photo = hall.getPhoto(req.params.id);
        if (!photo) return res.status(404).json({ error: "Pas de photo." });
        res.setHeader("Cache-Control", "public, max-age=604800, immutable");
        res.setHeader("X-Content-Type-Options", "nosniff");
        res.type(photo.mime).send(Buffer.from(photo.data));
    }));

    app.post("/api/hall", staffOnly, handle((req, res) => answer(req, res, "Fiche ajoutée", hall.create(req.discordId, req.body || {}))));
    app.post("/api/hall/:id", staffOnly, handle((req, res) => answer(req, res, "Fiche modifiée", hall.edit(req.params.id, req.body || {}))));

    const raw = express.raw({ type: ["image/jpeg", "image/png", "image/webp"], limit: hall.PHOTO_MAX });
    app.post("/api/hall/:id/photo", staffOnly, raw, handle((req, res) =>
        answer(req, res, "Photo enregistrée", hall.setPhoto(req.params.id, Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0)))));
    app.post("/api/hall/:id/photo/remove", staffOnly, handle((req, res) => answer(req, res, "Photo retirée", hall.setPhoto(req.params.id, null))));

    app.post("/api/hall/:id/move", staffOnly, handle((req, res) => {
        hall.move(req.params.id, req.body?.up === true);
        res.json(view(true));
    }));
    app.post("/api/hall/:id/delete", staffOnly, handle((req, res) => answer(req, res, "Fiche retirée", hall.remove(req.params.id))));
}

module.exports = { registerHallRoutes };
