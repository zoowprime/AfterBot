// =========================================
// COMMERCE — le compte bancaire de l'entreprise, sur la tablette (app « Buckme »)
// -----------------------------------------
// Le compte est celui que le PATRON de l'entreprise a fait ouvrir à la banque :
//   'company:<id>'   Buckme Pro
//   'sovereign:<id>' Buck Me Imperial Entreprises (la version au-dessus)
// S'il en a plusieurs, il choisit lequel la tablette montre (sinon : Imperial d'abord).
//
// La tablette ne donne AUCUN droit en plus : ce sont ceux de la banque, revérifiés à chaque appel.
//   Pro      : le titulaire (après son code) et les membres qu'il a ajoutés
//   Imperial : l'administrateur et les collaborateurs selon leurs permissions, après le code de l'entreprise
// Le code tapé ici ou sur le téléphone ouvre les deux (même session).
//
// Caisse et compte sont deux poches : seul le patron fait passer l'argent de l'une à l'autre.
// Institutions (hôpital, police, gouvernement, banque) : pas d'app, leur argent est public.
// =========================================

const { db, transaction } = require("../database/db");
const bank = require("../economy/bank");
const business = require("../economy/bankBusiness");
const corporate = require("../economy/imperialCompanies");
const sovereign = require("../economy/imperialSovereign");
const company = require("../company/company");
const invoices = require("../farm/invoices");
const trade = require("./trade");

const { BankError } = bank;
const PUBLIC = ["hospital", "police", "government", "justice", "bank"];
const MAX_TILL = 1_000_000;         // $ par passage caisse <-> compte
const HISTORY = 60;
const PLAN_LABELS = { pro: "Buckme Pro", corporate: "Buck Me Imperial" };

db.exec(`
    -- Compte choisi par le patron quand il en a plusieurs
    CREATE TABLE IF NOT EXISTS trade_accounts (
        company_id  INTEGER PRIMARY KEY,
        account_key TEXT NOT NULL
    );
`);

// Les comptes du patron, celui de la tablette en premier
function candidates(c) {
    if (PUBLIC.includes(c.sector)) return [];
    const list = business.businessesOf(c.boss_id).filter((b) => b.plan === "pro" || b.status === "active");
    const chosen = db.prepare("SELECT account_key FROM trade_accounts WHERE company_id = ?").get(c.id)?.account_key;
    const rank = (b) => (b.key === chosen ? 0 : b.plan === "corporate" ? 1 : 2);
    return list.sort((a, b) => rank(a) - rank(b));
}

// Droits de ce joueur sur ce compte, tels que la banque les a donnés (null = aucun accès)
function rightsOn(b, discordId) {
    if (b.plan === "pro") {
        const link = bank.getCompanyFor(discordId);
        if (!link || link.company.id !== b.id) return null;
        const owner = link.role === "boss";
        return { owner, role: owner ? "Patron" : "Membre", needsCode: owner, balance: true, history: true, transfers: true, cards: false };
    }
    const link = corporate.accessOf(b.id, discordId);
    if (!link || link.company.status !== "active") return null;
    const has = (perm) => corporate.can(link, perm);
    return {
        owner: link.admin, role: link.role, needsCode: true,
        balance: has("balance"), history: has("history") || has("statements"), transfers: has("transfers"), cards: has("cards")
    };
}

// { worker, account, rights, list } : le compte de la tablette, si ce joueur y a accès
function find(actorId, companyId) {
    const worker = trade.requireWorker(actorId, companyId);
    const list = candidates(worker.company);
    const account = list[0];
    const rights = account && rightsOn(account, actorId);
    return rights ? { worker, account, rights, list } : null;
}

function requireAccount(actorId, companyId) {
    const a = find(actorId, companyId);
    if (!a) throw new BankError("Tu n'as pas accès au compte bancaire de cette entreprise.");
    return a;
}

const isOpen = (a, session) => !a.rights.needsCode
    || (a.account.plan === "pro" ? Boolean(session.pro_unlocked) : Number(session.company_unlocked) === a.account.id);

// Compte ouvert (code tapé) et droit demandé : balance, transfers, owner…
function requireOpen(who, right) {
    const a = requireAccount(who.actorId, who.companyId);
    if (!isOpen(a, who.session)) throw new BankError("Tape d'abord le code du compte.");
    if (right && !a.rights[right]) throw new BankError("La banque ne t'a pas donné ce droit sur le compte.");
    return a;
}

