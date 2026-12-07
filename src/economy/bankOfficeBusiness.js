// =========================================
// CATÉGORIE BANQUE — SERVICES AUX ENTREPRISES (côté banquier)
// Règles d'argent : bankBusiness.js. Ici : rang (Banquier senior et +),
// « pas sur son propre dossier » et le journal de la banque.
// =========================================

const bank = require("./bank");
const biz = require("./bankBusiness");
const office = require("./bankOffice");
const pilot = require("./bankPilot");

const { BankError, formatMoney } = bank;

function guard(actor, ownerId) {
    if (!actor.access?.can?.operate) throw new BankError("Ton rang à la banque ne permet pas cette opération (Banquier senior).");
    if (!actor.access?.staff && ownerId && String(actor.id) === String(ownerId)) {
        throw new BankError("Tu ne peux pas intervenir sur ta propre entreprise ou ta propre vente : demande à un autre banquier.");
    }
}

function money(value, label = "Montant") {
    const n = Number(String(value ?? "").replace(/\s/g, "").replace(",", "."));
    if (!Number.isFinite(n) || n <= 0) throw new BankError(`${label} invalide.`);
    return Math.round(n * 100);
}

function log(actor, action, { target, targetName, account = "", amount = 0, newValue = "", note = "" }) {
    office.audit(actor, { action, target, targetName, account, amount, newValue, note });
}

function payroll(actor, { key, op, discordId, role, salary, feePct, note }) {
    const b = biz.businessOf(key);
    guard(actor, b.ownerId);
    if (op === "set") {
        if (String(discordId) === String(actor.id) && !actor.access?.staff) throw new BankError("Tu ne peux pas fixer ton propre salaire.");
        const out = biz.setEmployee(key, { discordId, role, salaryCents: money(salary, "Salaire") });
        log(actor, "payroll_set", { target: b.ownerId, targetName: b.name, account: b.accountNumber, amount: money(salary), newValue: `Paie · ${bank.fullName(bank.getPlayer(discordId))}`, note });
        return { payroll: out, message: "Employé enregistré dans la paie." };
    }
    if (op === "remove") {
        const out = biz.removeEmployee(key, discordId);
        log(actor, "payroll_remove", { target: b.ownerId, targetName: b.name, account: b.accountNumber, newValue: "Employé retiré de la paie", note });
        return { payroll: out, message: "Employé retiré de la paie." };
    }
    if (op === "run") {
        const out = biz.runPayroll(key, { feePct, byName: actor.name });
        log(actor, "payroll_run", { target: b.ownerId, targetName: b.name, account: b.accountNumber, amount: out.total + out.fee,
            newValue: `${out.count} salaire(s) ${formatMoney(out.total)} + commission ${formatMoney(out.fee)}`, note });
        return { payroll: biz.payrollOf(key), run: out, message: `Paie versée : ${out.count} salaire(s), ${formatMoney(out.total)} + ${formatMoney(out.fee)} de commission.` };
    }
    throw new BankError("Action inconnue.");
}

function invoice(actor, { key, op, id, payer, amount, dueDays, motif, note }) {
    if (op === "create") {
        const b = biz.businessOf(key);
        guard(actor, b.ownerId);
        const inv = biz.createInvoice(key, { payer, amountCents: money(amount), dueDays, motif, byName: actor.name });
        log(actor, "invoice_create", { target: b.ownerId, targetName: b.name, account: b.accountNumber, amount: inv.amount, newValue: `Facture n°${inv.id} → ${inv.payerName}`, note: motif });
        return { invoice: inv, message: `Facture n°${inv.id} envoyée à ${inv.payerName}.` };
    }
    const current = biz.invoicesOf(key).find((i) => i.id === Number(id));
    if (!current) throw new BankError("Facture introuvable pour cette entreprise.");
    const b = biz.businessOf(key);
    guard(actor, b.ownerId);
    if (op === "collect") {
        const out = biz.payInvoice(id, { byName: actor.name });
        log(actor, "invoice_paid", { target: b.ownerId, targetName: b.name, account: b.accountNumber, amount: current.amount, newValue: `Facture n°${id} encaissée`, note });
        return { invoice: out.invoice, message: out.factored ? "Facture encaissée : l'argent revient à la banque (affacturage)." : `Facture encaissée, ${formatMoney(current.amount - out.fee)} versés à l'entreprise.` };
    }
    if (op === "factor") {
        const out = biz.factorInvoice(id, { byName: actor.name });
        log(actor, "invoice_factor", { target: b.ownerId, targetName: b.name, account: b.accountNumber, amount: out.paid, newValue: `Facture n°${id} affacturée`, note });
        return { invoice: out.invoice, message: `Affacturage : ${formatMoney(out.paid)} versés tout de suite à l'entreprise. La banque relance le client.` };
    }
    if (op === "cancel") {
        const out = biz.cancelInvoice(id, { byName: actor.name });
        log(actor, "invoice_cancel", { target: b.ownerId, targetName: b.name, account: b.accountNumber, newValue: `Facture n°${id} annulée`, note });
        return { invoice: out, message: "Facture annulée." };
    }
    throw new BankError("Action inconnue.");
}

