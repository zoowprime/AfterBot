// =========================================
// BUCK ME IMPERIAL — CARTES IMPERIAL SOVEREIGN (entreprises)
// -----------------------------------------
// - Une carte est rattachée au compte de l'ENTREPRISE, jamais au compte
//   personnel de son propriétaire. Le titulaire (administrateur ou
//   collaborateur) paie avec l'argent de la société, sans en devenir
//   propriétaire, dans la limite de ses plafonds (30 jours glissants).
// - Le banquier crée la carte, fixe les plafonds, la suspend ou la désactive.
// - L'administrateur (ou un collaborateur qui a la permission « cartes ») voit
//   toutes les cartes, change les plafonds, bloque ou révoque une carte et
//   demande une nouvelle carte à la banque.
// - Suivi des dépenses : par carte, par collaborateur, opérations récentes,
//   opérations inhabituelles (au moins un quart du plafond en une fois).
// =========================================

const crypto = require("crypto");
const { db, transaction } = require("../database/db");
const bank = require("./bank");
const companies = require("./imperialCompanies");

const { BankError } = bank;
const DAY = 86_400_000;
const WINDOW = 30 * DAY;
const DEFAULT_PAY_LIMIT = 250_000_00;      // 250 000 $ / 30 jours
const DEFAULT_WITHDRAW_LIMIT = 25_000_00;  // 25 000 $ / 30 jours
const MAX_LIMIT = 100_000_000_00;
const WALLET = "imperial_company";

const STATUS_LABELS = {
    active: "Active",
    blocked: "Bloquée par l'entreprise",
    suspended: "Suspendue par la banque",
    disabled: "Révoquée"
};

const REQUEST_LABELS = {
    new_card: "Nouvelle carte SOVEREIGN"
};

const q = {
    card: db.prepare("SELECT * FROM imperial_company_cards WHERE id = ?"),
    cardsOf: db.prepare("SELECT * FROM imperial_company_cards WHERE company_id = ? ORDER BY status = 'disabled', created_at"),
    cardsOfHolder: db.prepare("SELECT * FROM imperial_company_cards WHERE holder_id = ? ORDER BY created_at"),
    numberTaken: db.prepare("SELECT 1 FROM imperial_company_cards WHERE number = ?"),
    insertCard: db.prepare(`
        INSERT INTO imperial_company_cards
            (company_id, holder_id, role, number, expires, status, pay_limit, withdraw_limit, created_at, created_by)
        VALUES (?, ?, ?, ?, ?, 'active', ?, ?, ?, ?)`),
    setStatus: db.prepare("UPDATE imperial_company_cards SET status = ? WHERE id = ?"),
    setLimits: db.prepare("UPDATE imperial_company_cards SET pay_limit = ?, withdraw_limit = ? WHERE id = ?"),
    spent: db.prepare(`
        SELECT COALESCE(SUM(-amount), 0) AS total FROM transactions
        WHERE card_id = ? AND wallet = '${WALLET}' AND type = ? AND at > ?`),
    cardTx: db.prepare(`
        SELECT * FROM transactions WHERE card_id = ? AND wallet = '${WALLET}'
        ORDER BY at DESC, id DESC LIMIT ?`),
    companyCardTx: db.prepare(`
        SELECT * FROM transactions WHERE account_number = ? AND wallet = '${WALLET}' AND card_id IS NOT NULL
        AND at > ? ORDER BY at DESC, id DESC`),
    insertRequest: db.prepare("INSERT INTO imperial_company_requests (company_id, kind, payload, created_at, created_by) VALUES (?, ?, ?, ?, ?)"),
    request: db.prepare("SELECT * FROM imperial_company_requests WHERE id = ?"),
    requestsOf: db.prepare("SELECT * FROM imperial_company_requests WHERE company_id = ? ORDER BY created_at DESC LIMIT 30"),
    pending: db.prepare("SELECT * FROM imperial_company_requests WHERE status = 'pending' ORDER BY created_at LIMIT 25"),
    pendingSame: db.prepare("SELECT 1 FROM imperial_company_requests WHERE company_id = ? AND kind = ? AND payload = ? AND status = 'pending'"),
    closeRequest: db.prepare("UPDATE imperial_company_requests SET status = ?, handled_by = ?, handled_at = ?, response = ? WHERE id = ?")
};

// ---------- Outils ----------

function newNumber() {
    for (;;) {
        // 16 chiffres, préfixe des cartes professionnelles Winchester
        let n = "7320";
        for (let i = 0; i < 12; i++) n += crypto.randomInt(10);
        if (!q.numberTaken.get(n)) return n;
    }
}

