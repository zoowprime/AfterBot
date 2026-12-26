// =========================================
// VDPD : COMPTE BANCAIRE
// -----------------------------------------
// Le compte et la caisse du VDPD sont le même argent (farm_funds, src/farm/invoices.js) : les amendes et les
// virements y arrivent, les commandes d'équipement (menottes, armes…) en partent.
// Le numéro à 10 chiffres est créé une fois pour toutes ; n'importe quel joueur peut y faire un virement
// depuis Buckme. Deputy Chief et Chief of Police font des virements vers les joueurs (salaires, primes).
// La banque reconnaît ce compte par bank.registerServiceAccounts (src/economy/bank.js).
// =========================================

const { db, transaction } = require("../database/db");
const bank = require("../economy/bank");
const company = require("../company/company");
const invoices = require("../farm/invoices");
const police = require("./police");

const { CompanyError } = company;

db.exec(`
    CREATE TABLE IF NOT EXISTS service_accounts (
        company_id     INTEGER PRIMARY KEY,
        account_number TEXT NOT NULL UNIQUE,
        created_at     INTEGER NOT NULL
    );
`);

const taken = (number) => Boolean(db.prepare("SELECT 1 FROM service_accounts WHERE account_number = ?").get(number));

bank.registerServiceAccounts({
    taken,
    find(number) {
        const row = db.prepare(`SELECT a.*, c.name, c.id FROM service_accounts a JOIN rp_companies c ON c.id = a.company_id WHERE a.account_number = ? AND c.sector = ?`).get(number, police.SECTOR);
        return row ? { id: row.id, account_number: row.account_number, name: row.name, balance: invoices.balanceOf(row.id) } : null;
    },
    move(row, delta, entry) {
        const from = entry.counterpartName || entry.label || "";
        const note = entry.note ? ` : ${entry.note}` : "";
        invoices.moveFunds(row.id, delta, delta > 0 ? "transfer_in" : "transfer_out", `${delta > 0 ? "Virement de" : "Virement à"} ${from}${note}`, entry.byId || "");
    }
});

function numberOf(c) {
    const row = db.prepare("SELECT account_number FROM service_accounts WHERE company_id = ?").get(c.id);
    if (row) return row.account_number;
    const number = bank.newAccountNumber();
    db.prepare("INSERT INTO service_accounts (company_id, account_number, created_at) VALUES (?, ?, ?)").run(c.id, number, Date.now());
    return number;
}

function view(actorId) {
    const a = police.requireAgent(actorId);
    return { number: numberOf(a.company), name: a.company.name, balance: a.can.manage ? invoices.balanceOf(a.company.id) : null, ledger: a.can.manage ? invoices.ledger(a.company.id, 30) : [] };
}

function transfer({ actorId, targetId, amount, note }) {
    const a = police.requireAgent(actorId, "account");
    const n = Number(amount);
    if (!Number.isInteger(n) || n < 1 || n > 1_000_000) throw new CompanyError("Montant invalide.");
    const to = bank.getPlayer(String(targetId || ""));
    if (!to) throw new CompanyError("Choisis un joueur.");
    if (!to.buckme_unlocked) throw new CompanyError("Le compte Buckme de ce joueur n'est pas ouvert.");
    return transaction(() => {
        const from = bank.findAccount(numberOf(a.company));
        const target = { kind: "player", row: to, name: bank.fullName(to) };
        const problem = bank.ceilingError(target, n * 100);
        if (problem) throw new CompanyError(problem);
        const text = String(note || "").trim().slice(0, 120);
        const entry = { note: text, byId: String(actorId), byName: company.nameOf(actorId) || "" };
        bank.applyMovement(from, -n * 100, { ...entry, type: "transfer_out", label: target.name, counterpartName: target.name, counterpartAccount: to.account_number });
        bank.applyMovement(target, n * 100, { ...entry, type: "transfer_in", label: a.company.name, counterpartName: a.company.name, counterpartAccount: from.row.account_number });
        return { id: to.discord_id, name: target.name, amount: n };
    });
}

module.exports = { numberOf, view, transfer };
