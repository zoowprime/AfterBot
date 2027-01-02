// =========================================
// JUGEMENTS : verdict, peine, appel
// -----------------------------------------
// Pénal : coupable ou relaxé. Civil : demande accordée ou rejetée. Un accord validé par un juge est un jugement « plea ».
// La peine s'applique toute seule :
//   amende      facture de la cour              dommages   facture de la cour, reversée à la victime (payouts.js)
//   prison      tout de suite si la personne est en jeu, sinon « à purger » et sur la liste des recherchés ; le VDPD
//               ou la cour la lance à son retour (serve). Temps réel, comme la cellule : JAIL_MAX au plus
//   casier      une ligne « Jugement », que seul un juge peut effacer
// Appel : une fois par affaire, dans les APPEAL_MS. Accepté, le jugement est annulé (amende remboursée, prison levée, casier
// nettoyé) et l'affaire repart avec un autre juge. Les dommages déjà payés ne reviennent pas : ils ferment l'appel.
// =========================================

const { db } = require("../database/db");
const company = require("../company/company");
const invoices = require("../farm/invoices");
const presence = require("../session/presence");
const police = require("../police/police");
const jail = require("../police/custody");
const files = require("../police/files");
const court = require("./court");
const bar = require("./bar");
const payouts = require("./payouts");
const cases = require("./cases");

const { CompanyError } = company;
const FINE_MAX = 250_000;       // $
const DAMAGES_MAX = 500_000;    // $
const JAIL_MAX = jail.JAIL_TOP; // minutes
const APPEAL_MS = 48 * 3600_000;
const VERDICTS = { penal: { guilty: "Coupable", acquitted: "Relaxé" }, civil: { granted: "Demande accordée", denied: "Demande rejetée" } };
const LABELS = { ...VERDICTS.penal, ...VERDICTS.civil, plea: "Coupable, par accord" };
const TEXT = { extra: 300, reasons: 2000 };

db.exec(`
    CREATE TABLE IF NOT EXISTS court_judgments (
        id               INTEGER PRIMARY KEY AUTOINCREMENT,
        case_id          INTEGER NOT NULL,
        judge_id         TEXT NOT NULL,
        verdict          TEXT NOT NULL,
        fine             INTEGER NOT NULL DEFAULT 0,        -- $
        jail             INTEGER NOT NULL DEFAULT 0,        -- minutes
        damages          INTEGER NOT NULL DEFAULT 0,        -- $
        extra            TEXT NOT NULL DEFAULT '',          -- autre peine, écrite par le juge
        reasons          TEXT NOT NULL DEFAULT '',
        at               INTEGER NOT NULL,
        fine_invoice     INTEGER NOT NULL DEFAULT 0,
        damages_invoice  INTEGER NOT NULL DEFAULT 0,
        jail_state       TEXT NOT NULL DEFAULT '',          -- '' | pending | served
        record_id        INTEGER NOT NULL DEFAULT 0,
        cancelled_at     INTEGER NOT NULL DEFAULT 0,
        cancelled_reason TEXT NOT NULL DEFAULT '',
        appeal           TEXT NOT NULL DEFAULT '',          -- '' | asked | refused | accepted
        appeal_by        TEXT NOT NULL DEFAULT '',
        appeal_reason    TEXT NOT NULL DEFAULT '',
        appeal_answer    TEXT NOT NULL DEFAULT ''
    );
    CREATE INDEX IF NOT EXISTS idx_court_judgments ON court_judgments(case_id, id);
`);

const rowOf = (id) => db.prepare("SELECT * FROM court_judgments WHERE id = ?").get(Number(id)) || null;
const latest = (caseId) => db.prepare("SELECT * FROM court_judgments WHERE case_id = ? ORDER BY id DESC LIMIT 1").get(caseId) || null;
const firstJudge = (caseId) => db.prepare("SELECT judge_id FROM court_judgments WHERE case_id = ? ORDER BY id LIMIT 1").get(caseId)?.judge_id || "";
const numberOf = (j) => `J-${String(j.id).padStart(4, "0")}`;
const wantedText = (j) => `Peine de prison à purger ${numberOf(j)}`;
const invoiceStatus = (id) => (id ? db.prepare("SELECT status FROM farm_invoices WHERE id = ?").get(id)?.status || "" : "");

