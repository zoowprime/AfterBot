// =========================================
// PANEL — ONGLET MÉTIERS
// -----------------------------------------
//   GET  /api/panel/jobs                              annuaire, mon métier, mes candidatures
//   GET  /api/panel/jobs/companies/:id                fiche : complète pour l'équipe, limitée (ouvert / fermé) sinon
//   POST /api/panel/jobs/companies/:id/open           { open }       patron ou employé
//   POST /api/panel/jobs/companies/:id/activity       { activity }   patron
//   POST /api/panel/jobs/companies/:id/withdraw-lock  { open }       patron (retraits du stock des employés)
//   POST /api/panel/jobs/companies/:id/fire           { employeeId, motif }  patron
//   POST /api/panel/jobs/companies/:id/quit           employé
//   POST /api/panel/jobs/companies/:id/deposit        { slotId, quantity }   patron ou employé
//   POST /api/panel/jobs/companies/:id/withdraw       { stockId, quantity }  patron ou employé
//   POST /api/panel/jobs/apply                        { target, motivation, experience, availability }
//   POST /api/panel/jobs/applications/:id/withdraw    le candidat retire son CV
//   POST /api/panel/jobs/applications/:id/decide      { accept, answer }  patron
// Les règles d'entreprise restent dans company.js (une seule entreprise par joueur…).
// =========================================

const fs = require("fs");
const path = require("path");
const bank = require("../economy/bank");
const bankOffice = require("../economy/bankOffice");
const company = require("../company/company");
const jobs = require("../company/jobs");
const licences = require("../hospital/licences");
const inv = require("../inventory/inventory");
const { getItem, baseId } = require("../inventory/catalogue");
const market = require("../trade/market");
const sales = require("../trade/sales");
const billing = require("../trade/billing");
const team = require("../economy/bankTeam");
const npcs = require("../npc/npcs");
const { isBanker } = require("../economy/imperialBankers");
const trade = require("../trade/trade");
const vitrine = require("../vitrine/vitrine");
const realestate = require("../realestate/realestate");
const deals = require("../realestate/deals");
const taxi = require("../taxi/taxi");
const police = require("../police/police");
const government = require("../government/government");
const governmentRoutes = require("./governmentRoutes");
const court = require("../justice/court");
const justiceRoutes = require("./justiceRoutes");
const ui = require("../utils/embeds").themed("metiers");
const { sendDm } = require("./panelLog");

const ICONS = path.join(__dirname, "..", "..", "assets", "inventory", "icons");
const hasIcon = (itemId) => fs.existsSync(path.join(ICONS, `${itemId}.png`));
// Id de l'icône (sans le numéro : « afterphone:12 » => « afterphone »), null sans icône
const iconOf = (itemId) => (hasIcon(baseId(itemId)) ? baseId(itemId) : null);

const LOG_LABELS = {
    create: "Entreprise créée", hire: "Embauche", fire: "Licenciement", quit: "Départ", deposit: "Dépôt au stock",
    withdraw: "Retrait du stock", destroy: "Objets détruits", lock: "Retraits bloqués", unlock: "Retraits ouverts",
    rename: "Nouveau nom", boss: "Nouveau patron", open: "Service ouvert", close_service: "Service fermé", role: "Poste attribué",
    produce: "Production", assemble: "Assemblage", prices: "Prix modifiés",
    invoice: "Facture", invoice_paid: "Facture payée", invoice_cancel: "Facture annulée",
    order_received: "Commande reçue", order_shipped: "Commande expédiée", order_refused: "Commande refusée", shop_sale: "Vente", client_order: "Commande d'un client", client_order_cancel: "Commande annulée par le client", client_order_refused: "Commande client refusée",
    catalogue: "Catalogue", order: "Commande", order_cancel: "Commande annulée", delivery: "Livraison reçue", sale: "Véhicule vendu", custom: "Custom posée", property: "Bien immobilier", law: "Loi", permit: "Licence d'entreprise", tax: "Taxe", budget: "Budget", salary: "Salaire"
};

