// =========================================
// BUCK ME IMPERIAL — CARTES IMPERIAL NOIR + DEMANDES AU BANQUIER
// -----------------------------------------
// - Une carte est rattachée au compte Imperial d'un client (owner_id).
//   Carte principale = le client lui-même ; carte secondaire = une
//   personne autorisée (conjoint, assistant…) qui paie avec l'argent du
//   client SANS jamais devenir propriétaire du compte.
// - Plafonds de paiement et de retrait sur 30 jours glissants, propres
//   à chaque carte, fixés par le banquier.
// - Le client bloque/débloque lui-même sa carte, la déclare perdue, et
//   envoie des demandes (nouvelle carte, carte secondaire, plafonds,
//   désactivation) que le banquier accepte ou refuse.
// Toute action du banquier est écrite dans imperial_audit.
// =========================================

const crypto = require("crypto");
const { db, transaction } = require("../database/db");
const bank = require("./bank");

const { BankError } = bank;
const DAY = 86_400_000;
const WINDOW = 30 * DAY;
const DEFAULT_PAY_LIMIT = 100_000_00;      // 100 000 $ / 30 jours
const DEFAULT_WITHDRAW_LIMIT = 20_000_00;  // 20 000 $ / 30 jours
const MAX_LIMIT = 100_000_000_00;

const STATUS_LABELS = {
    active: "Active",
    blocked: "Bloquée par le client",
    suspended: "Suspendue par la banque",
    lost: "Déclarée perdue",
    disabled: "Désactivée"
};
const FINAL = ["lost", "disabled"];

const REQUEST_LABELS = {
    new_card: "Nouvelle carte",
    secondary_card: "Carte secondaire",
    limits: "Modification des plafonds",
    disable_card: "Désactivation d'une carte"
};

const q = {
    card: db.prepare("SELECT * FROM imperial_cards WHERE id = ?"),
    cardsOfOwner: db.prepare("SELECT * FROM imperial_cards WHERE owner_id = ? ORDER BY kind = 'secondary', created_at"),
    cardsOfHolder: db.prepare("SELECT * FROM imperial_cards WHERE holder_id = ? ORDER BY created_at"),
    numberTaken: db.prepare("SELECT 1 FROM imperial_cards WHERE number = ?"),
    insertCard: db.prepare(`
        INSERT INTO imperial_cards
            (owner_id, holder_id, kind, relation, number, expires, status, pay_limit, withdraw_limit, created_at, created_by)
        VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, ?)`),
    setStatus: db.prepare("UPDATE imperial_cards SET status = ? WHERE id = ?"),
    setLimits: db.prepare("UPDATE imperial_cards SET pay_limit = ?, withdraw_limit = ? WHERE id = ?"),
    spent: db.prepare(`
        SELECT COALESCE(SUM(-amount), 0) AS total FROM transactions
        WHERE card_id = ? AND wallet = 'imperial' AND type = ? AND at > ?`),
    cardTx: db.prepare(`
        SELECT * FROM transactions WHERE card_id = ? AND wallet = 'imperial'
        ORDER BY at DESC, id DESC LIMIT ?`),
    audit: db.prepare(`
        INSERT INTO imperial_audit (at, staff_id, staff_name, action, discord_id, client_name, old_value, new_value, note)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`),
    insertRequest: db.prepare("INSERT INTO imperial_requests (client_id, kind, payload, created_at) VALUES (?, ?, ?, ?)"),
    request: db.prepare("SELECT * FROM imperial_requests WHERE id = ?"),
    requestsOf: db.prepare("SELECT * FROM imperial_requests WHERE client_id = ? ORDER BY created_at DESC LIMIT 30"),
    pending: db.prepare("SELECT * FROM imperial_requests WHERE status = 'pending' ORDER BY created_at LIMIT 25"),
    pendingSame: db.prepare("SELECT 1 FROM imperial_requests WHERE client_id = ? AND kind = ? AND payload = ? AND status = 'pending'"),
    closeRequest: db.prepare("UPDATE imperial_requests SET status = ?, handled_by = ?, handled_at = ?, response = ? WHERE id = ?"),
    client: db.prepare("SELECT * FROM imperial_clients WHERE discord_id = ?")
};

// ---------- Outils ----------

