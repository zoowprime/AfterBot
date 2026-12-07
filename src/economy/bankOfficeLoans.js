// =========================================
// CATÉGORIE BANQUE — CRÉDITS, RETARDS, SAISIES, LISTE NOIRE (côté banquier)
// -----------------------------------------
// Les règles d'argent sont dans bankLoans.js ; ici : qui a le droit, et le journal.
//   Conseiller      : simuler, préparer un contrat (rien n'est versé), annuler un brouillon
//   Banquier senior : verser, prélever, pénalités / mise en demeure, gel des pénalités,
//                     modifier, remettre une dette, saisir, mettre sur la liste noire
//   Directeur       : forcer une saisie avant 72 h, retirer quelqu'un de la liste noire
// Un banquier n'agit jamais sur son propre dossier (le staff peut, pour tester).
// =========================================

const bank = require("./bank");
const loans = require("./bankLoans");
const office = require("./bankOffice");
const pilot = require("./bankPilot");

const { BankError, formatMoney } = bank;

function can(actor, perm) {
    return Boolean(actor.access?.can?.[perm]);
}

function need(actor, perm, what) {
    if (!can(actor, perm)) throw new BankError(`Ton rang à la banque ne permet pas de ${what}.`);
}

function notSelf(actor, clientId) {
    if (!actor.access?.staff && String(actor.id) === String(clientId)) {
        throw new BankError("Tu ne peux pas intervenir sur ton propre crédit : demande à un autre banquier.");
    }
}

function note(value, required, label = "le motif") {
    const t = String(value || "").trim().slice(0, 200);
    if (required && t.length < 3) throw new BankError(`Indique ${label}.`);
    return t;
}

function cents(value) {
    if (value === undefined || value === null || value === "") return null;
    const n = Number(String(value).replace(/\s/g, "").replace(",", "."));
    if (!Number.isFinite(n) || n < 0) throw new BankError("Montant invalide.");
    return Math.round(n * 100);
}

const label = (l) => `Crédit n°${l.id} · ${l.title}`;

function audit(actor, loan, action, { amount = 0, oldValue = "", newValue = "", note: n = "" } = {}) {
    office.audit(actor, {
        action, target: loan.client_id, targetName: loans.view(loan).clientName, account: loan.account_number,
        amount, oldValue, newValue: newValue || label(loan), note: n
    });
}

function simulate(actor, input) {
    need(actor, "view", "simuler un crédit");
    const sim = loans.simulate(input);
    const account = input.clientId ? loans.borrowerAccounts(input.clientId).find((a) => a.key === String(input.accountKey)) : null;
    return {
        ...sim,
        risk: input.clientId ? loans.riskOf(input.clientId, sim.principal) : null,
        // Conseils du bot : taux selon la santé de la banque et le Score Buck, capacité d'emprunt
        suggestion: account && input.product ? pilot.suggestRate(input.clientId, input.product, account.plan) : null,
        capacity: input.clientId ? pilot.capacityOf(input.clientId) : null,
        crisis: pilot.crisis().on
    };
}

function create(actor, input) {
    const draft = !can(actor, "operate") || Boolean(input.draft);
    need(actor, "view", "préparer un crédit");
    notSelf(actor, input.clientId);
    if (!draft) pilot.checkCrisis(actor, "verser un nouveau crédit");
    const loan = loans.create({ ...input, clientId: input.clientId, draft, byName: actor.name });
    audit(actor, loan, draft ? "loan_draft" : "loan_start", {
        amount: loan.principal,
        newValue: `${label(loan)} · ${formatMoney(loan.total_due)} à rembourser`,
        note: note(input.note, false)
    });
    return loans.view(loan);
}

function validate(actor, { loanId, signed, note: n }) {
    need(actor, "operate", "verser un crédit");
    const loan = loans.requireLoan(loanId);
    notSelf(actor, loan.client_id);
    pilot.checkCrisis(actor, "verser un nouveau crédit");
    const out = loans.validate(loan.id, { signed, byName: actor.name });
    audit(actor, out, "loan_start", { amount: out.principal, newValue: `${label(out)} · ${formatMoney(out.total_due)} à rembourser`, note: note(n, false) });
    return loans.view(out);
}

function repay(actor, { loanId, amount, note: n }) {
    need(actor, "operate", "prélever un remboursement");
    const loan = loans.requireLoan(loanId);
    notSelf(actor, loan.client_id);
    const out = loans.repay(loan.id, { amountCents: cents(amount), byName: actor.name, note: note(n, false) });
    audit(actor, out.loan, "loan_repay", { amount: out.amount, oldValue: formatMoney(loans.view(loan).remaining), newValue: `${label(out.loan)} · reste ${formatMoney(loans.view(out.loan).remaining)}`, note: note(n, false) });
    return { loan: loans.view(out.loan), amount: out.amount };
}