function registerPanelJobRoutes(app, { panelAuth, client }) {
    const handle = (fn) => async (req, res) => {
        try {
            await fn(req, res);
        } catch (error) {
            if (error instanceof company.CompanyError || error instanceof bank.BankError || error instanceof inv.InventoryError) {
                return res.status(400).json({ error: error.message.replace(/\*\*/g, "") });
            }
            console.error("❌ Erreur métiers panel :", error);
            res.status(500).json({ error: "Erreur du serveur, réessaie." });
        }
    };
    const fail = (message) => new company.CompanyError(message);

    const rpName = (id) => (id ? jobs.nameOf(id) || "Inconnu" : null);
    const bankAccess = (req) => bankOffice.accessOf(req.discordId);
    const actorOf = (req) => ({ id: req.discordId, name: rpName(req.discordId) || req.discordId, access: bankAccess(req) });

    function companyParam(req) {
        const c = company.getCompany(Number(req.params.id));
        if (!c) throw fail("Cette entreprise n'existe plus.");
        return c;
    }

    // L'entreprise de l'URL doit être celle du joueur (vérifié AVANT d'agir)
    function ownCompany(req) {
        const c = companyParam(req);
        const m = company.membershipOf(req.discordId);
        if (m?.company.id !== c.id) throw fail("Tu ne travailles pas dans cette entreprise.");
        return c;
    }

    // Grade affiché : VDPD, gouvernement, cour et banque
    const rankOf = (c, id) => (c.sector === "bank" ? bankOffice.accessOf(id)?.label : (police.agentOf(id) || government.memberOf(id) || court.memberOf(id))?.label) || "";

    // Fiche d'une entreprise : l'équipe voit tout, les autres l'essentiel
    function companyOut(c, viewerId) {
        const m = company.membershipOf(viewerId);
        const role = m?.company.id === c.id ? m.role : null;
        const employees = company.getEmployees(c.id);
        const base = {
            id: c.id,
            key: `company:${c.id}`,
            name: c.name,
            sector: c.sector || "",
            activity: c.activity || "",
            open: Boolean(c.is_open),
            openChangedAt: c.open_changed_at || 0,
            staff: employees.length + 1,
            role,
            rank: role ? rankOf(c, viewerId) : "",
            catalogue: sales.sellsToPlayers(c.sector) || realestate.isAgency(c)      // « Voir le catalogue » pour les joueurs
        };
        if (!role) {
            const mine = jobs.applicationsOf(viewerId).find((a) => a.target === base.key && a.status === "pending");
            return { ...base, myApplication: mine || null };
        }
        const stock = company.stockSummary(c.id);
        return {
            ...base,
            bank: c.sector === "bank" ? bankOffice.accessOf(viewerId) : null,      // l'onglet Banque et ses droits
            boss: { id: c.boss_id, name: rpName(c.boss_id) },
            openChangedBy: rpName(c.open_changed_by),
            withdrawOpen: Boolean(c.withdraw_open),
            requests: trade.pendingRequests(c.id) + vitrine.waitingFor(c.id) + deals.waitingFor(c.id) + taxi.waitingFor(c.id) + (c.sector === "government" ? governmentRoutes.waitingFor(viewerId) : 0) + justiceRoutes.waitingFor(c, viewerId),   // commandes à préparer, courses à prendre, lois et licences (tablette)
            makes: Object.keys(market.recipesOf(c.sector)).length > 0,
            maxEmployees: company.MAX_EMPLOYEES,
            employees: employees.map((e) => ({ id: e.discord_id, name: rpName(e.discord_id), hiredAt: e.hired_at, rank: c.sector === "bank" ? rankOf(c, e.discord_id) : "" })),
            npcs: npcs.workersAt(c.id),      // PNJ de Leonida qui y travaillent
            stock: {
                weight: stock.weight,
                maxWeight: stock.maxWeight,
                slots: stock.slots.map((row) => ({
                    id: row.id, itemId: row.item_id, name: row.item.name, quantity: row.quantity, cash: Boolean(row.item.cash),
                    stackable: Boolean(row.item.stackable), weight: inv.rowWeight(row.item_id, row.quantity), icon: iconOf(row.item_id)
                }))
            },
            logs: company.getLogs(c.id, 30).map((l) => ({
                id: l.id, action: l.action, label: LOG_LABELS[l.action] || l.action, actor: rpName(l.actor_id), target: rpName(l.target_id),
                item: l.item_id ? getItem(l.item_id)?.name || l.item_id : "", quantity: l.quantity, note: l.note, at: l.at
            })),
            applications: role === "boss" ? jobs.applicationsFor(base.key) : []
        };
    }

    function myJob(req) {
        const m = company.membershipOf(req.discordId);
        const access = bankAccess(req);
        return {
            company: m ? { id: m.company.id, key: `company:${m.company.id}`, name: m.company.name, role: m.role, sector: m.company.sector || "", rank: rankOf(m.company, req.discordId) } : null,
            // Agent du gouvernement à la Santé (licences médicales)
            health: licences.isOfficial(req.discordId),
            // Ancien banquier qui travaille ailleurs : il garde son accès, sans être dans l'équipe
            bank: access && m?.company.sector !== "bank" ? { ...access, billing: billing.bankFor(req.discordId) } : null
        };
    }

    const dm = (id, title, text) => sendDm(client, id, { embeds: [ui.info(title, text)] }).catch(() => false);

    /* ---------- Lecture ---------- */

    app.get("/api/panel/jobs", panelAuth, handle(async (req, res) => {
        res.json({
            directory: jobs.directory(),
            job: myJob(req),
            applications: jobs.applicationsOf(req.discordId),
            // Lus par l'ancien panel, le temps que le nouveau site soit en ligne : à retirer ensuite
            bankApplications: [],
            bankOpen: { open: false, at: 0, by: "" }
        });
    }));

    app.get("/api/panel/jobs/companies/:id", panelAuth, handle(async (req, res) => {
        res.json({ company: companyOut(companyParam(req), req.discordId) });
    }));

    /* ---------- Service, activité, équipe ---------- */

    app.post("/api/panel/jobs/companies/:id/open", panelAuth, handle(async (req, res) => {
        const c = jobs.setOpen(req.discordId, companyParam(req).id, Boolean(req.body?.open));
        res.json({ ok: true, message: c.is_open ? "Service ouvert : les joueurs voient l'entreprise ouverte." : "Service fermé.", company: companyOut(c, req.discordId) });
    }));

    app.post("/api/panel/jobs/companies/:id/activity", panelAuth, handle(async (req, res) => {
        const c = jobs.setActivity(req.discordId, companyParam(req).id, req.body?.activity);
        res.json({ ok: true, message: "Activité enregistrée.", company: companyOut(c, req.discordId) });
    }));

    app.post("/api/panel/jobs/companies/:id/withdraw-lock", panelAuth, handle(async (req, res) => {
        ownCompany(req);
        const { company: c } = company.setWithdrawOpen({ bossId: req.discordId, open: Boolean(req.body?.open) });
        res.json({ ok: true, message: c.withdraw_open ? "Les employés peuvent retirer du stock." : "Retraits du stock bloqués pour les employés.", company: companyOut(c, req.discordId) });
    }));

    app.post("/api/panel/jobs/companies/:id/fire", panelAuth, handle(async (req, res) => {
        ownCompany(req);
        const employeeId = String(req.body?.employeeId || "");
        const motif = String(req.body?.motif || "").trim().slice(0, 200);
        if (motif.length < 3) throw fail("Indique le motif du licenciement.");
        const { company: c } = company.fire({ bossId: req.discordId, employeeId, reason: motif });
        await dm(employeeId, "🏢 Licenciement", `Tu ne travailles plus pour **${c.name}**.\nMotif : ${motif}`);
        res.json({ ok: true, message: `${rpName(employeeId)} ne travaille plus chez ${c.name}.`, company: companyOut(c, req.discordId) });
    }));

    app.post("/api/panel/jobs/companies/:id/quit", panelAuth, handle(async (req, res) => {
        ownCompany(req);
        const { company: c } = company.quit({ discordId: req.discordId });
        await dm(c.boss_id, "🏢 Départ d'un employé", `**${rpName(req.discordId)}** a quitté **${c.name}**.`);
        res.json({ ok: true, message: `Tu as quitté ${c.name}.` });
    }));

    /* ---------- Stockage ---------- */

    app.post("/api/panel/jobs/companies/:id/deposit", panelAuth, handle(async (req, res) => {
        const target = ownCompany(req);
        const out = company.deposit({ discordId: req.discordId, slotId: Number(req.body?.slotId), quantity: Math.floor(Number(req.body?.quantity) || 1) });
        res.json({ ok: true, message: `${out.quantity} × ${out.item.name} déposé(s) au stock.`, company: companyOut(company.getCompany(target.id), req.discordId) });
    }));

    app.post("/api/panel/jobs/companies/:id/withdraw", panelAuth, handle(async (req, res) => {
        const target = ownCompany(req);
        const out = company.withdraw({ discordId: req.discordId, stockId: Number(req.body?.stockId), quantity: Math.floor(Number(req.body?.quantity) || 1) });
        res.json({ ok: true, message: `${out.quantity} × ${out.item.name} pris dans le stock.`, company: companyOut(company.getCompany(target.id), req.discordId) });
    }));

    /* ---------- Candidatures ---------- */

    app.post("/api/panel/jobs/apply", panelAuth, handle(async (req, res) => {
        const { application, bossId } = jobs.apply(req.discordId, req.body || {});
        const text = `**${application.name}** postule chez **${application.targetName}**.\nRéponds depuis le panel : Métiers → ton entreprise → Candidatures.`;
        await dm(bossId, "📄 Nouvelle candidature", text);
        res.json({ ok: true, message: `Candidature envoyée à ${application.targetName}.`, application });
    }));

    app.post("/api/panel/jobs/applications/:id/withdraw", panelAuth, handle(async (req, res) => {
        const a = jobs.withdrawApplication(req.discordId, req.params.id);
        res.json({ ok: true, message: "Candidature retirée.", application: a });
    }));

    app.post("/api/panel/jobs/applications/:id/decide", panelAuth, handle(async (req, res) => {
        const actor = actorOf(req);
        const accept = Boolean(req.body?.accept);
        const a = jobs.decide(actor, req.params.id, { accept, answer: req.body?.answer });
        // Nouveau banquier : son code pour l'espace banquier du téléphone
        const isBank = accept && team.memberOf(a.applicantId) && isBanker(a.applicantId);
        const bankerCode = isBank ? bankOffice.newBankerCode(actor, { discordId: a.applicantId }).code : null;
        let codeSent = true;
        if (isBank) {
            const embed = ui.themed("banque").card({
                title: `🏦 Tu rejoins ${a.targetName}`,
                description: "Ta candidature est acceptée : tu es Conseiller. Ouvre **Buck Me Imperial (Espace banquier)** sur ton téléphone et tape ce code. Ne le partage avec personne.",
                fields: [{ name: "🔑 Code d'accès", value: `||${bankerCode}||`, inline: true }]
            });
            codeSent = await sendDm(client, a.applicantId, { embeds: [embed] }).catch(() => false);
        } else {
            await dm(a.applicantId, accept ? "✅ Candidature acceptée" : "📄 Réponse à ta candidature",
                accept ? `**${a.targetName}** t'embauche.${a.answer ? `\n${a.answer}` : ""}` : `**${a.targetName}** ne retient pas ta candidature.\n${a.answer}`);
        }
        res.json({
            ok: true,
            application: a,
            message: accept ? `${a.name} est embauché(e).${!codeSent ? " MP fermés : donne-lui ce code banquier en privé." : ""}` : "Réponse envoyée au candidat.",
            code: !codeSent ? bankerCode : null
        });
    }));
}

module.exports = { registerPanelJobRoutes };
