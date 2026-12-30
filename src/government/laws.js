// =========================================
// LOIS DE LEONIDA
// -----------------------------------------
// voting   proposée par un membre ; tout le gouvernement vote
// passed   adoptée : le gouverneur (ou son vice) la signe ou la refuse
// active   signée : publique, numérotée, choisie par le VDPD pour une amende ou une cellule
// rejected vote perdu, ou refusée à la signature
// repealed abrogée, ou remplacée par une nouvelle version (elle reste lisible)
//
// Le vote se ferme quand la majorité est sûre, que tout le monde a voté, ou après VOTE_MS.
// À égalité ou sans vote, la loi est rejetée. Le résultat se calcule à la lecture : pas de minuterie.
// =========================================

const { db, transaction } = require("../database/db");
const company = require("../company/company");
const gov = require("./government");

const { CompanyError } = company;
const VOTE_MS = 24 * 3600_000;
const TITLE_MAX = 80;
const BODY_MAX = 3000;
const REASON_MAX = 200;
const FINE_MAX = 50_000;    // comme une amende du VDPD
const JAIL_MAX = 180;       // minutes, comme la cellule
const OPEN_MAX = 20;        // lois en cours de vote ou à signer

const CODES = [
    { id: "penal", label: "Code pénal", prefix: "P" },
    { id: "route", label: "Code de la route", prefix: "R" },
    { id: "commerce", label: "Code du commerce", prefix: "C" },
    { id: "sante", label: "Code de la santé", prefix: "S" },
    { id: "civil", label: "Code civil", prefix: "V" }
];
const CODE = new Map(CODES.map((c) => [c.id, c]));
const STATUS = { voting: "Vote en cours", passed: "À signer", active: "En vigueur", rejected: "Rejetée", repealed: "Abrogée" };

db.exec(`
    CREATE TABLE IF NOT EXISTS gov_laws (
        id           INTEGER PRIMARY KEY AUTOINCREMENT,
        code         TEXT NOT NULL,
        number       INTEGER NOT NULL DEFAULT 0,   -- donné à la signature, gardé d'une version à l'autre
        title        TEXT NOT NULL,
        body         TEXT NOT NULL,
        fine         INTEGER NOT NULL DEFAULT 0,   -- $
        jail         INTEGER NOT NULL DEFAULT 0,   -- minutes
        status       TEXT NOT NULL DEFAULT 'voting',
        replaces     INTEGER NOT NULL DEFAULT 0,   -- loi en vigueur que celle-ci modifie
        author_id    TEXT NOT NULL,
        created_at   INTEGER NOT NULL,
        signed_by    TEXT NOT NULL DEFAULT '',
        signed_at    INTEGER NOT NULL DEFAULT 0,
        ended_at     INTEGER NOT NULL DEFAULT 0,
        ended_reason TEXT NOT NULL DEFAULT ''
    );
    CREATE INDEX IF NOT EXISTS idx_gov_laws ON gov_laws(status, code, number);
    CREATE TABLE IF NOT EXISTS gov_votes (
        law_id     INTEGER NOT NULL,
        discord_id TEXT NOT NULL,
        yes        INTEGER NOT NULL,
        at         INTEGER NOT NULL,
        PRIMARY KEY (law_id, discord_id)
    );
`);

const numberOf = (r) => (r.number ? `${CODE.get(r.code)?.prefix || ""}-${r.number}` : "");
const rowOf = (id) => db.prepare("SELECT * FROM gov_laws WHERE id = ?").get(Number(id)) || null;

function lawOut(r) {
    return {
        id: r.id, code: r.code, codeLabel: CODE.get(r.code)?.label || r.code, number: numberOf(r), title: r.title, body: r.body,
        fine: r.fine, jail: r.jail, status: r.status, statusLabel: STATUS[r.status] || r.status, replaces: r.replaces || null,
        author: company.nameOf(r.author_id) || "Inconnu", createdAt: r.created_at,
        signedBy: r.signed_by ? company.nameOf(r.signed_by) || "Inconnu" : "", signedAt: r.signed_at || null,
        endedAt: r.ended_at || null, endedReason: r.ended_reason
    };
}

// Seules comptent les voix de ceux qui sont encore au gouvernement
function tally(r) {
    const team = new Set(gov.members());
    const votes = db.prepare("SELECT * FROM gov_votes WHERE law_id = ?").all(r.id).filter((v) => team.has(v.discord_id));
    const yes = votes.filter((v) => v.yes).length;
    return { yes, no: votes.length - yes, voters: team.size, votes };
}

