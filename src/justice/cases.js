// =========================================
// JUSTICE : plaintes, dossiers et audiences
// -----------------------------------------
// penal  la cour poursuit quelqu'un : plainte d'un joueur, dossier transmis par le VDPD, ou procureur de lui-même
// civil  un joueur en attaque un autre et demande de l'argent, sans prison ni amende
//
// filed      plainte à étudier : le procureur (pénal) ou le greffe (civil) ouvre le dossier ou le classe
// open       dossier ouvert : charges, avocats, pièces. L'accusé est prévenu à ce moment, pas avant
// scheduled  audience fixée, avec son juge
// hearing    audience en cours : le juge fait avancer les étapes (STAGES), tout le monde peut suivre le procès-verbal
// judged     jugement rendu (judgments.js)     dismissed  classé     withdrawn  plainte retirée
//
// Personne n'agit pour la cour dans un dossier où il est partie ou avocat, et le juge n'est jamais le procureur.
// Les pièces et le dossier ne sont lus que par la cour, les parties et leurs avocats.
// =========================================

const { db } = require("../database/db");
const company = require("../company/company");
const inv = require("../inventory/inventory");
const bus = require("../actions/panelBus");
const police = require("../police/police");
const laws = require("../government/laws");
const court = require("./court");
const bar = require("./bar");

const { CompanyError } = company;
const { nameOf, text } = court;
const LIMITS = { title: 80, facts: 1500, claim: 500_000, piece: 1500, pieceTitle: 80, say: 600, reason: 200, charges: 10, pieces: 40, filed: 3 };
const AHEAD_MS = 30 * 24 * 3600_000;    // une audience se fixe au plus 30 jours à l'avance
const KINDS = { penal: "Pénal", civil: "Civil" };
const STATUS = { filed: "Plainte à étudier", open: "Dossier ouvert", scheduled: "Audience fixée", hearing: "Audience en cours", judged: "Jugée", dismissed: "Classée", withdrawn: "Retirée" };
const ALIVE = ["filed", "open", "scheduled", "hearing"];
const STAGES = {
    penal: [
        { id: "opening", label: "Ouverture", text: "Le juge ouvre l'audience et présente l'affaire." },
        { id: "charges", label: "Lecture des charges", text: "Le procureur lit les faits. L'accusé dit s'il plaide coupable ou non coupable." },
        { id: "witnesses", label: "Victime et témoins", text: "Chacun raconte. Le procureur et la défense posent leurs questions." },
        { id: "prosecution", label: "Réquisitoire", text: "Le procureur demande une peine." },
        { id: "defense", label: "Plaidoirie", text: "La défense répond." },
        { id: "last", label: "Dernier mot", text: "L'accusé parle en dernier." },
        { id: "deliberation", label: "Délibéré", text: "Le juge réfléchit, puis rend son jugement." }
    ],
    civil: [
        { id: "opening", label: "Ouverture", text: "Le juge ouvre l'audience et présente le litige." },
        { id: "claim", label: "Demande", text: "Le plaignant explique ce qu'il demande, et pourquoi." },
        { id: "answer", label: "Réponse", text: "La personne attaquée répond." },
        { id: "witnesses", label: "Témoins", text: "Chaque partie fait entendre ses témoins." },
        { id: "last", label: "Conclusions", text: "Chaque partie résume sa position." },
        { id: "deliberation", label: "Délibéré", text: "Le juge réfléchit, puis rend son jugement." }
    ]
};

