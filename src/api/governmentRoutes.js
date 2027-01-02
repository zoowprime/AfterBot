// =========================================
// GOUVERNEMENT DE LEONIDA
// -----------------------------------------
// Tout le monde (Actions, Gouvernement) :
//   GET  /api/panel/government/public                lois, annonces, gouvernement en place, mes demandes de licence
//   POST /api/panel/government/requests              { name, sector, project }
//   POST /api/panel/government/requests/:id/withdraw
//   POST /api/panel/government/election/:op          run { slogan, program } | leave | vote { candidateId }
// Membres (tablette) :
//   GET  /api/panel/government                       tout l'accueil, selon les droits du poste
//   POST /api/panel/government/laws                  { code, title, body, fine, jail, replaces? }
//   POST /api/panel/government/laws/:id/:op          vote { yes } | drop | sign | refuse { reason } | repeal { reason }
//   POST /api/panel/government/requests/:id/decide   { accept, answer }
//   POST /api/panel/government/permits/:companyId    { on, reason }
//   POST /api/panel/government/news                  { kind, title, body }
//   POST /api/panel/government/posts                 { memberId, post }
//   POST /api/panel/government/tax                   { rate }
//   POST /api/panel/government/firm-help             { id, amount } entreprise de PNJ en difficulté
//   POST /api/panel/government/income-tax            { rate } impôt sur le salaire des habitants (PNJ)
//   POST /api/panel/government/budgets               { sector, weekly }          budget versé chaque semaine
//   POST /api/panel/government/grants                { sector, amount, reason }  versement tout de suite
//   POST /api/panel/government/salaries              { post, weekly }
// Staff (lecture et lois : Modérateur ; le reste : Resp. staff) :
//   GET  /api/panel/staff/government
//   POST /api/panel/staff/government/laws            { lawId?, code, title, body, fine, jail, keep, tell }   ajouter ou modifier
//   POST /api/panel/staff/government/laws/:id/repeal { motif }
//   POST /api/panel/staff/government/permits/:companyId  { on, motif }
//   POST /api/panel/staff/government/settings        { values: { taxMax } }
//   POST /api/panel/staff/government/election/:op    open | cancel { motif } | remove { candidateId, motif } | auto { on }
// Règles : src/government/. Certificats médicaux : panelHospitalRoutes.js (/api/panel/health).
// =========================================

const company = require("../company/company");
const gov = require("../government/government");
const laws = require("../government/laws");
const permits = require("../government/permits");
const news = require("../government/news");
const money = require("../government/money");
const elections = require("../government/elections");
const licences = require("../hospital/licences");
const { can } = require("./panelAccess");
const panelStaff = require("../staff/panelStaff");
const ui = require("../utils/embeds");
const { sendLog, sendDm } = require("./panelLog");

const COLOR = 0x8890f5;