function newNumber() {
    for (;;) {
        // 16 chiffres, préfixe propre à la Banque Winchester
        let n = "7319";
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
    if (!Number.isSafeInteger(cents) || cents < 0 || cents > MAX_LIMIT) {
        throw new BankError(`${label} invalide.`);
    }
}

const last4 = (card) => card.number.slice(-4);
const cardName = (card) => `IMPERIAL NOIR •••• ${last4(card)}`;

function requireClient(discordId) {
    const client = q.client.get(String(discordId));
    if (!client) throw new BankError("Ce joueur n'est pas client Buck Me Imperial.");
    return client;
}

function requireCard(cardId) {
    const card = q.card.get(Number(cardId));
    if (!card) throw new BankError("Carte introuvable.");
    return card;
}

function writeAudit({ staff, action, ownerId, oldValue = "", newValue = "", note = "" }) {
    const player = bank.getPlayer(ownerId);
    q.audit.run(
        Date.now(), String(staff.id), String(staff.name || "").slice(0, 80), action, String(ownerId),
        player ? bank.fullName(player) : "", String(oldValue), String(newValue), String(note || "").slice(0, 200)
    );
}

// Dépenses de la carte sur 30 jours glissants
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

function getCard(cardId) {
    return q.card.get(Number(cardId)) || null;
}

function cardsOfOwner(ownerId) {
    return q.cardsOfOwner.all(String(ownerId));
}

function cardsOfHolder(holderId) {
    return q.cardsOfHolder.all(String(holderId));
}

function cardTransactions(cardId, limit = 50) {
    return q.cardTx.all(Number(cardId), limit);
}

// ---------- Banquier ----------

// holderId absent ou égal au client => carte principale
function createCard({ ownerId, holderId, relation = "", payLimit = DEFAULT_PAY_LIMIT, withdrawLimit = DEFAULT_WITHDRAW_LIMIT, staff, note }) {
    checkLimit(payLimit, "Plafond de paiement");
    checkLimit(withdrawLimit, "Plafond de retrait");
    return transaction(() => {
        const client = requireClient(ownerId);
        if (client.status === "revoked") throw new BankError("L'accès de ce client est révoqué.");
        const holder = String(holderId || ownerId);
        if (!bank.getPlayer(holder)) throw new BankError("Le titulaire de la carte n'a pas encore de téléphone (personnage à créer sur le panel).");
        const kind = holder === String(ownerId) ? "primary" : "secondary";
        if (kind === "primary") {
            const current = cardsOfOwner(ownerId).find((c) => c.kind === "primary" && !FINAL.includes(c.status));
            if (current) {
                throw new BankError(`Ce client a déjà une carte principale (#${current.id}). Désactive-la d'abord pour en créer une nouvelle.`);
            }
        }
        const info = q.insertCard.run(
            String(ownerId), holder, kind, kind === "secondary" ? String(relation || "Personne autorisée").slice(0, 40) : "",
            newNumber(), expiry(), payLimit, withdrawLimit, Date.now(), String(staff.name || "")
        );
        const card = getCard(info.lastInsertRowid);
        writeAudit({
            staff, action: kind === "primary" ? "card_create" : "card_secondary", ownerId,
            newValue: `#${card.id} ${cardName(card)}`, note
        });
        return card;
    });
}

function setLimits({ cardId, payLimit, withdrawLimit, staff, note }) {
    return transaction(() => {
        const card = requireCard(cardId);
        if (FINAL.includes(card.status)) throw new BankError("Cette carte n'est plus utilisable.");
        const pay = payLimit ?? card.pay_limit;
        const withdraw = withdrawLimit ?? card.withdraw_limit;
        checkLimit(pay, "Plafond de paiement");
        checkLimit(withdraw, "Plafond de retrait");
        q.setLimits.run(pay, withdraw, card.id);
        writeAudit({
            staff, action: "card_limits", ownerId: card.owner_id,
            oldValue: `#${card.id} paiement ${card.pay_limit} / retrait ${card.withdraw_limit}`,
            newValue: `#${card.id} paiement ${pay} / retrait ${withdraw}`, note
        });
        return getCard(card.id);
    });
}

// Banquier : suspend | reactivate | disable
function staffSetStatus({ cardId, action, staff, note }) {
    return transaction(() => {
        const card = requireCard(cardId);
        if (FINAL.includes(card.status)) throw new BankError(`Cette carte est déjà « ${STATUS_LABELS[card.status]} ».`);
        const next = { suspend: "suspended", reactivate: "active", disable: "disabled" }[action];
        if (!next) throw new BankError("Action inconnue.");
        if (card.status === next) throw new BankError(`La carte est déjà « ${STATUS_LABELS[next]} ».`);
        q.setStatus.run(next, card.id);
        writeAudit({ staff, action: `card_${action}`, ownerId: card.owner_id, oldValue: `#${card.id} ${card.status}`, newValue: `#${card.id} ${next}`, note });
        return getCard(card.id);
    });
}

// ---------- Client (téléphone) ----------

function requireOwnedCard(ownerId, cardId) {
    const card = requireCard(cardId);
    if (card.owner_id !== String(ownerId)) throw new BankError("Carte introuvable.");
    return card;
}

// Blocage temporaire par le client (il peut débloquer lui-même)
function clientBlock({ ownerId, cardId, blocked }) {
    return transaction(() => {
        const card = requireOwnedCard(ownerId, cardId);
        if (card.status === "suspended") throw new BankError("Cette carte est suspendue par la banque : contactez votre banquier.");
        if (FINAL.includes(card.status)) throw new BankError("Cette carte n'est plus utilisable.");
        q.setStatus.run(blocked ? "blocked" : "active", card.id);
        return getCard(card.id);
    });
}

// Carte perdue ou compromise : définitif + demande de remplacement automatique
function reportLost({ ownerId, cardId }) {
    return transaction(() => {
        const card = requireOwnedCard(ownerId, cardId);
        if (FINAL.includes(card.status)) throw new BankError("Cette carte n'est plus utilisable.");
        q.setStatus.run("lost", card.id);
        const payload = JSON.stringify({ replaces: card.id, holderId: card.holder_id, kind: card.kind, relation: card.relation, payLimit: card.pay_limit, withdrawLimit: card.withdraw_limit });
        q.insertRequest.run(String(ownerId), "new_card", payload, Date.now());
        return getCard(card.id);
    });
}

function cleanCents(value, label) {
    if (value === undefined || value === null || value === "") return null;
    const cents = Number(value);
    checkLimit(cents, label);
    return cents;
}

// kind : new_card | secondary_card | limits | disable_card
function createRequest({ ownerId, kind, data = {} }) {
    return transaction(() => {
        const client = requireClient(ownerId);
        if (client.status !== "active") throw new BankError("Votre accès Buck Me Imperial n'est pas actif.");
        let payload;
        if (kind === "new_card") {
            payload = { kind: "primary", payLimit: null, withdrawLimit: null };
        } else if (kind === "secondary_card") {
            const holder = bank.getPlayerByPhone(String(data.phone || ""));
            if (!holder) throw new BankError("Aucun joueur n'a ce numéro de téléphone.");
            if (holder.discord_id === String(ownerId)) throw new BankError("C'est votre propre numéro.");
            payload = {
                holderId: holder.discord_id,
                holderName: bank.fullName(holder),
                relation: String(data.relation || "Personne autorisée").slice(0, 40),
                payLimit: cleanCents(data.payLimit, "Plafond de paiement"),
                withdrawLimit: cleanCents(data.withdrawLimit, "Plafond de retrait")
            };
        } else if (kind === "limits" || kind === "disable_card") {
            const card = requireOwnedCard(ownerId, data.cardId);
            if (FINAL.includes(card.status)) throw new BankError("Cette carte n'est plus utilisable.");
            payload = { cardId: card.id };
            if (kind === "limits") {
                payload.payLimit = cleanCents(data.payLimit, "Plafond de paiement");
                payload.withdrawLimit = cleanCents(data.withdrawLimit, "Plafond de retrait");
                if (payload.payLimit === null && payload.withdrawLimit === null) throw new BankError("Indiquez au moins un plafond.");
            }
        } else {
            throw new BankError("Demande inconnue.");
        }
        const text = JSON.stringify(payload);
        if (q.pendingSame.get(String(ownerId), kind, text)) throw new BankError("Cette demande est déjà en cours.");
        const info = q.insertRequest.run(String(ownerId), kind, text, Date.now());
        return q.request.get(info.lastInsertRowid);
    });
}

function requestsOf(ownerId) {
    return q.requestsOf.all(String(ownerId)).map((r) => ({ ...r, payload: JSON.parse(r.payload) }));
}

function pendingRequests() {
    return q.pending.all().map((r) => ({ ...r, payload: JSON.parse(r.payload) }));
}

// Le banquier accepte (la demande s'exécute) ou refuse
function handleRequest({ requestId, accept, staff, note = "", payLimit, withdrawLimit }) {
    const request = q.request.get(Number(requestId));
    if (!request) throw new BankError("Demande introuvable.");
    if (request.status !== "pending") throw new BankError("Cette demande a déjà été traitée.");
    const p = JSON.parse(request.payload);
    let result = null;
    if (accept) {
        // Le banquier peut fixer d'autres plafonds que ceux demandés
        const pay = payLimit ?? p.payLimit ?? undefined;
        const withdraw = withdrawLimit ?? p.withdrawLimit ?? undefined;
        if (request.kind === "new_card") {
            result = createCard({
                ownerId: request.client_id,
                holderId: p.holderId || request.client_id,
                relation: p.relation,
                payLimit: pay ?? DEFAULT_PAY_LIMIT,
                withdrawLimit: withdraw ?? DEFAULT_WITHDRAW_LIMIT,
                staff, note: note || `Demande #${request.id}`
            });
        } else if (request.kind === "secondary_card") {
            result = createCard({
                ownerId: request.client_id, holderId: p.holderId, relation: p.relation,
                payLimit: pay ?? DEFAULT_PAY_LIMIT, withdrawLimit: withdraw ?? DEFAULT_WITHDRAW_LIMIT,
                staff, note: note || `Demande #${request.id}`
            });
        } else if (request.kind === "limits") {
            result = setLimits({ cardId: p.cardId, payLimit: pay, withdrawLimit: withdraw, staff, note: note || `Demande #${request.id}` });
        } else if (request.kind === "disable_card") {
            result = staffSetStatus({ cardId: p.cardId, action: "disable", staff, note: note || `Demande #${request.id}` });
        }
    } else {
        writeAudit({ staff, action: "request_refused", ownerId: request.client_id, newValue: `#${request.id} ${REQUEST_LABELS[request.kind]}`, note });
    }
    q.closeRequest.run(accept ? "done" : "refused", String(staff.name || ""), Date.now(), String(note).slice(0, 200), request.id);
    return { request: { ...q.request.get(request.id), payload: p }, result };
}

// ---------- Utilisation de la carte (commande /carte) ----------

// Vérifie que la carte peut servir. Renvoie { card, owner (ligne imperial_clients) }
function usableCard(card, holderId) {
    if (card.holder_id !== String(holderId)) throw new BankError("Cette carte n'est pas à ton nom.");
    if (card.status !== "active") throw new BankError(`Carte ${STATUS_LABELS[card.status]?.toLowerCase() || "inutilisable"}.`);
    const owner = q.client.get(card.owner_id);
    if (!owner || owner.status !== "active") throw new BankError("Le compte rattaché à cette carte n'est pas actif.");
    return owner;
}

// Paiement : compte Imperial du titulaire principal => compte du marchand.
// À appeler hors transaction.
function pay({ cardId, holderId, toAccount, amountCents, note }) {
    bank.checkAmount(amountCents);
    const to = bank.cleanAccount(toAccount);
    if (!/^\d{10}$/.test(to)) throw new BankError("Le numéro de compte doit contenir 10 chiffres.");
    return transaction(() => {
        const card = requireCard(cardId);
        const owner = usableCard(card, holderId);
        const { payLeft } = usage(card);
        if (amountCents > payLeft) throw new BankError(`Plafond de paiement atteint : il reste ${bank.formatMoney(payLeft)} sur 30 jours.`);
        if (amountCents > owner.balance) throw new BankError("Solde insuffisant sur le compte rattaché à la carte.");
        if (to === owner.account_number) throw new BankError("C'est le compte rattaché à la carte.");
        const target = bank.findAccount(to);
        if (!target) throw new BankError("Ce numéro de compte n'existe pas.");
        if (target.kind === "player" && !target.row.buckme_unlocked) throw new BankError("Ce compte n'est pas encore actif.");
        const closed = bank.closedError(target);
        if (closed) throw new BankError(closed);
        const problem = bank.ceilingError(target, amountCents);
        if (problem) throw new BankError(problem);

        const holder = bank.getPlayer(holderId);
        const source = bank.findAccount(owner.account_number);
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
        return { card, owner: source, target, usage: usage(card) };
    });
}

// Retrait d'espèces : à appeler DANS une transaction (l'inventaire bouge en même temps)
function withdrawInside({ cardId, holderId, amountCents }) {
    bank.checkAmount(amountCents);
    const card = requireCard(cardId);
    const owner = usableCard(card, holderId);
    const { withdrawLeft } = usage(card);
    if (amountCents > withdrawLeft) throw new BankError(`Plafond de retrait atteint : il reste ${bank.formatMoney(withdrawLeft)} sur 30 jours.`);
    if (amountCents > owner.balance) throw new BankError("Solde insuffisant sur le compte rattaché à la carte.");
    const holder = bank.getPlayer(holderId);
    const source = bank.findAccount(owner.account_number);
    bank.applyMovement(source, -amountCents, {
        type: "card_withdrawal", label: "Retrait d'espèces",
        byId: holder.discord_id, byName: bank.fullName(holder), cardId: card.id
    });
    return { card, owner: source };
}

module.exports = {
    STATUS_LABELS,
    REQUEST_LABELS,
    DEFAULT_PAY_LIMIT,
    DEFAULT_WITHDRAW_LIMIT,
    last4,
    cardName,
    usage,
    getCard,
    cardsOfOwner,
    cardsOfHolder,
    cardTransactions,
    createCard,
    setLimits,
    staffSetStatus,
    clientBlock,
    reportLost,
    createRequest,
    requestsOf,
    pendingRequests,
    handleRequest,
    pay,
    withdrawInside
};