function escrow(actor, { op, id, buyerId, seller, object, amount, feePct, keepFee, note }) {
    if (op === "create") {
        guard(actor, buyerId);
        if (!actor.access?.staff && String(seller) === String(actor.id)) throw new BankError("Tu es le vendeur : un autre banquier doit s'en occuper.");
        const e = biz.createEscrow({ buyerId, seller, object, amountCents: money(amount), feePct, byName: actor.name });
        log(actor, "escrow_create", { target: e.buyerId, targetName: e.buyerName, account: e.buyerAccount, amount: e.amount, newValue: `Séquestre n°${e.id} · ${e.object} → ${e.sellerName}`, note });
        return { escrow: e, message: `Séquestre n°${e.id} ouvert : ${formatMoney(e.amount)} bloqués chez la banque.` };
    }
    guard(actor, null);
    const release = op === "release";
    if (!release && op !== "cancel") throw new BankError("Action inconnue.");
    if (!release && String(note || "").trim().length < 3) throw new BankError("Indique pourquoi le séquestre est annulé.");
    const e = biz.closeEscrow(id, { release, keepFee: Boolean(keepFee), byName: actor.name, note });
    log(actor, release ? "escrow_release" : "escrow_cancel", { target: e.buyerId, targetName: e.buyerName, account: e.buyerAccount, amount: e.amount,
        newValue: `Séquestre n°${e.id} ${release ? `libéré à ${e.sellerName}` : "annulé, acheteur remboursé"}`, note });
    return { escrow: e, message: release ? `Fonds libérés : ${formatMoney(e.amount - e.fee)} pour ${e.sellerName}, ${formatMoney(e.fee)} de commission.` : "Séquestre annulé, l'acheteur est remboursé." };
}

function creditLine(actor, { key, op, limit, rate, amount, note }) {
    const b = biz.businessOf(key);
    guard(actor, b.ownerId);
    if (op === "set" || op === "close") {
        const line = biz.setCreditLine(key, { limitCents: op === "set" ? Math.round(Number(String(limit ?? "").replace(",", ".")) * 100) : 0, rate, closed: op === "close", byName: actor.name });
        log(actor, op === "close" ? "credit_line_close" : "credit_line_set", { target: b.ownerId, targetName: b.name, account: b.accountNumber, amount: line?.limit || 0,
            newValue: line ? `Ligne de trésorerie ${formatMoney(line.limit)} à ${line.rate} %/sem.` : "Ligne fermée", note });
        return { line, message: line ? `Ligne de trésorerie : plafond ${formatMoney(line.limit)}, ${line.rate} % par semaine sur l'utilisé.` : "Ligne de trésorerie fermée." };
    }
    if (op === "draw" || op === "repay") {
        const cents = money(amount);
        if (op === "draw") pilot.checkCrisis(actor, "un tirage de trésorerie");
        const line = biz.moveCreditLine(key, { draw: op === "draw", amountCents: cents, byName: actor.name });
        log(actor, op === "draw" ? "credit_line_draw" : "credit_line_repay", { target: b.ownerId, targetName: b.name, account: b.accountNumber, amount: cents, newValue: `Utilisé ${formatMoney(line.used)} / ${formatMoney(line.limit)}`, note });
        return { line, message: op === "draw" ? `${formatMoney(cents)} débloqués sur la ligne.` : "Remboursement enregistré sur la ligne." };
    }
    throw new BankError("Action inconnue.");
}

module.exports = { payroll, invoice, escrow, creditLine };
