// =========================================
// BARREAU DE LEONIDA : avocats, et avocats d'un dossier
// -----------------------------------------
// Pour exercer : travailler dans un cabinet (secteur « lawfirm ») ET être inscrit au barreau.
// L'avocat demande son inscription, le juge en chef l'accepte, la refuse, la suspend ou la rétablit.
//
// Dossier : une partie (accusé ou plaignant) choisit un avocat, ou demande un avocat commis d'office, que
// n'importe quel avocat du barreau peut prendre. Un avocat ne défend qu'un seul côté d'un dossier.
// Le client paie son avocat par facture (app Factures) ; le commis d'office est payé par la cour au jugement.
// =========================================

const { db } = require("../database/db");
const company = require("../company/company");
const presence = require("../session/presence");
const court = require("./court");

const { CompanyError } = company;
const SECTOR = "lawfirm";
const STATUS = { asked: "Inscription demandée", active: "Inscrit au barreau", refused: "Inscription refusée", suspended: "Suspendu" };

db.exec(`
    CREATE TABLE IF NOT EXISTS court_bar (
        discord_id TEXT PRIMARY KEY,
        number     INTEGER NOT NULL DEFAULT 0,      -- donné à la première inscription
        status     TEXT NOT NULL DEFAULT 'asked',   -- asked | active | refused | suspended
        reason     TEXT NOT NULL DEFAULT '',
        asked_at   INTEGER NOT NULL,
        decided_at INTEGER NOT NULL DEFAULT 0,
        decided_by TEXT NOT NULL DEFAULT ''
    );
    CREATE TABLE IF NOT EXISTS court_counsel (
        id         INTEGER PRIMARY KEY AUTOINCREMENT,
        case_id    INTEGER NOT NULL,
        side       TEXT NOT NULL,                   -- defense | plaintiff
        client_id  TEXT NOT NULL,
        lawyer_id  TEXT NOT NULL DEFAULT '',        -- vide : commis d'office pas encore trouvé
        office     INTEGER NOT NULL DEFAULT 0,
        status     TEXT NOT NULL DEFAULT 'asked',   -- asked | active | over
        at         INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_court_counsel ON court_counsel(case_id, status);
`);

const rowOf = (id) => db.prepare("SELECT * FROM court_bar WHERE discord_id = ?").get(String(id)) || null;
const firmOf = (id) => {
    const m = company.membershipOf(id);
    return m?.company.sector === SECTOR ? m.company : null;
};
const isLawyer = (id) => rowOf(id)?.status === "active" && Boolean(firmOf(id));
const numberText = (r) => (r.number ? `BL-${String(r.number).padStart(3, "0")}` : "");

function requireLawyer(id) {
    if (!firmOf(id)) throw new CompanyError("Il faut travailler dans un cabinet d'avocats.");
    if (rowOf(id)?.status !== "active") throw new CompanyError("Il faut être inscrit au barreau : demande-le au juge en chef, dans l'app Barreau.");
    return { id: String(id), firm: firmOf(id) };
}

const barOut = (r) => ({
    id: r.discord_id, name: court.nameOf(r.discord_id), number: numberText(r), firm: firmOf(r.discord_id)?.name || "", status: r.status, statusLabel: STATUS[r.status],
    reason: r.reason, askedAt: r.asked_at, decidedAt: r.decided_at || null, onDuty: presence.isActive(r.discord_id)
});
const mine = (id) => (rowOf(id) ? barOut(rowOf(id)) : null);
const list = () => db.prepare("SELECT * FROM court_bar ORDER BY number").all().map(barOut);
// Annuaire public : seulement ceux qui peuvent exercer
const lawyers = () => list().filter((l) => l.status === "active" && l.firm);
const waiting = () => list().filter((l) => l.status === "asked" && l.firm).length;
const activeIds = () => lawyers().map((l) => l.id);

function ask({ actorId }) {
    court.requireCourt();
    if (!firmOf(actorId)) throw new CompanyError("Il faut travailler dans un cabinet d'avocats.");
    const r = rowOf(actorId);
    if (r?.status === "asked") throw new CompanyError("Ta demande est déjà chez le juge en chef.");
    if (r?.status === "active") throw new CompanyError("Tu es déjà inscrit au barreau.");
    if (r?.status === "suspended") throw new CompanyError("Tu es suspendu : seul le juge en chef peut te rétablir.");
    db.prepare("INSERT INTO court_bar (discord_id, asked_at) VALUES (?, ?) ON CONFLICT(discord_id) DO UPDATE SET status = 'asked', reason = '', asked_at = excluded.asked_at").run(String(actorId), Date.now());
    return mine(actorId);
}

