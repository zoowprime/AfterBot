// =========================================
// BUCK ME IMPERIAL — ESPACE ENTREPRISES (routes du téléphone)
// -----------------------------------------
// Côté entreprise (/api/imperial/company/...) : l'administrateur principal et
// les collaborateurs, après le code de l'entreprise. Chaque route revérifie
// l'accès ET la permission demandée : le téléphone ne décide de rien.
// Côté banquier (/api/imperial/banker/companies...) : ouverture, fiche,
// accès, administrateur, collaborateurs, dépôts, cartes SOVEREIGN, demandes,
// contrats et messagerie. Tout finit dans le journal d'audit, et un banquier
// n'intervient jamais sur une entreprise dont il fait partie.
// =========================================

const { db } = require("../database/db");
const bank = require("../economy/bank");
const companies = require("../economy/imperialCompanies");
const sovereign = require("../economy/imperialSovereign");
const bankers = require("../economy/imperialBankers");
const { contractOut, messageOut } = require("./imperialOut");
const live = require("./live");

const { contracts, messages } = companies;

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

const centsOrNull = (value) => (value === null || value === undefined || value === "" ? undefined : Number(value));
const amountOf = (value) => (value === null || value === undefined || value === "" ? 0 : Number(value));

function cardOut(c) {
    const u = sovereign.usage(c);
    return {
        id: c.id,
        holderId: c.holder_id,
        holder: sovereign.holderName(c),
        role: c.role,
        last4: sovereign.last4(c),
        expires: c.expires,
        status: c.status,
        statusLabel: sovereign.STATUS_LABELS[c.status],
        payLimit: c.pay_limit,
        withdrawLimit: c.withdraw_limit,
        paid30: u.paid,
        withdrawn30: u.withdrawn,
        payLeft: u.payLeft,
        withdrawLeft: u.withdrawLeft,
        createdAt: c.created_at
    };
}

const requestOut = (r) => ({
    id: r.id,
    companyId: r.company_id,
    company: companies.getCompany(r.company_id)?.name || "?",
    kind: r.kind,
    label: sovereign.REQUEST_LABELS[r.kind] || r.kind,
    status: r.status,
    createdAt: r.created_at,
    createdBy: r.created_by,
    handledBy: r.handled_by || undefined,
    response: r.response || undefined,
    payload: r.payload
});

const memberOut = (m) => ({
    id: m.discord_id,
    name: `${m.first_name} ${m.last_name}`,
    phone: m.phone_number,
    role: m.role,
    perms: m.permList,
    addedAt: m.added_at
});

function infoOut(c) {
    const admin = bank.getPlayer(c.admin_id);
    return {
        id: c.id,
        name: c.name,
        registration: c.registration,
        legalRep: c.legal_rep,
        sector: c.sector,
        status: c.status,
        statusLabel: companies.STATUS_LABELS[c.status],
        accountNumber: c.account_number,
        adminId: c.admin_id,
        admin: admin ? bank.fullName(admin) : "",
        advisor: c.advisor,
        activatedAt: c.activated_at,
        activatedBy: c.activated_by_name
    };
}

function spendingOut(companyId, txOut) {
    const s = sovereign.spending(companyId);
    return {
        total: s.total,
        cards: s.cards.map((x) => ({ id: x.card.id, spent: x.spent })),
        holders: s.holders,
        recent: s.recent.map(txOut),
        unusual: s.unusual.map(txOut)
    };
}

// Entreprises du joueur, pour l'écran d'accueil de l'app (sans données sensibles)
function companiesListOut(req) {
    return companies.companiesFor(req.player.discord_id).map((l) => ({
        id: l.company.id,
        name: l.company.name,
        status: l.company.status,
        role: l.role,
        admin: l.admin,
        unlocked: l.company.status === "active" && Number(req.session.company_unlocked) === l.company.id
    }));
}

// ---------- Côté entreprise ----------

