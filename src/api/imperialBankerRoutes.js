// =========================================
// BUCK ME IMPERIAL — ESPACE BANQUIER (routes du téléphone)
// -----------------------------------------
// Réservé aux banquiers nommés (/imperial banquier-ajouter) qui ont tapé
// leur code banquier sur ce téléphone. Tout est revérifié ici, chaque
// action passe par les mêmes fonctions que les commandes Discord et finit
// dans le journal d'audit. Un banquier ne touche jamais à son propre dossier.
// =========================================

const { EmbedBuilder } = require("discord.js");
const { db } = require("../database/db");
const bank = require("../economy/bank");
const imperial = require("../economy/imperial");
const cards = require("../economy/imperialCards");
const bankers = require("../economy/imperialBankers");
const contracts = require("../economy/imperialContracts");
const messages = require("../economy/imperialMessages");
const { contractOut, messageOut } = require("./imperialOut");
const { registerImperialCompanyBankerRoutes, bankerCompaniesOut, companyConversations } = require("./imperialCompanyRoutes");
const live = require("./live");
const ui = require("../utils/embeds");

const GOLD = 0xC9A45C;

function makeLimiter(max, windowMs) {
    const hits = new Map();
    return (key) => {
        const now = Date.now();
        const recent = (hits.get(key) || []).filter((t) => now - t < windowMs);
        recent.push(now);
        hits.set(key, recent);
        return recent.length <= max;
    };
}

// Montant en centimes venant du téléphone : entier > 0 sinon null
const centsOrNull = (value) => (value === null || value === undefined || value === "" ? undefined : Number(value));

