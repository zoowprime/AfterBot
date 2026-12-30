// =========================================
// WIKI ET CANDIDATURES DU PANEL
// -----------------------------------------
// Tout le monde, même sans connexion :
//   GET  /api/rules                              le règlement (dossier reglement/), par catégorie
// Arrivants, whitelistés et staff (createPortalAccess) :
//   GET  /api/portal/me                          accès, formulaires, mes demandes
//   POST /api/portal/applications/:kind          { answers }
//   POST /api/portal/applications/:id/withdraw
// Staff (recruteur : candidatures ; modérateur et plus : tout) :
//   GET  /api/portal/staff?status=pending|done
//   POST /api/portal/staff/:id/decide            { accept, comment }   rôle, puis message privé
//   POST /api/portal/staff/:id/role              redonne « candidature validée » (entretien à reprendre)
// Hors du verrou RP : rien ici ne se passe en jeu.
// =========================================

const applications = require("../applications/applications");
const { FORMS, MIN_AGE } = require("../applications/forms");
const { loadRules } = require("../rules/rules");
const panelStaff = require("../staff/panelStaff");
const { GRADE_LABELS } = require("./panelAccess");
const { sendLog, sendDm } = require("./panelLog");
const ui = require("../utils/embeds");

const { ApplicationError } = applications;
const ALL = Object.keys(FORMS);
const COLORS = { pending: 0xFF6B9D, accepted: ui.COLORS.success, refused: ui.COLORS.error };

// Accès d'un membre à cet espace, ou null
//   applicant : ne voit que cet espace, pas le reste du panel
//   review    : sortes de demandes qu'il peut traiter
function createPortalAccess({ directory, config }) {
    return async (discordId) => {
        const member = await directory.member(discordId);
        if (!member) return null;
        const { roles } = config;
        const has = (role) => Boolean(role) && member.roles.has(role);
        const grade = await directory.staffGrade(discordId);
        const whitelisted = await directory.isWhitelisted(discordId);
        const recruiter = has(roles?.recruteur);
        const newcomer = !whitelisted && [roles?.arrivant, roles?.oralEnCours, roles?.candidatureValidee].some(has);
        if (!grade && !whitelisted && !recruiter && !newcomer) return null;
        return {
            member, whitelisted, applicant: newcomer, panel: Boolean(grade) || whitelisted,
            label: grade ? GRADE_LABELS[grade] : recruiter ? "Recruteur" : whitelisted ? "Whitelisté" : "Arrivant",
            review: grade ? ALL : recruiter ? ["candidature"] : []
        };
    };
}

function rulesOut() {
    return loadRules().map((post) => {
        const [emoji, title] = post.title.split("・");
        return {
            id: post.id, emoji, title, color: post.color,
            pages: post.pages.map((p) => ({ title: p.title, kicker: p.kicker, short: p.button?.label || null, emoji: p.button?.emoji || null, blocks: p.blocks }))
        };
    });
}

// Les fonctions (check) restent sur le serveur
const formsOut = Object.values(FORMS).map(({ check: _check, ...form }) => form);