function registerImperialCompanyRoutes(app, { auth, handle, txOut, notifyAccount }) {
    const unlockLimiter = makeLimiter(5, 10 * 60_000);
    const byOf = (req) => ({ id: req.player.discord_id, name: bank.fullName(req.player), banker: false });

    // L'entreprise ouverte sur ce téléphone (code tapé) + l'accès du joueur
    function open(req, perm) {
        const id = Number(req.params.id);
        if (Number(req.session.company_unlocked) !== id) throw new bank.BankError("Tapez d'abord le code de l'entreprise.");
        return companies.requireAccess(id, req.player.discord_id, perm);
    }

    // Ce que le joueur voit dépend de ses permissions (revérifié à chaque appel)
    function companyOut(req) {
        const link = open(req);
        const c = link.company;
        const has = (perm) => companies.can(link, perm);
        const me = req.player.discord_id;
        const allCards = sovereign.cardsOf(c.id);
        return {
            company: infoOut(c),
            me: { id: me, name: bank.fullName(req.player), admin: link.admin, role: link.role, perms: link.perms },
            perms: companies.PERMS,
            balance: has("balance") ? c.balance : undefined,
            // Les relevés sont faits à partir de l'historique : l'un ou l'autre suffit
            transactions: has("history") || has("statements") ? companies.transactionsOf(c.id).map(txOut) : undefined,
            statements: has("statements"),
            cards: (has("cards") ? allCards : allCards.filter((k) => k.holder_id === me)).map(cardOut),
            spending: has("cards") ? spendingOut(c.id, txOut) : undefined,
            requests: has("cards") ? sovereign.requestsOf(c.id).map(requestOut) : undefined,
            members: link.admin || has("cards") ? companies.membersOf(c.id).map(memberOut) : undefined,
            contracts: has("contracts") || has("payments") ? contracts.contractsOf(c.id).map((k) => contractOut(k, 30, contracts)) : undefined,
            messages: messages.thread(c.id).map(messageOut),
            unreadMessages: messages.unreadForClient(c.id)
        };
    }

    // Tout le monde dans l'entreprise se met à jour ; notice = notification
    function refresh(companyId, notice, exceptId) {
        const ids = companies.peopleOf(companyId).filter((id) => id !== exceptId);
        live.emit(ids, "imperial", {});
        if (notice) live.emit(ids, "imperialNotice", notice);
    }

    function notifyBankers(title, body) {
        const ids = bankers.activeBankerIds();
        live.emit(ids, "imperialBanker", {});
        live.emit(ids, "imperialNotice", { title, body, banker: true });
    }

    app.post("/api/imperial/company/:id/unlock", auth, handle((req, res) => {
        const link = companies.accessOf(req.params.id, req.player.discord_id);
        if (!link) throw new bank.BankError("Vous n'avez pas accès à cette entreprise.");
        if (link.company.status !== "active") throw new bank.BankError("L'accès Buck Me Imperial de cette entreprise n'est pas actif.");
        if (!unlockLimiter(req.player.discord_id)) throw new bank.BankError("Trop d'essais. Réessayez dans 10 minutes.");
        if (!companies.verifyCode(link.company.id, String(req.body?.code || ""))) throw new bank.BankError("Code incorrect.");
        db.prepare("UPDATE sessions SET company_unlocked = ? WHERE token_hash = ?").run(link.company.id, req.session.token_hash);
        req.session.company_unlocked = link.company.id;
        res.json(companyOut(req));
    }));

    app.post("/api/imperial/company/lock", auth, (req, res) => {
        db.prepare("UPDATE sessions SET company_unlocked = 0 WHERE token_hash = ?").run(req.session.token_hash);
        req.session.company_unlocked = 0;
        res.json({ companies: companiesListOut(req) });
    });

    app.get("/api/imperial/company/:id", auth, handle((req, res) => res.json(companyOut(req))));

    // Virement gratuit (fournisseur, partenaire, ou vers son compte personnel : opération distincte)
    app.post("/api/imperial/company/:id/transfer", auth, handle((req, res) => {
        open(req, "transfers");
        const { toAccount, amountCents, note } = req.body || {};
        companies.transfer({ companyId: req.params.id, discordId: req.player.discord_id, toAccount, amountCents, note });
        notifyAccount(toAccount);
        refresh(req.params.id, null, req.player.discord_id);
        res.json(companyOut(req));
    }));

    // Collaborateurs : réservé à l'administrateur principal
    app.post("/api/imperial/company/:id/members", auth, handle((req, res) => {
        open(req, "admin");
        const { player } = companies.addMember({
            companyId: req.params.id, phone: req.body?.phone, role: req.body?.role, perms: req.body?.perms, by: byOf(req)
        });
        refresh(req.params.id);
        live.emit(player.discord_id, "imperialNotice", {
            title: "Buck Me Imperial", body: `Vous avez accès à l'entreprise ${companies.getCompany(req.params.id).name}.`
        });
        res.json(companyOut(req));
    }));

    app.post("/api/imperial/company/:id/members/:member", auth, handle((req, res) => {
        open(req, "admin");
        companies.updateMember({
            companyId: req.params.id, memberId: req.params.member, role: req.body?.role, perms: req.body?.perms, by: byOf(req)
        });
        refresh(req.params.id);
        res.json(companyOut(req));
    }));

    app.post("/api/imperial/company/:id/members/:member/remove", auth, handle((req, res) => {
        open(req, "admin");
        companies.removeMember({ companyId: req.params.id, memberId: req.params.member, by: byOf(req) });
        refresh(req.params.id);
        live.emit(req.params.member, "imperial", {});
        res.json(companyOut(req));
    }));

    // Cartes SOVEREIGN : permission « cartes »
    app.post("/api/imperial/company/:id/cards/:card/status", auth, handle((req, res) => {
        open(req, "cards");
        const card = sovereign.setStatus({
            cardId: req.params.card, companyId: req.params.id, action: String(req.body?.action || ""), by: byOf(req)
        });
        refresh(req.params.id);
        live.emit(card.holder_id, "imperialNotice", { title: "Votre carte SOVEREIGN", body: `${sovereign.cardName(card)} : ${sovereign.STATUS_LABELS[card.status]}` });
        res.json(companyOut(req));
    }));

    app.post("/api/imperial/company/:id/cards/:card/limits", auth, handle((req, res) => {
        open(req, "cards");
        sovereign.setLimits({
            cardId: req.params.card, companyId: req.params.id,
            payLimit: centsOrNull(req.body?.payLimit), withdrawLimit: centsOrNull(req.body?.withdrawLimit), by: byOf(req)
        });
        refresh(req.params.id);
        res.json(companyOut(req));
    }));

    app.post("/api/imperial/company/:id/requests", auth, handle((req, res) => {
        open(req, "cards");
        const request = sovereign.createRequest({ companyId: req.params.id, by: byOf(req), data: req.body || {} });
        notifyBankers("Demande entreprise Imperial", `${companies.getCompany(req.params.id).name} : ${sovereign.REQUEST_LABELS[request.kind]}`);
        refresh(req.params.id, null, req.player.discord_id);
        res.json(companyOut(req));
    }));

    // Paiements de l'entreprise : remboursement de crédit, versement sur une épargne ou un placement
    app.post("/api/imperial/company/:id/contracts/:contract/op", auth, handle((req, res) => {
        open(req, "payments");
        const contract = contracts.getContract(req.params.contract);
        if (!contract || contract.client_id !== Number(req.params.id)) throw new bank.BankError("Contrat introuvable.");
        contracts.operate({
            contractId: contract.id,
            type: String(req.body?.type || ""),
            amountCents: req.body?.amountCents,
            by: { id: req.player.discord_id, name: bank.fullName(req.player), banker: false }
        });
        live.emit(bankers.activeBankerIds(), "imperialBanker", {});
        refresh(req.params.id, null, req.player.discord_id);
        res.json(companyOut(req));
    }));

    // Messagerie avec le conseiller : tout membre de l'entreprise
    app.post("/api/imperial/company/:id/messages", auth, handle((req, res) => {
        const link = open(req);
        messages.send({
            clientId: link.company.id, fromBank: false,
            author: { id: req.player.discord_id, name: bank.fullName(req.player) }, body: req.body?.body
        });
        notifyBankers("Message entreprise Imperial", `${link.company.name} (${bank.fullName(req.player)}) vous a écrit.`);
        refresh(link.company.id, null, req.player.discord_id);
        res.json(companyOut(req));
    }));

    app.post("/api/imperial/company/:id/messages/read", auth, handle((req, res) => {
        const link = open(req);
        messages.markRead(link.company.id, "client");
        res.json(companyOut(req));
    }));
}