db.exec(`
    CREATE TABLE IF NOT EXISTS court_cases (
        id            INTEGER PRIMARY KEY AUTOINCREMENT,
        kind          TEXT NOT NULL,
        status        TEXT NOT NULL DEFAULT 'filed',
        title         TEXT NOT NULL,
        facts         TEXT NOT NULL,
        claim         INTEGER NOT NULL DEFAULT 0,       -- $ demandés par le plaignant
        filed_by      TEXT NOT NULL,                    -- plaignant, agent ou procureur
        source        TEXT NOT NULL DEFAULT 'player',   -- player | police | prosecutor
        plaintiff_id  TEXT NOT NULL DEFAULT '',
        defendant_id  TEXT NOT NULL DEFAULT '',         -- vide : personne inconnue
        prosecutor_id TEXT NOT NULL DEFAULT '',
        judge_id      TEXT NOT NULL DEFAULT '',
        charges       TEXT NOT NULL DEFAULT '[]',       -- [{ number, title, fine, jail }]
        plea          TEXT NOT NULL DEFAULT '',         -- { fine, jail, extra, status: offered | accepted | refused, by, at }
        hearing_at    INTEGER NOT NULL DEFAULT 0,
        place         TEXT NOT NULL DEFAULT '',
        stage         TEXT NOT NULL DEFAULT '',
        instance      INTEGER NOT NULL DEFAULT 1,       -- 2 : rejugée en appel
        created_at    INTEGER NOT NULL,
        opened_at     INTEGER NOT NULL DEFAULT 0,
        closed_at     INTEGER NOT NULL DEFAULT 0,
        close_reason  TEXT NOT NULL DEFAULT ''
    );
    CREATE INDEX IF NOT EXISTS idx_court_cases ON court_cases(status, hearing_at);
    CREATE TABLE IF NOT EXISTS court_notes (
        id        INTEGER PRIMARY KEY AUTOINCREMENT,
        case_id   INTEGER NOT NULL,
        kind      TEXT NOT NULL,                -- piece | minute | event
        author_id TEXT NOT NULL DEFAULT '',
        role      TEXT NOT NULL DEFAULT '',
        title     TEXT NOT NULL DEFAULT '',
        body      TEXT NOT NULL DEFAULT '',
        instance  INTEGER NOT NULL DEFAULT 1,
        at        INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_court_notes ON court_notes(case_id, id);
`);

/* ---------- Lecture ---------- */

const rowOf = (id) => db.prepare("SELECT * FROM court_cases WHERE id = ?").get(Number(id)) || null;
function need(id, ...statuses) {
    const r = rowOf(id);
    if (!r) throw new CompanyError("Ce dossier n'existe pas.");
    if (statuses.length && !statuses.includes(r.status)) throw new CompanyError(`Ce n'est plus possible : ${STATUS[r.status].toLowerCase()}.`);
    return r;
}
const numberOf = (r) => `${r.kind === "penal" ? "P" : "C"}-${new Date(r.created_at).getFullYear()}-${String(r.id).padStart(4, "0")}`;
const versusOf = (r) => `${r.kind === "penal" ? "Leonida" : nameOf(r.plaintiff_id)} c. ${nameOf(r.defendant_id) || "X"}`;
const pleaOf = (r) => (r.plea ? JSON.parse(r.plea) : null);
const isParty = (r, id) => [r.plaintiff_id, r.defendant_id].includes(String(id));
const topic = (id) => `court:${Number(id)}`;

// Ce que cette personne est dans ce dossier ; '' : rien
function roleIn(r, id) {
    const me = String(id);
    if (r.defendant_id === me) return r.kind === "penal" ? "Accusé" : "Partie attaquée";
    if (r.plaintiff_id === me) return r.kind === "penal" ? "Victime" : "Plaignant";
    const side = bar.sideOf(r.id, me);
    if (side) return side === "defense" ? "Avocat de la défense" : "Avocat du plaignant";
    if (r.judge_id === me) return "Juge";
    if (r.prosecutor_id === me) return "Procureur";
    if (r.filed_by === me) return r.source === "police" ? "Agent du VDPD" : "Procureur";
    return court.memberOf(me)?.label || "";
}
// L'accusé ne voit rien tant que le dossier n'est pas ouvert
const canRead = (r, id) => (r.defendant_id === String(id) ? Boolean(r.opened_at) : Boolean(roleIn(r, id)));
// Tous ceux à prévenir quand le dossier bouge
function peopleOf(r) {
    const lawyers = bar.counselOf(r.id).filter((c) => c.status === "active").map((c) => c.lawyer_id);
    return [...new Set([r.plaintiff_id, r.opened_at ? r.defendant_id : "", r.judge_id, r.prosecutor_id, ...lawyers].filter(Boolean))];
}

