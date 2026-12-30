// =========================================
// PANEL : CATÉGORIE BANQUE (Banque Winchester)
// -----------------------------------------
// Toutes les anciennes commandes de banquier deviennent des outils du panel.
// Chaque adresse existe deux fois, l'accès est revérifié à CHAQUE appel :
//   /api/panel/bank/…        onglet Métiers : poste RP à la banque (bankOffice.accessOf), en jeu seulement
//   /api/panel/staff/bank/…  onglet Staff : grade Discord (bankOffice.staffAccessOf), aussi hors jeu
//   GET  /api/panel/bank/overview                 tableau de bord
//   GET  /api/panel/bank/clients?q=&filter=       une ligne par client
//   GET  /api/panel/bank/clients/:id              fiche client (tous ses comptes)
//   POST /api/panel/bank/clients/:id/<action>     open, close, savings, plan, freeze, move, pro, pro-code, imperial,
//                                                 card, card-limits, card-status (toutes les cartes du client)
//   GET  /api/panel/bank/residents                habitants (PNJ) qui ont un compte ; POST /:id/<freeze|unfreeze|close>
//   POST /api/panel/bank/firms/:id/loan           { amount } prêt du coffre à une entreprise de PNJ en difficulté
//   GET  /api/panel/bank/plans                    formules ; POST /plans/:plan (/reset) = Directeur
//   GET  /api/panel/bank/bankers                  banquiers ; POST ajout = staff ; rang, retrait, code = staff ou patron
//   GET  /api/panel/bank/vault                    coffre : solde, semaine, derniers mouvements
//   POST /api/panel/bank/vault/cash               { deposit, amount, note } liquide (en jeu ; sortie = Directeur)
//   POST /api/panel/bank/my-code                  le banquier reçoit son propre code
//   GET  /api/panel/bank/audit?target=&before=    journal de la banque
//   GET  /api/panel/bank/loans?filter=            crédits (tableau) ; GET /loans/:id détail ; GET /blacklist
//   POST /api/panel/bank/simulate                 simulateur ; POST /loans = nouveau contrat
//   POST /api/panel/bank/loans/:id/<action>       validate, repay, penalty, freeze, edit, cancel, seize
//   POST /api/panel/bank/clients/:id/blacklist    liste noire (ajout senior, retrait Directeur)
//   GET  /api/panel/bank/ritual                   rituel du dimanche (aperçu) ; POST = valider (senior)
//   GET  /api/panel/bank/clients/:id/statement    relevé de la semaine ; POST clients/:id/statement = l'envoyer en MP
//   GET  /api/panel/bank/business                 séquestres, factures, lignes de trésorerie (onglet Services)
//   GET  /api/panel/bank/business/:key            paie, factures, trésorerie d'une entreprise ; POST /:key/<payroll|invoice|credit>
//   POST /api/panel/bank/escrow (/:id/<release|cancel>) séquestre entre joueurs
// Les codes (Impérial, Pro, banquier) partent en MP ; montrés au banquier seulement si les MP sont fermés.
// =========================================

const bank = require("../economy/bank");
const plans = require("../economy/bankPlans");
const office = require("../economy/bankOffice");
const officeCards = require("../economy/bankOfficeCards");
const loans = require("../economy/bankLoans");
const officeLoans = require("../economy/bankOfficeLoans");
const ritual = require("../economy/bankRitual");
const business = require("../economy/bankBusiness");
const officeBusiness = require("../economy/bankOfficeBusiness");
const pilot = require("../economy/bankPilot");
const team = require("../economy/bankTeam");
const vault = require("../economy/bankVault");
const { CompanyError } = require("../company/company");
const inv = require("../inventory/inventory");
const ui = require("../utils/embeds").themed("banque");
const live = require("./live");
const npcFirms = require("../npc/firms");
const npcAccounts = require("../npc/accounts");
const { sendDm, userOf } = require("./panelLog");

const GOLD = 0xC9A45C;
const validId = (id) => /^[A-Za-z0-9_]{1,32}$/.test(String(id));
const spaced = (n) => String(n || "").replace(/(\d{4})(\d{3})(\d{3})/, "$1 $2 $3");
const money = (cents) => bank.formatMoney(cents);

const fail = (message) => new bank.BankError(message);

function amountOf(value) {
    const amount = Number(String(value ?? "").replace(/\s/g, "").replace(",", "."));
    if (!Number.isFinite(amount) || amount <= 0) throw fail("Montant invalide.");
    return Math.round(amount * 100);
}

function txOut(t) {
    return {
        id: t.id, type: t.type, amount: t.amount, label: t.label, note: t.note,
        by: t.by_name, balanceAfter: t.balance_after, at: t.at
    };
}

function auditOut(a) {
    return {
        id: a.id, at: a.at, actor: a.actor_name, actorRole: a.actor_role, action: a.action,
        targetId: a.target_id || null, targetName: a.target_name, account: a.account_number,
        amount: a.amount, oldValue: a.old_value, newValue: a.new_value, note: a.note
    };
}