// Pour l'accueil de la tablette : l'app s'affiche seulement si c'est non null
function summary(actorId, companyId) {
    const a = find(actorId, companyId);
    return a ? { plan: a.account.plan, label: PLAN_LABELS[a.account.plan] } : null;
}

/* ---------- Ouvrir et fermer ---------- */

function unlock(who, code) {
    const a = requireAccount(who.actorId, who.companyId);
    if (isOpen(a, who.session)) return;
    const pro = a.account.plan === "pro";
    const good = pro ? bank.verifyAccessCode(a.account.id, String(code || "")) : corporate.verifyCode(a.account.id, String(code || ""));
    if (!good) throw new BankError("Code incorrect.");
    if (pro) db.prepare("UPDATE sessions SET pro_unlocked = 1 WHERE token_hash = ?").run(who.session.token_hash);
    else db.prepare("UPDATE sessions SET company_unlocked = ? WHERE token_hash = ?").run(a.account.id, who.session.token_hash);
    who.session[pro ? "pro_unlocked" : "company_unlocked"] = pro ? 1 : a.account.id;
}

function lock(who) {
    const a = requireAccount(who.actorId, who.companyId);
    const column = a.account.plan === "pro" ? "pro_unlocked" : "company_unlocked";
    db.prepare(`UPDATE sessions SET ${column} = 0 WHERE token_hash = ?`).run(who.session.token_hash);
    who.session[column] = 0;
}

// Le patron change le compte montré par la tablette
function choose(who, key) {
    const a = requireAccount(who.actorId, who.companyId);
    if (!a.worker.isBoss) throw new BankError("Seul le patron choisit le compte de l'entreprise.");
    if (!a.list.some((b) => b.key === key)) throw new BankError("Ce compte n'est pas à toi.");
    db.prepare("INSERT INTO trade_accounts (company_id, account_key) VALUES (?, ?) ON CONFLICT(company_id) DO UPDATE SET account_key = excluded.account_key")
        .run(a.worker.company.id, key);
}

/* ---------- Ce que montre l'app ---------- */

function view(who) {
    const a = requireAccount(who.actorId, who.companyId);
    const { account: b, rights, worker } = a;
    const base = {
        plan: b.plan, label: PLAN_LABELS[b.plan], name: b.name, role: rights.role, key: b.key,
        open: isOpen(a, who.session), needsCode: rights.needsCode,
        // Autres comptes du patron : visibles de lui seul
        accounts: worker.isBoss ? a.list.map((x) => ({ key: x.key, name: x.name, label: PLAN_LABELS[x.plan] })) : []
    };
    if (!base.open) return base;
    const target = bank.findAccount(b.accountNumber);
    const ceiling = bank.ceilingOf(target);
    const till = worker.isBoss && rights.owner ? invoices.balanceOf(worker.company.id) : null;
    return {
        ...base,
        rights: { owner: rights.owner, balance: rights.balance, history: rights.history, transfers: rights.transfers },
        number: b.accountNumber,
        balance: rights.balance ? bank.balanceOf(target) : null,
        ceiling: rights.balance && Number.isFinite(ceiling) ? ceiling : null,
        frozen: Boolean(bank.frozenError(target)),
        week: rights.history ? weekOf(b.accountNumber) : null,
        transactions: rights.history ? bank.getTransactions(b.accountNumber, b.plan === "pro" ? "company" : "imperial_company", HISTORY) : [],
        till, maxTransfer: bank.MAX_TRANSFER, maxTill: MAX_TILL,
        members: membersOf(b),
        // Factures de la banque adressées à ce compte : le titulaire les règle
        bills: rights.owner ? billsOf(who.actorId, b) : [],
        cards: b.plan === "corporate" ? cardsOf(b, rights, who.actorId) : []
    };
}

// Entrées et sorties des 7 derniers jours
function weekOf(accountNumber) {
    const row = db.prepare(`SELECT COALESCE(SUM(CASE WHEN amount > 0 THEN amount END), 0) AS income, COALESCE(SUM(CASE WHEN amount < 0 THEN -amount END), 0) AS spent
        FROM transactions WHERE account_number = ? AND at >= ?`).get(accountNumber, Date.now() - 7 * 86_400_000);
    return { income: row.income, spent: row.spent };
}

