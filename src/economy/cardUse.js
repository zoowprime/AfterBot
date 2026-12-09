// =========================================
// CARTES BANCAIRES — UTILISATION PAR LE JOUEUR (ex-/carte, maintenant dans le panel)
// -----------------------------------------
// ORIGIN (Buck Me), ÉCLIPSE (Premium), ATELIER (Pro) : argent du compte Buck Me ou Pro rattaché.
// IMPERIAL NOIR : titulaire principal OU personne autorisée, argent du compte Imperial.
// IMPERIAL SOVEREIGN : un membre de l'entreprise paie avec l'argent de la société.
// Toujours dans la limite des plafonds de la carte (30 jours glissants).
// Les règles restent dans les modules des cartes : ici on choisit la bonne carte
// et on prévient les bons téléphones.
// =========================================

const bank = require("./bank");
const noir = require("./imperialCards");
const sovereign = require("./imperialSovereign");
const bankCards = require("./bankCards");
const companies = require("./imperialCompanies");
const inv = require("../inventory/inventory");
const live = require("../api/live");

const FAMILIES = { buckme: bankCards, noir, sovereign };
const familyOf = (mod) => (mod === sovereign ? "sovereign" : mod === bankCards ? "buckme" : "noir");

// Toutes les cartes du joueur : { card, mod }
function allCards(holderId) {
    return [
        ...bankCards.cardsOfHolder(holderId).map((card) => ({ card, mod: bankCards })),
        ...noir.cardsOfHolder(holderId).map((card) => ({ card, mod: noir })),
        ...sovereign.cardsOfHolder(holderId).map((card) => ({ card, mod: sovereign }))
    ];
}

const keyOf = (card, mod) => `${familyOf(mod)}:${card.id}`;

// La carte « buckme:12 » du joueur (perdue ou désactivée : refusée)
function pickCard(holderId, key) {
    const [family, id] = String(key || "").split(":");
    const mod = FAMILIES[family];
    const found = mod && allCards(holderId).find((c) => c.mod === mod && c.card.id === Number(id));
    if (!found) throw new bank.BankError("Cette carte n'est pas à toi.");
    if (["lost", "disabled"].includes(found.card.status)) throw new bank.BankError("Cette carte n'est plus utilisable (perdue ou désactivée).");
    return found;
}

function ownerName(card) {
    const p = bank.getPlayer(card.owner_id);
    return p ? bank.fullName(p) : "—";
}

// D'où vient l'argent (texte simple)
function sourceOf(card, mod) {
    if (mod === bankCards) {
        const src = bankCards.accountOf(card);
        if (card.account_kind === "company") return `Compte Pro ${src?.name || "—"}${card.kind === "secondary" ? ` (${card.relation})` : ""}`;
        return card.kind === "secondary" ? `Compte de ${src?.name || "—"} (${card.relation})` : "Ton compte Buck Me";
    }
    if (mod === sovereign) return `Entreprise ${companies.getCompany(card.company_id)?.name || "—"} (${card.role})`;
    return card.kind === "secondary" ? `Compte Imperial de ${ownerName(card)} (${card.relation})` : "Ton compte Imperial";
}

// Qui doit voir son solde bouger
function payerIds(card, mod) {
    if (mod === bankCards) return bankCards.payerIds(card);
    return mod === sovereign ? companies.peopleOf(card.company_id) : [card.owner_id];
}

function cardOut(card, mod) {
    const u = mod.usage(card);
    return {
        key: keyOf(card, mod),
        family: familyOf(mod),
        name: mod.cardName(card),
        last4: mod.last4(card),
        status: card.status,
        statusLabel: mod.STATUS_LABELS[card.status] || card.status,
        usable: card.status === "active",
        source: sourceOf(card, mod),
        expires: card.expires,
        payLimit: card.pay_limit,
        withdrawLimit: card.withdraw_limit,
        payLeft: u.payLeft,
        withdrawLeft: u.withdrawLeft
    };
}

function cardsOf(holderId) {
    return allCards(holderId).map(({ card, mod }) => cardOut(card, mod));
}

function refresh(card, mod) {
    const ids = payerIds(card, mod);
    live.emit(ids, "bank", {});
    live.emit(ids, "imperial", {});
}

// Paiement vers un numéro de compte (commerce, entreprise, joueur…)
function pay(holderId, { key, toAccount, amountCents, note }) {
    const { card, mod } = pickCard(holderId, key);
    const result = mod.pay({ cardId: card.id, holderId, toAccount, amountCents, note });
    refresh(card, mod);
    const t = result.target;
    if (t.kind === "company") live.emit([t.row.owner_id, ...bank.getMembers(t.row.id).map((m) => m.discord_id)], "bank", {});
    else if (t.kind === "imperial_company") live.emit(companies.peopleOf(t.row.id), "imperial", {});
    else if (t.row?.discord_id) live.emit(t.row.discord_id, "bank", {});
    return { card: cardOut(mod.getCard(card.id) || card, mod), name: mod.cardName(card), target: t, usage: result.usage };
}

// Retrait de liquide avec la carte (le liquide va dans l'inventaire)
function withdraw(holderId, { key, dollars }) {
    const { card, mod } = pickCard(holderId, key);
    const result = inv.withdrawCashImperialCard({ discordId: holderId, cardId: card.id, dollars, family: familyOf(mod) });
    refresh(card, mod);
    return { name: mod.cardName(card), cash: result.cash, card: cardOut(mod.getCard(card.id) || card, mod) };
}

module.exports = { allCards, cardsOf, pickCard, pay, withdraw, sourceOf };
