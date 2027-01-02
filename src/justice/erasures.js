// =========================================
// EFFACEMENT DU CASIER JUDICIAIRE
// -----------------------------------------
// Une personne demande d'effacer UNE ligne de son casier (src/police/files.js) ; un juge accepte ou refuse.
// Impossible tant que l'amende n'est pas payée ou que la prison n'est pas purgée. Une ligne refusée peut être redemandée
// après WAIT_MS.
// =========================================

const { db } = require("../database/db");
const company = require("../company/company");
const files = require("../police/files");
const court = require("./court");

const { CompanyError } = company;
const WAIT_MS = 7 * 24 * 3600_000;
const STATUS = { asked: "Chez le juge", accepted: "Acceptée", refused: "Refusée" };

db.exec(`
    CREATE TABLE IF NOT EXISTS court_erasures (
        id         INTEGER PRIMARY KEY AUTOINCREMENT,
        record_id  INTEGER NOT NULL,
        discord_id TEXT NOT NULL,
        reason     TEXT NOT NULL,
        status     TEXT NOT NULL DEFAULT 'asked',
        answer     TEXT NOT NULL DEFAULT '',
        at         INTEGER NOT NULL,
        decided_at INTEGER NOT NULL DEFAULT 0
    );
`);

const record = (id) => db.prepare("SELECT * FROM police_records WHERE id = ? AND erased_by = '' AND kind != 'note'").get(Number(id)) || null;
const last = (recordId) => db.prepare("SELECT * FROM court_erasures WHERE record_id = ? ORDER BY id DESC LIMIT 1").get(recordId) || null;
const unpaid = (r) => Boolean(r.invoice_id) && db.prepare("SELECT status FROM farm_invoices WHERE id = ?").get(r.invoice_id)?.status === "unpaid";
const toServe = (r) => Boolean(db.prepare("SELECT 1 FROM court_judgments WHERE record_id = ? AND jail_state = 'pending'").get(r.id));

// Mon casier, avec ce que j'ai demandé
const mine = (discordId) => files.recordsOf(discordId).map((r) => {
    const e = last(r.id);
    return { ...r, erasure: e ? { status: e.status, statusLabel: STATUS[e.status], answer: e.answer, again: e.status === "refused" && Date.now() > e.decided_at + WAIT_MS } : null };
});

function ask({ actorId, recordId, reason }) {
    court.requireCourt();
    const r = record(recordId);
    if (!r || r.suspect_id !== String(actorId)) throw new CompanyError("Cette ligne n'est plus à ton casier.");
    const e = last(r.id);
    if (e?.status === "asked") throw new CompanyError("Ta demande est déjà chez un juge.");
    if (e && Date.now() < e.decided_at + WAIT_MS) throw new CompanyError("Un juge a refusé : attends 7 jours avant de redemander.");
    if (unpaid(r)) throw new CompanyError("Paie d'abord ton amende.");
    if (toServe(r)) throw new CompanyError("Purge d'abord ta peine.");
    db.prepare("INSERT INTO court_erasures (record_id, discord_id, reason, at) VALUES (?, ?, ?, ?)").run(r.id, String(actorId), court.text(reason, 10, 400, "Raison"), Date.now());
}

const asked = () => db.prepare("SELECT * FROM court_erasures WHERE status = 'asked' ORDER BY id").all().filter((e) => record(e.record_id)).map((e) => {
    const r = record(e.record_id);
    return { id: e.id, name: court.nameOf(e.discord_id), reason: e.reason, at: e.at, title: r.title, recordAt: r.at, minutes: r.minutes, amount: r.amount, records: files.recordsOf(e.discord_id).length };
});

function decide({ actorId, erasureId, accept, answer }) {
    const a = court.requireMember(actorId, "judge");
    const e = db.prepare("SELECT * FROM court_erasures WHERE id = ? AND status = 'asked'").get(Number(erasureId));
    const r = e && record(e.record_id);
    if (!r) throw new CompanyError("Cette demande n'est plus à traiter.");
    if (e.discord_id === a.id) throw new CompanyError("C'est ton casier : un autre juge doit décider.");
    const text = court.text(answer, accept ? 0 : 3, 200, "Réponse");
    court.inTransaction(() => {
        db.prepare("UPDATE court_erasures SET status = ?, answer = ?, decided_at = ? WHERE id = ?").run(accept ? "accepted" : "refused", text, Date.now(), e.id);
        if (accept) files.eraseRaw(r, a.id);
    });
    return { id: e.discord_id, name: court.nameOf(e.discord_id), title: r.title, accept: Boolean(accept), answer: text };
}
const forgetRaw = (discordId) => db.prepare("DELETE FROM court_erasures WHERE discord_id = ?").run(String(discordId));

module.exports = { mine, ask, asked, decide, forgetRaw };