function registerImperialBankerRoutes(app, { auth, handle, client, txOut, cardOut }) {
    const unlockLimiter = makeLimiter(5, 10 * 60_000);

    const staffOf = (req) => ({ id: req.player.discord_id, name: bank.fullName(req.player) });

    // Le banquier doit être nommé ET avoir tapé son code sur ce téléphone
    function bankerOpen(req, res, next) {
        if (!bankers.isBanker(req.player.discord_id)) {
            return res.status(403).json({ error: "Accès réservé aux banquiers Winchester." });
        }
        if (!req.session.banker_unlocked) return res.status(403).json({ error: "Tapez d'abord votre code banquier." });
        next();
    }

    const requestOut = (r) => {
        const owner = bank.getPlayer(r.client_id);
        return {
            id: r.id,
            kind: r.kind,
            label: cards.REQUEST_LABELS[r.kind],
            status: r.status,
            createdAt: r.created_at,
            handledBy: r.handled_by || undefined,
            response: r.response || undefined,
            clientId: r.client_id,
            clientName: owner ? bank.fullName(owner) : "?",
            payload: r.payload
        };
    };

    const auditOut = (a) => ({
        id: a.id,
        at: a.at,
        staff: a.staff_name,
        action: a.action,
        label: imperial.ACTION_LABELS[a.action] || a.action,
        clientId: a.discord_id,
        client: a.client_name,
        oldValue: a.old_value,
        newValue: a.new_value,
        note: a.note
    });

    const clientRow = (c) => ({
        id: c.discord_id,
        name: `${c.first_name} ${c.last_name}`,
        phone: c.phone_number,
        status: c.status,
        statusLabel: imperial.STATUS_LABELS[c.status],
        accountNumber: c.account_number,
        balance: c.balance,
        cards: c.card_count,
        pending: c.pending_count,
        activatedAt: c.activated_at,
        advisor: c.activated_by_name
    });

    function bankerOut(req) {
        const me = bankers.getBanker(req.player.discord_id);
        const unlocked = Boolean(me?.active && req.session.banker_unlocked);
        if (!unlocked) return { banker: Boolean(me?.active), unlocked: false };
        return {
            banker: true,
            unlocked: true,
            me: { id: req.player.discord_id, name: bank.fullName(req.player) },
            stats: { ...bankers.overview(), contracts: contracts.totals(), unreadMessages: messages.unreadForBank() },
            clients: bankers.listClients().map(clientRow),
            requests: cards.pendingRequests().map(requestOut),
            audit: bankers.getAudit({ limit: 20 }).map(auditOut),
            // Espace entreprises : liste, demandes de cartes SOVEREIGN, chiffres
            ...bankerCompaniesOut()
        };
    }

    function clientFile(discordId) {
        const row = imperial.getClient(discordId);
        if (!row) throw new bank.BankError("Ce joueur n'est pas client Buck Me Imperial.");
        const player = bank.getPlayer(discordId);
        return {
            client: clientRow({
                ...row,
                first_name: player.first_name,
                last_name: player.last_name,
                phone_number: player.phone_number,
                card_count: cards.cardsOfOwner(discordId).filter((c) => !["lost", "disabled"].includes(c.status)).length,
                pending_count: cards.requestsOf(discordId).filter((r) => r.status === "pending").length
            }),
            transactions: imperial.getAccountTransactions(discordId, 60).map(txOut),
            cards: cards.cardsOfOwner(discordId).map(cardOut),
            requests: cards.requestsOf(discordId).map((r) => requestOut({ ...r, client_id: discordId })),
            audit: bankers.getAudit({ clientId: discordId, limit: 40 }).map(auditOut),
            contracts: contracts.contractsOf(discordId).map((c) => contractOut(c)),
            unreadMessages: messages.thread(discordId).filter((m) => !m.from_bank && !m.read_bank).length
        };
    }

    // Après chaque action : le client et les autres banquiers se mettent à jour, trace dans les logs Discord
    // notice : { title, body } = notification sur le téléphone du client
    function after(req, { title, clientIds = [], fields = [], notice = null }) {
        live.emit(clientIds, "imperial", {});
        if (notice) live.emit(clientIds, "imperialNotice", notice);
        live.emit(bankers.activeBankerIds(), "imperialBanker", {});
        ui.sendLog(client, ui.logEmbed({
            title,
            color: GOLD,
            description: `Par ${bank.fullName(req.player)} depuis l'espace banquier.`,
            fields: fields.filter(Boolean)
        })).catch(() => {});
    }

    // Code d'accès client : en MP sur Discord ; sinon le banquier le remet lui-même
    async function sendCode(discordId, code, title) {
        try {
            const user = await client.users.fetch(String(discordId));
            const embed = new EmbedBuilder()
                .setColor(GOLD)
                .setTitle(title)
                .setDescription("Ouvre **Buck Me Imperial** sur ton téléphone et tape ce code. Ne le partage avec personne.")
                .addFields({ name: "🔑 Code d'accès", value: `||${code}||` })
                .setFooter({ text: "Winchester Bank • Buck Me Imperial" })
                .setTimestamp();
            await user.send({ embeds: [embed] });
            return true;
        } catch {
            return false;
        }
    }

    const clientField = (player) => ({ name: "🪪 Client", value: bank.fullName(player), inline: true });
    const noteField = (note) => (note ? { name: "📝 Motif", value: String(note).slice(0, 200), inline: false } : null);

    // ---------- Accès ----------

    app.get("/api/imperial/banker", auth, (req, res) => res.json(bankerOut(req)));

    app.post("/api/imperial/banker/unlock", auth, handle((req, res) => {
        if (!bankers.isBanker(req.player.discord_id)) throw new bank.BankError("Accès réservé aux banquiers Winchester.");
        if (!unlockLimiter(req.player.discord_id)) throw new bank.BankError("Trop d'essais. Réessayez dans 10 minutes.");
        if (!bankers.verifyBankerCode(req.player.discord_id, String(req.body?.code || ""))) {
            throw new bank.BankError("Code incorrect.");
        }
        db.prepare("UPDATE sessions SET banker_unlocked = 1 WHERE token_hash = ?").run(req.session.token_hash);
        req.session.banker_unlocked = 1;
        res.json(bankerOut(req));
    }));

    app.post("/api/imperial/banker/lock", auth, (req, res) => {
        db.prepare("UPDATE sessions SET banker_unlocked = 0 WHERE token_hash = ?").run(req.session.token_hash);
        req.session.banker_unlocked = 0;
        res.json(bankerOut(req));
    });

    // ---------- Lecture ----------

    app.get("/api/imperial/banker/clients/:id", auth, bankerOpen, handle((req, res) => {
        res.json(clientFile(req.params.id));
    }));

    app.get("/api/imperial/banker/audit", auth, bankerOpen, handle((req, res) => {
        const list = bankers.getAudit({ clientId: req.query.client, before: req.query.before, limit: 50 });
        res.json({ audit: list.map(auditOut), more: list.length === 50 });
    }));

    // ---------- Clients ----------

    // Nouveau client, trouvé par son numéro de téléphone
    app.post("/api/imperial/banker/clients", auth, bankerOpen, handle(async (req, res) => {
        const player = bank.getPlayerByPhone(String(req.body?.phone || "").trim());
        if (!player) throw new bank.BankError("Aucun joueur n'a ce numéro de téléphone.");
        bankers.checkNotSelf(req.player.discord_id, player.discord_id);
        const note = String(req.body?.note || "");
        const { code } = imperial.activate({ discordId: player.discord_id, staff: staffOf(req), note });
        const sent = await sendCode(player.discord_id, code, "👑 Bienvenue chez Buck Me Imperial");
        after(req, { title: "👑 Activation Buck Me Imperial", clientIds: [player.discord_id], fields: [clientField(player), noteField(note)] });
        res.json({ ...bankerOut(req), clientId: player.discord_id, sent, code: sent ? undefined : code });
    }));

    app.post("/api/imperial/banker/clients/:id/status", auth, bankerOpen, handle((req, res) => {
        bankers.checkNotSelf(req.player.discord_id, req.params.id);
        const action = String(req.body?.action || "");
        const note = String(req.body?.note || "");
        const { player, client: row } = imperial.changeStatus({ discordId: req.params.id, action, staff: staffOf(req), note });
        after(req, {
            title: `📌 Accès Imperial : ${imperial.STATUS_LABELS[row.status]}`,
            clientIds: [player.discord_id],
            fields: [clientField(player), noteField(note)]
        });
        res.json(clientFile(req.params.id));
    }));

    app.post("/api/imperial/banker/clients/:id/code", auth, bankerOpen, handle(async (req, res) => {
        bankers.checkNotSelf(req.player.discord_id, req.params.id);
        const note = String(req.body?.note || "");
        const { player, code } = imperial.newCode({ discordId: req.params.id, staff: staffOf(req), note });
        const sent = await sendCode(player.discord_id, code, "🔑 Nouveau code Buck Me Imperial");
        after(req, { title: "🔑 Nouveau code Buck Me Imperial", clientIds: [player.discord_id], fields: [clientField(player), noteField(note)] });
        res.json({ ...clientFile(req.params.id), sent, code: sent ? undefined : code });
    }));

    // Dépôt ou retrait sur le compte Imperial (motif obligatoire, audité)
    app.post("/api/imperial/banker/clients/:id/move", auth, bankerOpen, handle((req, res) => {
        bankers.checkNotSelf(req.player.discord_id, req.params.id);
        const row = imperial.getClient(req.params.id);
        if (!row) throw new bank.BankError("Ce joueur n'est pas client Buck Me Imperial.");
        if (row.status === "revoked") throw new bank.BankError("Ce compte est clôturé (accès révoqué).");
        const reason = String(req.body?.reason || "").trim();
        if (reason.length < 3) throw new bank.BankError("Indiquez le motif de l'opération.");
        const credit = Boolean(req.body?.credit);
        const amountCents = Number(req.body?.amountCents);
        bank.staffMove({
            accountNumber: row.account_number, amountCents, credit, reason,
            staffId: req.player.discord_id, staffName: bank.fullName(req.player)
        });
        const player = bank.getPlayer(req.params.id);
        after(req, {
            title: credit ? "💰 Dépôt sur un compte Imperial" : "💸 Retrait sur un compte Imperial",
            clientIds: [req.params.id],
            notice: { title: credit ? "Dépôt sur votre compte" : "Retrait sur votre compte", body: `${credit ? "+" : "−"} ${bank.formatMoney(amountCents)} · ${reason}` },
            fields: [clientField(player), { name: "💵 Montant", value: bank.formatMoney(amountCents), inline: true }, noteField(reason)]
        });
        res.json(clientFile(req.params.id));
    }));

    // ---------- Cartes ----------

    app.post("/api/imperial/banker/clients/:id/cards", auth, bankerOpen, handle((req, res) => {
        const body = req.body || {};
        let holderId;
        if (body.phone) {
            const holder = bank.getPlayerByPhone(String(body.phone).trim());
            if (!holder) throw new bank.BankError("Aucun joueur n'a ce numéro de téléphone.");
            holderId = holder.discord_id;
        }
        bankers.checkNotSelf(req.player.discord_id, req.params.id, holderId);
        const note = String(body.note || "");
        const card = cards.createCard({
            ownerId: req.params.id,
            holderId,
            relation: String(body.relation || "").slice(0, 40),
            payLimit: centsOrNull(body.payLimit) ?? cards.DEFAULT_PAY_LIMIT,
            withdrawLimit: centsOrNull(body.withdrawLimit) ?? cards.DEFAULT_WITHDRAW_LIMIT,
            staff: staffOf(req), note
        });
        after(req, {
            title: "💳 Nouvelle carte IMPERIAL NOIR",
            clientIds: [card.owner_id, card.holder_id],
            notice: { title: "Nouvelle carte IMPERIAL NOIR", body: `${cards.cardName(card)} est prête.` },
            fields: [clientField(bank.getPlayer(card.owner_id)), { name: "💳 Carte", value: cards.cardName(card), inline: true }, noteField(note)]
        });
        res.json(clientFile(req.params.id));
    }));

    app.post("/api/imperial/banker/cards/:id/limits", auth, bankerOpen, handle((req, res) => {
        const current = cards.getCard(req.params.id);
        if (!current) throw new bank.BankError("Carte introuvable.");
        bankers.checkNotSelf(req.player.discord_id, current.owner_id, current.holder_id);
        const note = String(req.body?.note || "");
        const card = cards.setLimits({
            cardId: current.id,
            payLimit: centsOrNull(req.body?.payLimit),
            withdrawLimit: centsOrNull(req.body?.withdrawLimit),
            staff: staffOf(req), note
        });
        after(req, {
            title: "📊 Plafonds IMPERIAL NOIR",
            clientIds: [card.owner_id, card.holder_id],
            fields: [clientField(bank.getPlayer(card.owner_id)), { name: "💳 Carte", value: cards.cardName(card), inline: true }, noteField(note)]
        });
        res.json(clientFile(card.owner_id));
    }));

    app.post("/api/imperial/banker/cards/:id/status", auth, bankerOpen, handle((req, res) => {
        const current = cards.getCard(req.params.id);
        if (!current) throw new bank.BankError("Carte introuvable.");
        bankers.checkNotSelf(req.player.discord_id, current.owner_id, current.holder_id);
        const note = String(req.body?.note || "");
        const card = cards.staffSetStatus({ cardId: current.id, action: String(req.body?.action || ""), staff: staffOf(req), note });
        after(req, {
            title: `💳 Carte IMPERIAL NOIR : ${cards.STATUS_LABELS[card.status]}`,
            clientIds: [card.owner_id, card.holder_id],
            notice: { title: "Votre carte IMPERIAL NOIR", body: `${cards.cardName(card)} : ${cards.STATUS_LABELS[card.status]}` },
            fields: [clientField(bank.getPlayer(card.owner_id)), { name: "💳 Carte", value: cards.cardName(card), inline: true }, noteField(note)]
        });
        res.json(clientFile(card.owner_id));
    }));

    // ---------- Demandes des clients ----------

    app.post("/api/imperial/banker/requests/:id", auth, bankerOpen, handle((req, res) => {
        const pending = cards.pendingRequests().find((r) => r.id === Number(req.params.id));
        if (!pending) throw new bank.BankError("Cette demande n'existe pas ou a déjà été traitée.");
        bankers.checkNotSelf(req.player.discord_id, pending.client_id, pending.payload.holderId);
        const accept = Boolean(req.body?.accept);
        const note = String(req.body?.note || "");
        const { request, result } = cards.handleRequest({
            requestId: pending.id,
            accept,
            staff: staffOf(req),
            note,
            payLimit: centsOrNull(req.body?.payLimit),
            withdrawLimit: centsOrNull(req.body?.withdrawLimit)
        });
        after(req, {
            title: accept ? "✅ Demande Imperial acceptée" : "❌ Demande Imperial refusée",
            clientIds: [request.client_id, result?.holder_id],
            notice: { title: accept ? "Demande acceptée" : "Demande refusée", body: cards.REQUEST_LABELS[request.kind] + (note ? ` · ${note}` : "") },
            fields: [
                clientField(bank.getPlayer(request.client_id)),
                { name: "📥 Demande", value: `#${request.id} ${cards.REQUEST_LABELS[request.kind]}`, inline: true },
                noteField(note)
            ]
        });
        res.json(bankerOut(req));
    }));

    // ---------- Contrats (épargne, crédit, placement) ----------

    const amountOf = (value) => (value === null || value === undefined || value === "" ? 0 : Number(value));

    app.post("/api/imperial/banker/clients/:id/contracts", auth, bankerOpen, handle((req, res) => {
        bankers.checkNotSelf(req.player.discord_id, req.params.id);
        const b = req.body || {};
        const contract = contracts.open({
            clientId: req.params.id,
            kind: String(b.kind || ""),
            title: b.title,
            conditions: b.conditions,
            endDate: b.endDate,
            amountCents: amountOf(b.amountCents),
            totalDueCents: amountOf(b.totalDueCents),
            staff: staffOf(req),
            note: String(b.note || "")
        });
        after(req, {
            title: "📜 Contrat Imperial ouvert",
            clientIds: [req.params.id],
            fields: [clientField(bank.getPlayer(req.params.id)), { name: "📜 Contrat", value: contracts.contractName(contract), inline: false }],
            notice: { title: "Nouveau contrat", body: `${contracts.contractName(contract)} est ouvert.` }
        });
        res.json(clientFile(req.params.id));
    }));

    app.post("/api/imperial/banker/contracts/:id/op", auth, bankerOpen, handle((req, res) => {
        const current = contracts.getContract(req.params.id);
        if (!current) throw new bank.BankError("Contrat introuvable.");
        bankers.checkNotSelf(req.player.discord_id, current.client_id);
        const type = String(req.body?.type || "");
        const note = String(req.body?.note || "").trim();
        const contract = contracts.operate({
            contractId: current.id, type, amountCents: req.body?.amountCents,
            by: { ...staffOf(req), banker: true }, note
        });
        const amount = bank.formatMoney(Number(req.body?.amountCents));
        after(req, {
            title: `📜 ${contracts.OP_LABELS[type]} · ${contracts.contractName(contract)}`,
            clientIds: [current.client_id],
            fields: [clientField(bank.getPlayer(current.client_id)), { name: "💵 Montant", value: amount, inline: true }, noteField(note)],
            notice: { title: contracts.contractName(contract), body: `${contracts.OP_LABELS[type]} : ${amount}` }
        });
        res.json(clientFile(current.client_id));
    }));

    app.post("/api/imperial/banker/contracts/:id/close", auth, bankerOpen, handle((req, res) => {
        const current = contracts.getContract(req.params.id);
        if (!current) throw new bank.BankError("Contrat introuvable.");
        bankers.checkNotSelf(req.player.discord_id, current.client_id);
        const note = String(req.body?.note || "").trim();
        const contract = contracts.closeContract({ contractId: current.id, staff: staffOf(req), note });
        after(req, {
            title: "📜 Contrat Imperial clôturé",
            clientIds: [current.client_id],
            fields: [clientField(bank.getPlayer(current.client_id)), { name: "📜 Contrat", value: contracts.contractName(contract), inline: false }, noteField(note)],
            notice: { title: "Contrat clôturé", body: contracts.contractName(contract) }
        });
        res.json(clientFile(current.client_id));
    }));

    // ---------- Messagerie ----------

    app.get("/api/imperial/banker/messages", auth, bankerOpen, (req, res) => {
        res.json({
            conversations: messages.conversations().map((c) => ({
                clientId: c.client_id,
                name: `${c.first_name} ${c.last_name}`,
                status: c.status,
                last: c.body.slice(0, 120),
                lastAt: c.at,
                lastFromBank: Boolean(c.from_bank),
                unread: c.unread
            })),
            companies: companyConversations()
        });
    });

    function threadOut(clientId) {
        const player = bank.getPlayer(clientId);
        return {
            clientId,
            name: player ? bank.fullName(player) : "?",
            status: imperial.getStatus(clientId),
            messages: messages.thread(clientId).map(messageOut)
        };
    }

    // Ouvrir la conversation = messages du client marqués comme lus
    app.get("/api/imperial/banker/messages/:id", auth, bankerOpen, handle((req, res) => {
        if (!imperial.getClient(req.params.id)) throw new bank.BankError("Ce joueur n'est pas client Buck Me Imperial.");
        messages.markRead(req.params.id, "bank");
        res.json(threadOut(req.params.id));
    }));

    app.post("/api/imperial/banker/messages/:id", auth, bankerOpen, handle((req, res) => {
        bankers.checkNotSelf(req.player.discord_id, req.params.id);
        messages.send({ clientId: req.params.id, fromBank: true, author: staffOf(req), body: req.body?.body });
        messages.markRead(req.params.id, "bank");
        live.emit(req.params.id, "imperial", {});
        live.emit(req.params.id, "imperialNotice", { title: "Banque Winchester", body: `Nouveau message de ${bank.fullName(req.player)}` });
        live.emit(bankers.activeBankerIds(), "imperialBanker", {});
        res.json(threadOut(req.params.id));
    }));

    registerImperialCompanyBankerRoutes(app, { auth, handle, bankerOpen, bankerOut, auditOut, after, staffOf, sendCode, txOut });
}

module.exports = { registerImperialBankerRoutes };
