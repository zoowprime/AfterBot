// =========================================
// LE COFFRE DE LA BANQUE (son argent à elle)
// -----------------------------------------
// Règle de Lenzo : la banque démarre avec 50 millions, et l'argent tourne.
// Tout ce que la banque verse sort du coffre (crédits, tirages, affacturage, intérêts,
// dépôts faits par un banquier) ; tout ce qu'elle encaisse y rentre (remboursements,
// abonnements, commissions, retraits faits par un banquier, liquide déposé).
// Coffre vide : l'opération est refusée.
//
// Ce n'est PAS :
//   - l'argent des clients (leurs soldes, séquestres et placements restent à eux) ;
//   - la caisse de l'entreprise (farm_funds), que le patron peut reprendre.
// Les corrections faites depuis l'onglet Staff ne passent pas par le coffre.
// Montants en centimes.
// =========================================

const { db, transaction } = require("../database/db");
const inv = require("../inventory/inventory");

const START = 50_000_000_00;

db.exec(`
    CREATE TABLE IF NOT EXISTS bank_vault (
        id       INTEGER PRIMARY KEY CHECK (id = 1),
        balance  INTEGER NOT NULL CHECK (balance >= 0)
    );
    CREATE TABLE IF NOT EXISTS bank_vault_moves (
        id             INTEGER PRIMARY KEY AUTOINCREMENT,
        at             INTEGER NOT NULL,
        amount         INTEGER NOT NULL,             -- positif : entre au coffre
        balance_after  INTEGER NOT NULL,
        label          TEXT NOT NULL DEFAULT '',
        by_name        TEXT NOT NULL DEFAULT ''
    );
`);
// Une seule fois : la ligne reste, même si l'entreprise ferme puis rouvre
if (db.prepare("INSERT OR IGNORE INTO bank_vault (id, balance) VALUES (1, ?)").run(START).changes) {
    db.prepare("INSERT INTO bank_vault_moves (at, amount, balance_after, label) VALUES (?, ?, ?, 'Capital de départ')").run(Date.now(), START, START);
}

const balance = () => db.prepare("SELECT balance FROM bank_vault WHERE id = 1").get().balance;

// Chargé ici : bank.js charge ce fichier
const refuse = (message) => {
    const { BankError } = require("./bank");
    return new BankError(message);
};

// À appeler dans la même transaction que le mouvement du compte client
function moveRaw(cents, label, byName = "") {
    if (!cents) return;
    if (!Number.isSafeInteger(cents)) throw refuse("Montant invalide.");
    const after = balance() + cents;
    if (after < 0) {
        const { formatMoney } = require("./bank");
        throw refuse(`Le coffre de la banque n'a que ${formatMoney(balance())} : impossible de verser ${formatMoney(-cents)}.`);
    }
    db.prepare("UPDATE bank_vault SET balance = ? WHERE id = 1").run(after);
    db.prepare("INSERT INTO bank_vault_moves (at, amount, balance_after, label, by_name) VALUES (?, ?, ?, ?, ?)")
        .run(Date.now(), cents, after, String(label || "").slice(0, 120), String(byName || "").slice(0, 80));
}

// Du liquide entre l'inventaire d'un banquier et le coffre (dollars entiers)
function cash({ discordId, dollars, deposit, note = "", byName }) {
    const n = Number(dollars);
    if (!Number.isSafeInteger(n) || n < 1 || n > START / 100) throw refuse("Montant invalide (en dollars entiers).");
    const reason = String(note).trim().slice(0, 80);
    if (!deposit && reason.length < 3) throw refuse("Indique pourquoi ce liquide sort du coffre.");
    return transaction(() => {
        if (deposit) inv.removeByItem(discordId, "argent", n, `Tu n'as que ${inv.formatCount(inv.countOf(discordId, "argent"))} $ en liquide sur toi.`);
        else inv.addRaw(discordId, "argent", n);
        inv.logHistory(discordId, deposit ? "vault_deposit" : "vault_withdraw", "argent", n, reason);
        moveRaw((deposit ? n : -n) * 100, `${deposit ? "Liquide déposé" : "Liquide sorti"}${reason ? ` · ${reason}` : ""}`, byName);
        return balance();
    });
}

const WEEK = 7 * 24 * 3_600_000;
function view() {
    const week = db.prepare(`
        SELECT COALESCE(SUM(MAX(amount, 0)), 0) AS inflow, COALESCE(SUM(MAX(-amount, 0)), 0) AS outflow
        FROM bank_vault_moves WHERE at >= ? AND label != 'Capital de départ'`).get(Date.now() - WEEK);
    return {
        balance: balance(),
        start: START,
        week: { in: week.inflow, out: week.outflow },
        moves: db.prepare("SELECT * FROM bank_vault_moves ORDER BY id DESC LIMIT 60").all()
            .map((m) => ({ id: m.id, at: m.at, amount: m.amount, balanceAfter: m.balance_after, label: m.label, by: m.by_name }))
    };
}

module.exports = { START, balance, moveRaw, cash, view };