function out(j) {
    const r = cases.rowOf(j.case_id);
    return {
        id: j.id, number: numberOf(j), caseId: j.case_id, caseNumber: cases.numberOf(r), versus: cases.versusOf(r), kind: r.kind, title: r.title, charges: JSON.parse(r.charges), plaintiff: court.nameOf(r.plaintiff_id), defendant: court.nameOf(r.defendant_id),
        prosecutor: court.nameOf(r.prosecutor_id), counsel: bar.counselOf(r.id).filter((c) => c.status === "active").map(bar.counselOut), verdict: j.verdict, verdictLabel: LABELS[j.verdict], fine: j.fine, jail: j.jail, damages: j.damages, extra: j.extra, reasons: j.reasons,
        judge: court.nameOf(j.judge_id), at: j.at, finePaid: invoiceStatus(j.fine_invoice), damagesPaid: invoiceStatus(j.damages_invoice), jailState: j.jail_state,
        cancelled: j.cancelled_at > 0, cancelledReason: j.cancelled_reason, appeal: j.appeal, appealBy: court.nameOf(j.appeal_by), appealReason: j.appeal_reason, appealAnswer: j.appeal_answer
    };
}
const ofCase = (caseId) => db.prepare("SELECT * FROM court_judgments WHERE case_id = ? ORDER BY id DESC").all(caseId).map(out);
// Public : tous les jugements, sans les motifs d'appel
const list = (limit = 40) => db.prepare("SELECT * FROM court_judgments ORDER BY id DESC LIMIT ?").all(limit).map(out).map(({ appealReason, appealAnswer, appealBy, ...j }) => j); // eslint-disable-line no-unused-vars

/* ---------- Rendre un jugement ---------- */

const penalty = ({ fine, jail: minutes, extra }) => ({
    fine: court.whole(fine, 0, FINE_MAX, "Amende ($)"), jail: court.whole(minutes, 0, JAIL_MAX, "Prison (minutes)"), extra: court.text(extra, 0, TEXT.extra, "Autre peine")
});

function bill(c, judgeId, buyer, dollars, name) {
    if (!dollars) return 0;
    return invoices.issue({ company: c, actorId: judgeId, buyer, totalDollars: dollars, note: "Décision du tribunal de Leonida", lines: [{ itemId: "jugement", name, quantity: 1, price: dollars }] }).id;
}

// À lire avant la transaction : isActive ouvre la sienne
const isHere = (id) => presence.isActive(id) || Boolean(jail.jailOf(id));

