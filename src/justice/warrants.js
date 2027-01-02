// =========================================
// MANDATS : arrestation et perquisition
// -----------------------------------------
// Un agent du VDPD (Detective et plus) ou un procureur demande ; un juge signe ou refuse. Un juge peut aussi en
// délivrer un lui-même. Signé, il vaut VALID_MS. Un mandat d'arrêt met la personne sur la liste des recherchés.
// Rien n'est bloqué sans mandat dans le panel : c'est aux avocats de le faire valoir à l'audience.
// =========================================

const { db } = require("../database/db");
const company = require("../company/company");
const inv = require("../inventory/inventory");
const police = require("../police/police");
const files = require("../police/files");
const court = require("./court");

const { CompanyError } = company;
const VALID_MS = 72 * 3600_000;
const KINDS = { arrest: "Mandat d'arrêt", search: "Mandat de perquisition" };
const STATUS = { asked: "À signer", signed: "Signé", refused: "Refusé", done: "Exécuté", expired: "Expiré", cancelled: "Annulé" };

db.exec(`
    CREATE TABLE IF NOT EXISTS court_warrants (
        id         INTEGER PRIMARY KEY AUTOINCREMENT,
        kind       TEXT NOT NULL,
        target_id  TEXT NOT NULL,
        place      TEXT NOT NULL DEFAULT '',        -- perquisition : où
        reason     TEXT NOT NULL,
        status     TEXT NOT NULL DEFAULT 'asked',
        asked_by   TEXT NOT NULL,
        asked_at   INTEGER NOT NULL,
        judge_id   TEXT NOT NULL DEFAULT '',
        decided_at INTEGER NOT NULL DEFAULT 0,
        answer     TEXT NOT NULL DEFAULT '',
        done_by    TEXT NOT NULL DEFAULT ''
    );
    CREATE INDEX IF NOT EXISTS idx_court_warrants ON court_warrants(status, id);
`);

const numberOf = (w) => `M-${String(w.id).padStart(4, "0")}`;
const wantedText = (w) => `Mandat d'arrêt ${numberOf(w)}`;

function expire(now = Date.now()) {
    for (const w of db.prepare("SELECT * FROM court_warrants WHERE status = 'signed' AND decided_at < ?").all(now - VALID_MS)) {
        db.prepare("UPDATE court_warrants SET status = 'expired' WHERE id = ?").run(w.id);
        files.unwantedRaw(w.target_id, wantedText(w));
    }
}
const out = (w) => ({
    id: w.id, number: numberOf(w), kind: w.kind, kindLabel: KINDS[w.kind], targetId: w.target_id, target: court.nameOf(w.target_id), place: w.place, reason: w.reason, status: w.status, statusLabel: STATUS[w.status],
    askedBy: court.nameOf(w.asked_by), askedAt: w.asked_at, judge: court.nameOf(w.judge_id), decidedAt: w.decided_at || null, answer: w.answer, until: w.status === "signed" ? w.decided_at + VALID_MS : null, doneBy: court.nameOf(w.done_by)
});
// Un membre de la cour ou du VDPD visé par un mandat ne le voit pas avant la fin
function list(viewerId = "") {
    expire();
    return db.prepare("SELECT * FROM court_warrants WHERE target_id != ? OR status NOT IN ('asked', 'signed') ORDER BY status = 'asked' DESC, status = 'signed' DESC, id DESC LIMIT 50").all(String(viewerId)).map(out);
}
const waiting = () => db.prepare("SELECT COUNT(*) AS n FROM court_warrants WHERE status = 'asked'").get().n;
const row = (id, status) => {
    expire();
    const w = db.prepare("SELECT * FROM court_warrants WHERE id = ? AND status = ?").get(Number(id), status);
    if (!w) throw new CompanyError("Ce mandat a changé entre-temps.");
    return w;
};

function signRaw(w, judgeId, answer = "") {
    db.prepare("UPDATE court_warrants SET status = 'signed', judge_id = ?, decided_at = ?, answer = ? WHERE id = ?").run(judgeId, Date.now(), answer, w.id);
    if (w.kind === "arrest") files.wantedRaw(w.target_id, judgeId, `${wantedText(w)} : ${w.reason}`.slice(0, 200));
}

function ask({ actorId, kind, targetId, place, reason }) {
    court.requireCourt();
    const member = court.memberOf(actorId);
    if (!member?.can.judge && !member?.can.prosecute) police.requireAgent(actorId, "wanted");
    if (!Object.hasOwn(KINDS, kind)) throw new CompanyError("Choisis le type de mandat.");
    const target = inv.getCharacter(String(targetId || ""));
    if (!target) throw new CompanyError("Choisis la personne visée.");
    if (target.discord_id === String(actorId)) throw new CompanyError("Tu ne peux pas viser ta propre personne.");
    const where = kind === "search" ? court.text(place, 3, 120, "Lieu de la perquisition") : "";
    const why = court.text(reason, 10, 600, "Motif");
    if (db.prepare("SELECT 1 FROM court_warrants WHERE target_id = ? AND kind = ? AND place = ? AND status = 'asked'").get(target.discord_id, kind, where)) throw new CompanyError("Un mandat identique attend déjà un juge.");
    return court.inTransaction(() => {
        const id = Number(db.prepare("INSERT INTO court_warrants (kind, target_id, place, reason, asked_by, asked_at) VALUES (?, ?, ?, ?, ?, ?)").run(kind, target.discord_id, where, why, String(actorId), Date.now()).lastInsertRowid);
        const w = row(id, "asked");
        if (member?.can.judge) signRaw(w, String(actorId));
        return out(db.prepare("SELECT * FROM court_warrants WHERE id = ?").get(id));
    });
}

function decide({ actorId, warrantId, sign, answer = "" }) {
    const a = court.requireMember(actorId, "judge");
    const w = row(warrantId, "asked");
    if (w.target_id === a.id) throw new CompanyError("Ce mandat te vise : un autre juge doit décider.");
    const text = court.text(answer, sign ? 0 : 3, 200, "Motif");
    court.inTransaction(() => {
        if (sign) signRaw(w, a.id, text);
        else db.prepare("UPDATE court_warrants SET status = 'refused', judge_id = ?, decided_at = ?, answer = ? WHERE id = ?").run(a.id, Date.now(), text, w.id);
    });
    return { ...out(db.prepare("SELECT * FROM court_warrants WHERE id = ?").get(w.id)), askedById: w.asked_by };
}

// Exécuté par la police, ou annulé par un juge
function close({ actorId, warrantId, done }) {
    if (done) police.requireAgent(actorId, "wanted");
    else court.requireMember(actorId, "judge");
    const w = row(warrantId, "signed");
    db.prepare("UPDATE court_warrants SET status = ?, done_by = ? WHERE id = ?").run(done ? "done" : "cancelled", String(actorId), w.id);
    files.unwantedRaw(w.target_id, wantedText(w));
    return out(db.prepare("SELECT * FROM court_warrants WHERE id = ?").get(w.id));
}
const forgetRaw = (discordId) => db.prepare("DELETE FROM court_warrants WHERE target_id = ?").run(String(discordId));

module.exports = { KINDS, list, waiting, ask, decide, close, forgetRaw };