function caseOut(r) {
    return {
        id: r.id, number: numberOf(r), versus: versusOf(r), kind: r.kind, kindLabel: KINDS[r.kind], status: r.status, statusLabel: STATUS[r.status], title: r.title, claim: r.claim, source: r.source,
        plaintiff: nameOf(r.plaintiff_id), plaintiffId: r.plaintiff_id, defendant: nameOf(r.defendant_id), defendantId: r.defendant_id, prosecutor: nameOf(r.prosecutor_id), judge: nameOf(r.judge_id), judgeId: r.judge_id, filedBy: nameOf(r.filed_by),
        hearingAt: r.hearing_at || null, place: r.place, stage: r.stage, appeal: r.instance > 1, createdAt: r.created_at, closedAt: r.closed_at || null, closeReason: r.close_reason
    };
}
const noteOut = (n) => ({ id: n.id, kind: n.kind, author: nameOf(n.author_id), role: n.role, title: n.title, body: n.body, at: n.at });
const notesOf = (r, ...kinds) => db.prepare(`SELECT * FROM court_notes WHERE case_id = ? AND kind IN (${kinds.map(() => "?").join(",")}) ORDER BY id`).all(r.id, ...kinds);

// Le dossier entier, pour ceux qui y ont droit. can : les boutons à afficher (le serveur revérifie tout)
function view(actorId, caseId) {
    const r = need(caseId);
    if (!canRead(r, actorId)) throw new CompanyError("Ce dossier est réservé à la cour, aux parties et à leurs avocats.");
    const me = String(actorId);
    const free = !isParty(r, me) && !bar.sideOf(r.id, me);
    const member = free ? court.memberOf(me)?.can || {} : {};
    const alive = ALIVE.includes(r.status);
    const working = ["open", "scheduled"].includes(r.status);
    const plea = pleaOf(r);
    const side = r.defendant_id === me ? "defense" : r.plaintiff_id === me ? "plaintiff" : "";
    return {
        ...caseOut(r), facts: r.facts, charges: JSON.parse(r.charges), plea, role: roleIn(r, me), stages: STAGES[r.kind], again: r.instance > 1,
        judges: working && member.desk ? judgesFor(r).map((id) => ({ id, name: nameOf(id) })) : [],
        counsel: bar.counselOf(r.id).map(bar.counselOut), pieces: notesOf(r, "piece").map(noteOut), minutes: notesOf(r, "minute", "event").map(noteOut),
        judgments: require("./judgments").ofCase(r.id), appeal: require("./judgments").appealOf(r, me),
        can: {
            triage: r.status === "filed" && Boolean(r.kind === "penal" ? member.prosecute : member.desk),
            charge: working && r.kind === "penal" && Boolean(member.prosecute) && r.judge_id !== me,
            schedule: working && Boolean(member.desk),
            dismiss: working && Boolean(r.kind === "penal" ? member.prosecute : member.desk),
            offer: working && r.kind === "penal" && Boolean(member.prosecute) && r.judge_id !== me && Boolean(r.defendant_id),
            answerPlea: working && side === "defense" && plea?.status === "offered",
            approvePlea: working && plea?.status === "accepted" && Boolean(member.judge) && r.prosecutor_id !== me,
            begin: r.status === "scheduled" && r.judge_id === me && free,
            lead: r.status === "hearing" && r.judge_id === me && free,
            speak: r.status === "hearing" && canSpeak(r, me),
            piece: alive && canAdd(r, me),
            withdraw: side === "plaintiff" && (r.status === "filed" || (r.kind === "civil" && working)),
            counsel: alive && r.opened_at > 0 && side ? side : ""
        }
    };
}

