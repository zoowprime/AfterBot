// =========================================
// PANEL — ESPACE HÔPITAL (entreprise du secteur « hospital »)
// -----------------------------------------
//   GET  /api/panel/hospital/:companyId              mon poste, mes droits, l'équipe (postes + licences), l'effectif
//   POST /api/panel/hospital/:companyId/role         { memberId, role }   patron ou directeur
//   GET  /api/panel/hospital/:companyId/patients                 dossiers ouverts (triés par gravité) et derniers clos
//   GET  /api/panel/hospital/:companyId/patients/:fileId         dossier complet (examens, chronologie) sans la pathologie cachée
//   GET  /api/panel/hospital/:companyId/people?q=                citoyens pour ouvrir un dossier
//   POST /api/panel/hospital/:companyId/patients                 { patientId, arrival, circumstance, reason, report }
//   POST /api/panel/hospital/:companyId/patients/:fileId/:action report | triage | vitals | stabilize | scan | interview | diagnose | note | discharge
//   GET  /api/panel/hospital/:companyId/pharmacy                 stock (qualités), registre des stupéfiants, produits que j'ai sur moi
//   POST /api/panel/hospital/:companyId/pharmacy/deposit         { itemId, quantity }       inventaire → pharmacie
//   POST /api/panel/hospital/:companyId/pharmacy/withdraw        { itemId, quantity, quality }  pharmacie → inventaire (gestion)
//   POST /api/panel/hospital/:companyId/registry/sign            { ids | "all" }            secrétaire ou directeur
//   GET  /api/panel/health?q=                        Département de la Santé (agents du gouvernement) : recherche + licences
//   POST /api/panel/health/players/:id/licences      { kind, action, motif }  délivrer / suspendre / rétablir / retirer
// Les règles sont dans src/hospital/ (hospital.js : postes, licences.js : licences).
// =========================================