function expiry() {
    const d = new Date();
    d.setFullYear(d.getFullYear() + 4);
    return `${String(d.getMonth() + 1).padStart(2, "0")}/${String(d.getFullYear()).slice(2)}`;
}

function checkLimit(cents, label) {
    if (!Number.isSafeInteger(cents) || cents < 0 || cents > MAX_LIMIT) throw new BankError(`${label} invalide.`);
}

function cleanCents(value, label) {
    if (value === undefined || value === null || value === "") return null;
    const cents = Number(value);
    checkLimit(cents, label);
    return cents;
}

const last4 = (card) => card.number.slice(-4);
const cardName = (card) => `IMPERIAL SOVEREIGN •••• ${last4(card)}`;

function requireCard(cardId) {
    const card = q.card.get(Number(cardId));
    if (!card) throw new BankError("Carte introuvable.");
    return card;
}

function getCard(cardId) {
    return q.card.get(Number(cardId)) || null;
}

const cardsOf = (companyId) => q.cardsOf.all(Number(companyId));
const cardsOfHolder = (holderId) => q.cardsOfHolder.all(String(holderId));
const cardTransactions = (cardId, limit = 50) => q.cardTx.all(Number(cardId), limit);

function holderName(card) {
    const p = bank.getPlayer(card.holder_id);
    return p ? bank.fullName(p) : "—";
}

function usage(card) {
    const since = Date.now() - WINDOW;
    const paid = q.spent.get(card.id, "card_payment", since).total;
    const withdrawn = q.spent.get(card.id, "card_withdrawal", since).total;
    return {
        paid,
        withdrawn,
        payLeft: Math.max(card.pay_limit - paid, 0),
        withdrawLeft: Math.max(card.withdraw_limit - withdrawn, 0)
    };
}

// Le titulaire doit faire partie de l'entreprise (administrateur ou collaborateur)
function checkHolder(company, holderId) {
    if (!bank.getPlayer(holderId)) throw new BankError("Le titulaire de la carte n'a pas encore de téléphone (personnage à créer sur le panel).");
    if (!companies.peopleOf(company.id).includes(String(holderId))) {
        throw new BankError("Le titulaire doit d'abord être ajouté comme collaborateur de l'entreprise.");
    }
}

// ---------- Banquier ----------

function createCard({ companyId, holderId, role = "", payLimit = DEFAULT_PAY_LIMIT, withdrawLimit = DEFAULT_WITHDRAW_LIMIT, staff, note }) {
    checkLimit(payLimit, "Plafond de paiement");
    checkLimit(withdrawLimit, "Plafond de retrait");
    return transaction(() => {
        const company = companies.requireCompany(companyId);
        if (company.status === "revoked") throw new BankError("L'accès de cette entreprise est révoqué.");
        const holder = String(holderId || company.admin_id);
        checkHolder(company, holder);
        const info = q.insertCard.run(
            company.id, holder, String(role || "").trim().slice(0, 40) || (holder === company.admin_id ? "Administrateur" : "Collaborateur"),
            newNumber(), expiry(), payLimit, withdrawLimit, Date.now(), String(staff.name || "")
        );
        const card = getCard(info.lastInsertRowid);
        companies.writeAudit({ staff, action: "sovereign_create", company, newValue: `#${card.id} ${cardName(card)} · ${holderName(card)}`, note });
        return card;
    });
}

// by = { id, name, banker } ; banquier ou entreprise (permission « cartes » vérifiée par l'API)
function setLimits({ cardId, companyId, payLimit, withdrawLimit, by, note }) {
    return transaction(() => {
        const card = requireCard(cardId);
        if (companyId !== undefined && card.company_id !== Number(companyId)) throw new BankError("Carte introuvable.");
        if (card.status === "disabled") throw new BankError("Cette carte est révoquée.");
        const pay = payLimit ?? card.pay_limit;
        const withdraw = withdrawLimit ?? card.withdraw_limit;
        checkLimit(pay, "Plafond de paiement");
        checkLimit(withdraw, "Plafond de retrait");
        q.setLimits.run(pay, withdraw, card.id);
        companies.writeAudit({
            staff: by, action: by.banker ? "sovereign_limits" : "sovereign_company_limits", company: companies.getCompany(card.company_id),
            oldValue: `#${card.id} paiement ${card.pay_limit} / retrait ${card.withdraw_limit}`,
            newValue: `#${card.id} paiement ${pay} / retrait ${withdraw}`, note
        });
        return getCard(card.id);
    });
}

// Banquier : suspend | reactivate | disable
// Entreprise : block | unblock | disable (révocation définitive)
const MOVES = {
    banker: { suspend: "suspended", reactivate: "active", disable: "disabled" },
    company: { block: "blocked", unblock: "active", disable: "disabled" }
};

