// =========================================
// CANDIDATURES ET DOSSIERS : enregistrement et décisions
// -----------------------------------------
// Une seule demande en attente par joueur et par sorte. Un refus permet de recommencer.
// Les questions sont dans forms.js. Rôles Discord et messages privés : src/api/applicationRoutes.js.
// =========================================

const { db } = require("../database/db");
const { FORMS, readAnswers } = require("./forms");

db.exec(`
    CREATE TABLE IF NOT EXISTS applications (
        id             INTEGER PRIMARY KEY AUTOINCREMENT,
        kind           TEXT NOT NULL,
        discord_id     TEXT NOT NULL,
        username       TEXT NOT NULL DEFAULT '',
        display_name   TEXT NOT NULL DEFAULT '',
        answers        TEXT NOT NULL,
        status         TEXT NOT NULL DEFAULT 'pending', -- pending | accepted | refused | withdrawn
        comment        TEXT NOT NULL DEFAULT '',
        created_at     INTEGER NOT NULL,
        decided_at     INTEGER,
        decided_by     TEXT,
        decided_name   TEXT NOT NULL DEFAULT '',
        interviewed_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS idx_applications_status ON applications(status, kind, id);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_applications_waiting ON applications(discord_id, kind) WHERE status = 'pending';
`);

// Erreur « normale », montrée au joueur. fields : { champ: message }
class ApplicationError extends Error {
    constructor(message, fields = null) {
        super(message);
        this.fields = fields;
    }
}

const COMMENT_MAX = 1000;
const STATUS = { pending: "En attente", accepted: "Acceptée", refused: "Refusée", withdrawn: "Retirée" };

const getForm = (kind) => {
    if (!Object.hasOwn(FORMS, String(kind))) throw new ApplicationError("Dossier inconnu.");
    return FORMS[kind];
};
const row = (id) => db.prepare("SELECT * FROM applications WHERE id = ?").get(Number(id));

function titleOf(r, answers = JSON.parse(r.answers)) {
    return r.kind === "candidature" ? `${answers.prenom} ${answers.nom}` : answers.nom;
}

// staff : ajoute ce que seul le staff voit
function out(r, { staff = false } = {}) {
    const answers = JSON.parse(r.answers);
    return {
        id: r.id, kind: r.kind, title: titleOf(r, answers), answers, status: r.status, statusLabel: STATUS[r.status], comment: r.comment,
        createdAt: r.created_at, decidedAt: r.decided_at, interviewedAt: r.interviewed_at,
        ...(staff ? { discordId: r.discord_id, username: r.username, displayName: r.display_name, decidedBy: r.decided_name } : {})
    };
}

function submit({ kind, member, answers: raw }) {
    const form = getForm(kind);
    const id = String(member.id);
    const last = db.prepare("SELECT * FROM applications WHERE discord_id = ? AND kind = ? AND status IN ('pending', 'accepted') ORDER BY id DESC").get(id, form.id);
    if (last?.status === "pending") throw new ApplicationError("Tu as déjà une demande en attente de réponse.");
    if (last && form.id === "candidature") throw new ApplicationError("Ta candidature est déjà acceptée.");
    const { answers, errors } = readAnswers(form, raw);
    if (errors) throw new ApplicationError("Il manque des réponses, ou certaines sont à corriger.", errors);
    const { lastInsertRowid } = db.prepare("INSERT INTO applications (kind, discord_id, username, display_name, answers, created_at) VALUES (?, ?, ?, ?, ?, ?)")
        .run(form.id, id, member.username || "", member.displayName || "", JSON.stringify(answers), Date.now());
    return out(row(lastInsertRowid));
}

function withdraw({ id, discordId }) {
    const { changes } = db.prepare("UPDATE applications SET status = 'withdrawn' WHERE id = ? AND discord_id = ? AND status = 'pending'").run(Number(id), String(discordId));
    if (!changes) throw new ApplicationError("Cette demande a déjà une réponse.");
}

// La dernière demande de chaque sorte
function mine(discordId) {
    return Object.keys(FORMS)
        .map((kind) => db.prepare("SELECT * FROM applications WHERE discord_id = ? AND kind = ? ORDER BY id DESC LIMIT 1").get(String(discordId), kind))
        .filter(Boolean).map((r) => out(r));
}

function get(id, kinds) {
    const r = row(id);
    if (!r || !kinds.includes(r.kind)) throw new ApplicationError("Demande introuvable.");
    return r;
}

const marks = (list) => list.map(() => "?").join(", ");

// En attente : les plus anciennes d'abord. Traitées : les plus récentes d'abord
function list({ kinds, status }) {
    const pending = status === "pending";
    return db.prepare(`SELECT * FROM applications WHERE kind IN (${marks(kinds)}) AND status ${pending ? "= 'pending' ORDER BY id" : "IN ('accepted', 'refused') ORDER BY decided_at DESC"} LIMIT 200`)
        .all(...kinds).map((r) => out(r, { staff: true }));
}

const waiting = (kinds) => (kinds.length ? db.prepare(`SELECT COUNT(*) AS n FROM applications WHERE status = 'pending' AND kind IN (${marks(kinds)})`).get(...kinds).n : 0);

// Une demande déjà traitée peut changer de réponse (erreur, entretien coupé…), sauf si le joueur en a refait une
function decide({ id, kinds, accept, comment, staff }) {
    const r = get(id, kinds);
    if (r.discord_id === String(staff.id)) throw new ApplicationError("Tu ne peux pas répondre à ta propre demande.");
    if (r.status === "withdrawn") throw new ApplicationError("Le joueur a retiré cette demande.");
    const status = accept ? "accepted" : "refused";
    if (r.status === status) throw new ApplicationError(`Cette demande est déjà ${accept ? "acceptée" : "refusée"}.`);
    if (db.prepare("SELECT 1 FROM applications WHERE discord_id = ? AND kind = ? AND id > ?").get(r.discord_id, r.kind, r.id)) throw new ApplicationError("Le joueur a envoyé une demande plus récente.");
    const text = String(comment ?? "").replace(/\r/g, "").trim();
    if (!accept && text.length < 3) throw new ApplicationError("Explique le refus : le joueur reçoit ton commentaire.");
    if (text.length > COMMENT_MAX) throw new ApplicationError(`Commentaire : ${COMMENT_MAX} caractères au plus.`);
    db.prepare("UPDATE applications SET status = ?, comment = ?, decided_at = ?, decided_by = ?, decided_name = ?, interviewed_at = NULL WHERE id = ?")
        .run(status, text, Date.now(), String(staff.id), staff.displayName || "", r.id);
    return out(row(r.id), { staff: true });
}

// Entrée dans un vocal d'entretien
const markInterviewed = (discordId) => db.prepare("UPDATE applications SET interviewed_at = ? WHERE discord_id = ? AND kind = 'candidature' AND status = 'accepted' AND interviewed_at IS NULL")
    .run(Date.now(), String(discordId));
// Entretien à reprendre (coupure, mauvais salon) : le staff redonne le rôle
const reopenInterview = (id) => db.prepare("UPDATE applications SET interviewed_at = NULL WHERE id = ?").run(Number(id));

module.exports = { ApplicationError, COMMENT_MAX, submit, withdraw, mine, get, out, list, waiting, decide, markInterviewed, reopenInterview };