function settle(now = Date.now()) {
    for (const r of db.prepare("SELECT * FROM gov_laws WHERE status = 'voting'").all()) {
        const t = tally(r);
        const sure = t.yes > t.voters / 2 || t.no >= t.voters / 2;
        if (!t.voters || (!sure && t.yes + t.no < t.voters && now < r.created_at + VOTE_MS)) continue;
        if (t.yes > t.no) db.prepare("UPDATE gov_laws SET status = 'passed' WHERE id = ?").run(r.id);
        else db.prepare("UPDATE gov_laws SET status = 'rejected', ended_at = ?, ended_reason = ? WHERE id = ?").run(now, `Vote : ${t.yes} pour, ${t.no} contre`, r.id);
    }
}

/* ---------- Pour tout le monde ---------- */

const active = () => db.prepare("SELECT * FROM gov_laws WHERE status = 'active' ORDER BY code, number").all().map(lawOut);
// Versions remplacées et lois abrogées : savoir quelle loi s'appliquait à une date
const past = () => db.prepare("SELECT * FROM gov_laws WHERE status = 'repealed' ORDER BY ended_at DESC LIMIT 100").all().map(lawOut);
// Pour le VDPD : juste ce qu'il faut pour remplir une amende ou une cellule
const articles = () => active().map(({ id, number, title, fine, jail, codeLabel }) => ({ id, number, title, fine, jail, codeLabel }));

/* ---------- Gouvernement ---------- */

function pending(actorId) {
    settle();
    return db.prepare("SELECT * FROM gov_laws WHERE status IN ('voting', 'passed') ORDER BY id DESC").all().map((r) => {
        const t = tally(r);
        const mine = t.votes.find((v) => v.discord_id === String(actorId));
        const old = r.replaces ? rowOf(r.replaces) : null;
        return { ...lawOut(r), yes: t.yes, no: t.no, voters: t.voters, mine: mine ? Boolean(mine.yes) : null, voteEnds: r.created_at + VOTE_MS, mineToDrop: r.author_id === String(actorId),
            replacesLabel: old ? `${numberOf(old)} ${old.title}` : "" };
    });
}
const rejected = () => db.prepare("SELECT * FROM gov_laws WHERE status = 'rejected' ORDER BY ended_at DESC LIMIT 15").all().map(lawOut);

function whole(value, max, what) {
    const n = Number(value || 0);
    if (!Number.isInteger(n) || n < 0 || n > max) throw new CompanyError(`${what} : nombre entier entre 0 et ${max.toLocaleString("fr-FR")}.`);
    return n;
}

