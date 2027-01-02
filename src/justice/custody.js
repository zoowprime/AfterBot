// =========================================
// JUSTICE : la garde à vue (cellule du VDPD)
// -----------------------------------------
// Depuis l'écran de sa cellule, une personne peut :
//   - demander un avocat : les avocats du barreau en jeu sont prévenus, le premier qui répond est le sien ;
//   - payer la caution qu'un juge a fixée : elle sort tout de suite.
// La caution reste à la cour. Le juge la rend, ou la garde si la personne ne s'est pas présentée.
// Une peine prononcée par le tribunal n'a pas de caution.
// =========================================

const { db, transaction } = require("../database/db");
const company = require("../company/company");
const invoices = require("../farm/invoices");
const jail = require("../police/custody");
const presence = require("../session/presence");
const bus = require("../actions/panelBus");
const court = require("./court");
const bar = require("./bar");
const payouts = require("./payouts");

const { CompanyError } = company;
const BAIL_MAX = 100_000; // $
const BAIL_STATUS = { open: "À payer", paid: "Payée", returned: "Rendue", kept: "Gardée par la cour" };

db.exec(`
    CREATE TABLE IF NOT EXISTS court_calls (
        jail_id    INTEGER PRIMARY KEY,         -- une demande par mise en cellule
        discord_id TEXT NOT NULL,
        lawyer_id  TEXT NOT NULL DEFAULT '',
        at         INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS court_bails (
        id         INTEGER PRIMARY KEY AUTOINCREMENT,
        jail_id    INTEGER NOT NULL UNIQUE,
        discord_id TEXT NOT NULL,
        dollars    INTEGER NOT NULL,
        judge_id   TEXT NOT NULL,
        status     TEXT NOT NULL DEFAULT 'open',    -- open | paid | returned | kept
        at         INTEGER NOT NULL
    );
`);

const callOf = (jailId) => db.prepare("SELECT * FROM court_calls WHERE jail_id = ?").get(jailId) || null;
const bailOf = (jailId) => db.prepare("SELECT * FROM court_bails WHERE jail_id = ?").get(jailId) || null;

// Ce que voit la personne en cellule
function stateOf(discordId) {
    const j = jail.jailOf(discordId);
    if (!j) return null;
    const call = callOf(j.id);
    const bail = bailOf(j.id);
    return {
        sentence: Boolean(j.judgment),
        call: call ? { lawyer: call.lawyer_id ? court.nameOf(call.lawyer_id) : "" } : null,
        lawyers: bar.lawyers().filter((l) => l.onDuty).length,
        bail: bail?.status === "open" ? { dollars: bail.dollars, judge: court.nameOf(bail.judge_id), options: invoices.payOptions(discordId) } : null
    };
}

function callLawyer({ actorId }) {
    const j = jail.jailOf(actorId);
    if (!j) throw new CompanyError("Tu n'es pas en cellule.");
    if (callOf(j.id)) throw new CompanyError("Ta demande est déjà partie.");
    const ready = bar.activeIds().filter((id) => id !== String(actorId) && presence.isActive(id));
    if (!ready.length) throw new CompanyError("Aucun avocat n'est en jeu pour le moment.");
    db.prepare("INSERT INTO court_calls (jail_id, discord_id, at) VALUES (?, ?, ?)").run(j.id, String(actorId), Date.now());
    return { lawyers: ready, name: court.nameOf(actorId) };
}

function takeCall({ actorId, jailId }) {
    const a = bar.requireLawyer(actorId);
    const call = callOf(Number(jailId));
    if (!call || jail.jailOf(call.discord_id)?.id !== call.jail_id) throw new CompanyError("Cette personne n'est plus en cellule.");
    if (call.lawyer_id) throw new CompanyError(`${court.nameOf(call.lawyer_id)} s'en occupe déjà.`);
    if (call.discord_id === a.id) throw new CompanyError("Tu ne peux pas être ton propre avocat.");
    db.prepare("UPDATE court_calls SET lawyer_id = ? WHERE jail_id = ?").run(a.id, call.jail_id);
    bus.notify(call.discord_id);
    return { id: call.discord_id, name: court.nameOf(call.discord_id) };
}

