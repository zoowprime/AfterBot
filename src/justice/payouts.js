// =========================================
// JUSTICE : ce que la cour doit reverser à quelqu'un
// -----------------------------------------
// damages  dommages et intérêts : la facture payée par le condamné entre en caisse, puis part à la victime
// fee      avocat commis d'office, au jugement      bail    caution rendue      refund  amende d'un jugement annulé
// Chaque versement est tenté tout de suite. S'il est impossible (caisse vide, pas de compte Buckme, plafond),
// il reste dû et le greffe le relance depuis l'app Caisse.
// =========================================

const { db } = require("../database/db");
const bank = require("../economy/bank");
const company = require("../company/company");
const invoices = require("../farm/invoices");
const court = require("./court");

const { CompanyError } = company;
const KINDS = { damages: "Dommages et intérêts", fee: "Avocat commis d'office", bail: "Caution rendue", refund: "Amende remboursée" };

db.exec(`
    CREATE TABLE IF NOT EXISTS court_payouts (
        id      INTEGER PRIMARY KEY AUTOINCREMENT,
        kind    TEXT NOT NULL,
        to_id   TEXT NOT NULL,
        dollars INTEGER NOT NULL,
        label   TEXT NOT NULL,
        at      INTEGER NOT NULL,
        paid_at INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS idx_court_payouts ON court_payouts(paid_at, id);
`);

// Renvoie '' si c'est payé, sinon pourquoi ça attend. Dans une transaction.
function payRaw(p, actorId = "") {
    const c = court.theCompany();
    if (!c) return "La cour est fermée.";
    const row = bank.getPlayer(p.to_id);
    if (!row?.buckme_unlocked) return "Pas de compte Buckme ouvert.";
    const target = { kind: "player", row };
    const cents = p.dollars * 100;
    const problem = bank.frozenError(target) || bank.ceilingError(target, cents);
    if (problem) return problem;
    if (invoices.balanceOf(c.id) < cents) return "La caisse de la cour est trop basse.";
    invoices.moveFunds(c.id, -cents, "court", `${KINDS[p.kind]} · ${court.nameOf(p.to_id)}`, actorId);
    bank.applyMovement(target, cents, { type: "transfer_in", label: c.name, counterpartName: c.name, note: p.label });
    db.prepare("UPDATE court_payouts SET paid_at = ? WHERE id = ?").run(Date.now(), p.id);
    return "";
}

function oweRaw({ kind, toId, dollars, label }) {
    if (!dollars) return;
    const id = Number(db.prepare("INSERT INTO court_payouts (kind, to_id, dollars, label, at) VALUES (?, ?, ?, ?, ?)").run(kind, String(toId), dollars, label, Date.now()).lastInsertRowid);
    payRaw(db.prepare("SELECT * FROM court_payouts WHERE id = ?").get(id));
}

function pay({ actorId, payoutId }) {
    court.requireMember(actorId, "desk");
    return court.inTransaction(() => {
        const p = db.prepare("SELECT * FROM court_payouts WHERE id = ? AND paid_at = 0").get(Number(payoutId));
        if (!p) throw new CompanyError("C'est déjà versé.");
        const problem = payRaw(p, actorId);
        if (problem) throw new CompanyError(problem);
        return { id: p.to_id, name: court.nameOf(p.to_id), dollars: p.dollars };
    });
}

const due = () => db.prepare("SELECT * FROM court_payouts WHERE paid_at = 0 ORDER BY id").all()
    .map((p) => ({ id: p.id, kind: KINDS[p.kind], name: court.nameOf(p.to_id), dollars: p.dollars, label: p.label, at: p.at }));
const forgetRaw = (discordId) => db.prepare("DELETE FROM court_payouts WHERE to_id = ? AND paid_at = 0").run(String(discordId));

module.exports = { oweRaw, pay, due, forgetRaw };