const some = (where, ...args) => db.prepare(`SELECT * FROM court_cases WHERE ${where}`).all(...args);
const list = (viewerId) => some("(defendant_id != ? OR opened_at > 0) ORDER BY status IN ('judged', 'dismissed', 'withdrawn'), id DESC LIMIT 120", String(viewerId)).map(caseOut);
// Mes dossiers de joueur
const mine = (id) => some("plaintiff_id = ? OR (defendant_id = ? AND opened_at > 0) ORDER BY id DESC LIMIT 40", String(id), String(id)).map((r) => ({ ...caseOut(r), role: roleIn(r, id) }));
const sentBy = (id) => some("filed_by = ? AND source = 'police' ORDER BY id DESC LIMIT 20", String(id)).map(caseOut);
const ofLawyer = (id) => some("id IN (SELECT case_id FROM court_counsel WHERE lawyer_id = ? AND status = 'active') ORDER BY id DESC LIMIT 60", String(id)).map((r) => ({ ...caseOut(r), role: roleIn(r, id) }));
// Calendrier public
const agenda = () => some("status IN ('scheduled', 'hearing') ORDER BY status = 'hearing' DESC, hearing_at").map((r) => {
    const { id, number, versus, kindLabel, status, title, hearingAt, place, judge, appeal } = caseOut(r);
    return { id, number, versus, kindLabel, status, title, hearingAt, place, judge, appeal };
});
// Une audience est publique : étapes et procès-verbal, sans les pièces
function hearing(caseId) {
    const r = need(caseId, "hearing");
    const c = caseOut(r);
    return { ...c, charges: JSON.parse(r.charges), stages: STAGES[r.kind], minutes: notesOf(r, "minute", "event").filter((n) => n.instance === r.instance).map(noteOut), counsel: bar.counselOf(r.id).filter((x) => x.status === "active").map(bar.counselOut) };
}
function waitingFor(a) {
    const n = (where, ...args) => db.prepare(`SELECT COUNT(*) AS n FROM court_cases WHERE ${where}`).get(...args).n;
    return (a.can.prosecute ? n("status = 'filed' AND kind = 'penal'") : 0) + (a.can.desk ? n("status = 'filed' AND kind = 'civil'") : 0)
        + n("status = 'hearing' AND judge_id = ?", a.id) + (a.can.judge ? n(`status IN ('open', 'scheduled') AND plea LIKE '%"status":"accepted"%'`) : 0);
}

/* ---------- Outils ---------- */