function propose({ actorId, code, title, body, fine, jail, replaces }) {
    const a = gov.requireMember(actorId);
    settle();
    const t = String(title ?? "").replace(/\s+/g, " ").trim();
    const text = String(body ?? "").replace(/\r/g, "").trim();
    if (t.length < 3 || t.length > TITLE_MAX) throw new CompanyError(`Titre : 3 à ${TITLE_MAX} caractères.`);
    if (text.length < 10 || text.length > BODY_MAX) throw new CompanyError(`Texte de la loi : 10 à ${BODY_MAX} caractères.`);
    const old = replaces ? rowOf(replaces) : null;
    if (replaces && old?.status !== "active") throw new CompanyError("La loi à modifier n'est plus en vigueur.");
    const c = CODE.get(old ? old.code : String(code));
    if (!c) throw new CompanyError("Choisis le code où ranger la loi.");
    const amount = whole(fine, FINE_MAX, "Amende");
    const minutes = whole(jail, JAIL_MAX, "Cellule (minutes)");
    if (old && db.prepare("SELECT 1 FROM gov_laws WHERE replaces = ? AND status IN ('voting', 'passed')").get(old.id)) throw new CompanyError("Une modification de cette loi est déjà en cours.");
    if (db.prepare("SELECT COUNT(*) AS n FROM gov_laws WHERE status IN ('voting', 'passed')").get().n >= OPEN_MAX) throw new CompanyError(`${OPEN_MAX} lois en cours au plus : finis d'abord les votes et les signatures.`);
    return transaction(() => {
        const now = Date.now();
        const id = Number(db.prepare("INSERT INTO gov_laws (code, title, body, fine, jail, replaces, author_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
            .run(c.id, t, text, amount, minutes, old?.id || 0, a.id, now).lastInsertRowid);
        db.prepare("INSERT INTO gov_votes (law_id, discord_id, yes, at) VALUES (?, ?, 1, ?)").run(id, a.id, now); // l'auteur est pour
        settle(now);
        return lawOut(rowOf(id));
    });
}

function need(id, status, message) {
    settle();
    const r = rowOf(id);
    if (!r || r.status !== status) throw new CompanyError(message);
    return r;
}

function vote({ actorId, lawId, yes }) {
    const a = gov.requireMember(actorId);
    const r = need(lawId, "voting", "Le vote sur cette loi est fini.");
    db.prepare("INSERT INTO gov_votes (law_id, discord_id, yes, at) VALUES (?, ?, ?, ?) ON CONFLICT(law_id, discord_id) DO UPDATE SET yes = excluded.yes, at = excluded.at")
        .run(r.id, a.id, yes ? 1 : 0, Date.now());
    settle();
    return lawOut(rowOf(r.id));
}

// L'auteur retire sa proposition tant que le vote est ouvert
function drop({ actorId, lawId }) {
    const a = gov.requireMember(actorId);
    const r = need(lawId, "voting", "Le vote sur cette loi est fini.");
    if (r.author_id !== a.id) throw new CompanyError("Seul l'auteur peut retirer sa proposition.");
    db.prepare("UPDATE gov_laws SET status = 'rejected', ended_at = ?, ended_reason = 'Retirée par son auteur' WHERE id = ?").run(Date.now(), r.id);
    return lawOut(rowOf(r.id));
}

function sign({ actorId, lawId }) {
    const a = gov.requireMember(actorId, "sign");
    const r = need(lawId, "passed", "Cette loi n'est pas à signer.");
    return transaction(() => {
        const now = Date.now();
        const old = r.replaces ? rowOf(r.replaces) : null;
        const replacing = old?.status === "active";
        const number = old?.number || db.prepare("SELECT COALESCE(MAX(number), 0) + 1 AS n FROM gov_laws WHERE code = ?").get(r.code).n;
        if (replacing) db.prepare("UPDATE gov_laws SET status = 'repealed', ended_at = ?, ended_reason = 'Remplacée par une nouvelle version' WHERE id = ?").run(now, old.id);
        db.prepare("UPDATE gov_laws SET status = 'active', number = ?, signed_by = ?, signed_at = ? WHERE id = ?").run(number, a.id, now, r.id);
        const law = lawOut(rowOf(r.id));
        company.log(a.company.id, "law", { actorId, note: `${law.number} ${law.title}` });
        return { ...law, changed: replacing };
    });
}

const reasonOf = (reason) => {
    const text = String(reason ?? "").trim().slice(0, REASON_MAX);
    if (text.length < 3) throw new CompanyError("Indique le motif.");
    return text;
};

function refuse({ actorId, lawId, reason }) {
    gov.requireMember(actorId, "sign");
    const text = reasonOf(reason);
    const r = need(lawId, "passed", "Cette loi n'est pas à signer.");
    db.prepare("UPDATE gov_laws SET status = 'rejected', ended_at = ?, ended_reason = ? WHERE id = ?").run(Date.now(), `Refusée à la signature : ${text}`, r.id);
    return lawOut(rowOf(r.id));
}

function endRaw(lawId, text) {
    const r = need(lawId, "active", "Cette loi n'est plus en vigueur.");
    db.prepare("UPDATE gov_laws SET status = 'repealed', ended_at = ?, ended_reason = ? WHERE id = ?").run(Date.now(), text, r.id);
    return lawOut(rowOf(r.id));
}
function repeal({ actorId, lawId, reason }) {
    const a = gov.requireMember(actorId, "sign");
    const law = endRaw(lawId, reasonOf(reason));
    company.log(a.company.id, "law", { actorId, note: `${law.number} abrogée` });
    return law;
}
// Staff : une loi contraire au règlement du serveur
const staffRepeal = ({ lawId, reason }) => endRaw(lawId, `Annulée par le staff : ${reasonOf(reason)}`);

// Pastille de la tablette : mes votes à donner, et mes signatures
function waiting(a) {
    return pending(a.id).filter((l) => (l.status === "voting" ? l.mine === null : a.can.sign)).length;
}

module.exports = { VOTE_MS, TITLE_MAX, BODY_MAX, FINE_MAX, JAIL_MAX, CODES, active, past, articles, pending, rejected, propose, vote, drop, sign, refuse, repeal, staffRepeal, waiting, settle };
