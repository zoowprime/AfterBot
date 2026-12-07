// =========================================
// TÉLÉPHONE — BUCKME REGROUPE TOUT
// -----------------------------------------
// L'app Buckme montre au joueur, en un seul endroit :
//   - ses autres comptes (Buckme Pro, Impérial) pour passer de l'un à l'autre ;
//   - ses cartes (Buck Me, IMPERIAL NOIR, SOVEREIGN) ;
//   - ses crédits (échéancier, payer une échéance en avance) ;
//   - les factures qu'il doit payer, et ses ventes sous séquestre ;
//   - son Score Buck.
// Les codes d'accès restent demandés par Buckme Pro et Impérial eux-mêmes.
// =========================================

const bank = require("../economy/bank");
const imperial = require("../economy/imperial");
const imperialCompanies = require("../economy/imperialCompanies");
const loans = require("../economy/bankLoans");
const business = require("../economy/bankBusiness");
const officeCards = require("../economy/bankOfficeCards");
const pilot = require("../economy/bankPilot");
const live = require("./live");

function loanOut(l) {
    return {
        id: l.id,
        title: l.title,
        productLabel: l.productLabel,
        accountNumber: l.accountNumber,
        principal: l.principal,
        totalDue: l.totalDue,
        paid: l.paid,
        penalties: l.penalties,
        remaining: l.remaining,
        dueNow: l.dueNow,
        next: l.next,
        health: l.health,
        lateDays: l.lateDays,
        status: l.status,
        statusLabel: l.statusLabel,
        collateral: l.collateral,
        startedAt: l.startedAt,
        closedAt: l.closedAt,
        installments: l.installments
    };
}

function cardPhoneOut(c) {
    return {
        key: c.key, family: c.family, typeName: c.typeName, tone: c.tone, last4: c.last4, expires: c.expires,
        account: c.account, holderName: c.holderName, secondary: c.secondary, status: c.status, statusLabel: c.statusLabel,
        usable: c.usable, payLimit: c.payLimit, withdrawLimit: c.withdrawLimit, payLeft: c.payLeft, withdrawLeft: c.withdrawLeft
    };
}

function registerPhoneBankRoutes(app, { auth, handle, notifyAccount }) {
    function bankOut(id) {
        const link = bank.getCompanyFor(id);
        const imp = imperial.getClient(id);
        const score = pilot.scoreOf(id);
        return {
            accounts: {
                pro: link ? { name: link.company.name, role: link.role } : null,
                imperial: imp && imp.status !== "revoked" ? { status: imp.status } : null,
                corporate: imperialCompanies.companiesFor(id).filter((l) => l.company.status !== "revoked").map((l) => ({ name: l.company.name }))
            },
            cards: officeCards.cardsOf(id).map(cardPhoneOut),
            // Les brouillons et annulés restent côté banque
            loans: loans.loansOf(id).filter((l) => ["active", "paid", "seized"].includes(l.status)).map(loanOut),
            invoices: business.invoicesToPay(id),
            escrows: business.escrowsOf(id).filter((e) => e.status === "held"),
            score: { value: score.value, grade: score.grade }
        };
    }

    app.get("/api/bank/me", auth, handle((req, res) => {
        res.json(bankOut(req.player.discord_id));
    }));

    // Payer une facture reçue (depuis son compte, ou celui de son entreprise s'il en est le patron)
    app.post("/api/bank/invoices/:id/pay", auth, handle((req, res) => {
        const id = req.player.discord_id;
        const invoiceId = Number(req.params.id);
        if (!Number.isInteger(invoiceId) || invoiceId <= 0) throw new bank.BankError("Facture introuvable.");
        const mine = new Set(business.businessesOf(id).map((b) => b.accountNumber));
        const out = business.payInvoice(invoiceId, {
            byName: bank.fullName(req.player),
            byId: id,
            payerCheck: (i) => i.payer_id === id || mine.has(i.payer_account)
        });
        notifyAccount(out.invoice.issuerAccount);
        live.emit([id], "bank", {});
        res.json({ ok: true, message: "Facture payée.", ...bankOut(id) });
    }));

    // Payer une échéance de son crédit en avance (ou ce qui est dû)
    app.post("/api/bank/loans/:id/repay", auth, handle((req, res) => {
        const id = req.player.discord_id;
        const loan = loans.requireLoan(Number(req.params.id));
        if (loan.client_id !== id) throw new bank.BankError("Ce crédit n'est pas à toi.");
        const amountCents = req.body?.amountCents ? Number(req.body.amountCents) : null;
        loans.repay(loan.id, { amountCents, byName: bank.fullName(req.player), note: "Payé depuis Buckme" });
        live.emit([id], "bank", {});
        res.json({ ok: true, message: "Paiement enregistré.", ...bankOut(id) });
    }));
}

module.exports = { registerPhoneBankRoutes };
