// =========================================
// CATÉGORIE BANQUE — TOUTES LES CARTES AU MÊME ENDROIT
// -----------------------------------------
// Une seule façon de voir et gérer les 5 cartes depuis la fiche client :
//   ORIGIN (Buck Me) · ÉCLIPSE (Premium) · ATELIER (Pro)  -> bankCards.js
//   IMPERIAL NOIR (Impérial)                               -> imperialCards.js
//   IMPERIAL SOVEREIGN (Corporate)                         -> imperialSovereign.js
// family : 'buckme' (les 3 premières), 'noir' ou 'sovereign'.
// Plafonds proposés par défaut = ceux de la formule (réglables dans Formules),
// toujours modifiables par le banquier. Tout est écrit dans bank_audit.
// =========================================

const bank = require("./bank");
const plans = require("./bankPlans");
const bankCards = require("./bankCards");
const noir = require("./imperialCards");
const sovereign = require("./imperialSovereign");
const imperial = require("./imperial");
const imperialCompanies = require("./imperialCompanies");
const office = require("./bankOffice");

const { BankError, fullName } = bank;
const FAMILIES = { buckme: bankCards, noir, sovereign };

function playerName(id) {
    const p = bank.getPlayer(id);
    return p ? fullName(p) : "—";
}

function cardOut(family, card) {
    const mod = FAMILIES[family];
    const u = mod.usage(card);
    let account;
    let ownerId;
    let typeName;
    let tone;
    if (family === "buckme") {
        const plan = bankCards.planOf(card);
        const src = bankCards.accountOf(card);
        account = src ? `${plan === "pro" ? "Pro · " : ""}${src.name}` : "—";
        ownerId = card.account_kind === "company" ? src?.row.owner_id : card.owner_id;
        typeName = bankCards.typeName(card);
        tone = plan;
    } else if (family === "noir") {
        account = `Impérial · ${playerName(card.owner_id)}`;
        ownerId = card.owner_id;
        typeName = plans.getPlan("imperial").card.name;
        tone = "imperial";
    } else {
        const company = imperialCompanies.getCompany(card.company_id);
        account = `Corporate · ${company?.name || "—"}`;
        ownerId = company?.admin_id || "";
        typeName = plans.getPlan("corporate").card.name;
        tone = "corporate";
    }
    return {
        key: `${family}:${card.id}`,
        family,
        id: card.id,
        typeName,
        tone,
        last4: card.number.slice(-4),
        expires: card.expires,
        account,
        ownerId,
        holderId: card.holder_id,
        holderName: playerName(card.holder_id),
        secondary: family === "sovereign" ? card.holder_id !== ownerId : card.kind === "secondary",
        relation: card.relation || card.role || "",
        status: card.status,
        statusLabel: mod.STATUS_LABELS[card.status] || card.status,
        usable: !["lost", "disabled"].includes(card.status),
        payLimit: card.pay_limit,
        withdrawLimit: card.withdraw_limit,
        payLeft: u.payLeft,
        withdrawLeft: u.withdrawLeft
    };
}

// Toutes les cartes liées à un client : sur ses comptes, ou qu'il porte
function cardsOf(discordId) {
    const id = String(discordId);
    const seen = new Set();
    const out = [];
    const add = (family, card) => {
        const key = `${family}:${card.id}`;
        if (seen.has(key)) return;
        seen.add(key);
        out.push(cardOut(family, card));
    };
    for (const c of bankCards.cardsOf("player", id)) add("buckme", c);
    const link = bank.getCompanyFor(id);
    if (link?.role === "boss") for (const c of bankCards.cardsOf("company", link.company.id)) add("buckme", c);
    for (const c of bankCards.cardsOfHolder(id)) add("buckme", c);
    for (const c of noir.cardsOfOwner(id)) add("noir", c);
    for (const c of noir.cardsOfHolder(id)) add("noir", c);
    for (const l of imperialCompanies.companiesFor(id)) {
        if (l.admin) for (const c of sovereign.cardsOf(l.company.id)) add("sovereign", c);
    }
    for (const c of sovereign.cardsOfHolder(id)) add("sovereign", c);
    return out.sort((a, b) => Number(b.usable) - Number(a.usable));
}

// Les comptes où le banquier peut émettre une carte pour ce client
function issuableAccounts(discordId) {
    const id = String(discordId);
    const out = [];
    const p = bank.getPlayer(id);
    if (p?.buckme_unlocked) {
        const plan = p.bank_plan === "premium" ? "premium" : "buckme";
        out.push({ key: "player", label: `Compte ${plans.getPlan(plan).label}`, card: plans.getPlan(plan).card });
    }
    const link = bank.getCompanyFor(id);
    if (link?.role === "boss") {
        out.push({
            key: `company:${link.company.id}`, label: `Pro · ${link.company.name}`, card: plans.getPlan("pro").card,
            holders: [link.company.owner_id, ...bank.getMembers(link.company.id).map((m) => m.discord_id)]
                .map((h) => ({ id: h, name: playerName(h) }))
        });
    }
    const imp = imperial.getClient(id);
    if (imp && imp.status !== "revoked") out.push({ key: "noir", label: "Compte Impérial", card: plans.getPlan("imperial").card });
    for (const l of imperialCompanies.companiesFor(id)) {
        if (!l.admin || l.company.status === "revoked") continue;
        out.push({
            key: `sovereign:${l.company.id}`, label: `Corporate · ${l.company.name}`, card: plans.getPlan("corporate").card,
            holders: imperialCompanies.peopleOf(l.company.id).map((h) => ({ id: h, name: playerName(h) }))
        });
    }
    return out;
}