function registerPanelBankRoutes(app, { panelAuth, client, directory }) {
    team.sync(); // au démarrage : reprend ce qui restait de l'ancienne banque automatique

    // Déclare l'adresse des deux côtés : Métiers et Staff
    const route = Object.fromEntries(["get", "post"].map((method) => [method, (path, ...handlers) => {
        app[method](`/api/panel${path}`, ...handlers);
        app[method](`/api/panel/staff${path}`, (req, res, next) => { req.staffDoor = true; next(); }, ...handlers);
    }]));

    // Rang minimum pour une route : view | operate | plans | bankers
    const need = (perm) => (req, res, next) => {
        const access = req.staffDoor ? office.staffAccessOf(req.grade) : office.accessOf(req.discordId);
        if (!access) return res.status(403).json({ error: "Tu n'as pas accès à la banque.", code: "forbidden" });
        if (!access.can[perm]) return res.status(403).json({ error: "Ton rang à la banque ne permet pas cette action.", code: "forbidden" });
        req.bankAccess = access;
        next();
    };

    const handle = (fn) => async (req, res) => {
        try {
            await fn(req, res);
        } catch (error) {
            if (error instanceof bank.BankError || error instanceof plans.PlanError || error instanceof CompanyError || error instanceof inv.InventoryError) {
                return res.status(400).json({ error: error.message.replace(/\*\*/g, "") });
            }
            console.error("❌ Erreur banque panel :", error);
            res.status(500).json({ error: "Erreur du serveur, réessaie." });
        }
    };

    // Celui qui agit : nom RP s'il en a un, sinon pseudo Discord
    async function actorOf(req) {
        const character = inv.getCharacter(req.discordId);
        let name = character ? inv.fullName(character) : req.player ? bank.fullName(req.player) : "";
        if (!name) {
            const m = await directory.member(req.discordId).catch(() => null);
            name = m?.displayName || m?.username || req.discordId;
        }
        return { id: req.discordId, name, access: req.bankAccess };
    }

    function targetOf(req) {
        const id = String(req.params.id);
        if (!validId(id)) throw fail("Joueur introuvable.");
        return id;
    }

    // Log dans le salon de la banque (CHANNEL_BANK_LOGS_ID), sinon dans les logs staff
    async function bankLog(req, { title, targetId = null, fields = [], color = GOLD }) {
        try {
            const channelId = client.config?.channels?.bankLogs || client.config?.channels?.logs;
            if (!channelId || !client.channels?.fetch) return;
            const member = targetId ? await userOf(client, targetId) : null;
            const staff = await userOf(client, req.discordId);
            const embed = ui.logEmbed({
                title, color, member, staff,
                fields: [...fields, { name: "🏦 Rang", value: req.bankAccess?.label || "—", inline: true }, { name: "🖥️ Depuis", value: req.staffDoor ? "Panel · Staff" : "Panel · Banque", inline: true }]
            });
            const channel = await client.channels.fetch(channelId).catch(() => null);
            await channel?.send({ embeds: [embed] }).catch(() => {});
        } catch (error) {
            console.error("Log banque impossible :", error);
        }
    }

    // Code d'accès envoyé en MP. Renvoie true si le MP est parti.
    function sendCode(discordId, { title, app: appName, fields = [], code }) {
        const embed = ui.card({
            title,
            description: `Ouvre **${appName}** sur ton téléphone et tape ce code. Ne le partage avec personne.`,
            fields: [...fields, { name: "🔑 Code d'accès", value: `||${code}||`, inline: true }]
        });
        return sendDm(client, discordId, { embeds: [embed] });
    }

    const refreshPhone = (ids) => live.emit([].concat(ids).filter(Boolean), "bank", {});

    /* ---------- Lecture ---------- */

    route.get("/bank/overview", panelAuth, need("view"), handle(async (req, res) => {
        res.json({ access: req.bankAccess, overview: { ...office.overview(), pilot: { alerts: pilot.alerts().open, crisis: pilot.crisis() } } });
    }));

    route.get("/bank/clients", panelAuth, need("view"), handle(async (req, res) => {
        const clients = office.listClients({ query: String(req.query.q || ""), filter: String(req.query.filter || "all") });
        res.json({ clients: clients.slice(0, 300), total: clients.length });
    }));

    route.get("/bank/residents", panelAuth, need("view"), handle((req, res) => res.json({ ...npcAccounts.view(), firm: npcFirms.publicView() })));

    route.post("/bank/firms/:id/loan", panelAuth, need("operate"), handle(async (req, res) => {
        const message = npcFirms.lend(await actorOf(req), { id: req.params.id, dollars: req.body?.amount });
        res.json({ message, ...npcAccounts.view(), firm: npcFirms.publicView() });
    }));

    route.post("/bank/residents/:id/:op", panelAuth, need("operate"), handle(async (req, res) => {
        const message = npcAccounts.act(await actorOf(req), { id: req.params.id, op: req.params.op, reason: req.body?.note });
        res.json({ message, ...npcAccounts.view(), firm: npcFirms.publicView() });
    }));

    route.get("/bank/clients/:id", panelAuth, need("view"), handle(async (req, res) => {
        const file = office.clientFile(targetOf(req));
        const m = await directory.member(file.id).catch(() => null);
        res.json({
            client: {
                ...file,
                discord: m ? { username: m.username, displayName: m.displayName, avatar: m.avatar } : null,
                self: file.id === req.discordId,
                transactions: {
                    current: file.transactions.current.map(txOut),
                    savings: file.transactions.savings.map(txOut)
                },
                proLink: file.proLink ? { ...file.proLink, transactions: file.proLink.transactions.map(txOut) } : null,
                imperialFile: file.imperialFile ? { ...file.imperialFile, transactions: file.imperialFile.transactions.map(txOut) } : null,
                audit: file.audit.map(auditOut),
                cards: officeCards.cardsOf(file.id),
                businesses: business.businessesOf(file.id).map((b) => ({ key: b.key, name: b.name, plan: b.plan, accountNumber: b.accountNumber })),
                escrows: business.escrowsOf(file.id),
                invoicesToPay: business.invoicesToPay(file.id),
                cardAccounts: officeCards.issuableAccounts(file.id),
                score: pilot.scoreOf(file.id),
                capacity: pilot.capacityOf(file.id)
            }
        });
    }));

    route.get("/bank/plans", panelAuth, need("view"), handle(async (req, res) => {
        res.json({ plans: plans.getPlans(), order: plans.ALL });
    }));

    route.get("/bank/audit", panelAuth, need("view"), handle(async (req, res) => {
        const target = String(req.query.target || "");
        if (target && !validId(target)) throw fail("Joueur introuvable.");
        const rows = office.listAudit({ targetId: target, before: req.query.before, limit: 60 });
        res.json({ entries: rows.map(auditOut), next: rows.length === 60 ? rows[rows.length - 1].id : null });
    }));

    route.get("/bank/bankers", panelAuth, need("view"), handle(async (req, res) => {
        res.json({ bankers: office.listBankers(), roles: office.ROLES.map((r) => ({ id: r, label: office.ROLE_LABELS[r] })) });
    }));

    // Joueurs ayant un téléphone (pour choisir un nouveau banquier)
    route.get("/bank/players", panelAuth, need("view"), handle(async (req, res) => {
        const players = office.listClients({ query: String(req.query.q || "") }).slice(0, 40);
        res.json({
            players: players.map((c) => ({ id: c.id, rpName: c.name, displayName: c.phone, username: null, avatar: null }))
        });
    }));

    /* ---------- Opérations sur un client (Banquier senior et +) ---------- */

    const ops = {
        open: async (req, id) => {
            const plan = String(req.body?.plan || "buckme");
            const p = office.openAccount(await actorOf(req), { discordId: id, plan, note: req.body?.note });
            await bankLog(req, {
                title: "🔓 Ouverture de compte", targetId: id,
                fields: [
                    { name: "🪪 Client", value: bank.fullName(p), inline: true },
                    { name: "💳 Formule", value: plans.getPlan(plan).label, inline: true },
                    { name: "🏦 Compte", value: spaced(p.account_number), inline: true }
                ]
            });
            refreshPhone(id);
            return { message: `Compte ${plans.getPlan(plan).label} ouvert.` };
        },
        close: async (req, id) => {
            const p = office.closeAccount(await actorOf(req), { discordId: id, note: req.body?.note });
            await bankLog(req, { title: "🔒 Clôture de compte", targetId: id, fields: [{ name: "🪪 Client", value: bank.fullName(p), inline: true }, { name: "📝 Motif", value: String(req.body?.note || "—").slice(0, 200) }] });
            refreshPhone(id);
            return { message: "Compte clôturé." };
        },
        savings: async (req, id) => {
            const open = Boolean(req.body?.open);
            const p = office.setSavings(await actorOf(req), { discordId: id, open, note: req.body?.note });
            await bankLog(req, { title: open ? "🐷 Livret ouvert" : "🔒 Livret verrouillé", targetId: id, fields: [{ name: "🪪 Client", value: bank.fullName(p), inline: true }] });
            refreshPhone(id);
            return { message: open ? "Livret ouvert." : "Livret verrouillé." };
        },
        plan: async (req, id) => {
            const plan = String(req.body?.plan || "");
            const { player: p, warning } = office.setPlan(await actorOf(req), { discordId: id, plan, note: req.body?.note });
            await bankLog(req, { title: "💳 Changement de formule", targetId: id, fields: [{ name: "🪪 Client", value: bank.fullName(p), inline: true }, { name: "💳 Nouvelle formule", value: plans.getPlan(plan).label, inline: true }] });
            refreshPhone(id);
            return { message: `Formule changée : ${plans.getPlan(plan).label}.${warning ? ` ${warning}` : ""}` };
        },
        freeze: async (req, id) => {
            const frozen = Boolean(req.body?.frozen);
            const kind = req.body?.kind === "company" ? "company" : "player";
            const { name } = office.setFrozen(await actorOf(req), { discordId: id, kind, frozen, note: req.body?.note });
            await bankLog(req, {
                title: frozen ? "🧊 Compte gelé" : "🔥 Compte dégelé", targetId: id, color: frozen ? 0x3498DB : GOLD,
                fields: [{ name: kind === "company" ? "🏢 Entreprise" : "🪪 Client", value: name, inline: true }, { name: "📝 Motif", value: String(req.body?.note || "—").slice(0, 200) }]
            });
            refreshPhone(id);
            return { message: frozen ? `Compte de ${name} gelé : plus rien ne sort.` : `Compte de ${name} dégelé.` };
        },
        move: async (req, id) => {
            const credit = Boolean(req.body?.credit);
            const cents = amountOf(req.body?.amount);
            const account = ["current", "pro", "imperial"].includes(req.body?.account) ? req.body.account : "current";
            const target = office.moveMoney(await actorOf(req), { discordId: id, account, credit, amountCents: cents, note: req.body?.note });
            const balance = bank.balanceOf(target);
            await bankLog(req, {
                title: credit ? "💰 Crédit manuel" : "💸 Débit manuel", targetId: id,
                fields: [
                    { name: "🏦 Compte", value: `${target.name} · ${spaced(target.row.account_number)}`, inline: false },
                    { name: credit ? "💰 Crédité" : "💸 Débité", value: `**${money(cents)}**`, inline: true },
                    { name: "📊 Nouveau solde", value: money(balance), inline: true },
                    { name: "📝 Motif", value: String(req.body?.note || "—").slice(0, 200) }
                ]
            });
            refreshPhone(id);
            return { message: `${credit ? "Crédit" : "Débit"} de ${money(cents)} effectué. Nouveau solde : ${money(balance)}.` };
        },
        pro: async (req, id) => {
            const { company, code } = office.createPro(await actorOf(req), { discordId: id, name: req.body?.name });
            const sent = await sendCode(id, {
                title: "🏢 Ton compte Buck Me Pro est ouvert", app: "Buckme Pro", code,
                fields: [{ name: "🏢 Entreprise", value: company.name, inline: true }, { name: "🏦 Compte", value: spaced(company.account_number), inline: true }]
            });
            await bankLog(req, { title: "🏢 Compte Buck Me Pro ouvert", targetId: id, fields: [{ name: "🏢 Entreprise", value: company.name, inline: true }] });
            refreshPhone(id);
            return { message: sent ? "Compte Pro créé. Code envoyé en MP au patron." : "Compte Pro créé. MP fermés : donne-lui ce code en privé.", code: sent ? null : code };
        },
        "pro-code": async (req, id) => {
            const { company, code } = office.newProCode(await actorOf(req), { discordId: id });
            const sent = await sendCode(id, { title: "🔑 Nouveau code Buck Me Pro", app: "Buckme Pro", code, fields: [{ name: "🏢 Entreprise", value: company.name, inline: true }] });
            await bankLog(req, { title: "🔑 Nouveau code Buck Me Pro", targetId: id, fields: [{ name: "🏢 Entreprise", value: company.name, inline: true }] });
            return { message: sent ? "Nouveau code envoyé en MP. L'ancien ne marche plus." : "Nouveau code généré. MP fermés : donne-lui ce code en privé.", code: sent ? null : code };
        },
        card: async (req, id) => {
            const out = officeCards.issueCard(await actorOf(req), {
                discordId: id, account: req.body?.account, holderId: req.body?.holderId || null, relation: req.body?.relation,
                payLimit: req.body?.payLimit, withdrawLimit: req.body?.withdrawLimit, note: req.body?.note
            });
            await bankLog(req, {
                title: "💳 Carte émise", targetId: id,
                fields: [
                    { name: "💳 Carte", value: `${out.typeName} •••• ${out.last4}`, inline: true },
                    { name: "🪪 Titulaire", value: out.holderName, inline: true },
                    { name: "🏦 Compte", value: out.account, inline: false },
                    { name: "📊 Plafonds (30 j)", value: `Paiements ${money(out.payLimit)} · retraits ${money(out.withdrawLimit)}`, inline: false }
                ]
            });
            refreshPhone([id, out.holderId]);
            live.emit([id, out.holderId], "imperial", {});
            return { message: `Carte ${out.typeName} •••• ${out.last4} émise pour ${out.holderName}.` };
        },
        "card-limits": async (req, id) => {
            const out = officeCards.setCardLimits(await actorOf(req), {
                family: String(req.body?.family || ""), cardId: req.body?.cardId,
                payLimit: req.body?.payLimit, withdrawLimit: req.body?.withdrawLimit, note: req.body?.note
            });
            await bankLog(req, {
                title: "📊 Plafonds de carte modifiés", targetId: id,
                fields: [
                    { name: "💳 Carte", value: `${out.typeName} •••• ${out.last4}`, inline: true },
                    { name: "📊 Plafonds (30 j)", value: `Paiements ${money(out.payLimit)} · retraits ${money(out.withdrawLimit)}`, inline: false }
                ]
            });
            refreshPhone([id, out.holderId]);
            live.emit([id, out.holderId], "imperial", {});
            return { message: `Plafonds de la carte •••• ${out.last4} enregistrés.` };
        },
        "card-status": async (req, id) => {
            const action = String(req.body?.action || "");
            const out = officeCards.setCardStatus(await actorOf(req), {
                family: String(req.body?.family || ""), cardId: req.body?.cardId, action, note: req.body?.note
            });
            const titles = { suspend: "⏸️ Carte suspendue", reactivate: "▶️ Carte réactivée", disable: "⛔ Carte désactivée" };
            await bankLog(req, {
                title: titles[action], targetId: id,
                fields: [
                    { name: "💳 Carte", value: `${out.typeName} •••• ${out.last4}`, inline: true },
                    { name: "🪪 Titulaire", value: out.holderName, inline: true },
                    { name: "📝 Motif", value: String(req.body?.note || "—").slice(0, 200) }
                ]
            });
            refreshPhone([id, out.holderId]);
            live.emit([id, out.holderId], "imperial", {});
            return { message: `Carte •••• ${out.last4} : ${out.statusLabel.toLowerCase()}.` };
        },
        blacklist: async (req, id) => {
            const on = Boolean(req.body?.on);
            officeLoans.blacklist(await actorOf(req), { discordId: id, on, note: req.body?.note });
            await bankLog(req, {
                title: on ? "⛔ Client sur la liste noire" : "✅ Retiré de la liste noire", targetId: id, color: on ? 0xE74C3C : GOLD,
                fields: [{ name: "🪪 Client", value: bank.fullName(bank.getPlayer(id)), inline: true }, { name: "📝 Motif", value: String(req.body?.note || "—").slice(0, 200) }]
            });
            return { message: on ? "Client inscrit sur la liste noire : plus de nouveau crédit, carte ou compte." : "Client retiré de la liste noire." };
        },
        imperial: async (req, id) => {
            const action = String(req.body?.action || "");
            if (!["activate", "suspend", "reactivate", "revoke", "new_code"].includes(action)) throw fail("Action inconnue.");
            const result = office.imperialAction(await actorOf(req), { discordId: id, action, note: req.body?.note });
            let sent = true;
            if (result.code) {
                sent = await sendCode(id, {
                    title: action === "activate" ? "👑 Bienvenue chez Buck Me Impérial" : "🔑 Nouveau code Buck Me Impérial",
                    app: "Buck Me Imperial", code: result.code,
                    fields: [{ name: "🏦 Compte", value: spaced(result.client.account_number), inline: true }]
                });
            }
            const labels = { activate: "👑 Formule Impérial activée", suspend: "⏸️ Impérial suspendu", reactivate: "▶️ Impérial réactivé", revoke: "⛔ Impérial révoqué", new_code: "🔑 Nouveau code Impérial" };
            await bankLog(req, { title: labels[action], targetId: id, fields: [{ name: "🪪 Client", value: bank.fullName(result.player), inline: true }, { name: "📝 Motif", value: String(req.body?.note || "—").slice(0, 200) }] });
            live.emit(id, "imperial", {});
            refreshPhone(id);
            const done = { activate: "Formule Impérial activée.", suspend: "Accès Impérial suspendu.", reactivate: "Accès Impérial réactivé.", revoke: "Accès Impérial révoqué définitivement.", new_code: "Nouveau code Impérial créé." }[action];
            if (!result.code) return { message: done };
            return { message: sent ? `${done} Code envoyé en MP.` : `${done} MP fermés : donne-lui ce code en privé.`, code: sent ? null : result.code };
        }
    };

    // Déclarée avant la route générique /clients/:id/:action
    route.post("/bank/clients/:id/score", panelAuth, need("operate"), handle(async (req, res) => {
        const id = targetOf(req);
        const actor = await actorOf(req);
        if (!actor.access?.staff && id === actor.id) throw fail("Tu ne peux pas modifier ton propre score.");
        const before = pilot.scoreOf(id).value;
        const reset = req.body?.value === null || req.body?.value === "" || req.body?.value === undefined;
        const score = pilot.setScoreOverride(id, { value: reset ? null : req.body.value, note: req.body?.note, byName: actor.name });
        office.audit(actor, { action: reset ? "score_reset" : "score_set", target: id, targetName: bank.fullName(bank.getPlayer(id)), oldValue: String(before), newValue: `Score Buck ${score.value}`, note: String(req.body?.note || "").slice(0, 200) });
        res.json({ ok: true, score, capacity: pilot.capacityOf(id), message: reset ? `Score recalculé par le bot : ${score.value}.` : `Score Buck fixé à ${score.value}.` });
    }));

    // Une action inconnue ici laisse passer aux routes plus précises (/statement…)
    route.post("/bank/clients/:id/:action", (req, res, next) => next(ops[req.params.action] ? undefined : "route"), panelAuth, need("operate"), handle(async (req, res) => {
        const op = ops[req.params.action];
        if (!op) return res.status(404).json({ error: "Action inconnue." });
        const out = await op(req, targetOf(req));
        res.json({ ok: true, ...out });
    }));

    /* ---------- Crédits, retards, saisies ---------- */

    const loanId = (req) => {
        const id = Number(req.params.loanId);
        if (!Number.isInteger(id) || id <= 0) throw fail("Crédit introuvable.");
        return id;
    };
    const date = (ms) => new Date(ms).toLocaleDateString("fr-FR", { timeZone: "Europe/Paris", weekday: "long", day: "numeric", month: "long" });

    function loanDm(loan, { title, description, fields = [], color = GOLD }) {
        const embed = ui.card({ title, description, fields, color });
        return sendDm(client, loan.clientId, { embeds: [embed] });
    }

    const scheduleText = (loan) => loan.installments
        .filter((i) => i.paid < i.amount)
        .slice(0, 8)
        .map((i) => `• ${date(i.dueAt)} : **${money(i.amount - i.paid)}**`)
        .join("\n") || "—";

    function loanFields(loan) {
        return [
            { name: "📄 Contrat", value: `n°${loan.id} · ${loan.productLabel}`, inline: true },
            { name: "🏦 Compte", value: spaced(loan.accountNumber), inline: true },
            { name: "💰 Montant", value: money(loan.principal), inline: true },
            { name: "📊 Reste à payer", value: money(loan.remaining), inline: true }
        ];
    }

    route.get("/bank/loans", panelAuth, need("view"), handle(async (req, res) => {
        res.json({ loans: loans.listLoans(String(req.query.filter || "current")), summary: loans.summary(), rules: loans.RULES });
    }));

    route.get("/bank/loans/:loanId", panelAuth, need("view"), handle(async (req, res) => {
        res.json({ loan: loans.detail(loanId(req)), rules: loans.RULES });
    }));

    route.get("/bank/blacklist", panelAuth, need("view"), handle(async (req, res) => {
        res.json({ entries: loans.listBlacklist() });
    }));

    route.post("/bank/simulate", panelAuth, need("view"), handle(async (req, res) => {
        const b = req.body || {};
        const clientId = b.clientId && validId(b.clientId) ? String(b.clientId) : null;
        res.json({ simulation: officeLoans.simulate(await actorOf(req), { ...b, clientId }) });
    }));

    route.post("/bank/loans", panelAuth, need("view"), handle(async (req, res) => {
        const b = req.body || {};
        if (!validId(b.clientId)) throw fail("Client introuvable.");
        const loan = officeLoans.create(await actorOf(req), {
            clientId: String(b.clientId), accountKey: b.accountKey, product: b.product, title: b.title,
            principal: b.principal, rate: b.rate, fee: b.fee, weeks: b.weeks, count: b.count, every: b.every,
            collateral: b.collateral, collateralValue: b.collateralValue, clause: b.clause, payeeAccount: b.payeeAccount,
            signed: Boolean(b.signed), draft: Boolean(b.draft), note: b.note
        });
        if (loan.status === "draft") {
            await bankLog(req, { title: "📝 Crédit préparé", targetId: loan.clientId, fields: loanFields(loan) });
            return res.json({ ok: true, loan, message: `Contrat n°${loan.id} préparé. Un banquier senior doit le valider pour verser l'argent.` });
        }
        await bankLog(req, { title: "🤝 Crédit accordé", targetId: loan.clientId, fields: loanFields(loan) });
        await loanDm(loan, {
            title: "🤝 Ton crédit est accordé",
            description: `La Banque Winchester a versé **${money(loan.principal)}**${loan.payeeName ? ` à ${loan.payeeName}` : " sur ton compte"}. Voici ton échéancier :\n${scheduleText(loan)}`,
            fields: loanFields(loan)
        });
        refreshPhone(loan.clientId);
        res.json({ ok: true, loan, message: `Crédit n°${loan.id} accordé : ${money(loan.principal)} versés.` });
    }));

    const loanOps = {
        validate: async (req, id) => {
            const loan = officeLoans.validate(await actorOf(req), { loanId: id, signed: Boolean(req.body?.signed), note: req.body?.note });
            await bankLog(req, { title: "🤝 Crédit accordé", targetId: loan.clientId, fields: loanFields(loan) });
            await loanDm(loan, {
                title: "🤝 Ton crédit est accordé",
                description: `La Banque Winchester a versé **${money(loan.principal)}**${loan.payeeName ? ` à ${loan.payeeName}` : " sur ton compte"}. Voici ton échéancier :\n${scheduleText(loan)}`,
                fields: loanFields(loan)
            });
            refreshPhone(loan.clientId);
            return { loan, message: `Crédit n°${loan.id} validé : ${money(loan.principal)} versés.` };
        },
        repay: async (req, id) => {
            const { loan, amount } = officeLoans.repay(await actorOf(req), { loanId: id, amount: req.body?.amount, note: req.body?.note });
            await bankLog(req, { title: "💵 Remboursement prélevé", targetId: loan.clientId, fields: [...loanFields(loan), { name: "💸 Prélevé", value: money(amount), inline: true }] });
            refreshPhone(loan.clientId);
            return { loan, message: loan.status === "paid" ? `${money(amount)} prélevés : le crédit est soldé.` : `${money(amount)} prélevés. Reste ${money(loan.remaining)}.` };
        },
        penalty: async (req, id) => {
            const { loan, amount } = officeLoans.penalty(await actorOf(req), { loanId: id, amount: req.body?.amount, note: req.body?.note });
            const seizeAt = loan.reminderAt + loans.RULES.seizureHours * 3_600_000;
            const sent = await loanDm(loan, {
                title: "⚠️ Mise en demeure — Banque Winchester",
                color: 0xE67E22,
                description: [
                    `Ton crédit n°${loan.id} (« ${loan.title} ») a une échéance impayée.`,
                    amount ? `Une pénalité de retard de **${money(amount)}** a été ajoutée.` : "",
                    `Reste à payer : **${money(loan.remaining)}**.`,
                    loan.collateral ? `Sans règlement, le bien en garantie (« ${loan.collateral} ») pourra être saisi à partir du ${date(seizeAt)}.` : "Sans règlement, ton dossier pourra être inscrit sur la liste noire de la banque."
                ].filter(Boolean).join("\n")
            });
            await bankLog(req, { title: "⚠️ Mise en demeure", targetId: loan.clientId, color: 0xE67E22, fields: [...loanFields(loan), { name: "➕ Pénalité", value: money(amount), inline: true }] });
            return { loan, message: `Mise en demeure ${sent ? "envoyée en MP" : "enregistrée (MP fermés : préviens-le en RP)"}${amount ? `, pénalité de ${money(amount)} ajoutée` : ""}.` };
        },
        freeze: async (req, id) => {
            const frozen = Boolean(req.body?.frozen);
            const loan = officeLoans.freeze(await actorOf(req), { loanId: id, frozen, note: req.body?.note });
            await bankLog(req, { title: frozen ? "🧊 Pénalités gelées" : "🔥 Pénalités dégelées", targetId: loan.clientId, fields: [...loanFields(loan), { name: "📝 Motif", value: String(req.body?.note || "—").slice(0, 200) }] });
            return { loan, message: frozen ? "Pénalités gelées : plus rien ne s'ajoute." : "Pénalités dégelées (les jours gelés ne sont pas rattrapés)." };
        },
        edit: async (req, id) => {
            const b = req.body || {};
            const { loan, changes } = officeLoans.edit(await actorOf(req), {
                loanId: id, shiftDays: b.shiftDays, remaining: b.remaining, collateral: b.collateral,
                collateralValue: b.collateralValue, clause: b.clause, note: b.note
            });
            await bankLog(req, { title: "✏️ Contrat modifié", targetId: loan.clientId, fields: [...loanFields(loan), { name: "✏️ Changements", value: changes.join("\n").slice(0, 1000) }] });
            refreshPhone(loan.clientId);
            return { loan, message: `Contrat modifié : ${changes.join(", ")}.` };
        },
        cancel: async (req, id) => {
            const { loan, remaining } = officeLoans.cancel(await actorOf(req), { loanId: id, note: req.body?.note });
            if (remaining) {
                await bankLog(req, { title: "🕊️ Dette remise", targetId: loan.clientId, fields: [...loanFields(loan), { name: "🕊️ Remis", value: money(remaining), inline: true }, { name: "📝 Motif", value: String(req.body?.note || "—").slice(0, 200) }] });
                refreshPhone(loan.clientId);
            }
            return { loan, message: remaining ? `Dette de ${money(remaining)} remise. Le crédit est clos.` : "Brouillon annulé." };
        },
        seize: async (req, id) => {
            const { loan, notice } = officeLoans.seize(await actorOf(req), { loanId: id, force: Boolean(req.body?.force), note: req.body?.note });
            await loanDm(loan, { title: "⛔ Avis de saisie — Banque Winchester", color: 0xE74C3C, description: notice.slice(0, 4000) });
            await bankLog(req, { title: "⛔ Saisie", targetId: loan.clientId, color: 0xE74C3C, fields: [...loanFields(loan), { name: "🏠 Bien saisi", value: loan.collateral || "—" }] });
            refreshPhone(loan.clientId);
            return { loan, notice, message: "Bien saisi, client inscrit sur la liste noire. L'avis officiel est prêt à publier." };
        }
    };

    route.post("/bank/loans/:loanId/:action", panelAuth, need("view"), handle(async (req, res) => {
        const op = loanOps[req.params.action];
        if (!op) return res.status(404).json({ error: "Action inconnue." });
        const out = await op(req, loanId(req));
        res.json({ ok: true, ...out });
    }));

    /* ---------- Rituel du dimanche et relevés ---------- */

    const NL = "\n";

    function statementEmbed(st) {
        const lines = st.accounts.map((a) => `**${a.label}** : ${money(a.balance)}
↙ entrées ${money(a.inflow)} · ↗ sorties ${money(a.outflow)} (${a.count} opération(s))`);
        const loanLines = st.loans.map((l) => `• n°${l.id} ${l.title} : reste **${money(l.remaining)}**${l.next ? ` · prochaine échéance ${date(l.next.dueAt)} (${money(l.next.left)})` : ""}${l.health === "late" ? " · ⚠️ en retard" : ""}`);
        return ui.card({
            title: "🧾 Ton relevé de la semaine",
            description: [`Bonjour ${st.name}, voici le point sur tes comptes.`, "", ...lines].join(NL),
            fields: [
                { name: "💼 Total de tes comptes", value: money(st.total), inline: true },
                loanLines.length ? { name: "🤝 Crédits en cours", value: loanLines.join(NL).slice(0, 1000) } : null
            ],
            footer: "After Story • Banque Winchester · relevé des 7 derniers jours"
        });
    }

    async function sendStatement(id) {
        const st = ritual.statementOf(id);
        if (!st || !st.accounts.length) return false;
        return sendDm(client, id, { embeds: [statementEmbed(st)] });
    }

    route.get("/bank/ritual", panelAuth, need("view"), handle(async (req, res) => {
        res.json({ ritual: ritual.preview() });
    }));

    route.post("/bank/ritual", panelAuth, need("operate"), handle(async (req, res) => {
        const actor = await actorOf(req);
        const out = ritual.execute(actor, req.body?.choices || []);
        const t = out.totals;
        office.audit(actor, {
            action: "ritual_run", amount: t.fee + t.interest + t.loan + (t.credit || 0),
            newValue: `Abonnements ${money(t.fee)} · intérêts versés ${money(t.interest)} · échéances ${money(t.loan)}`,
            note: `${t.skipped} exonération(s), ${t.failed} refus`
        });
        let sent = 0;
        if (req.body?.statements) {
            for (const id of ritual.statementTargets()) {
                if (await sendStatement(id).catch(() => false)) sent++;
            }
        }
        await bankLog(req, {
            title: "🗓️ Rituel du dimanche validé",
            fields: [
                { name: "💳 Abonnements", value: money(t.fee), inline: true },
                { name: "🐷 Intérêts versés", value: money(t.interest), inline: true },
                { name: "🤝 Échéances prélevées", value: money(t.loan), inline: true },
                { name: "📋 Bilan", value: `${t.skipped} exonération(s) · ${t.failed} refus · ${sent} relevé(s) envoyé(s)` }
            ]
        });
        refreshPhone([...new Set(out.results.filter((r) => r.ok && !r.skipped).map((r) => r.clientId))]);
        res.json({ ok: true, ...out, sent, message: `Rituel validé. ${out.results.filter((r) => r.ok && !r.skipped).length} mouvement(s), ${t.failed} refus${req.body?.statements ? `, ${sent} relevé(s) envoyé(s) en MP` : ""}.` });
    }));

    route.get("/bank/clients/:id/statement", panelAuth, need("view"), handle(async (req, res) => {
        res.json({ statement: ritual.statementOf(targetOf(req)) });
    }));

    route.post("/bank/clients/:id/statement", panelAuth, need("view"), handle(async (req, res) => {
        const sent = await sendStatement(targetOf(req));
        res.json({ ok: true, message: sent ? "Relevé envoyé en MP." : "MP fermés ou aucun compte ouvert : relevé non envoyé." });
    }));

    // Rappel du dimanche soir (19 h, heure de Paris) dans le salon de la banque, une fois par semaine
    const reminder = setInterval(async () => {
        try {
            const now = new Date();
            const paris = new Date(now.toLocaleString("en-US", { timeZone: "Europe/Paris" }));
            if (paris.getDay() !== 0 || paris.getHours() < 19) return;
            const st = ritual.status();
            if (st.doneThisWeek || ritual.setting("ritual_reminded", null) === st.thisWeek) return;
            ritual.saveSetting("ritual_reminded", st.thisWeek, "bot");
            const channelId = client.config?.channels?.bankLogs || client.config?.channels?.logs;
            const channel = channelId && client.channels?.fetch ? await client.channels.fetch(channelId).catch(() => null) : null;
            const p = ritual.preview();
            await channel?.send(await ui.toMessage(ui.card({
                title: "🗓️ Le rituel du dimanche est prêt",
                description: `Panel › Banque › Dimanche : ${p.lines.length} ligne(s) à valider.
Abonnements ${money(p.totals.fee)} · intérêts ${money(p.totals.interest)} · échéances ${money(p.totals.loan)}.`
            }), { banner: true, panel: client.config?.api?.phoneUrl })).catch(() => {});
        } catch (error) {
            console.error("Rappel du rituel :", error);
        }
    }, 10 * 60_000);
    reminder.unref?.();

    /* ---------- Services aux entreprises, séquestre ---------- */

    const bizKey = (req) => {
        const key = String(req.params.key || "");
        if (!/^(company|sovereign):[0-9]+$/.test(key)) throw fail("Entreprise introuvable.");
        return key;
    };

    route.get("/bank/business", panelAuth, need("view"), handle(async (req, res) => {
        res.json({ services: business.overview() });
    }));

    route.get("/bank/business/:key", panelAuth, need("view"), handle(async (req, res) => {
        const key = bizKey(req);
        const b = business.businessOf(key);
        res.json({
            business: { key: b.key, name: b.name, plan: b.plan, accountNumber: b.accountNumber, ownerId: b.ownerId,
                members: b.members.map((id) => ({ id, name: bank.getPlayer(id) ? bank.fullName(bank.getPlayer(id)) : id })) },
            payroll: business.payrollOf(key),
            invoices: business.invoicesOf(key),
            credit: business.creditLineOf(key),
            revenue: business.revenue(b.accountNumber, 7)
        });
    }));

    route.post("/bank/business/:key/:service", panelAuth, need("operate"), handle(async (req, res) => {
        const key = bizKey(req);
        const actor = await actorOf(req);
        const body = { ...(req.body || {}), key };
        const b = business.businessOf(key);
        let out;
        switch (req.params.service) {
            case "payroll":
                out = officeBusiness.payroll(actor, body);
                if (out.run) {
                    for (const id of out.run.employees) {
                        await sendDm(client, id, { embeds: [ui.card({
                            title: "💼 Ton salaire est arrivé",
                            description: `${b.name} t'a versé ton salaire de la semaine via la paie groupée de la Banque Winchester.`
                        })] }).catch(() => false);
                    }
                    refreshPhone([b.ownerId, ...out.run.employees]);
                }
                break;
            case "invoice":
                out = officeBusiness.invoice(actor, body);
                if (body.op === "create" && out.invoice.payerId) {
                    await sendDm(client, out.invoice.payerId, { embeds: [ui.card({
                        title: "🧾 Nouvelle facture",
                        description: `**${b.name}** t'envoie une facture de **${money(out.invoice.amount)}**${out.invoice.motif ? ` (« ${out.invoice.motif} »)` : ""}, à payer avant le ${date(out.invoice.dueAt)}.
Tu peux la payer en un clic dans l'app Buckme.`
                    })] }).catch(() => false);
                    refreshPhone(out.invoice.payerId);
                }
                refreshPhone(b.ownerId);
                break;
            case "credit":
                out = officeBusiness.creditLine(actor, body);
                refreshPhone(b.ownerId);
                break;
            default:
                return res.status(404).json({ error: "Action inconnue." });
        }
        await bankLog(req, { title: `🏢 ${b.name}`, targetId: b.ownerId, fields: [{ name: "📋 Opération", value: out.message.slice(0, 1000) }] });
        res.json({ ok: true, ...out });
    }));

    route.post("/bank/escrow", panelAuth, need("operate"), handle(async (req, res) => {
        const b = req.body || {};
        if (!validId(b.buyerId)) throw fail("Acheteur introuvable.");
        const out = officeBusiness.escrow(await actorOf(req), { ...b, op: "create" });
        const e = out.escrow;
        for (const id of [e.buyerId, e.sellerId].filter(Boolean)) {
            await sendDm(client, id, { embeds: [ui.card({
                title: `🔐 Séquestre n°${e.id} ouvert`,
                description: `Vente : **${e.object}** · ${money(e.amount)} bloqués par la Banque Winchester.
Acheteur : ${e.buyerName} · Vendeur : ${e.sellerName}.
Les fonds seront libérés au vendeur après la livraison (commission ${e.feePct} %).`
            })] }).catch(() => false);
        }
        await bankLog(req, { title: "🔐 Séquestre ouvert", targetId: e.buyerId, fields: [{ name: "📦 Objet", value: e.object, inline: true }, { name: "💰 Montant", value: money(e.amount), inline: true }, { name: "🤝 Vendeur", value: e.sellerName, inline: true }] });
        refreshPhone([e.buyerId, e.sellerId]);
        res.json({ ok: true, ...out });
    }));

    route.post("/bank/escrow/:escrowId/:op", panelAuth, need("operate"), handle(async (req, res) => {
        const id = Number(req.params.escrowId);
        if (!Number.isInteger(id) || id <= 0) throw fail("Séquestre introuvable.");
        const out = officeBusiness.escrow(await actorOf(req), { ...(req.body || {}), op: req.params.op, id });
        const e = out.escrow;
        await bankLog(req, { title: e.status === "released" ? "🔓 Séquestre libéré" : "↩️ Séquestre annulé", targetId: e.buyerId, fields: [{ name: "📦 Objet", value: e.object, inline: true }, { name: "💰 Montant", value: money(e.amount), inline: true }] });
        refreshPhone([e.buyerId, e.sellerId]);
        res.json({ ok: true, ...out });
    }));

    /* ---------- Pilotage : diagnostic, alertes, mode crise, Score Buck ---------- */

    route.get("/bank/pilot", panelAuth, need("view"), handle(async (req, res) => {
        res.json({
            diagnostic: pilot.diagnostic(),
            alerts: pilot.alerts({ includeDismissed: req.query.all === "1" }),
            scores: pilot.scoreBoard(),
            weights: pilot.WEIGHTS
        });
    }));

    route.post("/bank/pilot/crisis", panelAuth, need("plans"), handle(async (req, res) => {
        const actor = await actorOf(req);
        const on = Boolean(req.body?.on);
        const value = pilot.setCrisis(on, { note: req.body?.note, byName: actor.name });
        office.audit(actor, { action: on ? "crisis_on" : "crisis_off", newValue: on ? "Mode crise activé" : "Mode crise levé", note: value.note });
        await bankLog(req, { title: on ? "🚨 Mode crise activé" : "✅ Mode crise levé", color: on ? 0xE5484D : GOLD, fields: [{ name: "📝 Motif", value: value.note }] });
        res.json({ ok: true, crisis: value, message: on ? "Mode crise activé : nouveaux crédits et tirages réservés aux Directeurs." : "Mode crise levé." });
    }));

    route.post("/bank/pilot/thresholds", panelAuth, need("plans"), handle(async (req, res) => {
        const actor = await actorOf(req);
        const t = pilot.setThresholds(req.body?.thresholds || {}, actor.name);
        office.audit(actor, { action: "pilot_thresholds", newValue: `Gros mouvement ${money(t.bigMovement)} · transit ${money(t.passThrough)} · ${t.fanInCount} expéditeurs · ATM ${t.atmCount}× / ${money(t.atmTotal)}` });
        res.json({ ok: true, thresholds: t, message: "Seuils des alertes enregistrés." });
    }));

    route.post("/bank/pilot/alerts/dismiss", panelAuth, need("operate"), handle(async (req, res) => {
        const actor = await actorOf(req);
        const key = String(req.body?.key || "").slice(0, 80);
        if (!/^[a-z]+:[0-9A-Za-z:]+$/.test(key)) throw fail("Alerte introuvable.");
        const restore = Boolean(req.body?.restore);
        pilot.dismissAlert(key, { note: req.body?.note, byName: actor.name, restore });
        office.audit(actor, { action: restore ? "alert_restore" : "alert_dismiss", target: req.body?.ownerId && validId(req.body.ownerId) ? String(req.body.ownerId) : null, newValue: `Alerte ${key}`, note: String(req.body?.note || "").slice(0, 200) });
        res.json({ ok: true, message: restore ? "Alerte rouverte." : "Alerte classée." });
    }));

    /* ---------- Formules (Directeur) ---------- */

    route.post("/bank/plans/:plan", panelAuth, need("plans"), handle(async (req, res) => {
        const plan = office.updatePlan(await actorOf(req), { plan: String(req.params.plan), changes: req.body?.changes || {} });
        await bankLog(req, { title: "⚙️ Formule modifiée", fields: [{ name: "💳 Formule", value: plan.label, inline: true }] });
        res.json({ ok: true, message: `${plan.label} enregistrée.`, plan });
    }));

    route.post("/bank/plans/:plan/reset", panelAuth, need("plans"), handle(async (req, res) => {
        const plan = office.resetPlan(await actorOf(req), { plan: String(req.params.plan) });
        await bankLog(req, { title: "↩️ Formule remise par défaut", fields: [{ name: "💳 Formule", value: plan.label, inline: true }] });
        res.json({ ok: true, message: `${plan.label} remise aux chiffres de départ.`, plan });
    }));

    /* ---------- Banquiers (staff, et le patron pour son équipe) ---------- */

    async function sendBankerCode(id, code, title) {
        return sendCode(id, { title, app: "Buck Me Imperial (Espace banquier)", code });
    }

    route.post("/bank/bankers", panelAuth, need("bankers"), handle(async (req, res) => {
        const id = String(req.body?.id || "");
        if (!validId(id)) throw fail("Joueur introuvable.");
        // Le patron recrute comme les autres : par les candidatures
        if (!req.bankAccess.staff) throw fail("Les joueurs postulent depuis l'onglet Métiers : réponds dans « Candidatures ».");
        const role = String(req.body?.role || "conseiller");
        const { player, code } = office.addBanker(await actorOf(req), { discordId: id, role, note: req.body?.note });
        const sent = await sendBankerCode(id, code, "🏦 Tu rejoins la Banque Winchester");
        await bankLog(req, { title: "🏦 Banquier ajouté", targetId: id, fields: [{ name: "🪪 Banquier", value: bank.fullName(player), inline: true }, { name: "🎖️ Rang", value: office.ROLE_LABELS[role], inline: true }] });
        res.json({ ok: true, message: sent ? `${bank.fullName(player)} a accès à la banque. Son code banquier lui a été envoyé en MP.` : `${bank.fullName(player)} a accès à la banque. MP fermés : donne-lui ce code banquier en privé.`, code: sent ? null : code });
    }));

    route.post("/bank/bankers/:id/role", panelAuth, need("bankers"), handle(async (req, res) => {
        const id = targetOf(req);
        const role = String(req.body?.role || "");
        const p = office.setBankerRole(await actorOf(req), { discordId: id, role });
        await bankLog(req, { title: "🎖️ Rang de banquier changé", targetId: id, fields: [{ name: "🪪 Banquier", value: bank.fullName(p), inline: true }, { name: "🎖️ Rang", value: office.ROLE_LABELS[role], inline: true }] });
        res.json({ ok: true, message: `${bank.fullName(p)} est maintenant ${office.ROLE_LABELS[role]}.` });
    }));

    route.post("/bank/bankers/:id/remove", panelAuth, need("bankers"), handle(async (req, res) => {
        const id = targetOf(req);
        const { player } = office.removeBanker(await actorOf(req), { discordId: id, note: req.body?.note });
        await bankLog(req, { title: "🚪 Banquier retiré", targetId: id, color: 0xE74C3C, fields: [{ name: "🪪 Banquier", value: bank.fullName(player), inline: true }] });
        live.emit(id, "imperialBanker", {});
        res.json({ ok: true, message: `${bank.fullName(player)} n'a plus accès à la banque.` });
    }));

    route.post("/bank/bankers/:id/code", panelAuth, need("bankers"), handle(async (req, res) => {
        const id = targetOf(req);
        const { player, code } = office.newBankerCode(await actorOf(req), { discordId: id });
        const sent = await sendBankerCode(id, code, "🔑 Nouveau code banquier");
        await bankLog(req, { title: "🔑 Nouveau code banquier", targetId: id, fields: [{ name: "🪪 Banquier", value: bank.fullName(player), inline: true }] });
        res.json({ ok: true, message: sent ? "Nouveau code envoyé en MP." : "MP fermés : donne-lui ce code en privé.", code: sent ? null : code });
    }));

    /* ---------- Coffre ---------- */

    route.get("/bank/vault", panelAuth, need("view"), handle(async (req, res) => {
        res.json({ vault: vault.view(), cash: req.staffDoor ? null : inv.countOf(req.discordId, "argent") });
    }));

    route.post("/bank/vault/cash", panelAuth, need("operate"), handle(async (req, res) => {
        if (req.staffDoor) throw fail("Le liquide du coffre se manipule en jeu, par un banquier.");
        const deposit = Boolean(req.body?.deposit);
        if (!deposit && !req.bankAccess.can.plans) throw fail("Seul un Directeur sort du liquide du coffre.");
        const actor = await actorOf(req);
        const dollars = Number(req.body?.amount);
        vault.cash({ discordId: req.discordId, dollars, deposit, note: req.body?.note, byName: actor.name });
        office.audit(actor, { action: deposit ? "vault_in" : "vault_out", amount: (deposit ? 1 : -1) * dollars * 100, note: req.body?.note });
        await bankLog(req, {
            title: deposit ? "🏦 Liquide déposé au coffre" : "🏦 Liquide sorti du coffre", targetId: req.discordId,
            fields: [{ name: "💵 Montant", value: money(dollars * 100), inline: true }, { name: "📊 Coffre", value: money(vault.balance()), inline: true }, { name: "📝 Motif", value: String(req.body?.note || "—").slice(0, 200) }]
        });
        res.json({ ok: true, message: `${money(dollars * 100)} ${deposit ? "déposés au" : "sortis du"} coffre.`, vault: vault.view(), cash: inv.countOf(req.discordId, "argent") });
    }));

    // Embauché par le patron ou le staff : le banquier se crée son code tout seul
    route.post("/bank/my-code", panelAuth, need("view"), handle(async (req, res) => {
        if (req.staffDoor) throw fail("Ce code est réservé aux banquiers.");
        team.sync(); // il a peut-être eu son téléphone après son embauche
        const { code } = office.newBankerCode(await actorOf(req), { discordId: req.discordId });
        const sent = await sendBankerCode(req.discordId, code, "🔑 Ton code banquier");
        res.json({ ok: true, message: sent ? "Ton code est parti en MP. L'ancien ne marche plus." : "Tes MP sont fermés : note ce code.", code: sent ? null : code });
    }));
}

module.exports = { registerPanelBankRoutes };
