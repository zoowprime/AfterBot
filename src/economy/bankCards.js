// =========================================
// CARTES BUCK ME : ORIGIN (Buck Me), ÉCLIPSE (Premium), ATELIER (Pro)
// -----------------------------------------
// (Les cartes IMPERIAL NOIR et IMPERIAL SOVEREIGN restent dans
//  imperialCards.js et imperialSovereign.js.)
// - Une carte est rattachée à un compte :
//     account_kind 'player'  : compte Buck Me du joueur (owner_id = son id Discord)
//     account_kind 'company' : compte Buck Me Pro (owner_id = id de l'entreprise)
// - Son nom suit la formule du compte : ORIGIN ou ÉCLIPSE pour un particulier,
//   ATELIER pour un compte Pro (noms réglables dans Formules).
// - Carte principale = le titulaire du compte (ou le patron) ; carte secondaire =
//   une personne autorisée (conjoint, employé…) qui paie avec l'argent du compte
//   sans en devenir propriétaire. Pro : seulement le patron ou un membre.
// - Plafonds de paiement et de retrait sur 30 jours glissants, par carte.
// - Compte gelé, fermé ou formule changée : la carte suit le compte.
// =========================================

const crypto = require("crypto");
const { db, transaction } = require("../database/db");
const bank = require("./bank");
const plans = require("./bankPlans");

const { BankError } = bank;
const WINDOW = 30 * 86_400_000;
const MAX_LIMIT = 100_000_000_00;

const STATUS_LABELS = {
    active: "Active",
    blocked: "Bloquée par le client",
    suspended: "Suspendue par la banque",
    lost: "Déclarée perdue",
    disabled: "Désactivée"
};
const FINAL = ["lost", "disabled"];

// Table bank_cards : créée dans database/db.js

const q = {
    card: db.prepare("SELECT * FROM bank_cards WHERE id = ?"),
    cardsOf: db.prepare("SELECT * FROM bank_cards WHERE account_kind = ? AND owner_id = ? ORDER BY kind = 'secondary', created_at"),
    cardsOfHolder: db.prepare("SELECT * FROM bank_cards WHERE holder_id = ? ORDER BY created_at"),
    numberTaken: db.prepare("SELECT 1 FROM bank_cards WHERE number = ?"),
    insert: db.prepare(`
        INSERT INTO bank_cards (account_kind, owner_id, holder_id, kind, relation, number, expires, pay_limit, withdraw_limit, created_at, created_by)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`),
    setStatus: db.prepare("UPDATE bank_cards SET status = ? WHERE id = ?"),
    setLimits: db.prepare("UPDATE bank_cards SET pay_limit = ?, withdraw_limit = ? WHERE id = ?"),
    spent: db.prepare(`
        SELECT COALESCE(SUM(-amount), 0) AS total FROM transactions
        WHERE card_id = ? AND wallet IN ('current', 'company') AND type = ? AND at > ?`),
    company: db.prepare("SELECT * FROM companies WHERE id = ?")
};

/* ---------- Outils ---------- */

