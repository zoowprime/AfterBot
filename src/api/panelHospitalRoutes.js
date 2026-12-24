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
//   POST /api/panel/hospital/:companyId/pharmacy/theft           { items: [{ itemId, quality, quantity }], note, suspect }  déclarer un vol
//   POST /api/panel/hospital/:companyId/pharmacy/stocktake       inventaire des stupéfiants (registre ↔ stock)
//   POST /api/panel/hospital/:companyId/registry/sign            { ids | "all" }            secrétaire ou directeur
//   GET  /api/panel/hospital/:companyId/finance                  caisse, journal, salaires, factures, catalogue des filières
//   POST /api/panel/hospital/:companyId/finance/:op              fund | payout | salary | payroll | buy
//   POST /api/panel/hospital/:companyId/bills                    { fileId, amount, motif }   facturer un dossier
//   POST /api/panel/hospital/:companyId/bills/:billId/cancel
//   GET  /api/panel/hospital/:companyId/lab                      recettes, lots au repos, ma préparation
//   POST /api/panel/hospital/:companyId/lab/start                { medId }  → paramètres du mini-jeu
//   POST /api/panel/hospital/:companyId/lab/:id/:op              finish { grind, dose, mix } | collect | abandon
//   GET  /api/panel/hospital/:companyId/patients/:fileId/surgery         types d'opération + mon opération en cours
//   POST /api/panel/hospital/:companyId/patients/:fileId/surgery/start   { operation } → paramètres du mini-jeu
//   POST /api/panel/hospital/:companyId/surgery/:surgeryId/:op           finish { incision, intervention, suture } | abandon
//                                                                        | invite { playerIds } | live { step, stage, t, events, done }
//   GET  /api/panel/hospital/:companyId/theatre                          Actions → Bloc opératoire : patients, types d'opération
//   GET  /api/panel/care                             mes factures médicales et ordonnances (patient)
//   POST /api/panel/care/bills/:id/pay               payer depuis mon compte Buckme
//   GET  /api/panel/health?q=                        Département de la Santé (agents du gouvernement) : recherche + licences
//   POST /api/panel/health/players/:id/licences      { kind, action, motif }  délivrer / suspendre / rétablir / retirer
// Les règles sont dans src/hospital/ (hospital.js : postes, licences.js : licences).
// =========================================