function setStatus({ cardId, companyId, action, by, note }) {
    return transaction(() => {
        const card = requireCard(cardId);
        if (companyId !== undefined && card.company_id !== Number(companyId)) throw new BankError("Carte introuvable.");
        if (card.status === "disabled") throw new BankError("Cette carte est déjà révoquée.");
        const next = MOVES[by.banker ? "banker" : "company"][action];
        if (!next) throw new BankError("Action inconnue.");
        if (!by.banker && card.status === "suspended") throw new BankError("Cette carte est suspendue par la banque : contactez votre conseiller.");
        if (by.banker && action === "reactivate" && card.status !== "suspended") throw new BankError("Cette carte n'est pas suspendue par la banque.");
        if (card.status === next) throw new BankError(`La carte est déjà « ${STATUS_LABELS[next]} ».`);
        q.setStatus.run(next, card.id);
        companies.writeAudit({
            staff: by, action: `sovereign_${by.banker ? "" : "company_"}${action}`, company: companies.getCompany(card.company_id),
            oldValue: `#${card.id} ${card.status}`, newValue: `#${card.id} ${next}`, note: note || (by.banker ? "" : "Par l'entreprise")
        });
        return getCard(card.id);
    });
}

// ---------- Demandes de l'entreprise ----------

function createRequest({ companyId, by, data = {} }) {
    return transaction(() => {
        const company = companies.requireCompany(companyId);
        if (company.status !== "active") throw new BankError("L'accès Buck Me Imperial de cette entreprise n'est pas actif.");
        const holderId = String(data.holderId || "");
        checkHolder(company, holderId);
        const payload = {
            holderId,
            holderName: bank.fullName(bank.getPlayer(holderId)),
            role: String(data.role || "").trim().slice(0, 40),
            payLimit: cleanCents(data.payLimit, "Plafond de paiement"),
            withdrawLimit: cleanCents(data.withdrawLimit, "Plafond de retrait")
        };
        const text = JSON.stringify(payload);
        if (q.pendingSame.get(company.id, "new_card", text)) throw new BankError("Cette demande est déjà en cours.");
        const info = q.insertRequest.run(company.id, "new_card", text, Date.now(), String(by.name || ""));
        return q.request.get(info.lastInsertRowid);
    });
}

const parse = (r) => ({ ...r, payload: JSON.parse(r.payload) });
const requestsOf = (companyId) => q.requestsOf.all(Number(companyId)).map(parse);
const pendingRequests = () => q.pending.all().map(parse);
const getRequest = (id) => {
    const r = q.request.get(Number(id));
    return r ? parse(r) : null;
};

function handleRequest({ requestId, accept, staff, note = "", payLimit, withdrawLimit }) {
    const request = getRequest(requestId);
    if (!request) throw new BankError("Demande introuvable.");
    if (request.status !== "pending") throw new BankError("Cette demande a déjà été traitée.");
    const p = request.payload;
    let result = null;
    if (accept) {
        result = createCard({
            companyId: request.company_id, holderId: p.holderId, role: p.role,
            payLimit: payLimit ?? p.payLimit ?? DEFAULT_PAY_LIMIT,
            withdrawLimit: withdrawLimit ?? p.withdrawLimit ?? DEFAULT_WITHDRAW_LIMIT,
            staff, note: note || `Demande #${request.id}`
        });
    } else {
        companies.writeAudit({
            staff, action: "company_request_refused", company: companies.getCompany(request.company_id),
            newValue: `#${request.id} ${REQUEST_LABELS[request.kind]}`, note
        });
    }
    q.closeRequest.run(accept ? "done" : "refused", String(staff.name || ""), Date.now(), String(note).slice(0, 200), request.id);
    return { request: getRequest(request.id), result };
}

// ---------- Suivi des dépenses (30 derniers jours) ----------

function spending(companyId) {
    const company = companies.requireCompany(companyId);
    const list = cardsOf(company.id);
    const byId = new Map(list.map((c) => [c.id, c]));
    const tx = q.companyCardTx.all(company.account_number, Date.now() - WINDOW);
    const perCard = new Map();
    const perHolder = new Map();
    let total = 0;
    const unusual = [];
    for (const t of tx) {
        const spent = -t.amount;
        if (spent <= 0) continue;
        total += spent;
        perCard.set(t.card_id, (perCard.get(t.card_id) || 0) + spent);
        const key = t.by_id || "";
        const row = perHolder.get(key) || { holderId: key, name: t.by_name, total: 0, count: 0 };
        row.total += spent;
        row.count += 1;
        perHolder.set(key, row);
        // Inhabituel : une seule opération d'au moins un quart du plafond de la carte
        const card = byId.get(t.card_id);
        const limit = card ? (t.type === "card_withdrawal" ? card.withdraw_limit : card.pay_limit) : 0;
        if (limit && spent * 4 >= limit) unusual.push(t);
    }
    return {
        total,
        cards: list.map((c) => ({ card: c, spent: perCard.get(c.id) || 0, usage: usage(c) })),
        holders: [...perHolder.values()].sort((a, b) => b.total - a.total),
        recent: tx.slice(0, 15),
        unusual: unusual.slice(0, 10)
    };
}