function registerApplicationRoutes(app, { sessionOf, portalAccess, client, directory }) {
    const roleId = () => client.config.roles?.candidatureValidee;
    let rules = null;

    async function portalAuth(req, res, next) {
        const session = sessionOf(req);
        if (!session) return res.status(401).json({ error: "Non connecté." });
        try {
            req.access = await portalAccess(session.discord_id);
        } catch (error) {
            console.error("❌ Candidatures : Discord ne répond pas :", error?.message || error);
            return res.status(503).json({ error: "Discord ne répond pas, réessaie dans un instant." });
        }
        if (!req.access) return res.status(403).json({ error: "Rejoins d'abord le serveur Discord d'After Story.", code: "no_access" });
        req.discordId = String(session.discord_id);
        next();
    }
    const staffOnly = (req, res, next) => (req.access.review.length ? next() : res.status(403).json({ error: "Réservé au staff." }));

    const handle = (fn) => async (req, res) => {
        try {
            await fn(req, res);
        } catch (error) {
            if (error instanceof ApplicationError) return res.status(400).json({ error: error.message, fields: error.fields || undefined });
            console.error("❌ Erreur candidatures :", error);
            res.status(500).json({ error: "Erreur du serveur, réessaie." });
        }
    };

    app.get("/api/rules", handle((req, res) => {
        rules ??= rulesOut();
        res.json({ minAge: MIN_AGE, rules });
    }));

    function meOut({ access, discordId }) {
        const { member } = access;
        return {
            user: { id: member.id, name: member.displayName, username: member.username, avatar: member.avatar, label: access.label },
            panel: access.panel, applicant: access.applicant, whitelisted: access.whitelisted,
            review: access.review, waiting: applications.waiting(access.review),
            forms: formsOut, commentMax: applications.COMMENT_MAX, applications: applications.mine(discordId)
        };
    }

    app.get("/api/portal/me", portalAuth, handle((req, res) => res.json(meOut(req))));

    app.post("/api/portal/applications/:kind", portalAuth, handle(async (req, res) => {
        const { kind } = req.params;
        const { access } = req;
        if (kind === "candidature" && !access.applicant) throw new ApplicationError("La candidature est réservée aux arrivants.");
        if (FORMS[kind]?.whitelistOnly && !access.whitelisted) throw new ApplicationError("Il faut être whitelisté pour déposer ce dossier.");
        const done = applications.submit({ kind, member: access.member, answers: req.body?.answers });
        sendLog(client, {
            title: `📥 ${FORMS[kind].name} à lire`, memberId: req.discordId, color: COLORS.pending,
            fields: [{ name: kind === "candidature" ? "🎭 Personnage" : "🏷️ Nom", value: done.title, inline: true }]
        });
        res.json(meOut(req));
    }));

    app.post("/api/portal/applications/:id/withdraw", portalAuth, handle((req, res) => {
        applications.withdraw({ id: req.params.id, discordId: req.discordId });
        res.json(meOut(req));
    }));

    /* ---------- Staff ---------- */

    const listOut = (req) => ({
        status: req.query.status === "done" ? "done" : "pending",
        waiting: applications.waiting(req.access.review),
        list: applications.list({ kinds: req.access.review, status: req.query.status === "done" ? "done" : "pending" })
    });

    app.get("/api/portal/staff", portalAuth, staffOnly, handle((req, res) => res.json(listOut(req))));

    // Donne ou retire « candidature validée ». Renvoie un avertissement pour le staff, ou null
    async function setRole(discordId, on, reason) {
        const role = roleId();
        if (!role) return "le rôle « candidature validée » n'est pas réglé.";
        try {
            const guild = await client.guilds.fetch(client.config.discord.guildId);
            const member = await guild.members.fetch({ user: discordId, force: true });
            if (on) await member.roles.add(role, reason);
            else if (member.roles.cache.has(role)) await member.roles.remove(role, reason);
            directory.forget?.(discordId);
            return null;
        } catch (error) {
            console.error(`❌ Rôle candidature validée (${discordId}) :`, error?.message || error);
            if (error?.code === 10007) return on ? "le joueur a quitté le Discord." : null;
            return `le rôle n'a pas pu être ${on ? "donné" : "retiré"} : place le rôle d'AfterBot au-dessus de « candidature validée ».`;
        }
    }

    function answerCard(a) {
        const form = FORMS[a.kind];
        const yes = a.status === "accepted";
        const next = {
            candidature: yes
                ? "Prochaine étape : ton **entretien vocal**. Rejoins le vocal d'attente entretien, un membre du staff vient te chercher."
                : "Tu peux corriger ta candidature et la renvoyer depuis le panel : tes réponses sont gardées.",
            entreprise: yes ? "Prochaine étape : ta licence si un gouvernement est en place, puis le staff crée l'entreprise." : "Tu peux corriger ton dossier et le renvoyer depuis le panel.",
            groupe: yes ? "Le staff te contacte pour mettre ton groupe en place." : "Tu peux corriger ton dossier et le renvoyer depuis le panel."
        }[a.kind];
        const word = a.kind === "candidature" ? (yes ? "acceptée" : "refusée") : yes ? "accepté" : "refusé";
        return ui.card({
            title: `${yes ? "✅" : "❌"} ${form.name} ${word}`,
            color: COLORS[a.status],
            description: `**${a.title}**\n${next}`,
            fields: [a.comment ? { name: "💬 Commentaire du staff", value: a.comment } : null]
        });
    }

    app.post("/api/portal/staff/:id/decide", portalAuth, staffOnly, handle(async (req, res) => {
        const { member, review } = req.access;
        const a = applications.decide({ id: req.params.id, kinds: review, accept: req.body?.accept === true, comment: req.body?.comment, staff: member });
        const yes = a.status === "accepted";
        const problem = a.kind === "candidature" ? await setRole(a.discordId, yes, `Candidature ${yes ? "acceptée" : "refusée"} par ${member.username}`) : null;
        const sent = await sendDm(client, a.discordId, { embeds: [answerCard(a)] });
        panelStaff.record({
            staffId: member.id, staffName: member.displayName, action: `${FORMS[a.kind].name} : ${a.statusLabel.toLowerCase()}`,
            targetId: a.discordId, targetName: a.displayName, details: [a.title, a.comment].filter(Boolean).join(" · ")
        });
        sendLog(client, {
            title: `${yes ? "✅" : "❌"} ${FORMS[a.kind].name} : ${a.statusLabel.toLowerCase()}`, memberId: a.discordId, staffId: member.id, color: COLORS[a.status],
            fields: [{ name: "🏷️ Nom", value: a.title, inline: true }, { name: "📨 Message privé", value: sent ? "Envoyé" : "Non reçu (MP fermés)", inline: true }, ...(a.comment ? [{ name: "💬 Commentaire", value: a.comment }] : [])]
        });
        const warnings = [problem, sent ? null : "ses messages privés sont fermés, il verra la réponse dans le panel."].filter(Boolean);
        res.json({ ...listOut(req), warning: warnings.length > 0, message: `${a.title} : réponse enregistrée${warnings.length ? `, mais ${warnings.join(" Et ")}` : ". Le joueur est prévenu en message privé."}` });
    }));

    app.post("/api/portal/staff/:id/role", portalAuth, staffOnly, handle(async (req, res) => {
        const a = applications.out(applications.get(req.params.id, req.access.review), { staff: true });
        if (a.kind !== "candidature" || a.status !== "accepted") throw new ApplicationError("Cette candidature n'est pas acceptée.");
        const problem = await setRole(a.discordId, true, `Entretien à reprendre, par ${req.access.member.username}`);
        if (problem) throw new ApplicationError(`Impossible : ${problem}`);
        applications.reopenInterview(a.id);
        panelStaff.record({ staffId: req.discordId, staffName: req.access.member.displayName, action: "Rôle candidature validée redonné", targetId: a.discordId, targetName: a.displayName, details: a.title });
        res.json({ ...listOut(req), message: `${a.title} peut repasser un entretien.` });
    }));
}

module.exports = { createPortalAccess, registerApplicationRoutes };