const company = require("../company/company");
const hospital = require("../hospital/hospital");
const licences = require("../hospital/licences");
const patients = require("../hospital/patients");
const pharmacy = require("../hospital/pharmacy");
const finance = require("../hospital/finance");
const lab = require("../hospital/lab");
const presence = require("../session/presence");
const surgery = require("../hospital/surgery");
const theatre = require("../actions/theatre");
const { formatMoney } = require("../economy/bank");
const { db } = require("../database/db");
const inv = require("../inventory/inventory");
const { sendDm, sendLog } = require("./panelLog");
const ui = require("../utils/embeds").themed("hopital");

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
        res.json({ me: req.discordId, players: rows.map(healthRow), flags: finance.flags() });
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

    app.post("/api/panel/health/flags/:id/close", panelAuth, handle(async (req, res) => {
        requireOfficial(req);
        finance.closeFlag(req.params.id);
        res.json({ ok: true, message: "Signalement classé.", flags: finance.flags() });
    }));

    /* ---------- Dossiers patients ---------- */

    // Prévient le patient (et l'équipe) quand un patient meurt faute de soins
    function announceDeaths(rows, why = "Faute de soins à temps, ton personnage n'a pas survécu à ses blessures.") {
        for (const r of rows) {
            sendDm(client, r.patient_id, { embeds: [ui.error("🕯️ Décès", `${why}\nRapproche-toi du staff pour la suite de ton RP.`)] }).catch(() => false);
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
        return fileDetail(row);
    }

    // Dossier + facture (et tarif conseillé)
    function fileDetail(row) {
        return {
            ...patients.detail(row),
            bill: finance.billOfFile(row.id),
            suggestedBill: finance.suggestBill(row),
            // Faim / soif du patient : « affaibli » à 0 %
            condition: presence.conditionOf(row.patient_id)
        };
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
        res.json({ ok: true, message: `Dossier n° ${row.id} ouvert pour ${row.patient_name}.`, file: fileDetail(row) });
    }));

    app.post("/api/panel/hospital/:companyId/patients/:fileId/:action", panelAuth, handle(async (req, res) => {
        const out = patients.act({
            actorId: req.discordId, companyId: Number(req.params.companyId), fileId: Number(req.params.fileId),
            action: String(req.params.action), body: req.body || {}
        });
        if (out.row.status === "discharged") {
            sendDm(client, out.row.patient_id, { embeds: [ui.success("🏥 Sortie de l'hôpital", "Tu es autorisé à sortir. Prends soin de toi !")] }).catch(() => false);
        }
        res.json({ ok: true, message: out.message, file: fileDetail(out.row) });
    }));

    /* ---------- Pharmacie et registre ---------- */

    function pharmacyOut(discordId, companyId) {
        const a = hospital.requireAccess(discordId, companyId);
        const mine = inv.getSlots(discordId).filter((sl) => pharmacy.isPharmacyItem(sl.item_id));
        const carried = new Map();
        for (const sl of mine) carried.set(sl.item_id, (carried.get(sl.item_id) || 0) + sl.quantity);
        return {
            ...pharmacy.stockView(a.company.id, a),
            canReserve: pharmacy.canUseReserve(a),
            canDesk: Boolean(a.can.desk || a.can.manage),
            moves: a.can.desk || a.can.manage ? pharmacy.moves(a.company.id) : [],
            carried: [...carried.entries()].map(([id, quantity]) => ({ id, name: pharmacy.nameOfItem(id), quantity })),
            // Registre des stupéfiants : soignants de la réserve, secrétariat et direction
            registry: pharmacy.canUseReserve(a) || a.can.desk || a.can.manage ? pharmacy.registry(a.company.id) : [],
            unsigned: pharmacy.unsignedCount(a.company.id),
            qualities: pharmacy.QUALITY_LABELS
        };
    }

    app.get("/api/panel/hospital/:companyId/pharmacy", panelAuth, handle(async (req, res) => {
        res.json(pharmacyOut(req.discordId, Number(req.params.companyId)));
    }));

    app.post("/api/panel/hospital/:companyId/pharmacy/:op", panelAuth, handle(async (req, res) => {
        if (req.params.op === "theft") {
            const companyId = Number(req.params.companyId);
            const out = pharmacy.reportTheft({ actorId: req.discordId, companyId, items: req.body?.items, note: req.body?.note, suspect: req.body?.suspect });
            sendLog(client, {
                title: `🚨 Vol déclaré à ${out.company.name}`, memberId: req.discordId,
                fields: [
                    { name: "Produits", value: out.summary, inline: false },
                    { name: "Déclaration", value: out.note, inline: false },
                    out.suspect ? { name: "Suspect", value: out.suspect, inline: true } : null,
                    out.reserve ? { name: "⚠️", value: "Des produits de la réserve sécurisée (stupéfiants, ingrédients sensibles) ont disparu.", inline: false } : null
                ].filter(Boolean)
            }).catch(() => false);
            return res.json({ ok: true, message: "Vol déclaré : le registre est à jour et la plainte est transmise.", ...pharmacyOut(req.discordId, companyId) });
        }
        if (req.params.op === "stocktake") {
            const companyId = Number(req.params.companyId);
            const out = pharmacy.stocktake({ actorId: req.discordId, companyId });
            return res.json({
                ok: true,
                message: out.gaps ? `Inventaire : ${out.gaps} écart(s) avec le registre.` : "Inventaire : stock conforme au registre.",
                stocktake: out.rows,
                ...pharmacyOut(req.discordId, companyId)
            });
        }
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

    /* ---------- Caisse, approvisionnement, paie, factures ---------- */

    app.get("/api/panel/hospital/:companyId/finance", panelAuth, handle(async (req, res) => {
        res.json(finance.view(req.discordId, Number(req.params.companyId)));
    }));

    app.post("/api/panel/hospital/:companyId/finance/:op", panelAuth, handle(async (req, res) => {
        const companyId = Number(req.params.companyId);
        const b = req.body || {};
        const actorId = req.discordId;
        let message;
        switch (req.params.op) {
            case "fund": {
                const out = finance.fund({ actorId, companyId, amount: b.amount });
                message = `${formatMoney(out.amount)} versés dans la caisse.`;
                break;
            }
            case "payout": {
                const out = finance.payout({ actorId, companyId, amount: b.amount });
                message = `${formatMoney(out.amount)} repris de la caisse vers ton compte.`;
                break;
            }
            case "salary": {
                const out = finance.setSalary({ actorId, companyId, memberId: String(b.memberId || ""), amount: b.amount });
                message = out.salary ? `Salaire de ${out.name} : ${formatMoney(out.salary)}.` : `${out.name} n'a plus de salaire.`;
                break;
            }
            case "payroll": {
                const out = finance.runPayroll({ actorId, companyId });
                const name = company.getCompany(companyId)?.name || "l'hôpital";
                for (const p of out.paid) {
                    sendDm(client, p.id, { embeds: [ui.success("💼 Salaire versé", `**${formatMoney(p.salary)}** de **${name}** sont arrivés sur ton compte Buckme.`)] }).catch(() => false);
                }
                message = `Paie versée : ${formatMoney(out.total)} à ${out.paid.length} membre(s).`;
                break;
            }
            case "buy": {
                const out = finance.buy({ actorId, companyId, channel: String(b.channel || ""), itemId: String(b.itemId || ""), quantity: b.quantity });
                if (out.traced) {
                    sendLog(client, {
                        title: "🕵️ Hôpital : achat au marché noir repéré", memberId: actorId,
                        fields: [{ name: "Commande", value: `${out.quantity} × ${out.item} (${formatMoney(out.total)})`, inline: false }]
                    }).catch(() => false);
                }
                message = out.outcome === "scam"
                    ? `Arnaque : le vendeur a disparu avec ${formatMoney(out.total)}. Rien n'a été livré.`
                    : `${out.quantity} × ${out.item} livré(s) en pharmacie${out.quality === "poor" ? " (qualité médiocre)" : ""} pour ${formatMoney(out.total)}.`;
                break;
            }
            default:
                throw new company.CompanyError("Action inconnue.");
        }
        res.json({ ok: true, message, ...finance.view(actorId, companyId) });
    }));

    app.post("/api/panel/hospital/:companyId/bills", panelAuth, handle(async (req, res) => {
        const companyId = Number(req.params.companyId);
        const bill = finance.createBill({ actorId: req.discordId, companyId, fileId: req.body?.fileId, amount: req.body?.amount, motif: req.body?.motif });
        sendDm(client, bill.patientId, {
            embeds: [ui.info("🧾 Facture médicale", `**${bill.hospital}** t'a facturé **${formatMoney(bill.amount)}** (${bill.motif}).\nTu peux la payer dans le panel : Actions → Soins et factures.`)]
        }).catch(() => false);
        res.json({ ok: true, message: `Facture de ${formatMoney(bill.amount)} envoyée à ${bill.patient}.`, bill });
    }));

    app.post("/api/panel/hospital/:companyId/bills/:billId/cancel", panelAuth, handle(async (req, res) => {
        const companyId = Number(req.params.companyId);
        const bill = finance.cancelBill({ actorId: req.discordId, companyId, billId: req.params.billId });
        res.json({ ok: true, message: `Facture n° ${bill.id} annulée.`, ...finance.view(req.discordId, companyId) });
    }));

    /* ---------- Bloc opératoire (mini-jeu de chirurgie) ---------- */

    // Vue d'ensemble pour Actions → Bloc opératoire : qui peut être opéré, et pourquoi pas sinon
    app.get("/api/panel/hospital/:companyId/theatre", panelAuth, handle(async (req, res) => {
        const companyId = Number(req.params.companyId);
        const a = hospital.requireAccess(req.discordId, companyId);
        if (!a.can.medical) throw new company.CompanyError("Seul un médecin licencié opère.");
        res.json({
            options: surgery.options(),
            maxGuests: theatre.MAX_GUESTS,
            patients: listOut(req.discordId, companyId).open.map((f) => {
                const row = patients.getRow(f.id);
                return {
                    fileId: f.id, patientId: f.patientId, name: f.name, state: f.state, stateLabel: f.stateLabel, diagnosis: f.diagnosis?.name || null,
                    anesthetized: patients.json(row.given).anesthesiant > 0,
                    operated: Boolean(patients.json(row.acts).surgery),
                    inGame: presence.isActive(f.patientId),
                    current: surgery.current(req.discordId, f.id)
                };
            })
        });
    }));

    app.get("/api/panel/hospital/:companyId/patients/:fileId/surgery", panelAuth, handle(async (req, res) => {
        hospital.requireAccess(req.discordId, Number(req.params.companyId));
        res.json({ options: surgery.options(), current: surgery.current(req.discordId, Number(req.params.fileId)) });
    }));

    app.post("/api/panel/hospital/:companyId/patients/:fileId/surgery/start", panelAuth, handle(async (req, res) => {
        const out = surgery.start({ actorId: req.discordId, companyId: Number(req.params.companyId), fileId: Number(req.params.fileId), operation: String(req.body?.operation || "") });
        res.json({ ok: true, message: `Patient au bloc : ${out.operation.name.toLowerCase()}.`, ...out });
    }));

    app.post("/api/panel/hospital/:companyId/surgery/:surgeryId/:op", panelAuth, handle(async (req, res) => {
        const companyId = Number(req.params.companyId);
        const args = { actorId: req.discordId, companyId, surgeryId: Number(req.params.surgeryId) };
        if (req.params.op === "abandon") {
            if (surgery.abandon(args)) theatre.end(args.surgeryId, null);
            return res.json({ ok: true, message: "Opération interrompue." });
        }
        // Spectateurs : inviter, envoyer ses gestes (src/actions/theatre.js)
        if (req.params.op === "invite") return res.json({ ok: true, ...theatre.invite({ ...args, playerIds: req.body?.playerIds }) });
        if (req.params.op === "live") {
            const { step, stage, t, events, done } = req.body || {};
            return res.json({ ok: true, ...theatre.push({ ...args, step, stage, t, events, done }) });
        }
        if (req.params.op !== "finish") throw new company.CompanyError("Action inconnue.");
        const b = req.body || {};
        const out = surgery.finish({ ...args, incision: b.incision, intervention: b.intervention, suture: b.suture });
        if (out.died) announceDeaths([out.file], "Ton personnage n'a pas survécu à l'opération.");
        const { file, ...result } = out;
        theatre.end(args.surgeryId, result);
        res.json({ ok: true, message: `${out.operation} : ${out.statusLabel.toLowerCase()} (${out.score}/100).`, result, file: fileDetail(file) });
    }));

    /* ---------- Laboratoire (mini-jeu de production) ---------- */

    app.get("/api/panel/hospital/:companyId/lab", panelAuth, handle(async (req, res) => {
        res.json(lab.view(req.discordId, Number(req.params.companyId)));
    }));

    app.post("/api/panel/hospital/:companyId/lab/start", panelAuth, handle(async (req, res) => {
        const companyId = Number(req.params.companyId);
        const out = lab.start({ actorId: req.discordId, companyId, medId: String(req.body?.medId || "") });
        res.json({ ok: true, message: `Ingrédients prêts : ${out.session.med}.`, session: out.session, params: out.params, ...lab.view(req.discordId, companyId) });
    }));

    app.post("/api/panel/hospital/:companyId/lab/:sessionId/:op", panelAuth, handle(async (req, res) => {
        const companyId = Number(req.params.companyId);
        const args = { actorId: req.discordId, companyId, sessionId: Number(req.params.sessionId) };
        let message;
        let session = null;
        if (req.params.op === "finish") {
            const b = req.body || {};
            session = lab.finish({ ...args, grind: b.grind, dose: b.dose, mix: b.mix });
            message = session.status === "failed"
                ? `Préparation ratée (${session.score}/100) : les ingrédients sont perdus.`
                : `${session.med} : qualité ${session.qualityLabel.toLowerCase()} (${session.score}/100). Le lot repose.`;
        } else if (req.params.op === "collect") {
            session = lab.collect(args);
            message = `${session.doses} × ${session.med} (${session.qualityLabel.toLowerCase()}) rangé(s) en pharmacie.`;
        } else if (req.params.op === "abandon") {
            lab.abandon(args);
            message = "Préparation abandonnée : les ingrédients sont perdus.";
        } else {
            throw new company.CompanyError("Action inconnue.");
        }
        res.json({ ok: true, message, session, ...lab.view(req.discordId, companyId) });
    }));

    /* ---------- Côté patient ---------- */

    function careOut(discordId) {
        const files = db.prepare(`SELECT * FROM hospital_patients WHERE patient_id = ? AND status != 'open' ORDER BY id DESC LIMIT 20`).all(String(discordId));
        return {
            bills: finance.billsOfPatient(discordId),
            prescriptions: files.filter((f) => f.prescription).map((f) => ({
                fileId: f.id, hospital: company.getCompany(f.company_id)?.name || "Hôpital", text: f.prescription,
                by: company.nameOf(f.closed_by) || "", at: f.closed_at
            }))
        };
    }

    app.get("/api/panel/care", panelAuth, handle(async (req, res) => {
        res.json(careOut(req.discordId));
    }));

    app.post("/api/panel/care/bills/:id/pay", panelAuth, handle(async (req, res) => {
        const bill = finance.payBill({ discordId: req.discordId, billId: req.params.id });
        res.json({ ok: true, message: `Facture de ${formatMoney(bill.amount)} payée à ${bill.hospital}.`, ...careOut(req.discordId) });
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