function membersOf(b) {
    const owner = { id: b.ownerId, name: company.nameOf(b.ownerId) || bank.fullName(bank.getPlayer(b.ownerId)), role: b.plan === "pro" ? "Patron" : "Administrateur principal", owner: true };
    const rest = b.plan === "pro"
        ? bank.getMembers(b.id).map((m) => ({ id: m.discord_id, name: bank.fullName(m), role: "Membre" }))
        : corporate.membersOf(b.id).map((m) => ({ id: m.discord_id, name: bank.fullName(m), role: m.role, perms: m.permList.map((k) => corporate.PERMS[k]) }));
    return [owner, ...rest];
}

const billsOf = (actorId, b) => business.invoicesToPay(actorId).filter((i) => i.payerAccount === b.accountNumber)
    .map((i) => ({ id: i.id, from: i.issuerName, amount: i.amount, motif: i.motif, dueAt: i.dueAt, late: i.late }));

function cardsOf(b, rights, actorId) {
    return sovereign.cardsOf(b.id).filter((k) => rights.cards || k.holder_id === String(actorId)).map((k) => {
        const u = sovereign.usage(k);
        return { id: k.id, holder: sovereign.holderName(k), last4: sovereign.last4(k), status: sovereign.STATUS_LABELS[k.status], active: k.status === "active", payLimit: k.pay_limit, paid: u.paid };
    });
}

/* ---------- Opérations ---------- */

// À qui part l'argent : un joueur choisi par son nom, ou un numéro de compte
function recipient({ playerId, toAccount }) {
    if (!playerId) return String(toAccount || "");
    const p = bank.getPlayer(String(playerId));
    if (!p?.buckme_unlocked) throw new BankError("Ce joueur n'a pas de compte Buckme ouvert.");
    return p.account_number;
}

function transfer(who, { playerId, toAccount, amountCents, note }) {
    const { account: b } = requireOpen(who, "transfers");
    const to = recipient({ playerId, toAccount });
    const out = b.plan === "pro"
        ? bank.transfer({ discordId: who.actorId, fromCompany: true, toAccount: to, amountCents, note })
        : corporate.transfer({ companyId: b.id, discordId: who.actorId, toAccount: to, amountCents, note });
    return { name: out.target.name, to: out.target.row.account_number, from: b.accountNumber };
}

// Nom du titulaire, à vérifier avant d'envoyer
function lookup(who, number) {
    requireOpen(who, "transfers");
    const found = bank.findAccount(number);
    if (!found) throw new BankError("Ce numéro de compte n'existe pas.");
    return { name: found.name };
}

// in : caisse -> compte ; out : compte -> caisse. amount en dollars entiers.
function moveTill(who, op, amount) {
    const { account: b, worker } = requireOpen(who, "owner");
    if (!worker.isBoss) throw new BankError("Seul le patron déplace l'argent de la caisse.");
    const dollars = Number(amount);
    if (!Number.isInteger(dollars) || dollars < 1 || dollars > MAX_TILL) throw new BankError(`Montant invalide (entre 1 $ et ${bank.formatMoney(MAX_TILL * 100)}).`);
    const cents = dollars * 100;
    const toBank = op === "in";
    const c = worker.company;
    return transaction(() => {
        const target = bank.findAccount(b.accountNumber);
        const problem = toBank ? bank.ceilingError(target, cents) : bank.frozenError(target);
        if (problem) throw new BankError(problem);
        if (!toBank && bank.balanceOf(target) < cents) throw new BankError(`Le compte n'a que ${bank.formatMoney(bank.balanceOf(target))}.`);
        const label = PLAN_LABELS[b.plan];
        invoices.moveFunds(c.id, toBank ? -cents : cents, toBank ? "to_account" : "from_account", toBank ? `Déposé sur ${label}` : `Retiré de ${label}`, who.actorId);
        bank.applyMovement(target, toBank ? cents : -cents, {
            type: toBank ? "transfer_in" : "transfer_out", label: `Caisse de ${c.name}`, counterpartName: c.name,
            note: toBank ? "Dépôt de la caisse" : "Retour en caisse", byId: String(who.actorId), byName: company.nameOf(who.actorId) || ""
        });
        return { amount: cents, account: b.accountNumber };
    });
}

function payBill(who, billId) {
    const { account: b } = requireOpen(who, "owner");
    const out = business.payInvoice(Number(billId), { byId: String(who.actorId), byName: company.nameOf(who.actorId) || "", payerCheck: (i) => i.payer_account === b.accountNumber });
    return { invoice: out.invoice, account: b.accountNumber };
}

module.exports = { PLAN_LABELS, summary, view, unlock, lock, choose, transfer, lookup, moveTill, payBill };