const MOVES = { accept: ["asked", "refused"], refuse: ["asked"], suspend: ["active"], restore: ["suspended"] };
function decide({ actorId, lawyerId, op, reason = "" }) {
    const a = court.requireMember(actorId, "bar");
    const r = rowOf(lawyerId);
    if (!r) throw new CompanyError("Cet avocat n'a rien demandé.");
    if (!Object.hasOwn(MOVES, op) || !MOVES[op].includes(r.status)) throw new CompanyError("Ce n'est plus possible : la situation de cet avocat a changé.");
    const good = op === "accept" || op === "restore";
    const why = good ? "" : court.text(reason, 3, 200, "Motif");
    const number = good && !r.number ? db.prepare("SELECT MAX(number) AS n FROM court_bar").get().n + 1 : r.number;
    db.prepare("UPDATE court_bar SET status = ?, number = ?, reason = ?, decided_at = ?, decided_by = ? WHERE discord_id = ?")
        .run(good ? "active" : op === "refuse" ? "refused" : "suspended", number, why, Date.now(), a.id, r.discord_id);
    return mine(r.discord_id);
}

/* ---------- Avocats d'un dossier ---------- */

const counselOf = (caseId) => db.prepare("SELECT * FROM court_counsel WHERE case_id = ? AND status != 'over' ORDER BY id").all(Number(caseId));
// Le côté que défend cet avocat dans ce dossier : defense | plaintiff | null
const sideOf = (caseId, lawyerId) => counselOf(caseId).find((c) => c.status === "active" && c.lawyer_id === String(lawyerId))?.side || null;
const counselOut = (c) => ({ id: c.id, side: c.side, lawyerId: c.lawyer_id, name: c.lawyer_id ? court.nameOf(c.lawyer_id) : "", firm: c.lawyer_id ? firmOf(c.lawyer_id)?.name || "" : "", office: Boolean(c.office), status: c.status });

// r : ligne du dossier, droits de la partie déjà vérifiés (cases.js)
function request({ r, side, clientId, lawyerId = "", office = false }) {
    if (counselOf(r.id).some((c) => c.side === side)) throw new CompanyError("Tu as déjà un avocat, ou une demande en cours. Retire-la d'abord.");
    const id = office ? "" : String(lawyerId || "");
    if (!office) {
        if (!isLawyer(id)) throw new CompanyError("Choisis un avocat inscrit au barreau.");
        checkFree(r, id, side);
    }
    db.prepare("INSERT INTO court_counsel (case_id, side, client_id, lawyer_id, office, at) VALUES (?, ?, ?, ?, ?, ?)").run(r.id, side, String(clientId), id, office ? 1 : 0, Date.now());
    return { lawyerId: id };
}
function checkFree(r, lawyerId, side) {
    if ([r.plaintiff_id, r.defendant_id, r.prosecutor_id, r.judge_id].includes(lawyerId)) throw new CompanyError("Cet avocat est déjà mêlé à l'affaire.");
    const other = sideOf(r.id, lawyerId);
    if (other && other !== side) throw new CompanyError("Cet avocat défend déjà l'autre partie.");
}

const open = (id) => db.prepare("SELECT * FROM court_counsel WHERE id = ? AND status = 'asked'").get(Number(id)) || null;
function answer({ actorId, counselId, accept, caseRow }) {
    const a = requireLawyer(actorId);
    const c = open(counselId);
    if (!c || (c.lawyer_id && c.lawyer_id !== a.id)) throw new CompanyError("Cette demande n'est plus à prendre.");
    if (!accept) {
        if (!c.lawyer_id) throw new CompanyError("Laisse simplement cette demande aux autres avocats.");
        db.prepare("UPDATE court_counsel SET status = 'over' WHERE id = ?").run(c.id);
        return c;
    }
    checkFree(caseRow, a.id, c.side);
    if (c.client_id === a.id) throw new CompanyError("Tu ne peux pas être ton propre avocat.");
    db.prepare("UPDATE court_counsel SET status = 'active', lawyer_id = ? WHERE id = ?").run(a.id, c.id);
    return { ...c, lawyer_id: a.id };
}
// L'avocat se retire, ou le client change d'avocat
function leave({ actorId, counselId }) {
    const c = db.prepare("SELECT * FROM court_counsel WHERE id = ? AND status != 'over'").get(Number(counselId));
    if (!c || ![c.client_id, c.lawyer_id].includes(String(actorId))) throw new CompanyError("Cette défense n'existe plus.");
    db.prepare("UPDATE court_counsel SET status = 'over' WHERE id = ?").run(c.id);
    return c;
}
// Demandes qu'un avocat peut prendre : les siennes, puis les commis d'office
const requestsFor = (id) => db.prepare(`SELECT c.* FROM court_counsel c JOIN court_cases k ON k.id = c.case_id
    WHERE c.status = 'asked' AND c.lawyer_id IN (?, '') AND c.client_id != ? AND k.status IN ('filed', 'open', 'scheduled', 'hearing') ORDER BY c.lawyer_id = '', c.id`).all(String(id), String(id));

function forgetRaw(discordId) {
    const id = String(discordId);
    db.prepare("DELETE FROM court_bar WHERE discord_id = ?").run(id);
    db.prepare("UPDATE court_counsel SET status = 'over' WHERE client_id = ? OR lawyer_id = ?").run(id, id);
}

module.exports = { SECTOR, isLawyer, requireLawyer, firmOf, mine, list, lawyers, waiting, activeIds, ask, decide, counselOf, counselOut, sideOf, request, answer, leave, requestsFor, forgetRaw };