// ---------- Côté banquier ----------

// Ce que l'espace banquier reçoit en plus pour les entreprises
function bankerCompaniesOut() {
    const list = companies.listCompanies();
    return {
        companies: list.map((c) => ({
            id: c.id,
            name: c.name,
            sector: c.sector,
            status: c.status,
            statusLabel: companies.STATUS_LABELS[c.status],
            accountNumber: c.account_number,
            balance: c.balance,
            admin: `${c.first_name} ${c.last_name}`,
            members: c.member_count,
            cards: c.card_count,
            pending: c.pending_count
        })),
        companyRequests: sovereign.pendingRequests().map(requestOut),
        companyStats: {
            count: list.length,
            active: list.filter((c) => c.status === "active").length,
            deposits: list.reduce((sum, c) => sum + c.balance, 0),
            contracts: contracts.totals(),
            unreadMessages: messages.unreadForBank()
        }
    };
}

function companyConversations() {
    return messages.conversations().map((c) => ({
        companyId: c.client_id,
        name: c.name,
        status: c.status,
        last: c.body.slice(0, 120),
        lastAt: c.at,
        lastFromBank: Boolean(c.from_bank),
        unread: c.unread
    }));
}

function registerImperialCompanyBankerRoutes(app, { auth, handle, bankerOpen, bankerOut, auditOut, after, staffOf, sendCode, txOut }) {
    // Jamais sur une entreprise dont le banquier fait partie
    const notMine = (req, companyId) => bankers.checkNotSelf(req.player.discord_id, ...companies.peopleOf(companyId));

    function companyFile(companyId) {
        const c = companies.requireCompany(companyId);
        return {
            company: { ...infoOut(c), balance: c.balance },
            members: companies.membersOf(c.id).map(memberOut),
            transactions: companies.transactionsOf(c.id, 60).map(txOut),
            cards: sovereign.cardsOf(c.id).map(cardOut),
            spending: spendingOut(c.id, txOut),
            requests: sovereign.requestsOf(c.id).map(requestOut),
            contracts: contracts.contractsOf(c.id).map((k) => contractOut(k, 30, contracts)),
            audit: bankers.getAudit({ clientId: companies.auditKey(c.id), limit: 40 }).map(auditOut),
            unreadMessages: messages.thread(c.id).filter((m) => !m.from_bank && !m.read_bank).length,
            perms: companies.PERMS
        };
    }

    const companyField = (c) => ({ name: "🏢 Entreprise", value: c.name, inline: true });
    const noteField = (note) => (note ? { name: "📝 Motif", value: String(note).slice(0, 200), inline: false } : null);
    // Après une action sur une entreprise : ses membres et les banquiers se mettent à jour
    const done = (req, company, title, { notice, fields = [] } = {}) => after(req, {
        title, clientIds: companies.peopleOf(company.id), notice, fields: [companyField(company), ...fields]
    });

    app.get("/api/imperial/banker/companies/:id", auth, bankerOpen, handle((req, res) => res.json(companyFile(req.params.id))));

    // Ouverture : l'administrateur principal est trouvé par son numéro de téléphone
    app.post("/api/imperial/banker/companies", auth, bankerOpen, handle(async (req, res) => {
        const b = req.body || {};
        const admin = bank.getPlayerByPhone(String(b.adminPhone || "").trim());
        if (!admin) throw new bank.BankError("Aucun joueur n'a ce numéro de téléphone (administrateur).");
        bankers.checkNotSelf(req.player.discord_id, admin.discord_id);
        const note = String(b.note || "");
        const { company, code } = companies.createCompany({
            name: b.name, registration: b.registration, legalRep: b.legalRep, sector: b.sector,
            adminId: admin.discord_id, advisor: b.advisor, staff: staffOf(req), note
        });
        const sent = await sendCode(admin.discord_id, code, `🏢 ${company.name} · accès Buck Me Imperial`);
        done(req, company, "🏢 Entreprise ouverte chez Buck Me Imperial", {
            notice: { title: "Buck Me Imperial", body: `L'espace entreprise ${company.name} est ouvert.` },
            fields: [{ name: "👤 Administrateur", value: bank.fullName(admin), inline: true }, noteField(note)]
        });
        res.json({ ...bankerOut(req), companyId: company.id, sent, code: sent ? undefined : code });
    }));

    app.post("/api/imperial/banker/companies/:id/info", auth, bankerOpen, handle((req, res) => {
        notMine(req, req.params.id);
        const b = req.body || {};
        const company = companies.updateInfo({
            companyId: req.params.id, name: b.name, registration: b.registration, legalRep: b.legalRep,
            sector: b.sector, advisor: b.advisor, staff: staffOf(req), note: String(b.note || "")
        });
        done(req, company, "🏢 Fiche entreprise modifiée");
        res.json(companyFile(company.id));
    }));

    app.post("/api/imperial/banker/companies/:id/status", auth, bankerOpen, handle((req, res) => {
        notMine(req, req.params.id);
        const note = String(req.body?.note || "");
        const company = companies.changeStatus({ companyId: req.params.id, action: String(req.body?.action || ""), staff: staffOf(req), note });
        done(req, company, `📌 Entreprise Imperial : ${companies.STATUS_LABELS[company.status]}`, {
            notice: { title: company.name, body: `Accès Buck Me Imperial : ${companies.STATUS_LABELS[company.status]}` },
            fields: [noteField(note)]
        });
        res.json(companyFile(company.id));
    }));

    app.post("/api/imperial/banker/companies/:id/code", auth, bankerOpen, handle(async (req, res) => {
        notMine(req, req.params.id);
        const note = String(req.body?.note || "");
        const { company, code } = companies.newCode({ companyId: req.params.id, staff: staffOf(req), note });
        const sent = await sendCode(company.admin_id, code, `🔑 ${company.name} · nouveau code`);
        done(req, company, "🔑 Nouveau code entreprise", { fields: [noteField(note)] });
        res.json({ ...companyFile(company.id), sent, code: sent ? undefined : code });
    }));

    app.post("/api/imperial/banker/companies/:id/admin", auth, bankerOpen, handle((req, res) => {
        notMine(req, req.params.id);
        const admin = bank.getPlayerByPhone(String(req.body?.phone || "").trim());
        if (!admin) throw new bank.BankError("Aucun joueur n'a ce numéro de téléphone.");
        bankers.checkNotSelf(req.player.discord_id, admin.discord_id);
        const before = companies.requireCompany(req.params.id);
        const note = String(req.body?.note || "");
        const company = companies.setAdmin({ companyId: req.params.id, adminId: admin.discord_id, staff: staffOf(req), note });
        live.emit(before.admin_id, "imperial", {});
        done(req, company, "👤 Nouvel administrateur principal", {
            notice: { title: company.name, body: `${bank.fullName(admin)} est l'administrateur principal.` },
            fields: [{ name: "👤 Administrateur", value: bank.fullName(admin), inline: true }, noteField(note)]
        });
        res.json(companyFile(company.id));
    }));

    // Dépôt ou retrait sur le compte professionnel (motif obligatoire, audité)
    app.post("/api/imperial/banker/companies/:id/move", auth, bankerOpen, handle((req, res) => {
        notMine(req, req.params.id);
        const company = companies.requireCompany(req.params.id);
        if (company.status === "revoked") throw new bank.BankError("Ce compte est clôturé (accès révoqué).");
        const reason = String(req.body?.reason || "").trim();
        if (reason.length < 3) throw new bank.BankError("Indiquez le motif de l'opération.");
        const credit = Boolean(req.body?.credit);
        const amountCents = Number(req.body?.amountCents);
        bank.staffMove({
            accountNumber: company.account_number, amountCents, credit, reason, fromVault: true,
            staffId: req.player.discord_id, staffName: bank.fullName(req.player)
        });
        done(req, company, credit ? "💰 Dépôt sur un compte entreprise Imperial" : "💸 Retrait sur un compte entreprise Imperial", {
            notice: { title: company.name, body: `${credit ? "+" : "−"} ${bank.formatMoney(amountCents)} · ${reason}` },
            fields: [{ name: "💵 Montant", value: bank.formatMoney(amountCents), inline: true }, noteField(reason)]
        });
        res.json(companyFile(company.id));
    }));

    // ---------- Collaborateurs ----------

    app.post("/api/imperial/banker/companies/:id/members", auth, bankerOpen, handle((req, res) => {
        notMine(req, req.params.id);
        const target = bank.getPlayerByPhone(String(req.body?.phone || "").trim());
        if (target) bankers.checkNotSelf(req.player.discord_id, target.discord_id);
        const note = String(req.body?.note || "");
        const { company, player } = companies.addMember({
            companyId: req.params.id, phone: req.body?.phone, role: req.body?.role, perms: req.body?.perms,
            by: { ...staffOf(req), banker: true }, note
        });
        done(req, company, "👥 Collaborateur ajouté", { fields: [{ name: "👤 Collaborateur", value: bank.fullName(player), inline: true }, noteField(note)] });
        res.json(companyFile(company.id));
    }));

    app.post("/api/imperial/banker/companies/:id/members/:member", auth, bankerOpen, handle((req, res) => {
        notMine(req, req.params.id);
        const note = String(req.body?.note || "");
        const { company, player } = companies.updateMember({
            companyId: req.params.id, memberId: req.params.member, role: req.body?.role, perms: req.body?.perms,
            by: { ...staffOf(req), banker: true }, note
        });
        done(req, company, "👥 Permissions modifiées", { fields: [{ name: "👤 Collaborateur", value: bank.fullName(player), inline: true }, noteField(note)] });
        res.json(companyFile(company.id));
    }));

    app.post("/api/imperial/banker/companies/:id/members/:member/remove", auth, bankerOpen, handle((req, res) => {
        notMine(req, req.params.id);
        const note = String(req.body?.note || "");
        const { company, player } = companies.removeMember({
            companyId: req.params.id, memberId: req.params.member, by: { ...staffOf(req), banker: true }, note
        });
        live.emit(player.discord_id, "imperial", {});
        done(req, company, "👥 Collaborateur retiré", { fields: [{ name: "👤 Collaborateur", value: bank.fullName(player), inline: true }, noteField(note)] });
        res.json(companyFile(company.id));
    }));

    // ---------- Cartes SOVEREIGN ----------

    app.post("/api/imperial/banker/companies/:id/cards", auth, bankerOpen, handle((req, res) => {
        notMine(req, req.params.id);
        const b = req.body || {};
        const note = String(b.note || "");
        const card = sovereign.createCard({
            companyId: req.params.id, holderId: b.holderId, role: b.role,
            payLimit: centsOrNull(b.payLimit) ?? sovereign.DEFAULT_PAY_LIMIT,
            withdrawLimit: centsOrNull(b.withdrawLimit) ?? sovereign.DEFAULT_WITHDRAW_LIMIT,
            staff: staffOf(req), note
        });
        const company = companies.getCompany(card.company_id);
        live.emit(card.holder_id, "imperialNotice", { title: "Nouvelle carte IMPERIAL SOVEREIGN", body: `${sovereign.cardName(card)} · ${company.name}` });
        done(req, company, "💳 Nouvelle carte IMPERIAL SOVEREIGN", {
            fields: [{ name: "💳 Carte", value: `${sovereign.cardName(card)} · ${sovereign.holderName(card)}`, inline: false }, noteField(note)]
        });
        res.json(companyFile(company.id));
    }));

    app.post("/api/imperial/banker/company-cards/:card/limits", auth, bankerOpen, handle((req, res) => {
        const current = sovereign.getCard(req.params.card);
        if (!current) throw new bank.BankError("Carte introuvable.");
        notMine(req, current.company_id);
        const note = String(req.body?.note || "");
        const card = sovereign.setLimits({
            cardId: current.id, payLimit: centsOrNull(req.body?.payLimit), withdrawLimit: centsOrNull(req.body?.withdrawLimit),
            by: { ...staffOf(req), banker: true }, note
        });
        done(req, companies.getCompany(card.company_id), "📊 Plafonds IMPERIAL SOVEREIGN", {
            fields: [{ name: "💳 Carte", value: sovereign.cardName(card), inline: true }, noteField(note)]
        });
        res.json(companyFile(card.company_id));
    }));

    app.post("/api/imperial/banker/company-cards/:card/status", auth, bankerOpen, handle((req, res) => {
        const current = sovereign.getCard(req.params.card);
        if (!current) throw new bank.BankError("Carte introuvable.");
        notMine(req, current.company_id);
        const note = String(req.body?.note || "");
        const card = sovereign.setStatus({ cardId: current.id, action: String(req.body?.action || ""), by: { ...staffOf(req), banker: true }, note });
        const label = sovereign.STATUS_LABELS[card.status];
        live.emit(card.holder_id, "imperialNotice", { title: "Votre carte SOVEREIGN", body: `${sovereign.cardName(card)} : ${label}` });
        done(req, companies.getCompany(card.company_id), `💳 Carte IMPERIAL SOVEREIGN : ${label}`, {
            fields: [{ name: "💳 Carte", value: sovereign.cardName(card), inline: true }, noteField(note)]
        });
        res.json(companyFile(card.company_id));
    }));

    app.post("/api/imperial/banker/company-requests/:request", auth, bankerOpen, handle((req, res) => {
        const pending = sovereign.getRequest(req.params.request);
        if (!pending || pending.status !== "pending") throw new bank.BankError("Cette demande n'existe pas ou a déjà été traitée.");
        notMine(req, pending.company_id);
        const accept = Boolean(req.body?.accept);
        const note = String(req.body?.note || "");
        const { request, result } = sovereign.handleRequest({
            requestId: pending.id, accept, staff: staffOf(req), note,
            payLimit: centsOrNull(req.body?.payLimit), withdrawLimit: centsOrNull(req.body?.withdrawLimit)
        });
        if (result) live.emit(result.holder_id, "imperialNotice", { title: "Nouvelle carte IMPERIAL SOVEREIGN", body: sovereign.cardName(result) });
        done(req, companies.getCompany(request.company_id), accept ? "✅ Demande entreprise acceptée" : "❌ Demande entreprise refusée", {
            notice: { title: accept ? "Demande acceptée" : "Demande refusée", body: sovereign.REQUEST_LABELS[request.kind] + (note ? ` · ${note}` : "") },
            fields: [{ name: "📥 Demande", value: `#${request.id} ${sovereign.REQUEST_LABELS[request.kind]}`, inline: true }, noteField(note)]
        });
        res.json(bankerOut(req));
    }));

    // ---------- Contrats de l'entreprise ----------

    app.post("/api/imperial/banker/companies/:id/contracts", auth, bankerOpen, handle((req, res) => {
        notMine(req, req.params.id);
        const b = req.body || {};
        const contract = contracts.open({
            clientId: req.params.id, kind: String(b.kind || ""), title: b.title, conditions: b.conditions, endDate: b.endDate,
            amountCents: amountOf(b.amountCents), totalDueCents: amountOf(b.totalDueCents), staff: staffOf(req), note: String(b.note || "")
        });
        done(req, companies.getCompany(req.params.id), "📜 Contrat entreprise ouvert", {
            notice: { title: "Nouveau contrat", body: `${contracts.contractName(contract)} est ouvert.` },
            fields: [{ name: "📜 Contrat", value: contracts.contractName(contract), inline: false }]
        });
        res.json(companyFile(req.params.id));
    }));

    app.post("/api/imperial/banker/company-contracts/:contract/op", auth, bankerOpen, handle((req, res) => {
        const current = contracts.getContract(req.params.contract);
        if (!current) throw new bank.BankError("Contrat introuvable.");
        notMine(req, current.client_id);
        const type = String(req.body?.type || "");
        const note = String(req.body?.note || "").trim();
        const contract = contracts.operate({
            contractId: current.id, type, amountCents: req.body?.amountCents, by: { ...staffOf(req), banker: true }, note
        });
        const amount = bank.formatMoney(Number(req.body?.amountCents));
        done(req, companies.getCompany(current.client_id), `📜 ${contracts.OP_LABELS[type]} · ${contracts.contractName(contract)}`, {
            notice: { title: contracts.contractName(contract), body: `${contracts.OP_LABELS[type]} : ${amount}` },
            fields: [{ name: "💵 Montant", value: amount, inline: true }, noteField(note)]
        });
        res.json(companyFile(current.client_id));
    }));

    app.post("/api/imperial/banker/company-contracts/:contract/close", auth, bankerOpen, handle((req, res) => {
        const current = contracts.getContract(req.params.contract);
        if (!current) throw new bank.BankError("Contrat introuvable.");
        notMine(req, current.client_id);
        const note = String(req.body?.note || "").trim();
        const contract = contracts.closeContract({ contractId: current.id, staff: staffOf(req), note });
        done(req, companies.getCompany(current.client_id), "📜 Contrat entreprise clôturé", {
            notice: { title: "Contrat clôturé", body: contracts.contractName(contract) },
            fields: [{ name: "📜 Contrat", value: contracts.contractName(contract), inline: false }, noteField(note)]
        });
        res.json(companyFile(current.client_id));
    }));

    // ---------- Messagerie de l'entreprise ----------

    function threadOut(companyId) {
        const c = companies.requireCompany(companyId);
        return { companyId: c.id, name: c.name, status: c.status, messages: messages.thread(c.id).map(messageOut) };
    }

    app.get("/api/imperial/banker/company-messages/:id", auth, bankerOpen, handle((req, res) => {
        companies.requireCompany(req.params.id);
        messages.markRead(req.params.id, "bank");
        res.json(threadOut(req.params.id));
    }));

    app.post("/api/imperial/banker/company-messages/:id", auth, bankerOpen, handle((req, res) => {
        notMine(req, req.params.id);
        messages.send({ clientId: req.params.id, fromBank: true, author: staffOf(req), body: req.body?.body });
        messages.markRead(req.params.id, "bank");
        const ids = companies.peopleOf(req.params.id);
        live.emit(ids, "imperial", {});
        live.emit(ids, "imperialNotice", { title: "Banque Winchester", body: `Nouveau message de ${bank.fullName(req.player)}` });
        live.emit(bankers.activeBankerIds(), "imperialBanker", {});
        res.json(threadOut(req.params.id));
    }));
}

module.exports = {
    registerImperialCompanyRoutes,
    registerImperialCompanyBankerRoutes,
    bankerCompaniesOut,
    companyConversations,
    companiesListOut
};