function penalty(actor, { loanId, amount, note: n }) {
    need(actor, "operate", "appliquer une pénalité");
    const loan = loans.requireLoan(loanId);
    notSelf(actor, loan.client_id);
    const out = loans.applyPenalty(loan.id, { amountCents: cents(amount), byName: actor.name, note: note(n, false) });
    audit(actor, out.loan, "loan_penalty", { amount: out.amount, newValue: `${label(out.loan)} · mise en demeure`, note: note(n, false) });
    return { loan: loans.view(out.loan), amount: out.amount };
}

function freeze(actor, { loanId, frozen, note: n }) {
    need(actor, "operate", "geler les pénalités");
    const loan = loans.requireLoan(loanId);
    notSelf(actor, loan.client_id);
    const motif = note(n, Boolean(frozen), "la raison (arrangement RP, absence…)");
    const out = loans.setPenaltiesFrozen(loan.id, Boolean(frozen), { byName: actor.name, note: motif });
    audit(actor, out, frozen ? "loan_freeze" : "loan_unfreeze", { note: motif });
    return loans.view(out);
}

function edit(actor, { loanId, shiftDays, remaining, collateral, collateralValue, clause, note: n }) {
    need(actor, "operate", "modifier un crédit");
    const loan = loans.requireLoan(loanId);
    notSelf(actor, loan.client_id);
    const motif = note(n, true, "le motif (accord RP)");
    const out = loans.edit(loan.id, { shiftDays, remaining, collateral, collateralValue, clause, byName: actor.name, note: motif });
    audit(actor, out.loan, "loan_edit", { newValue: `${label(out.loan)} · ${out.changes.join(" · ")}`, note: motif });
    return { loan: loans.view(out.loan), changes: out.changes };
}

function cancel(actor, { loanId, note: n }) {
    const loan = loans.requireLoan(loanId);
    need(actor, loan.status === "draft" ? "view" : "operate", loan.status === "draft" ? "annuler ce brouillon" : "remettre une dette");
    notSelf(actor, loan.client_id);
    const motif = note(n, loan.status !== "draft", "le motif de la remise");
    const out = loans.cancel(loan.id, { byName: actor.name, note: motif });
    audit(actor, out.loan, loan.status === "draft" ? "loan_cancel" : "loan_remit", { amount: out.remaining, note: motif });
    return { loan: loans.view(out.loan), remaining: out.remaining };
}

function seize(actor, { loanId, force, note: n }) {
    need(actor, "operate", "saisir un bien");
    if (force) need(actor, "plans", "forcer une saisie avant le délai de 72 h");
    const loan = loans.requireLoan(loanId);
    notSelf(actor, loan.client_id);
    const motif = note(n, Boolean(force), "pourquoi la saisie est forcée");
    const out = loans.seize(loan.id, { byName: actor.name, note: motif, force: Boolean(force) });
    audit(actor, out.loan, "loan_seize", { amount: out.remaining, newValue: `${label(out.loan)} · ${out.loan.collateral}`, note: motif });
    office.audit(actor, { action: "blacklist_add", target: loan.client_id, targetName: loans.view(loan).clientName, newValue: "Liste noire", note: `Saisie du crédit n°${loan.id}` });
    return { loan: loans.view(out.loan), notice: out.notice };
}

function blacklist(actor, { discordId, on, note: n }) {
    const id = String(discordId);
    if (on) need(actor, "operate", "mettre un client sur la liste noire");
    else need(actor, "plans", "retirer un client de la liste noire (Directeur)");
    notSelf(actor, id);
    if (!bank.getPlayer(id)) throw new BankError("Joueur introuvable.");
    const motif = note(n, true, on ? "la raison du fichage" : "pourquoi il est retiré de la liste");
    if (on && loans.blacklistOf(id)) throw new BankError("Ce client est déjà sur la liste noire.");
    if (!on && !loans.blacklistOf(id)) throw new BankError("Ce client n'est pas sur la liste noire.");
    loans.setBlacklisted(id, Boolean(on), { reason: motif, byName: actor.name });
    office.audit(actor, { action: on ? "blacklist_add" : "blacklist_remove", target: id, targetName: bank.fullName(bank.getPlayer(id)), newValue: on ? "Liste noire" : "Retiré de la liste noire", note: motif });
    return { on: Boolean(on) };
}

module.exports = { simulate, create, validate, repay, penalty, freeze, edit, cancel, seize, blacklist };