// ---------- Utilisation de la carte (commande /carte) ----------

function usableCard(card, holderId) {
    if (card.holder_id !== String(holderId)) throw new BankError("Cette carte n'est pas à ton nom.");
    if (card.status !== "active") throw new BankError(`Carte ${STATUS_LABELS[card.status]?.toLowerCase() || "inutilisable"}.`);
    const company = companies.getCompany(card.company_id);
    if (!company || company.status !== "active") throw new BankError("Le compte de l'entreprise n'est pas actif.");
    if (!companies.peopleOf(company.id).includes(String(holderId))) throw new BankError("Tu ne fais plus partie de cette entreprise.");
    return company;
}

// Paiement : compte de l'entreprise => compte du bénéficiaire. Hors transaction.
function pay({ cardId, holderId, toAccount, amountCents, note }) {
    bank.checkAmount(amountCents);
    const to = bank.cleanAccount(toAccount);
    if (!/^\d{10}$/.test(to)) throw new BankError("Le numéro de compte doit contenir 10 chiffres.");
    return transaction(() => {
        const card = requireCard(cardId);
        const company = usableCard(card, holderId);
        const { payLeft } = usage(card);
        if (amountCents > payLeft) throw new BankError(`Plafond de paiement atteint : il reste ${bank.formatMoney(payLeft)} sur 30 jours.`);
        if (amountCents > company.balance) throw new BankError("Solde insuffisant sur le compte de l'entreprise.");
        if (to === company.account_number) throw new BankError("C'est le compte de l'entreprise.");
        const target = bank.findAccount(to);
        if (!target) throw new BankError("Ce numéro de compte n'existe pas.");
        if (target.kind === "player" && !target.row.buckme_unlocked) throw new BankError("Ce compte n'est pas encore actif.");
        const closed = bank.closedError(target);
        if (closed) throw new BankError(closed);
        const problem = bank.ceilingError(target, amountCents);
        if (problem) throw new BankError(problem);

        const holder = bank.getPlayer(holderId);
        const source = bank.findAccount(company.account_number);
        const cleaned = bank.cleanNote(note);
        bank.applyMovement(source, -amountCents, {
            type: "card_payment", label: target.name, counterpartName: target.name,
            counterpartAccount: target.row.account_number, note: cleaned,
            byId: holder.discord_id, byName: bank.fullName(holder), cardId: card.id
        });
        bank.applyMovement(target, amountCents, {
            type: "transfer_in", label: source.name, counterpartName: source.name,
            counterpartAccount: source.row.account_number, note: cleaned || "Paiement par carte",
            byId: holder.discord_id, byName: bank.fullName(holder)
        });
        return { card, company: source, target, usage: usage(card) };
    });
}

// Retrait d'espèces : à appeler DANS une transaction (l'inventaire bouge en même temps)
function withdrawInside({ cardId, holderId, amountCents }) {
    bank.checkAmount(amountCents);
    const card = requireCard(cardId);
    const company = usableCard(card, holderId);
    const { withdrawLeft } = usage(card);
    if (amountCents > withdrawLeft) throw new BankError(`Plafond de retrait atteint : il reste ${bank.formatMoney(withdrawLeft)} sur 30 jours.`);
    if (amountCents > company.balance) throw new BankError("Solde insuffisant sur le compte de l'entreprise.");
    const holder = bank.getPlayer(holderId);
    const source = bank.findAccount(company.account_number);
    bank.applyMovement(source, -amountCents, {
        type: "card_withdrawal", label: "Retrait d'espèces",
        byId: holder.discord_id, byName: bank.fullName(holder), cardId: card.id
    });
    return { card, company: source };
}

module.exports = {
    STATUS_LABELS,
    REQUEST_LABELS,
    DEFAULT_PAY_LIMIT,
    DEFAULT_WITHDRAW_LIMIT,
    last4,
    cardName,
    holderName,
    usage,
    getCard,
    cardsOf,
    cardsOfHolder,
    cardTransactions,
    createCard,
    setLimits,
    setStatus,
    createRequest,
    requestsOf,
    pendingRequests,
    getRequest,
    handleRequest,
    spending,
    pay,
    withdrawInside
};