function centsOrNull(value, label) {
    if (value === undefined || value === null || value === "") return null;
    const n = Number(String(value).replace(/\s/g, "").replace(",", "."));
    if (!Number.isFinite(n) || n < 0) throw new BankError(`${label} invalide.`);
    return Math.round(n * 100);
}

function checkNotSelf(actor, ...ids) {
    if (actor.access?.staff) return;
    if (ids.some((x) => x && String(x) === String(actor.id))) {
        throw new BankError("Tu ne peux pas intervenir sur ta propre carte ou ton propre compte : demande à un autre banquier.");
    }
}

// account : 'player' | 'company:<id>' | 'noir' | 'sovereign:<id>'
function issueCard(actor, { discordId, account, holderId, relation, payLimit, withdrawLimit, note }) {
    const id = String(discordId);
    const holder = holderId ? String(holderId) : null;
    checkNotSelf(actor, id, holder);
    for (const who of [id, holder]) if (who) require("./bankLoans").checkNotBlacklisted(who, "une nouvelle carte");
    const pay = centsOrNull(payLimit, "Plafond de paiement");
    const withdraw = centsOrNull(withdrawLimit, "Plafond de retrait");
    const staff = { id: actor.id, name: actor.name };
    let card;
    let family;
    const [kind, extra] = String(account || "").split(":");
    if (kind === "player" || kind === "company") {
        family = "buckme";
        let ownerId = id;
        if (kind === "company") {
            const link = bank.getCompanyFor(id);
            if (!link || link.role !== "boss" || String(link.company.id) !== String(extra)) throw new BankError("Compte Pro introuvable pour ce client.");
            ownerId = link.company.id;
        }
        card = bankCards.createCard({ accountKind: kind, ownerId, holderId: holder, relation, payLimit: pay ?? undefined, withdrawLimit: withdraw ?? undefined, by: actor.name });
    } else if (kind === "noir") {
        family = "noir";
        const d = plans.getPlan("imperial").card;
        card = noir.createCard({
            ownerId: id, holderId: holder || id, relation,
            payLimit: pay ?? d.payLimit * 100, withdrawLimit: withdraw ?? d.withdrawLimit * 100, staff, note
        });
    } else if (kind === "sovereign") {
        family = "sovereign";
        const l = imperialCompanies.companiesFor(id).find((x) => x.admin && String(x.company.id) === String(extra));
        if (!l) throw new BankError("Entreprise Corporate introuvable pour ce client.");
        const d = plans.getPlan("corporate").card;
        card = sovereign.createCard({
            companyId: l.company.id, holderId: holder || id, role: relation,
            payLimit: pay ?? d.payLimit * 100, withdrawLimit: withdraw ?? d.withdrawLimit * 100, staff, note
        });
    } else {
        throw new BankError("Choisis le compte de la carte.");
    }
    const out = cardOut(family, card);
    office.audit(actor, {
        action: "card_create", target: id, targetName: `${out.typeName} •••• ${out.last4}`,
        newValue: `${out.holderName}${out.secondary ? ` (${out.relation})` : ""}`, note: String(note || "").slice(0, 200)
    });
    return out;
}

function findCard(family, cardId) {
    const mod = FAMILIES[family];
    if (!mod) throw new BankError("Carte introuvable.");
    const card = mod.getCard(cardId);
    if (!card) throw new BankError("Carte introuvable.");
    return { mod, card, out: cardOut(family, card) };
}

function setCardLimits(actor, { family, cardId, payLimit, withdrawLimit, note }) {
    const { card, out } = findCard(family, cardId);
    checkNotSelf(actor, out.ownerId, out.holderId);
    const pay = centsOrNull(payLimit, "Plafond de paiement") ?? card.pay_limit;
    const withdraw = centsOrNull(withdrawLimit, "Plafond de retrait") ?? card.withdraw_limit;
    const staff = { id: actor.id, name: actor.name };
    if (family === "buckme") bankCards.setLimits({ cardId: card.id, payLimit: pay, withdrawLimit: withdraw });
    else if (family === "noir") noir.setLimits({ cardId: card.id, payLimit: pay, withdrawLimit: withdraw, staff, note });
    else sovereign.setLimits({ cardId: card.id, payLimit: pay, withdrawLimit: withdraw, by: { ...staff, banker: true }, note });
    office.audit(actor, {
        action: "card_limits", target: out.ownerId, targetName: `${out.typeName} •••• ${out.last4}`,
        oldValue: `${bank.formatMoney(card.pay_limit)} / ${bank.formatMoney(card.withdraw_limit)}`,
        newValue: `${bank.formatMoney(pay)} / ${bank.formatMoney(withdraw)}`, note: String(note || "").slice(0, 200)
    });
    return cardOut(family, FAMILIES[family].getCard(card.id));
}

// action : suspend | reactivate | disable
function setCardStatus(actor, { family, cardId, action, note }) {
    if (!["suspend", "reactivate", "disable"].includes(action)) throw new BankError("Action inconnue.");
    const { card, out } = findCard(family, cardId);
    checkNotSelf(actor, out.ownerId, out.holderId);
    const staff = { id: actor.id, name: actor.name };
    if (family === "buckme") bankCards.setStatus({ cardId: card.id, action });
    else if (family === "noir") noir.staffSetStatus({ cardId: card.id, action, staff, note });
    else sovereign.setStatus({ cardId: card.id, action, by: { ...staff, banker: true }, note });
    const after = cardOut(family, FAMILIES[family].getCard(card.id));
    office.audit(actor, {
        action: `card_${action}`, target: out.ownerId, targetName: `${out.typeName} •••• ${out.last4}`,
        oldValue: out.statusLabel, newValue: after.statusLabel, note: String(note || "").slice(0, 200)
    });
    return after;
}

module.exports = { cardsOf, issuableAccounts, issueCard, setCardLimits, setCardStatus };