// Gardes à vue qui attendent un avocat, ou que cet avocat a prises
function callsFor(lawyerId) {
    return db.prepare("SELECT c.*, j.reason, j.ends_at FROM court_calls c JOIN police_jail j ON j.id = c.jail_id WHERE j.ends_at > ? AND c.lawyer_id IN ('', ?) AND c.discord_id != ? ORDER BY c.at").all(Date.now(), String(lawyerId), String(lawyerId))
        .map((c) => ({ id: c.jail_id, name: court.nameOf(c.discord_id), reason: c.reason, endsAt: c.ends_at, mine: Boolean(c.lawyer_id) }));
}

/* ---------- Caution et libération (juge) ---------- */

const held = (now = Date.now()) => db.prepare("SELECT * FROM police_jail WHERE ends_at > ? ORDER BY ends_at").all(now).map((j) => ({
    id: j.discord_id, name: court.nameOf(j.discord_id), reason: j.reason, agent: court.nameOf(j.agent_id), endsAt: j.ends_at, sentence: Boolean(j.judgment), bail: bailOf(j.id)?.status === "open" ? bailOf(j.id).dollars : 0,
    lawyer: court.nameOf(callOf(j.id)?.lawyer_id)
}));

function setBail({ actorId, targetId, amount }) {
    const a = court.requireMember(actorId, "judge");
    const j = jail.jailOf(targetId);
    if (!j) throw new CompanyError("Cette personne n'est plus en cellule.");
    if (j.discord_id === a.id) throw new CompanyError("Tu ne peux pas juger ta propre affaire.");
    if (j.judgment) throw new CompanyError("Une peine du tribunal n'a pas de caution.");
    const n = court.whole(amount, 1, BAIL_MAX, "Caution ($)");
    db.prepare("INSERT INTO court_bails (jail_id, discord_id, dollars, judge_id, at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(jail_id) DO UPDATE SET dollars = excluded.dollars, judge_id = excluded.judge_id").run(j.id, j.discord_id, n, a.id, Date.now());
    bus.notify(j.discord_id);
    return { id: j.discord_id, name: court.nameOf(j.discord_id), dollars: n };
}

function payBail({ actorId, method }) {
    const j = jail.jailOf(actorId);
    const b = j && bailOf(j.id);
    if (b?.status !== "open") throw new CompanyError("Il n'y a pas de caution à payer.");
    const c = court.requireCourt();
    transaction(() => {
        invoices.charge(String(actorId), String(method || ""), b.dollars * 100, { label: "Caution", counterpartName: c.name, note: "Caution fixée par un juge", history: "bail_cash", companyId: c.id });
        invoices.moveFunds(c.id, b.dollars * 100, "court", `Caution · ${court.nameOf(actorId)}`, actorId);
        db.prepare("UPDATE court_bails SET status = 'paid' WHERE id = ?").run(b.id);
        jail.release({ actorId, targetId: actorId, staffId: b.judge_id });
    });
    return { dollars: b.dollars };
}

function settleBail({ actorId, bailId, back }) {
    const a = court.requireMember(actorId, "judge");
    const b = db.prepare("SELECT * FROM court_bails WHERE id = ? AND status = 'paid'").get(Number(bailId));
    if (!b) throw new CompanyError("Cette caution est déjà réglée.");
    if (b.discord_id === a.id) throw new CompanyError("Tu ne peux pas juger ta propre affaire.");
    transaction(() => {
        db.prepare("UPDATE court_bails SET status = ? WHERE id = ?").run(back ? "returned" : "kept", b.id);
        if (back) payouts.oweRaw({ kind: "bail", toId: b.discord_id, dollars: b.dollars, label: "Caution rendue par la cour" });
    });
    return { id: b.discord_id, name: court.nameOf(b.discord_id), dollars: b.dollars, back: Boolean(back) };
}
const bails = () => db.prepare("SELECT * FROM court_bails WHERE status = 'paid' ORDER BY id").all().map((b) => ({ id: b.id, name: court.nameOf(b.discord_id), dollars: b.dollars, at: b.at, statusLabel: BAIL_STATUS[b.status] }));

function free({ actorId, targetId }) {
    const a = court.requireMember(actorId, "judge");
    if (a.id === String(targetId)) throw new CompanyError("Tu ne peux pas juger ta propre affaire.");
    return jail.release({ actorId, targetId, staffId: a.id });
}

function forgetRaw(discordId) {
    db.prepare("DELETE FROM court_calls WHERE discord_id = ?").run(String(discordId));
    db.prepare("DELETE FROM court_bails WHERE discord_id = ?").run(String(discordId));
}

module.exports = { BAIL_MAX, stateOf, callLawyer, takeCall, callsFor, held, setBail, payBail, settleBail, bails, free, forgetRaw };
