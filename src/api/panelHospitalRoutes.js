// =========================================
// PANEL — ESPACE HÔPITAL (entreprise du secteur « hospital »)
// -----------------------------------------
//   GET  /api/panel/hospital/:companyId              mon poste, mes droits, l'équipe (postes + licences), l'effectif
//   POST /api/panel/hospital/:companyId/role         { memberId, role }   patron ou directeur
//   GET  /api/panel/health?q=                        Département de la Santé (agents du gouvernement) : recherche + licences
//   POST /api/panel/health/players/:id/licences      { kind, action, motif }  délivrer / suspendre / rétablir / retirer
// Les règles sont dans src/hospital/ (hospital.js : postes, licences.js : licences).
// =========================================

const company = require("../company/company");
const hospital = require("../hospital/hospital");
const licences = require("../hospital/licences");
const { db } = require("../database/db");
const inv = require("../inventory/inventory");
const { sendDm, sendLog } = require("./panelLog");
const ui = require("../utils/embeds");

function registerPanelHospitalRoutes(app, { panelAuth, client }) {
    const handle = (fn) => async (req, res) => {
        try {
            await fn(req, res);
        } catch (error) {
            if (error instanceof company.CompanyError || error instanceof licences.LicenceError) {
                return res.status(400).json({ error: error.message.replace(/\*\*/g, "") });
            }
            console.error("❌ Erreur hôpital panel :", error);
            res.status(500).json({ error: "Erreur du serveur, réessaie." });
        }
    };

    function overview(discordId, companyId) {
        const access = hospital.requireAccess(discordId, companyId);
        const members = hospital.team(access.company.id);
        return {
            company: { id: access.company.id, name: access.company.name },
            me: {
                role: access.role,
                isBoss: access.isBoss,
                doctorLicensed: access.doctorLicensed,
                nurseLicensed: access.nurseLicensed,
                licences: licences.licencesOf(discordId),
                can: access.can
            },
            directorOnDuty: access.directorOnDuty,
            roles: hospital.ROLE_ORDER.map((id) => {
                const r = hospital.ROLES[id];
                return { id, label: r.label, emoji: r.emoji, summary: r.summary, licence: r.licence ? licences.KINDS[r.licence].short : null };
            }),
            team: members.map((p) => ({
                id: p.id,
                name: p.name,
                isBoss: p.isBoss,
                role: p.role,
                licensed: p.licensed,
                needsLicence: p.needsLicence ? licences.KINDS[p.needsLicence].short : null,
                licences: p.licences
            })),
            staffing: hospital.staffing(members)
        };
    }

    app.get("/api/panel/hospital/:companyId", panelAuth, handle(async (req, res) => {
        res.json(overview(req.discordId, Number(req.params.companyId)));
    }));

    /* ---------- Département de la Santé (gouvernement) ---------- */

    function requireOfficial(req) {
        if (!licences.isOfficial(req.discordId)) throw new licences.LicenceError("Réservé aux agents du gouvernement (Département de la Santé).");
    }

    function healthRow(c) {
        return { id: c.discord_id, name: inv.fullName(c), licences: licences.licencesOf(c.discord_id) };
    }

    app.get("/api/panel/health", panelAuth, handle(async (req, res) => {
        requireOfficial(req);
        const q = String(req.query.q || "").trim().slice(0, 50);
        let rows;
        if (q.length >= 2) {
            const like = `%${q.replace(/[%_]/g, "")}%`;
            rows = db.prepare("SELECT * FROM characters WHERE (first_name || ' ' || last_name) LIKE ? OR last_name LIKE ? ORDER BY last_name LIMIT 25").all(like, like);
        } else {
            // Sans recherche : les titulaires d'une licence
            rows = db.prepare(`
                SELECT c.* FROM characters c
                WHERE EXISTS (SELECT 1 FROM medical_licences l WHERE l.discord_id = c.discord_id AND l.character_created_at = c.created_at)
                ORDER BY c.last_name LIMIT 50`).all();
        }
        res.json({ me: req.discordId, players: rows.map(healthRow) });
    }));

    app.post("/api/panel/health/players/:id/licences", panelAuth, handle(async (req, res) => {
        requireOfficial(req);
        const id = String(req.params.id);
        if (!/^[A-Za-z0-9_]{1,32}$/.test(id)) throw new licences.LicenceError("Joueur introuvable.");
        if (id === req.discordId) throw new licences.LicenceError("Tu ne peux pas agir sur ta propre licence.");
        const out = licences.apply({ discordId: id, kind: req.body?.kind, action: req.body?.action, motif: req.body?.motif, actorId: req.discordId });
        const agent = company.nameOf(req.discordId) || "Un agent";
        await sendDm(client, id, { embeds: [ui.info(out.info.title, out.dm)] }).catch(() => false);
        await sendLog(client, {
            title: `🏛️ ${out.info.title}`, memberId: id,
            fields: [
                { name: "🏛️ Agent de la Santé", value: `<@${req.discordId}> (${agent})`, inline: true },
                { name: "📄 Document", value: `${out.kind.title} (n° ${out.lic.number})`, inline: false },
                out.motif ? { name: "📝 Motif", value: out.motif, inline: false } : null
            ].filter(Boolean)
        }).catch(() => false);
        const c = inv.getCharacter(id);
        res.json({ ok: true, message: `${out.kind.short} ${out.info.done} : ${c ? inv.fullName(c) : id}.`, player: c ? healthRow(c) : null });
    }));

    app.post("/api/panel/hospital/:companyId/role", panelAuth, handle(async (req, res) => {
        const memberId = String(req.body?.memberId || "");
        const out = hospital.setRole({ actorId: req.discordId, companyId: Number(req.params.companyId), memberId, role: String(req.body?.role || "") });
        const role = hospital.ROLES[out.role];
        if (memberId !== req.discordId) {
            sendDm(client, memberId, { embeds: [ui.info(`${role.emoji} Nouveau poste`, `Tu es maintenant **${role.label}** à **${out.company.name}**.\n${role.summary}`)] }).catch(() => false);
        }
        res.json({
            ok: true,
            message: `${company.nameOf(memberId) || "Le membre"} est maintenant ${role.label.toLowerCase()}.${out.warning}`,
            ...overview(req.discordId, out.company.id)
        });
    }));
}

module.exports = { registerPanelHospitalRoutes };
