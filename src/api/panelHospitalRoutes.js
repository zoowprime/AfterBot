// =========================================
// PANEL — ESPACE HÔPITAL (entreprise du secteur « hospital »)
// -----------------------------------------
//   GET  /api/panel/hospital/:companyId              mon poste, mes droits, l'équipe (postes + licences), l'effectif
//   POST /api/panel/hospital/:companyId/role         { memberId, role }   patron ou directeur
// Les règles sont dans src/hospital/ (hospital.js : postes, licences.js : licences).
// =========================================

const company = require("../company/company");
const hospital = require("../hospital/hospital");
const licences = require("../hospital/licences");
const { sendDm } = require("./panelLog");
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