function newNumber() {
    for (;;) {
        // 16 chiffres, préfixe des cartes Buck Me
        let n = "4970";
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

const last4 = (card) => card.number.slice(-4);

// Formule qui donne son nom à la carte : buckme | premium | pro
function planOf(card) {
    if (card.account_kind === "company") return "pro";
    const owner = bank.getPlayer(card.owner_id);
    return owner?.bank_plan === "premium" ? "premium" : "buckme";
}

const typeName = (card) => plans.getPlan(planOf(card)).card.name;
const cardName = (card) => `${typeName(card)} •••• ${last4(card)}`;

function getCard(cardId) {
    return q.card.get(Number(cardId)) || null;
}

function requireCard(cardId) {
    const card = getCard(cardId);
    if (!card) throw new BankError("Carte introuvable.");
    return card;
}

const cardsOf = (accountKind, ownerId) => q.cardsOf.all(accountKind, String(ownerId));
const cardsOfHolder = (holderId) => q.cardsOfHolder.all(String(holderId));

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

// Le compte derrière la carte, au format de bank.findAccount
function accountOf(card) {
    if (card.account_kind === "company") {
        const company = q.company.get(Number(card.owner_id));
        return company ? { kind: "company", row: company, name: company.name } : null;
    }
    const player = bank.getPlayer(card.owner_id);
    return player ? { kind: "player", row: player, name: bank.fullName(player) } : null;
}

// Personnes qui peuvent porter une carte sur ce compte
function allowedHolders(accountKind, ownerId) {
    if (accountKind === "player") return null; // n'importe quel joueur (carte secondaire)
    const company = q.company.get(Number(ownerId));
    if (!company) return [];
    return [company.owner_id, ...bank.getMembers(company.id).map((m) => m.discord_id)];
}

/* ---------- Banquier ---------- */

// holderId absent : la carte principale (titulaire du compte ou patron)
function createCard({ accountKind, ownerId, holderId, relation = "", payLimit, withdrawLimit, by = "" }) {
    if (!["player", "company"].includes(accountKind)) throw new BankError("Compte inconnu.");
    return transaction(() => {
        let mainHolder;
        let plan;
        if (accountKind === "company") {
            const company = q.company.get(Number(ownerId));
            if (!company) throw new BankError("Compte Buck Me Pro introuvable.");
            mainHolder = company.owner_id;
            plan = "pro";
        } else {
            const player = bank.getPlayer(ownerId);
            if (!player) throw new BankError("Ce joueur n'a pas encore de téléphone (il doit d'abord créer son personnage sur le panel).");
            if (!player.buckme_unlocked) throw new BankError("Le compte Buck Me de ce joueur n'est pas ouvert.");
            mainHolder = player.discord_id;
            plan = player.bank_plan === "premium" ? "premium" : "buckme";
        }
        const holder = String(holderId || mainHolder);
        if (!bank.getPlayer(holder)) throw new BankError("Le titulaire de la carte n'a pas encore de téléphone (personnage à créer sur le panel).");
        const allowed = allowedHolders(accountKind, ownerId);
        if (allowed && !allowed.includes(holder)) {
            throw new BankError("Pour un compte Pro, la carte va au patron ou à un membre de l'équipe.");
        }
        const kind = holder === String(mainHolder) ? "primary" : "secondary";
        if (kind === "primary") {
            const current = cardsOf(accountKind, ownerId).find((c) => c.kind === "primary" && !FINAL.includes(c.status));
            if (current) throw new BankError(`Ce compte a déjà une carte principale (•••• ${last4(current)}). Désactive-la d'abord.`);
        }
        const defaults = plans.getPlan(plan).card;
        const pay = payLimit ?? defaults.payLimit * 100;
        const withdraw = withdrawLimit ?? defaults.withdrawLimit * 100;
        checkLimit(pay, "Plafond de paiement");
        checkLimit(withdraw, "Plafond de retrait");
        const info = q.insert.run(
            accountKind, String(ownerId), holder, kind,
            kind === "secondary" ? String(relation || (accountKind === "company" ? "Employé" : "Personne autorisée")).slice(0, 40) : "",
            newNumber(), expiry(), pay, withdraw, Date.now(), String(by).slice(0, 80)
        );
        return getCard(info.lastInsertRowid);
    });
}

function setLimits({ cardId, payLimit, withdrawLimit }) {
    const card = requireCard(cardId);
    if (FINAL.includes(card.status)) throw new BankError("Cette carte n'est plus utilisable.");
    const pay = payLimit ?? card.pay_limit;
    const withdraw = withdrawLimit ?? card.withdraw_limit;
    checkLimit(pay, "Plafond de paiement");
    checkLimit(withdraw, "Plafond de retrait");
    q.setLimits.run(pay, withdraw, card.id);
    return { before: card, card: getCard(card.id) };
}

// Banquier : suspend | reactivate | disable ; client : block | unblock | lost
const MOVES = {
    suspend: { to: "suspended", from: ["active", "blocked"] },
    reactivate: { to: "active", from: ["suspended"] },
    disable: { to: "disabled", from: ["active", "blocked", "suspended"] },
    block: { to: "blocked", from: ["active"] },
    unblock: { to: "active", from: ["blocked"] },
    lost: { to: "lost", from: ["active", "blocked", "suspended"] }
};

function setStatus({ cardId, action }) {
    const move = MOVES[action];
    if (!move) throw new BankError("Action inconnue.");
    const card = requireCard(cardId);
    if (!move.from.includes(card.status)) {
        throw new BankError(card.status === "suspended" && action === "unblock"
            ? "Cette carte est suspendue par la banque."
            : `Impossible : la carte est « ${STATUS_LABELS[card.status]} ».`);
    }
    q.setStatus.run(move.to, card.id);
    return { before: card, card: getCard(card.id) };
}

/* ---------- Utilisation (commande /carte, et plus tard le téléphone) ---------- */

function usableCard(card, holderId) {
    if (card.holder_id !== String(holderId)) throw new BankError("Cette carte n'est pas à ton nom.");
    if (card.status !== "active") throw new BankError(`Carte ${STATUS_LABELS[card.status]?.toLowerCase() || "inutilisable"}.`);
    const source = accountOf(card);
    if (!source) throw new BankError("Le compte rattaché à cette carte n'existe plus.");
    if (source.kind === "player" && !source.row.buckme_unlocked) throw new BankError("Le compte rattaché à cette carte est fermé.");
    if (source.kind === "company" && card.kind === "secondary" && !allowedHolders("company", card.owner_id).includes(String(holderId))) {
        throw new BankError("Tu ne fais plus partie de cette entreprise.");
    }
    const frozen = bank.frozenError(source);
    if (frozen) throw new BankError(frozen);
    return source;
}

// Paiement : compte de la carte => compte du bénéficiaire. Hors transaction.
function pay({ cardId, holderId, toAccount, amountCents, note }) {
    bank.checkAmount(amountCents);
    const to = bank.cleanAccount(toAccount);
    if (!/^\d{10}$/.test(to)) throw new BankError("Le numéro de compte doit contenir 10 chiffres.");
    return transaction(() => {
        const card = requireCard(cardId);
        const source = usableCard(card, holderId);
        const { payLeft } = usage(card);
        if (amountCents > payLeft) throw new BankError(`Plafond de paiement atteint : il reste ${bank.formatMoney(payLeft)} sur 30 jours.`);
        if (amountCents > bank.balanceOf(source)) throw new BankError("Solde insuffisant sur le compte rattaché à la carte.");
        if (to === source.row.account_number) throw new BankError("C'est le compte rattaché à la carte.");
        const target = bank.findAccount(to);
        if (!target) throw new BankError("Ce numéro de compte n'existe pas.");
        if (target.kind === "player" && !target.row.buckme_unlocked) throw new BankError("Ce compte n'est pas encore actif.");
        const closed = bank.closedError(target);
        if (closed) throw new BankError(closed);
        const problem = bank.ceilingError(target, amountCents);
        if (problem) throw new BankError(problem);

        const holder = bank.getPlayer(holderId);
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
    const source = usableCard(card, holderId);
    const { withdrawLeft } = usage(card);
    if (amountCents > withdrawLeft) throw new BankError(`Plafond de retrait atteint : il reste ${bank.formatMoney(withdrawLeft)} sur 30 jours.`);
    if (amountCents > bank.balanceOf(source)) throw new BankError("Solde insuffisant sur le compte rattaché à la carte.");
    const holder = bank.getPlayer(holderId);
    bank.applyMovement(source, -amountCents, {
        type: "card_withdrawal", label: "Retrait d'espèces",
        byId: holder.discord_id, byName: bank.fullName(holder), cardId: card.id
    });
    return { card, owner: source };
}

// Qui doit voir son solde bouger après un paiement
function payerIds(card) {
    const source = accountOf(card);
    if (!source) return [];
    if (source.kind === "company") return [source.row.owner_id, ...bank.getMembers(source.row.id).map((m) => m.discord_id)];
    return [source.row.discord_id];
}

module.exports = {
    STATUS_LABELS,
    FINAL,
    last4,
    planOf,
    typeName,
    cardName,
    getCard,
    cardsOf,
    cardsOfHolder,
    usage,
    accountOf,
    createCard,
    setLimits,
    setStatus,
    pay,
    withdrawInside,
    payerIds
};