const company = require("../company/company");
const hospital = require("../hospital/hospital");
const licences = require("../hospital/licences");
const patients = require("../hospital/patients");
const pharmacy = require("../hospital/pharmacy");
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
                can: access.can,
                actions: patients.allowedActions(access)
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

    /* ---------- Dossiers patients ---------- */

    // Prévient le patient (et l'équipe) quand un patient meurt faute de soins
    function announceDeaths(rows) {
        for (const r of rows) {
            sendDm(client, r.patient_id, { embeds: [ui.error("🕯️ Décès", "Faute de soins à temps, ton personnage n'a pas survécu à ses blessures.\nRapproche-toi du staff pour la suite de ton RP.")] }).catch(() => false);
        }
    }

    function listOut(discordId, companyId) {
        const a = hospital.requireAccess(discordId, companyId);
        const out = patients.listFor(a.company.id);
        announceDeaths(out.deaths);
        return { open: out.open, closed: out.closed };
    }

    function fileOut(discordId, companyId, fileId) {
        const a = hospital.requireAccess(discordId, companyId);
        const row = patients.advance(patients.requireFile(a.company.id, fileId));
        if (row.died) announceDeaths([row]);
        return patients.detail(row);
    }

    app.get("/api/panel/hospital/:companyId/patients", panelAuth, handle(async (req, res) => {
        res.json({
            ...listOut(req.discordId, Number(req.params.companyId)),
            circumstances: patients.CIRCUMSTANCES.map((c) => ({ id: c.id, label: c.label })),
            pathologies: patients.PATHOLOGIES.map((p) => ({ id: p.id, name: p.name, group: p.group, severity: p.severity })),
            stepMinutes: patients.STEP_MS / 60_000
        });
    }));

    app.get("/api/panel/hospital/:companyId/patients/:fileId", panelAuth, handle(async (req, res) => {
        res.json({ file: fileOut(req.discordId, Number(req.params.companyId), Number(req.params.fileId)) });
    }));

    app.get("/api/panel/hospital/:companyId/people", panelAuth, handle(async (req, res) => {
        hospital.requireAccess(req.discordId, Number(req.params.companyId));
        const q = String(req.query.q || "").trim().slice(0, 50);
        if (q.length < 2) return res.json({ people: [] });
        const like = `%${q.replace(/[%_]/g, "")}%`;
        const rows = db.prepare("SELECT discord_id, first_name, last_name, age, sex FROM characters WHERE (first_name || ' ' || last_name) LIKE ? OR last_name LIKE ? ORDER BY last_name LIMIT 15").all(like, like);
        res.json({ people: rows.filter((r) => r.discord_id !== req.discordId).map((r) => ({ id: r.discord_id, name: `${r.first_name} ${r.last_name}`, age: r.age, sex: r.sex })) });
    }));

    app.post("/api/panel/hospital/:companyId/patients", panelAuth, handle(async (req, res) => {
        const b = req.body || {};
        const row = patients.openFile({
            actorId: req.discordId, companyId: Number(req.params.companyId), patientId: b.patientId,
            arrival: b.arrival, circumstance: b.circumstance, reason: b.reason, report: b.report
        });
        sendDm(client, row.patient_id, { embeds: [ui.info("🏥 Prise en charge", `Tu es pris en charge à l'hôpital (dossier n° ${row.id}).\nReste en RP avec l'équipe soignante.`)] }).catch(() => false);
        res.json({ ok: true, message: `Dossier n° ${row.id} ouvert pour ${row.patient_name}.`, file: patients.detail(row) });
    }));

    app.post("/api/panel/hospital/:companyId/patients/:fileId/:action", panelAuth, handle(async (req, res) => {
        const out = patients.act({
            actorId: req.discordId, companyId: Number(req.params.companyId), fileId: Number(req.params.fileId),
            action: String(req.params.action), body: req.body || {}
        });
        if (out.row.status === "discharged") {
            sendDm(client, out.row.patient_id, { embeds: [ui.success("🏥 Sortie de l'hôpital", "Tu es autorisé à sortir. Prends soin de toi !")] }).catch(() => false);
        }
        res.json({ ok: true, message: out.message, file: patients.detail(out.row) });
    }));

    /* ---------- Pharmacie et registre ---------- */

    function pharmacyOut(discordId, companyId) {
        const a = hospital.requireAccess(discordId, companyId);
        const mine = inv.getSlots(discordId).filter((sl) => pharmacy.isPharmacyItem(sl.item_id));
        const carried = new Map();
        for (const sl of mine) carried.set(sl.item_id, (carried.get(sl.item_id) || 0) + sl.quantity);
        return {
            ...pharmacy.stockView(a.company.id),
            carried: [...carried.entries()].map(([id, quantity]) => ({ id, name: pharmacy.nameOfItem(id), quantity })),
            registry: pharmacy.registry(a.company.id),
            unsigned: pharmacy.unsignedCount(a.company.id),
            qualities: pharmacy.QUALITY_LABELS
        };
    }

    app.get("/api/panel/hospital/:companyId/pharmacy", panelAuth, handle(async (req, res) => {
        res.json(pharmacyOut(req.discordId, Number(req.params.companyId)));
    }));

    app.post("/api/panel/hospital/:companyId/pharmacy/:op", panelAuth, handle(async (req, res) => {
        if (!["deposit", "withdraw"].includes(req.params.op)) throw new company.CompanyError("Action inconnue.");
        const args = { actorId: req.discordId, companyId: Number(req.params.companyId), itemId: String(req.body?.itemId || ""), quantity: req.body?.quantity, quality: String(req.body?.quality || "standard") };
        const out = req.params.op === "deposit" ? pharmacy.deposit(args) : pharmacy.withdraw(args);
        res.json({
            ok: true,
            message: req.params.op === "deposit" ? `${out.quantity} × ${out.item} rangé(s) en pharmacie.` : `${out.quantity} × ${out.item} sorti(s) de la pharmacie.`,
            ...pharmacyOut(req.discordId, Number(req.params.companyId))
        });
    }));

    app.post("/api/panel/hospital/:companyId/registry/sign", panelAuth, handle(async (req, res) => {
        const n = pharmacy.sign({ actorId: req.discordId, companyId: Number(req.params.companyId), ids: req.body?.ids });
        res.json({ ok: true, message: n ? `${n} ligne(s) signée(s) au registre.` : "Rien à signer.", ...pharmacyOut(req.discordId, Number(req.params.companyId)) });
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