function registerGovernmentRoutes(app, { panelAuth, client, directory }) {
    const handle = (fn) => async (req, res) => {
        try {
            await fn(req, res, req.discordId);
        } catch (error) {
            if (error instanceof company.CompanyError) {
                return res.status(400).json({ error: error.message.replace(/\*\*/g, "") });
            }
            console.error("❌ Erreur gouvernement :", error);
            res.status(500).json({ error: "Erreur du serveur, réessaie." });
        }
    };
    const root = "/api/panel/government";
    const unknown = (res) => res.status(404).json({ error: "Action inconnue." });
    const log = (title, actorId, fields = []) => sendLog(client, { title: `🏛️ ${title}`, color: COLOR, memberId: actorId, fields: fields.map(([name, value]) => ({ name, value: String(value).slice(0, 1000), inline: true })) }).catch(() => false);
    const dm = (id, title, text) => sendDm(client, id, { embeds: [ui.info(title, text)] }).catch(() => false);

    /* ---------- Tout le monde ---------- */

    function publicView(id) {
        const election = elections.view(id); // d'abord : elle peut changer le gouverneur
        const c = gov.theCompany();
        return {
            name: c?.name || null, team: c ? gov.team().map(({ name, label, post }) => ({ name, label, post })) : [],
            codes: laws.CODES, laws: laws.active(), past: laws.past(), news: news.list(), accounts: money.accounts(),
            sectors: permits.requestable(), projectMax: permits.PROJECT_MAX, nameMax: company.NAME_MAX,
            requests: permits.requestsOf(id), hasJob: Boolean(company.membershipOf(id)), election
        };
    }

    app.get(`${root}/public`, panelAuth, handle((req, res, id) => {
        res.json(publicView(id));
    }));
    app.post(`${root}/requests`, panelAuth, handle((req, res, id) => {
        const b = req.body || {};
        permits.ask({ discordId: id, name: b.name, sector: b.sector, project: b.project });
        res.json({ ok: true, message: "Demande envoyée au gouvernement.", view: publicView(id) });
    }));
    app.post(`${root}/requests/:id/withdraw`, panelAuth, handle((req, res, id) => {
        permits.withdraw({ discordId: id, requestId: req.params.id });
        res.json({ ok: true, message: "Demande retirée.", view: publicView(id) });
    }));

    app.post(`${root}/election/:op`, panelAuth, handle((req, res, id) => {
        const reply = (message) => res.json({ ok: true, message, view: publicView(id) });
        switch (req.params.op) {
            case "run": {
                const out = elections.run({ discordId: id, slogan: req.body?.slogan, program: req.body?.program });
                log(out.isNew ? "Candidature au poste de gouverneur" : "Programme modifié", id, [["Candidat", company.nameOf(id)], ["Slogan", out.slogan], ["Programme", out.program]]);
                return reply(out.isNew ? "Ta candidature est déposée." : "Ton programme est à jour.");
            }
            case "leave":
                elections.leave({ discordId: id });
                log("Candidature retirée", id);
                return reply("Ta candidature est retirée.");
            case "vote": // secret : jamais dans les logs
                elections.vote({ discordId: id, candidateId: req.body?.candidateId });
                return reply("Ton vote est enregistré. Il reste secret.");
            default: return unknown(res);
        }
    }));
    elections.onEvent((type, e) => {
        if (type === "open") log("Élection ouverte toute seule", null);
        if (type === "voting") log("Élection : le vote est ouvert", null, [["Candidats", e.count]]);
        if (type === "void") log("Élection sans résultat", null);
        if (type !== "done") return;
        log("Nouveau résultat d'élection", null, [["Élu", `<@${e.winnerId}> (${e.winner})`], ["Résultat", e.how], ...(e.handed ? [] : [["À faire", "Mettre l'élu à la tête du gouvernement, dans Staff, Entreprises"]])]);
        if (e.winnerId === e.oldId) return dm(e.winnerId, "🏛️ Tu es réélu", `Tu restes à la tête de Leonida.\n${e.how}`);
        dm(e.winnerId, "🏛️ Tu remportes l'élection", e.handed ? `Tu es maintenant **Gouverneur**. Ta tablette est dans l'onglet Métiers : nomme ton équipe.\n${e.how}` : `${e.how}\nLe staff te donne bientôt ton poste.`);
        if (e.handed) dm(e.oldId, "🏛️ Fin de ton mandat", `**${e.winner}** remporte l'élection. Tu restes au gouvernement comme agent de l'État.`);
    });

    /* ---------- Membres du gouvernement ---------- */

    function home(id) {
        const a = gov.requireMember(id);
        return {
            now: Date.now(), me: { id: a.id, name: company.nameOf(a.id) || "", post: a.post, label: a.label, isBoss: a.isBoss, can: a.can },
            posts: gov.POSTS, team: gov.team(),
            codes: laws.CODES, pending: laws.pending(id), laws: laws.active(), rejected: laws.rejected(),
            limits: { title: laws.TITLE_MAX, body: laws.BODY_MAX, fine: laws.FINE_MAX, jail: laws.JAIL_MAX, newsTitle: news.TITLE_MAX, newsBody: news.BODY_MAX, newsPerDay: news.PER_DAY },
            permits: permits.list(), requests: permits.requests(),
            news: news.list(), newsLeft: news.leftToday(),
            treasury: a.can.manage ? money.treasury(id) : null
        };
    }
    const done = (res, id, message) => res.json({ ok: true, message, home: home(id) });

    app.get(root, panelAuth, handle((req, res, id) => {
        res.json(home(id));
    }));

    const VOTED = { active: "", voting: "Ton vote est noté.", passed: "Le vote est fini : la loi est adoptée, il reste à la signer.", rejected: "Le vote est fini : la loi est rejetée." };

    app.post(`${root}/laws`, panelAuth, handle((req, res, id) => {
        const { code, title, body, fine, jail, replaces } = req.body || {};
        const law = laws.propose({ actorId: id, code, title, body, fine, jail, replaces });
        log("Loi proposée", id, [["Loi", law.title], ["Code", law.codeLabel]]);
        done(res, id, law.status === "passed" ? "Loi adoptée : il reste à la signer." : "Loi proposée : le gouvernement vote pendant 24 heures.");
    }));

    app.post(`${root}/laws/:id/:op`, panelAuth, handle((req, res, id) => {
        const who = { actorId: id, lawId: req.params.id };
        const reason = req.body?.reason;
        switch (req.params.op) {
            case "vote": {
                const law = laws.vote({ ...who, yes: Boolean(req.body?.yes) });
                return done(res, id, VOTED[law.status]);
            }
            case "drop": {
                laws.drop(who);
                return done(res, id, "Ta proposition est retirée.");
            }
            case "sign": {
                const law = laws.sign(who);
                news.addRaw({ kind: "law", title: law.changed ? `Loi ${law.number} modifiée` : `Nouvelle loi ${law.number}`, body: law.title, authorId: id });
                log(law.changed ? "Loi modifiée" : "Nouvelle loi", id, [["Loi", `${law.number} ${law.title}`], ["Code", law.codeLabel], ["Texte", law.body]]);
                return done(res, id, `${law.number} est en vigueur. Tous les joueurs en jeu sont prévenus.`);
            }
            case "refuse": {
                const law = laws.refuse({ ...who, reason });
                return done(res, id, `${law.title} : refusée.`);
            }
            case "repeal": {
                const law = laws.repeal({ ...who, reason });
                news.addRaw({ kind: "law", title: `Loi ${law.number} abrogée`, body: law.title, authorId: id });
                log("Loi abrogée", id, [["Loi", `${law.number} ${law.title}`], ["Motif", law.endedReason]]);
                return done(res, id, `${law.number} n'est plus en vigueur.`);
            }
            default: return unknown(res);
        }
    }));

    app.post(`${root}/requests/:id/decide`, panelAuth, handle((req, res, id) => {
        const out = permits.decide({ actorId: id, requestId: req.params.id, accept: Boolean(req.body?.accept), answer: req.body?.answer });
        const accepted = out.status === "accepted";
        dm(out.applicantId, accepted ? "🏛️ Licence d'entreprise accordée" : "🏛️ Licence d'entreprise refusée",
            `**${out.name}** (${out.sector})${out.answer ? `\n${out.answer}` : ""}${accepted ? "\nLe staff ouvre maintenant ton entreprise." : ""}`);
        // Accordée : le staff voit dans les logs qu'il a une entreprise à créer
        log(accepted ? "Licence accordée : entreprise à créer" : "Licence refusée", id, [["Joueur", `<@${out.applicantId}> (${out.applicant})`], ["Entreprise", out.name], ["Métier", out.sector]]);
        done(res, id, accepted ? `Licence accordée à ${out.applicant}. Le staff ouvre son entreprise.` : `Demande de ${out.applicant} refusée.`);
    }));

    const permitDm = (p) => dm(p.bossId, p.valid ? "🏛️ Licence rétablie" : "🏛️ Licence suspendue",
        p.valid ? `**${p.company}** peut de nouveau faire des factures.` : `**${p.company}** ne peut plus faire de nouvelle facture.\nMotif : ${p.reason}`);

    app.post(`${root}/permits/:companyId`, panelAuth, handle((req, res, id) => {
        const p = permits.change({ actorId: id, companyId: req.params.companyId, on: Boolean(req.body?.on), reason: req.body?.reason });
        permitDm(p);
        log(p.valid ? "Licence rétablie" : "Licence suspendue", id, [["Entreprise", p.company], ...(p.valid ? [] : [["Motif", p.reason]])]);
        done(res, id, `${p.company} : licence ${p.valid ? "rétablie" : "suspendue"}.`);
    }));

    app.post(`${root}/news`, panelAuth, handle((req, res, id) => {
        const { kind, title, body } = req.body || {};
        news.publish({ actorId: id, kind, title, body });
        log("Annonce officielle", id, [["Titre", title], ["Texte", body]]);
        done(res, id, "Annonce envoyée à tous les joueurs en jeu.");
    }));

    app.post(`${root}/posts`, panelAuth, handle((req, res, id) => {
        const out = gov.setPost({ actorId: id, memberId: req.body?.memberId, post: req.body?.post });
        dm(out.id, "🏛️ Nouveau poste au gouvernement", `Tu es maintenant **${out.label}**.`);
        log("Nouveau poste", id, [["Membre", `<@${out.id}> (${out.name})`], ["Poste", out.label]]);
        done(res, id, `${out.name} : ${out.label}.`);
    }));

    app.post(`${root}/tax`, panelAuth, handle((req, res, id) => {
        const out = money.setTax({ actorId: id, rate: req.body?.rate });
        log("Taxe modifiée", id, [["Avant", `${out.old} %`], ["Maintenant", `${out.rate} %`]]);
        done(res, id, `La taxe passe à ${out.rate} %. Tous les joueurs en jeu sont prévenus.`);
    }));
    app.post(`${root}/income-tax`, panelAuth, handle((req, res, id) => {
        const out = money.setIncome({ actorId: id, rate: req.body?.rate });
        log("Impôt des habitants modifié", id, [["Avant", `${out.old} %`], ["Maintenant", `${out.rate} %`]]);
        done(res, id, `L'impôt des habitants passe à ${out.rate} %.`);
    }));
    app.post(`${root}/firm-help`, panelAuth, handle((req, res, id) => {
        const out = money.helpFirm({ actorId: id, id: req.body?.id, amount: req.body?.amount });
        log("Aide à une entreprise en difficulté", id, [["Entreprise", out.name], ["Montant", out.amount]]);
        done(res, id, out.saved ? `${out.name} est sauvée.` : `${out.amount} versés à ${out.name}.`);
    }));
    app.post(`${root}/budgets`, panelAuth, handle((req, res, id) => {
        const out = money.setBudget({ actorId: id, sector: req.body?.sector, weekly: req.body?.weekly });
        log("Budget modifié", id, [["Service", out.name], ["Par semaine", `${out.weekly.toLocaleString("fr-FR")} $`]]);
        done(res, id, out.weekly ? `${out.name} : ${out.weekly.toLocaleString("fr-FR")} $ par semaine.` : `${out.name} : plus de budget.`);
    }));
    app.post(`${root}/grants`, panelAuth, handle((req, res, id) => {
        const out = money.grant({ actorId: id, sector: req.body?.sector, amount: req.body?.amount, reason: req.body?.reason });
        const sum = `${out.amount.toLocaleString("fr-FR")} $`;
        dm(out.bossId, "🏛️ Versement du gouvernement", `**${out.name}** reçoit **${sum}**.\nMotif : ${out.reason}`);
        log("Versement", id, [["Service", out.name], ["Montant", sum], ["Motif", out.reason]]);
        done(res, id, `Versement fait. ${out.name} : ${sum}.`);
    }));
    app.post(`${root}/salaries`, panelAuth, handle((req, res, id) => {
        const out = money.setSalary({ actorId: id, post: req.body?.post, weekly: req.body?.weekly });
        log("Salaire modifié", id, [["Poste", out.label], ["Par semaine", `${out.weekly.toLocaleString("fr-FR")} $`]]);
        done(res, id, `${out.label} : ${out.weekly.toLocaleString("fr-FR")} $ par semaine.`);
    }));

    /* ---------- Staff ---------- */

    const need = (permission) => (req, res, next) => (can(req.grade, permission) ? next() : res.status(403).json({ error: "Ton grade ne permet pas cette action.", code: "forbidden" }));
    const staffView = () => {
        const election = elections.staffView();
        const c = gov.theCompany();
        return { election, name: c?.name || null, team: c ? gov.team() : [], laws: laws.active(), codes: laws.CODES, limits: { title: laws.TITLE_MAX, body: laws.BODY_MAX, fine: laws.FINE_MAX, jail: laws.JAIL_MAX }, accounts: money.accounts(), settings: money.staffSettings(), permits: permits.list(), requests: permits.requests().filter((r) => r.status === "accepted" && !company.membershipOf(r.applicantId)) };
    };
    async function staffDone(req, { action, title, details }) {
        const m = await directory.member(req.discordId).catch(() => null);
        panelStaff.record({ staffId: req.discordId, staffName: m?.displayName || m?.username || req.discordId, action, details });
        await sendLog(client, { title, staffId: req.discordId, color: COLOR, fields: [{ name: "Détails", value: details.slice(0, 1000), inline: false }] });
    }

    app.get("/api/panel/staff/government", panelAuth, need("players"), handle((req, res) => {
        res.json(staffView());
    }));
    // tell : annonce aux joueurs en jeu. keep : garder l'ancien texte (voir laws.staffSave)
    app.post("/api/panel/staff/government/laws", panelAuth, need("laws"), handle(async (req, res) => {
        const { lawId, code, title, body, fine, jail, keep, tell } = req.body || {};
        const law = laws.staffSave({ lawId, code, title, body, fine, jail, keep: Boolean(keep) });
        if (tell) news.addRaw({ kind: "law", title: lawId ? `Loi ${law.number} modifiée` : `Nouvelle loi ${law.number}`, body: law.title, authorId: "" });
        await staffDone(req, { action: "gov_law", title: lawId ? "🏛️ Loi modifiée par le staff" : "🏛️ Loi ajoutée par le staff", details: `${law.number} ${law.title} (${law.codeLabel})` });
        res.json({ ok: true, message: lawId ? `${law.number} est à jour.` : `${law.number} est en vigueur.`, ...staffView() });
    }));
    app.post("/api/panel/staff/government/laws/:id/repeal", panelAuth, need("laws"), handle(async (req, res) => {
        const law = laws.staffRepeal({ lawId: req.params.id, reason: req.body?.motif });
        await staffDone(req, { action: "gov_law_repeal", title: "🏛️ Loi annulée par le staff", details: `${law.number} ${law.title} : ${law.endedReason}` });
        res.json({ ok: true, message: `${law.number} est annulée.`, ...staffView() });
    }));
    app.post("/api/panel/staff/government/permits/:companyId", panelAuth, need("company"), handle(async (req, res) => {
        const p = permits.changeRaw({ actorId: req.discordId, companyId: req.params.companyId, on: Boolean(req.body?.on), reason: req.body?.motif });
        permitDm(p);
        await staffDone(req, { action: "gov_permit", title: p.valid ? "🏛️ Licence rétablie par le staff" : "🏛️ Licence suspendue par le staff", details: `${p.company}${p.reason ? ` : ${p.reason}` : ""}` });
        res.json({ ok: true, message: `${p.company} : licence ${p.valid ? "rétablie" : "suspendue"}.`, ...staffView() });
    }));
    app.post("/api/panel/staff/government/settings", panelAuth, need("company"), handle(async (req, res) => {
        const out = money.setTaxMax({ max: req.body?.values?.taxMax });
        await staffDone(req, { action: "gov_settings", title: "🏛️ Taxe maximum changée", details: `${out.old} % → ${out.max} %` });
        res.json({ ok: true, message: `Taxe maximum : ${out.max} %.`, ...staffView() });
    }));
    app.post("/api/panel/staff/government/election/:op", panelAuth, need("company"), handle(async (req, res) => {
        const reason = req.body?.motif;
        const finish = async (title, details, message) => {
            await staffDone(req, { action: "gov_election", title: `🏛️ ${title}`, details });
            res.json({ ok: true, message, ...staffView() });
        };
        switch (req.params.op) {
            case "open":
                elections.open({ staffId: req.discordId });
                return finish("Élection ouverte", "Candidatures pendant 5 jours, puis vote pendant 48 heures", "Élection ouverte : les joueurs en jeu sont prévenus.");
            case "cancel": {
                const out = elections.cancel({ reason });
                return finish("Élection annulée", out.reason, "Élection annulée.");
            }
            case "remove": {
                const out = elections.removeCandidate({ candidateId: req.body?.candidateId, reason });
                dm(out.id, "🏛️ Candidature retirée par le staff", `Motif : ${out.reason}`);
                return finish("Candidature retirée", `${out.name} : ${out.reason}`, `${out.name} n'est plus candidat.`);
            }
            case "auto": {
                const on = Boolean(req.body?.on);
                elections.setAuto({ on });
                return finish("Élections automatiques", on ? "Activées" : "Arrêtées", on ? "Une élection s'ouvrira toute seule toutes les 4 semaines." : "Les élections ne s'ouvrent plus toutes seules.");
            }
            default: return unknown(res);
        }
    }));
}

// Pastilles de la tablette d'entreprise
const summary = (a) => {
    if (a.company.sector !== gov.SECTOR) return null;
    const me = gov.memberOf(a.actorId);
    return { laws: laws.waiting(me), requests: me.can.permits ? permits.waiting() : 0, health: licences.isOfficial(me.id) };
};

// Ce qui attend ce membre : votes, signatures, demandes de licence (pastille de Métiers)
const waitingFor = (discordId) => {
    const me = gov.memberOf(discordId);
    return me ? laws.waiting(me) + (me.can.permits ? permits.waiting() : 0) : 0;
};

module.exports = { registerGovernmentRoutes, summary, waitingFor };