function set(r, values) {
    const keys = Object.keys(values);
    db.prepare(`UPDATE court_cases SET ${keys.map((k) => `${k} = ?`).join(", ")} WHERE id = ?`).run(...keys.map((k) => values[k]), r.id);
    bus.wake(topic(r.id));
    return rowOf(r.id);
}
function note(r, kind, { authorId = "", title = "", body = "" }) {
    db.prepare("INSERT INTO court_notes (case_id, kind, author_id, role, title, body, instance, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
        .run(r.id, kind, String(authorId), authorId ? roleIn(r, authorId) : "", title, body, r.instance, Date.now());
    bus.wake(topic(r.id));
}
// Agir pour la cour : le bon poste, et aucun lien avec l'affaire
function act(r, actorId, right) {
    const a = court.requireMember(actorId, right);
    if (isParty(r, a.id) || bar.sideOf(r.id, a.id)) throw new CompanyError("Tu es mêlé à cette affaire : quelqu'un d'autre de la cour doit s'en occuper.");
    if (right === "prosecute" && r.judge_id === a.id) throw new CompanyError("Tu es le juge de cette affaire : tu ne peux pas aussi être procureur.");
    if (right === "judge" && r.prosecutor_id === a.id) throw new CompanyError("Tu es le procureur de cette affaire : tu ne peux pas aussi être juge.");
    return a;
}
function person(id) {
    const c = inv.getCharacter(String(id || ""));
    if (!c) throw new CompanyError("Choisis une personne qui a un personnage.");
    return c.discord_id;
}
const canAdd = (r, id) => Boolean(roleIn(r, id)) && (r.defendant_id !== String(id) || r.opened_at > 0);
const canSpeak = (r, id) => isParty(r, id) || Boolean(bar.sideOf(r.id, id)) || [r.judge_id, r.prosecutor_id].includes(String(id)) || Boolean(court.memberOf(id)?.can.desk);

/* ---------- Ouvrir une affaire ---------- */

function insert({ kind, status = "filed", title, facts, claim = 0, filedBy, source, plaintiffId = "", defendantId = "", prosecutorId = "" }) {
    const now = Date.now();
    return rowOf(db.prepare(`INSERT INTO court_cases (kind, status, title, facts, claim, filed_by, source, plaintiff_id, defendant_id, prosecutor_id, created_at, opened_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(kind, status, title, facts, claim, String(filedBy), source, plaintiffId, defendantId, prosecutorId, now, status === "open" ? now : 0).lastInsertRowid);
}
const words = ({ title, facts }) => ({ title: text(title, 3, LIMITS.title, "Titre").replace(/\s+/g, " "), facts: text(facts, 20, LIMITS.facts, "Faits") });

// Un joueur porte plainte. Pénal : contre quelqu'un ou contre X ; civil : contre quelqu'un
function file({ actorId, kind, targetId, title, facts, claim }) {
    court.requireCourt();
    if (!Object.hasOwn(KINDS, kind)) throw new CompanyError("Choisis le type de plainte.");
    const me = person(actorId);
    const target = targetId ? person(targetId) : "";
    if (!target && kind === "civil") throw new CompanyError("Au civil, choisis la personne que tu attaques.");
    if (target === me) throw new CompanyError("Tu ne peux pas porter plainte contre toi-même.");
    const clean = words({ title, facts });
    const dollars = court.whole(claim, 0, LIMITS.claim, "Somme demandée ($)");
    if (db.prepare("SELECT COUNT(*) AS n FROM court_cases WHERE plaintiff_id = ? AND status = 'filed'").get(me).n >= LIMITS.filed) throw new CompanyError(`${LIMITS.filed} plaintes en attente au plus : laisse la cour y répondre.`);
    return insert({ kind, ...clean, claim: dollars, filedBy: me, source: "player", plaintiffId: me, defendantId: target });
}
// Le VDPD transmet un dossier au procureur
function transmit({ actorId, targetId, title, facts }) {
    court.requireCourt();
    const a = police.requireAgent(actorId, "record");
    const target = person(targetId);
    if (target === a.id) throw new CompanyError("Tu ne peux pas te viser toi-même.");
    return insert({ kind: "penal", ...words({ title, facts }), filedBy: a.id, source: "police", defendantId: target });
}
// Le procureur ouvre une affaire sans plainte
function prosecute({ actorId, targetId, title, facts }) {
    const a = court.requireMember(actorId, "prosecute");
    const target = person(targetId);
    if (target === a.id) throw new CompanyError("Tu ne peux pas te viser toi-même.");
    return insert({ kind: "penal", status: "open", ...words({ title, facts }), filedBy: a.id, source: "prosecutor", defendantId: target, prosecutorId: a.id });
}

function triage({ actorId, caseId, accept, reason }) {
    const r = need(caseId, "filed");
    const a = act(r, actorId, r.kind === "penal" ? "prosecute" : "desk");
    if (!accept) return close(r, "dismissed", text(reason, 3, LIMITS.reason, "Motif"));
    return set(r, { status: "open", opened_at: Date.now(), ...(r.kind === "penal" ? { prosecutor_id: a.id } : {}) });
}
const close = (r, status, reason) => set(r, { status, closed_at: Date.now(), close_reason: reason, plea: "" });

function dismiss({ actorId, caseId, reason }) {
    const r = need(caseId, "open", "scheduled");
    act(r, actorId, r.kind === "penal" ? "prosecute" : "desk");
    return close(r, "dismissed", text(reason, 3, LIMITS.reason, "Motif"));
}
function withdraw({ actorId, caseId }) {
    const r = need(caseId, "filed", "open", "scheduled");
    if (r.plaintiff_id !== String(actorId)) throw new CompanyError("Seul le plaignant peut retirer sa plainte.");
    if (r.kind === "penal" && r.status !== "filed") throw new CompanyError("Le procureur poursuit déjà : ta plainte ne se retire plus.");
    return close(r, "withdrawn", "Retirée par le plaignant");
}

/* ---------- Instruction ---------- */

// Accusé et charges. lawIds : lois en vigueur ; other : un fait qu'aucune loi ne décrit
function charge({ actorId, caseId, targetId, lawIds, other }) {
    const r = need(caseId, "open", "scheduled");
    const a = act(r, actorId, "prosecute");
    if (r.kind !== "penal") throw new CompanyError("Pas de charges au civil.");
    const target = person(targetId || r.defendant_id);
    if (target === a.id || target === r.plaintiff_id || target === r.judge_id) throw new CompanyError("Cette personne ne peut pas être l'accusé de cette affaire.");
    const changed = target !== r.defendant_id;
    if (changed && r.defendant_id && r.status === "scheduled") throw new CompanyError("L'audience est déjà fixée pour cet accusé.");
    const active = new Map(laws.active().map((l) => [l.id, l]));
    const charges = [...new Set((Array.isArray(lawIds) ? lawIds : []).map(Number))].map((id) => active.get(id)).filter(Boolean).map(({ id, number, title, fine, jail }) => ({ id, number, title, fine, jail }));
    const extra = text(other, 0, LIMITS.title, "Autre fait");
    if (extra) charges.push({ id: 0, number: "", title: extra, fine: 0, jail: 0 });
    if (!charges.length) throw new CompanyError("Retiens au moins une charge.");
    if (charges.length > LIMITS.charges) throw new CompanyError(`${LIMITS.charges} charges au plus.`);
    return court.inTransaction(() => {
        if (changed) db.prepare("UPDATE court_counsel SET status = 'over' WHERE case_id = ? AND side = 'defense'").run(r.id);
        return set(r, { defendant_id: target, charges: JSON.stringify(charges), prosecutor_id: a.id, plea: "" });
    });
}

// Juges qui peuvent mener cette audience. En appel, pas celui du premier jugement s'il y en a un autre
function judgesFor(r) {
    const all = court.withRight("judge").filter((id) => !isParty(r, id) && !bar.sideOf(r.id, id) && r.prosecutor_id !== id);
    const first = r.instance > 1 ? require("./judgments").firstJudge(r.id) : "";
    const others = all.filter((id) => id !== first);
    return others.length ? others : all;
}

function schedule({ actorId, caseId, at, judgeId, place }) {
    const r = need(caseId, "open", "scheduled");
    act(r, actorId, "desk");
    if (r.kind === "penal" && (!r.defendant_id || r.charges === "[]")) throw new CompanyError("Le procureur doit d'abord choisir l'accusé et les charges.");
    const when = Number(at);
    if (!Number.isFinite(when) || when < Date.now() - 60_000 || when > Date.now() + AHEAD_MS) throw new CompanyError("Choisis une date dans les 30 prochains jours.");
    if (!judgesFor(r).includes(String(judgeId))) throw new CompanyError("Ce juge ne peut pas mener cette audience.");
    return set(r, { status: "scheduled", hearing_at: Math.round(when), judge_id: String(judgeId), place: text(place, 0, 80, "Lieu") || "Tribunal de Leonida" });
}

function addPiece({ actorId, caseId, title, body }) {
    const r = need(caseId, ...ALIVE);
    if (!canAdd(r, actorId)) throw new CompanyError("Tu n'as pas accès à ce dossier.");
    if (notesOf(r, "piece").length >= LIMITS.pieces) throw new CompanyError(`${LIMITS.pieces} pièces au plus par dossier.`);
    note(r, "piece", { authorId: actorId, title: text(title, 3, LIMITS.pieceTitle, "Titre"), body: text(body, 3, LIMITS.piece, "Pièce") });
    return r;
}

/* ---------- Avocats ---------- */

function askCounsel({ actorId, caseId, lawyerId, office }) {
    const r = need(caseId, ...ALIVE);
    if (!r.opened_at || !isParty(r, actorId)) throw new CompanyError("Seules les parties d'un dossier ouvert choisissent un avocat.");
    const side = r.defendant_id === String(actorId) ? "defense" : "plaintiff";
    return { r, ...bar.request({ r, side, clientId: actorId, lawyerId, office: Boolean(office) }) };
}
function answerCounsel({ actorId, counselId, accept }) {
    const c = db.prepare("SELECT case_id FROM court_counsel WHERE id = ?").get(Number(counselId));
    const r = need(c?.case_id, ...ALIVE);
    return court.inTransaction(() => ({ r, ...bar.answer({ actorId, counselId, accept, caseRow: r }) }));
}

/* ---------- Accord (plaider coupable) ---------- */

function offer({ actorId, caseId, fine, jail, extra }) {
    const r = need(caseId, "open", "scheduled");
    const a = act(r, actorId, "prosecute");
    if (r.kind !== "penal" || !r.defendant_id || r.charges === "[]") throw new CompanyError("Il faut d'abord un accusé et des charges.");
    const penalty = require("./judgments").penalty({ fine, jail, extra });
    return set(r, { prosecutor_id: a.id, plea: JSON.stringify({ ...penalty, status: "offered", by: nameOf(a.id), at: Date.now() }) });
}
function answerPlea({ actorId, caseId, accept }) {
    const r = need(caseId, "open", "scheduled");
    const plea = pleaOf(r);
    if (r.defendant_id !== String(actorId) || plea?.status !== "offered") throw new CompanyError("Il n'y a pas d'accord à répondre.");
    return set(r, { plea: JSON.stringify({ ...plea, status: accept ? "accepted" : "refused" }) });
}

/* ---------- Audience ---------- */

const lead = (r, actorId) => {
    const a = act(r, actorId, "judge");
    if (r.judge_id !== a.id) throw new CompanyError("Seul le juge de cette affaire peut faire ça.");
    return a;
};
function begin({ actorId, caseId }) {
    const r = need(caseId, "scheduled");
    lead(r, actorId);
    const next = set(r, { status: "hearing", stage: "opening", plea: "" });
    note(next, "event", { title: STAGES[r.kind][0].label });
    return next;
}
function setStage({ actorId, caseId, stage }) {
    const r = need(caseId, "hearing");
    lead(r, actorId);
    const s = STAGES[r.kind].find((x) => x.id === stage);
    if (!s) throw new CompanyError("Cette étape n'existe pas.");
    if (r.stage === s.id) return r;
    note(r, "event", { title: s.label });
    return set(r, { stage: s.id });
}
function say({ actorId, caseId, body }) {
    const r = need(caseId, "hearing");
    if (!canSpeak(r, actorId)) throw new CompanyError("Le public ne prend pas la parole.");
    note(r, "minute", { authorId: actorId, body: text(body, 1, LIMITS.say, "Parole") });
    return r;
}
function postpone({ actorId, caseId, reason }) {
    const r = need(caseId, "hearing");
    lead(r, actorId);
    note(r, "event", { title: "Audience renvoyée", body: text(reason, 3, LIMITS.reason, "Motif") });
    return set(r, { status: "open", stage: "", hearing_at: 0 });
}

// Personnage supprimé (staff) : ses affaires en cours sont classées. Sans transaction.
function forgetRaw(discordId) {
    const id = String(discordId);
    for (const r of some(`(plaintiff_id = ? OR defendant_id = ?) AND status IN (${ALIVE.map((s) => `'${s}'`).join(",")})`, id, id)) close(r, "dismissed", "Une des parties a quitté Leonida");
}

module.exports = {
    LIMITS, KINDS, STAGES, ALIVE, rowOf, need, numberOf, versusOf, pleaOf, isParty, topic, canRead, peopleOf, caseOut, view, list, mine, sentBy, ofLawyer, agenda, hearing, waitingFor, set, note, act, lead, judgesFor,
    file, transmit, prosecute, triage, dismiss, withdraw, charge, schedule, addPiece, askCounsel, answerCounsel, offer, answerPlea, begin, setStage, say, postpone, forgetRaw
};