function pronounceRaw(r, { judgeId, verdict, fine = 0, jail: minutes = 0, damages = 0, extra = "", reasons = "", here = false }) {
    const c = court.requireCourt();
    const now = Date.now();
    const id = Number(db.prepare("INSERT INTO court_judgments (case_id, judge_id, verdict, fine, jail, damages, extra, reasons, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
        .run(r.id, judgeId, verdict, fine, minutes, damages, extra, reasons, now).lastInsertRowid);
    const number = `J-${String(id).padStart(4, "0")}`;
    const update = { fine_invoice: bill(c, judgeId, r.defendant_id, fine, `Amende, jugement ${number}`), damages_invoice: bill(c, judgeId, r.defendant_id, damages, `Dommages et intérêts, jugement ${number}`), jail_state: "", record_id: 0 };
    if (verdict === "guilty" || verdict === "plea") {
        update.record_id = files.addRaw({ suspectId: r.defendant_id, agentId: judgeId, kind: "judgment", title: `${number} ${r.title}`, detail: extra, minutes, amount: fine, invoiceId: update.fine_invoice || null, now });
    }
    if (minutes) {
        // En jeu, ou déjà en cellule : la peine commence. Sinon elle attend son retour
        update.jail_state = here ? "served" : "pending";
        if (here) jail.sentenceRaw({ judgeId, targetId: r.defendant_id, minutes, reason: `Jugement ${number} : ${r.title}`.slice(0, 200), judgment: id, now });
        else files.wantedRaw(r.defendant_id, judgeId, `${wantedText({ id })} : ${minutes} min`);
    }
    db.prepare("UPDATE court_judgments SET fine_invoice = ?, damages_invoice = ?, jail_state = ?, record_id = ? WHERE id = ?").run(update.fine_invoice, update.damages_invoice, update.jail_state, update.record_id, id);
    for (const x of bar.counselOf(r.id)) {
        if (x.status === "active" && x.office) payouts.oweRaw({ kind: "fee", toId: x.lawyer_id, dollars: court.officeFee(), label: `Commis d'office, ${cases.numberOf(r)}` });
    }
    cases.set(r, { status: "judged", stage: "", judge_id: judgeId, closed_at: now, plea: "" });
    company.log(c.id, "court", { actorId: judgeId, targetId: r.defendant_id, note: `${number} : ${LABELS[verdict]}` });
    return out(rowOf(id));
}

function pronounce({ actorId, caseId, verdict, fine, jail: minutes, damages, extra, reasons }) {
    const r = cases.need(caseId, "hearing");
    const a = cases.lead(r, actorId);
    if (!Object.hasOwn(VERDICTS[r.kind], verdict)) throw new CompanyError("Choisis le verdict.");
    const against = verdict === "guilty" || verdict === "granted";
    const why = court.text(reasons, 10, TEXT.reasons, "Motivation");
    const p = against && r.kind === "penal" ? penalty({ fine, jail: minutes, extra }) : { fine: 0, jail: 0, extra: against ? court.text(extra, 0, TEXT.extra, "Autre décision") : "" };
    const due = against && r.plaintiff_id ? court.whole(damages, 0, DAMAGES_MAX, "Dommages et intérêts ($)") : 0;
    const here = isHere(r.defendant_id);
    return court.inTransaction(() => pronounceRaw(r, { here, judgeId: a.id, verdict, ...p, damages: due, reasons: why }));
}

// Un juge valide ou refuse l'accord accepté par l'accusé
function settlePlea({ actorId, caseId, accept }) {
    const r = cases.need(caseId, "open", "scheduled");
    const a = cases.act(r, actorId, "judge");
    const plea = cases.pleaOf(r);
    if (plea?.status !== "accepted") throw new CompanyError("Il n'y a pas d'accord à valider.");
    if (!accept) {
        cases.set(r, { plea: "" });
        return null;
    }
    const here = isHere(r.defendant_id);
    return court.inTransaction(() => pronounceRaw(r, { here, judgeId: a.id, verdict: "plea", fine: plea.fine, jail: plea.jail, extra: plea.extra, reasons: `L'accusé reconnaît les faits et accepte la peine proposée par ${plea.by}, procureur. Le tribunal valide cet accord.` }));
}

// Dommages payés : ils partent chez la victime, dans la transaction du paiement
invoices.onInvoice({
    paid(invoice) {
        const j = db.prepare("SELECT * FROM court_judgments WHERE damages_invoice = ?").get(invoice.id);
        if (j) payouts.oweRaw({ kind: "damages", toId: cases.rowOf(j.case_id).plaintiff_id, dollars: j.damages, label: `Dommages et intérêts, jugement ${numberOf(j)}` });
    }
});

/* ---------- Prison à purger ---------- */

const pending = () => db.prepare("SELECT * FROM court_judgments WHERE jail_state = 'pending' ORDER BY id").all().map((j) => {
    const r = cases.rowOf(j.case_id);
    return { id: j.id, number: numberOf(j), targetId: r.defendant_id, name: court.nameOf(r.defendant_id), title: r.title, minutes: j.jail, at: j.at, here: presence.isActive(r.defendant_id) };
});
function serve({ actorId, judgmentId }) {
    if (!court.memberOf(actorId)?.can.desk) police.requireAgent(actorId, "jail");
    const j = rowOf(judgmentId);
    if (j?.jail_state !== "pending") throw new CompanyError("Cette peine n'est plus à purger.");
    const r = cases.rowOf(j.case_id);
    if (r.defendant_id === String(actorId)) throw new CompanyError("Quelqu'un d'autre doit s'en occuper.");
    if (!presence.isActive(r.defendant_id)) throw new CompanyError(`${court.nameOf(r.defendant_id)} n'est pas en jeu.`);
    court.inTransaction(() => {
        db.prepare("UPDATE court_judgments SET jail_state = 'served' WHERE id = ?").run(j.id);
        files.unwantedRaw(r.defendant_id, wantedText(j));
        jail.sentenceRaw({ judgeId: j.judge_id, targetId: r.defendant_id, minutes: j.jail, reason: `Jugement ${numberOf(j)} : ${r.title}`.slice(0, 200), judgment: j.id });
    });
    return { id: r.defendant_id, name: court.nameOf(r.defendant_id), minutes: j.jail };
}

/* ---------- Annuler, faire appel ---------- */

function cancelRaw(j, reason, byId) {
    const r = cases.rowOf(j.case_id);
    for (const id of [j.fine_invoice, j.damages_invoice]) if (id) invoices.cancelRaw(id, byId);     // seulement si elle est à payer
    if (invoiceStatus(j.fine_invoice) === "paid") payouts.oweRaw({ kind: "refund", toId: r.defendant_id, dollars: j.fine, label: `Amende du jugement ${numberOf(j)}, annulé` });
    const record = j.record_id && db.prepare("SELECT * FROM police_records WHERE id = ? AND erased_by = ''").get(j.record_id);
    if (record) files.eraseRaw(record, byId);
    if (jail.jailOf(r.defendant_id)?.judgment === j.id) jail.release({ actorId: byId, targetId: r.defendant_id, staffId: byId });
    files.unwantedRaw(r.defendant_id, wantedText(j));
    db.prepare("UPDATE court_judgments SET cancelled_at = ?, cancelled_reason = ?, jail_state = CASE jail_state WHEN 'pending' THEN '' ELSE jail_state END WHERE id = ?").run(Date.now(), reason, j.id);
    return r;
}

// Ce que cette personne peut faire pour l'appel de ce dossier
function appealOf(r, actorId) {
    const j = latest(r.id);
    if (!j || r.status !== "judged") return null;
    return { status: j.appeal, by: court.nameOf(j.appeal_by), reason: j.appeal_reason, answer: j.appeal_answer, until: j.at + APPEAL_MS, canAsk: !appealProblem(r, j, actorId), canDecide: j.appeal === "asked" && canDecide(r, j, actorId) };
}
function appealProblem(r, j, actorId) {
    const me = String(actorId);
    const prosecutor = r.kind === "penal" && !cases.isParty(r, me) && Boolean(court.memberOf(me)?.can.prosecute) && j.judge_id !== me;
    // Un condamné en cellule n'a plus accès au panel : son avocat peut faire appel pour lui
    const side = bar.sideOf(r.id, me);
    const defense = r.defendant_id === me || side === "defense";
    const plaintiff = r.kind === "civil" && (r.plaintiff_id === me || side === "plaintiff");
    if (!defense && !plaintiff && !prosecutor) return "Tu ne peux pas faire appel dans cette affaire.";
    if (r.status !== "judged" || j.cancelled_at || j.appeal || r.instance > 1) return "Cette affaire ne se rejuge plus.";
    if (j.verdict === "plea") return "Un accord accepté ne se rejuge pas.";
    if (Date.now() > j.at + APPEAL_MS) return "Le délai d'appel de 48 heures est passé.";
    if (invoiceStatus(j.damages_invoice) === "paid") return "Les dommages sont déjà payés : le jugement est définitif.";
    return "";
}
// Le juge du premier jugement ne décide pas, sauf s'il est le seul
function canDecide(r, j, actorId) {
    const all = court.withRight("judge").filter((id) => !cases.isParty(r, id) && !bar.sideOf(r.id, id) && r.prosecutor_id !== id);
    const others = all.filter((id) => id !== j.judge_id);
    return (others.length ? others : all).includes(String(actorId));
}

function askAppeal({ actorId, caseId, reason }) {
    const r = cases.need(caseId);
    const j = latest(r.id);
    const problem = j ? appealProblem(r, j, actorId) : "Cette affaire n'est pas jugée.";
    if (problem) throw new CompanyError(problem);
    db.prepare("UPDATE court_judgments SET appeal = 'asked', appeal_by = ?, appeal_reason = ? WHERE id = ?").run(String(actorId), court.text(reason, 10, 600, "Raison de l'appel"), j.id);
    return r;
}
function decideAppeal({ actorId, caseId, accept, answer }) {
    const a = court.requireMember(actorId, "judge");
    const r = cases.need(caseId, "judged");
    const j = latest(r.id);
    if (j?.appeal !== "asked") throw new CompanyError("Il n'y a pas d'appel à étudier.");
    if (!canDecide(r, j, a.id)) throw new CompanyError("Un autre juge doit étudier cet appel.");
    const text = court.text(answer, accept ? 0 : 3, 300, "Réponse");
    return court.inTransaction(() => {
        // Dommages payés entre la demande et la réponse : plus rien à rejuger
        if (accept && invoiceStatus(j.damages_invoice) === "paid") throw new CompanyError("Les dommages ont été payés depuis : le jugement est définitif.");
        db.prepare("UPDATE court_judgments SET appeal = ?, appeal_answer = ? WHERE id = ?").run(accept ? "accepted" : "refused", text, j.id);
        if (!accept) return { r, number: numberOf(j) };
        cancelRaw(j, "Annulé en appel : l'affaire est rejugée", a.id);
        return { number: numberOf(j), r: cases.set(r, { status: "open", instance: 2, judge_id: "", hearing_at: 0, place: "", closed_at: 0 }) };
    });
}
const appeals = () => db.prepare("SELECT case_id FROM court_judgments WHERE appeal = 'asked' AND cancelled_at = 0 ORDER BY id").all().map((x) => cases.caseOut(cases.rowOf(x.case_id)));

// Staff : un jugement contraire au règlement. L'affaire reste jugée, sans effet.
function staffCancel({ judgmentId, reason, staffId }) {
    const why = court.text(reason, 3, 200, "Motif");
    const j = rowOf(judgmentId);
    if (!j || j.cancelled_at) throw new CompanyError("Ce jugement n'a déjà plus d'effet.");
    return court.inTransaction(() => {
        const r = cancelRaw(j, `Annulé par le staff : ${why}`, staffId);
        if (j.appeal === "asked") db.prepare("UPDATE court_judgments SET appeal = 'refused' WHERE id = ?").run(j.id);
        return { ...out(rowOf(j.id)), people: [r.defendant_id, r.plaintiff_id].filter(Boolean) };
    });
}

// Personnage supprimé (staff) : plus rien à purger. Sans transaction.
const forgetRaw = (discordId) => db.prepare("UPDATE court_judgments SET jail_state = '' WHERE jail_state = 'pending' AND case_id IN (SELECT id FROM court_cases WHERE defendant_id = ?)").run(String(discordId));

module.exports = { FINE_MAX, DAMAGES_MAX, JAIL_MAX, TEXT, VERDICTS, ofCase, list, penalty, pronounce, settlePlea, pending, serve, appealOf, askAppeal, decideAppeal, appeals, firstJudge, staffCancel, forgetRaw };
