// =========================================
// ÉLECTIONS DU GOUVERNEUR
// -----------------------------------------
// candidacy  ouverte par le staff (ou toute seule, NEXT_MS après la dernière) : les joueurs se présentent
// voting     vote secret, une voix par joueur, définitive
// done       le gagnant devient patron de l'entreprise « gouvernement » ; l'ancien gouverneur y reste agent
// cancelled  par le staff, sans candidat, sans vote, ou plus de gouvernement
//
// Secret : gov_ballots dit QUI a voté, gov_candidates.votes dit COMBIEN de voix. Rien ne relie les deux,
// même pour le staff. Les voix ne se lisent qu'une fois le vote fini. Ne jamais journaliser un choix.
// Un seul candidat : il est élu sans vote. Égalité : tirage au sort entre les premiers.
// Un patron ne peut pas se présenter (son entreprise n'aurait plus de chef). Un employé quitte son métier s'il gagne.
// Les étapes avancent dans settle(), appelée à chaque lecture et chaque minute.
// =========================================

const crypto = require("crypto");
const { db, transaction } = require("../database/db");
const company = require("../company/company");
const inv = require("../inventory/inventory");
const gov = require("./government");
const news = require("./news");

const { CompanyError } = company;
const DAY = 24 * 3600_000;
const CANDIDACY_MS = 5 * DAY;
const VOTE_MS = 2 * DAY;
const REMIND_MS = DAY;          // rappel avant la fin du vote
const NEXT_MS = 21 * DAY;       // nouvelle ouverture : avec les 7 jours de campagne et de vote, une élection toutes les 4 semaines
const SWEEP_MS = 60_000;
const SLOGAN_MAX = 80;
const PROGRAM_MAX = 1500;
const CANDIDATES_MAX = 20;

db.exec(`
    CREATE TABLE IF NOT EXISTS gov_settings (key TEXT PRIMARY KEY, value INTEGER NOT NULL);   -- aussi dans money.js
    CREATE TABLE IF NOT EXISTS gov_elections (
        id            INTEGER PRIMARY KEY AUTOINCREMENT,
        status        TEXT NOT NULL DEFAULT 'candidacy',
        opened_by     TEXT NOT NULL DEFAULT '',          -- vide : ouverte toute seule
        opened_at     INTEGER NOT NULL,
        candidacy_end INTEGER NOT NULL,
        vote_start    INTEGER NOT NULL DEFAULT 0,
        vote_end      INTEGER NOT NULL DEFAULT 0,
        reminded      INTEGER NOT NULL DEFAULT 0,
        ended_at      INTEGER NOT NULL DEFAULT 0,
        ended_reason  TEXT NOT NULL DEFAULT '',
        winner_id     TEXT NOT NULL DEFAULT '',
        winner_name   TEXT NOT NULL DEFAULT '',
        drawn         INTEGER NOT NULL DEFAULT 0,        -- départagé au sort
        handed        INTEGER NOT NULL DEFAULT 0         -- 1 : le gagnant dirige bien le gouvernement
    );
    CREATE TABLE IF NOT EXISTS gov_candidates (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        election_id INTEGER NOT NULL,
        discord_id  TEXT NOT NULL,
        name        TEXT NOT NULL,
        slogan      TEXT NOT NULL,
        program     TEXT NOT NULL,
        status      TEXT NOT NULL DEFAULT 'running',     -- running | left | removed
        reason      TEXT NOT NULL DEFAULT '',
        votes       INTEGER NOT NULL DEFAULT 0,
        at          INTEGER NOT NULL,
        UNIQUE (election_id, discord_id)
    );
    CREATE TABLE IF NOT EXISTS gov_ballots (
        election_id INTEGER NOT NULL,
        discord_id  TEXT NOT NULL,
        PRIMARY KEY (election_id, discord_id)
    ) WITHOUT ROWID;
`);

const setting = () => db.prepare("SELECT value FROM gov_settings WHERE key = 'elections_auto'").get()?.value ?? 1;
const current = () => db.prepare("SELECT * FROM gov_elections WHERE status IN ('candidacy', 'voting') ORDER BY id DESC LIMIT 1").get() || null;
const latest = () => db.prepare("SELECT * FROM gov_elections ORDER BY id DESC LIMIT 1").get() || null;
const running = (id) => db.prepare("SELECT * FROM gov_candidates WHERE election_id = ? AND status = 'running' ORDER BY id").all(id);
const turnout = (id) => db.prepare("SELECT COUNT(*) AS n FROM gov_ballots WHERE election_id = ?").get(id).n;
const say = (title, body) => news.addRaw({ kind: "election", title, body, authorId: "" });

// Prévient Discord (logs, messages privés) : branché par governmentRoutes.js. (type, données)
let notifier = () => {};
const onEvent = (fn) => { notifier = fn; };
const emit = (type, data) => {
    try {
        notifier(type, data);
    } catch (error) {
        console.error("❌ Élection : message impossible :", error);
    }
};

// Pourquoi ce joueur ne peut pas être candidat ("" : il peut)
function blocked(discordId) {
    if (!inv.getCharacter(discordId)) return "Crée d'abord ton personnage.";
    const m = company.membershipOf(discordId);
    if (m?.role === "boss" && m.company.sector !== gov.SECTOR) return `Tu diriges ${m.company.name}. Confie ton entreprise à quelqu'un avant de te présenter.`;
    return "";
}

/* ---------- Les étapes ---------- */

function openRaw(staffId, now) {
    db.prepare("INSERT INTO gov_elections (opened_by, opened_at, candidacy_end) VALUES (?, ?, ?)").run(String(staffId || ""), now, now + CANDIDACY_MS);
    say("Élection du gouverneur", "Les candidatures sont ouvertes pendant 5 jours. Présente-toi, ou lis les programmes.");
}

function cancelRaw(e, reason, now) {
    db.prepare("UPDATE gov_elections SET status = 'cancelled', ended_at = ?, ended_reason = ? WHERE id = ?").run(now, reason, e.id);
}

// Le gagnant prend la tête de l'entreprise. false : au staff de le faire depuis la fiche de l'entreprise
function handOver(winnerId) {
    const c = gov.theCompany();
    if (!c) return false;
    if (c.boss_id === winnerId) return true;
    try {
        const m = company.membershipOf(winnerId);
        if (m && m.company.id !== c.id) company.quit({ discordId: winnerId });
        company.changeBoss({ companyId: c.id, newBossId: winnerId, staffId: "", keepOldBoss: true });
        return true;
    } catch (error) {
        console.error("❌ Élection : passation impossible :", error.message);
        return false;
    }
}

function finish(e, list, now) {
    const top = Math.max(...list.map((c) => c.votes));
    const first = list.filter((c) => c.votes === top);
    const winner = first[crypto.randomInt(first.length)];
    const alone = e.status === "candidacy";
    const oldId = gov.theCompany().boss_id;
    db.prepare("UPDATE gov_elections SET status = 'done', ended_at = ?, winner_id = ?, winner_name = ?, drawn = ? WHERE id = ?")
        .run(now, winner.discord_id, winner.name, first.length > 1 ? 1 : 0, e.id);
    const handed = handOver(winner.discord_id);
    if (handed) db.prepare("UPDATE gov_elections SET handed = 1 WHERE id = ?").run(e.id);
    const how = alone ? "Seule candidature : pas de vote." : first.length > 1 ? `Égalité à ${top} voix, départagée au sort.` : `${top} voix sur ${turnout(e.id)}.`;
    say(`${winner.name} remporte l'élection`, `${how} ${winner.name} est à la tête de Leonida.`);
    emit("done", { winnerId: winner.discord_id, winner: winner.name, oldId, how, handed });
}

function settle(now = Date.now()) {
    const e = current();
    if (!e) {
        const last = latest();
        if (last && setting() && now >= last.ended_at + NEXT_MS && gov.theCompany()) {
            openRaw("", now);
            emit("open", {});
        }
        return;
    }
    if (!gov.theCompany()) {
        cancelRaw(e, "Il n'y a plus de gouvernement.", now);
        return;
    }
    if (now < (e.status === "candidacy" ? e.candidacy_end : e.vote_end)) {
        if (e.status === "voting" && !e.reminded && now >= e.vote_end - REMIND_MS) {
            db.prepare("UPDATE gov_elections SET reminded = 1 WHERE id = ?").run(e.id);
            say("Dernier jour pour voter", "Le vote pour l'élection du gouverneur se termine dans moins de 24 heures.");
        }
        return;
    }
    // Fin d'une étape : ceux qui ne peuvent plus gouverner sortent de la liste
    const list = running(e.id).filter((c) => {
        const why = blocked(c.discord_id);
        if (why) db.prepare("UPDATE gov_candidates SET status = 'left', reason = 'Ne peut plus se présenter' WHERE id = ?").run(c.id);
        return !why;
    });
    if (!list.length || (e.status === "voting" && !list.some((c) => c.votes))) {
        cancelRaw(e, list.length ? "Personne n'a voté." : "Aucun candidat.", now);
        say("Élection sans résultat", `${list.length ? "Personne n'a voté." : "Aucun candidat."} Le gouverneur reste en place.`);
        emit("void", {});
        return;
    }
    if (e.status === "candidacy" && list.length > 1) {
        db.prepare("UPDATE gov_elections SET status = 'voting', vote_start = ?, vote_end = ? WHERE id = ?").run(now, now + VOTE_MS, e.id);
        say("Le vote est ouvert", `${list.length} candidats au poste de gouverneur. Tu as 48 heures pour voter, et ton vote est secret.`);
        emit("voting", { count: list.length });
        return;
    }
    finish(e, list, now);
}

function startSweep() {
    const timer = setInterval(() => {
        try {
            settle();
        } catch (error) {
            console.error("❌ Élection :", error);
        }
    }, SWEEP_MS);
    timer.unref?.();
    return timer;
}

/* ---------- Joueurs ---------- */

function need(status, message) {
    settle();
    const e = current();
    if (e?.status !== status) throw new CompanyError(message);
    return e;
}

// Se présenter, ou corriger son programme
function run({ discordId, slogan, program }) {
    const id = String(discordId);
    const e = need("candidacy", "Les candidatures ne sont pas ouvertes.");
    const why = blocked(id);
    if (why) throw new CompanyError(why);
    const line = String(slogan ?? "").replace(/\s+/g, " ").trim();
    const text = String(program ?? "").replace(/\r/g, "").trim();
    if (line.length < 3 || line.length > SLOGAN_MAX) throw new CompanyError(`Slogan : 3 à ${SLOGAN_MAX} caractères.`);
    if (text.length < 30 || text.length > PROGRAM_MAX) throw new CompanyError(`Programme : 30 à ${PROGRAM_MAX} caractères.`);
    const mine = db.prepare("SELECT * FROM gov_candidates WHERE election_id = ? AND discord_id = ?").get(e.id, id);
    if (mine?.status === "removed") throw new CompanyError(`Le staff a retiré ta candidature : ${mine.reason}`);
    if (mine?.status !== "running" && running(e.id).length >= CANDIDATES_MAX) throw new CompanyError(`${CANDIDATES_MAX} candidats au plus.`);
    db.prepare(`INSERT INTO gov_candidates (election_id, discord_id, name, slogan, program, at) VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(election_id, discord_id) DO UPDATE SET name = excluded.name, slogan = excluded.slogan, program = excluded.program, status = 'running', reason = ''`)
        .run(e.id, id, company.nameOf(id), line, text, Date.now());
    return { isNew: mine?.status !== "running", slogan: line, program: text };
}

function leave({ discordId }) {
    const e = need("candidacy", "Tu ne peux plus retirer ta candidature : le vote a commencé ou l'élection est finie.");
    const done = db.prepare("UPDATE gov_candidates SET status = 'left', reason = 'Retirée par le candidat' WHERE election_id = ? AND discord_id = ? AND status = 'running'").run(e.id, String(discordId));
    if (!done.changes) throw new CompanyError("Tu n'es pas candidat.");
}

// Pourquoi ce joueur ne peut pas voter ("" : il peut)
function cannotVote(e, id) {
    const character = inv.getCharacter(id);
    if (!character) return "Crée d'abord ton personnage.";
    if (character.created_at >= e.vote_start) return "Ton personnage a été créé après l'ouverture du vote : tu voteras à la prochaine élection.";
    return "";
}
const hasVoted = (e, id) => Boolean(db.prepare("SELECT 1 FROM gov_ballots WHERE election_id = ? AND discord_id = ?").get(e.id, id));

function vote({ discordId, candidateId }) {
    const id = String(discordId);
    const e = need("voting", "Il n'y a pas de vote en cours.");
    const why = cannotVote(e, id);
    if (why) throw new CompanyError(why);
    transaction(() => {
        if (hasVoted(e, id)) throw new CompanyError("Tu as déjà voté.");
        const done = db.prepare("UPDATE gov_candidates SET votes = votes + 1 WHERE id = ? AND election_id = ? AND status = 'running'").run(Number(candidateId) || 0, e.id);
        if (!done.changes) throw new CompanyError("Ce candidat n'est plus dans l'élection.");
        db.prepare("INSERT INTO gov_ballots (election_id, discord_id) VALUES (?, ?)").run(e.id, id);
    });
}

// Personnage effacé (dans la transaction de company.resetCharacter)
function forgetRaw(discordId) {
    const e = current();
    if (e) db.prepare("UPDATE gov_candidates SET status = 'left', reason = 'Personnage réinitialisé' WHERE election_id = ? AND discord_id = ? AND status = 'running'").run(e.id, String(discordId));
}

function lastResult() {
    const e = db.prepare("SELECT * FROM gov_elections WHERE status = 'done' ORDER BY id DESC LIMIT 1").get();
    if (!e) return null;
    const list = running(e.id).map((c) => ({ id: c.id, name: c.name, votes: c.votes, won: c.discord_id === e.winner_id })).sort((a, b) => b.won - a.won || b.votes - a.votes);
    return { at: e.ended_at, winner: e.winner_name, drawn: Boolean(e.drawn), voters: turnout(e.id), handed: Boolean(e.handed), candidates: list };
}

function view(discordId) {
    settle();
    const id = String(discordId);
    const e = current();
    const limits = { slogan: SLOGAN_MAX, program: PROGRAM_MAX };
    if (!e) return { status: "none", limits, last: lastResult() };
    const mine = db.prepare("SELECT * FROM gov_candidates WHERE election_id = ? AND discord_id = ?").get(e.id, id);
    const m = company.membershipOf(id);
    return {
        status: e.status, limits, last: lastResult(),
        candidacyEnd: e.candidacy_end, voteEnd: e.vote_end || null, voters: turnout(e.id),
        candidates: running(e.id).map((c) => ({ id: c.id, name: c.name, slogan: c.slogan, program: c.program, mine: c.discord_id === id })),
        running: mine?.status === "running",
        whyNotRun: mine?.status === "removed" ? `Le staff a retiré ta candidature : ${mine.reason}` : blocked(id),
        leavesJob: m && m.company.sector !== gov.SECTOR ? m.company.name : "",
        voted: hasVoted(e, id), whyNotVote: e.status === "voting" ? cannotVote(e, id) : ""
    };
}

/* ---------- Staff ---------- */

function open({ staffId }) {
    settle();
    if (!gov.theCompany()) throw new CompanyError("Il n'y a pas encore de gouvernement.");
    if (current()) throw new CompanyError("Une élection est déjà en cours.");
    openRaw(staffId, Date.now());
}

const reasonOf = (reason) => {
    const text = String(reason ?? "").trim().slice(0, 200);
    if (text.length < 3) throw new CompanyError("Indique le motif.");
    return text;
};

function cancel({ reason }) {
    const text = reasonOf(reason);
    settle();
    const e = current();
    if (!e) throw new CompanyError("Il n'y a pas d'élection en cours.");
    cancelRaw(e, `Annulée par le staff : ${text}`, Date.now());
    say("Élection annulée", `${text}\nLe gouverneur reste en place.`);
    return { reason: text };
}

function removeCandidate({ candidateId, reason }) {
    const text = reasonOf(reason);
    settle();
    const e = current();
    const c = e && running(e.id).find((x) => x.id === Number(candidateId));
    if (!c) throw new CompanyError("Ce candidat n'est plus dans l'élection.");
    db.prepare("UPDATE gov_candidates SET status = 'removed', reason = ? WHERE id = ?").run(text, c.id);
    return { id: c.discord_id, name: c.name, reason: text };
}

function setAuto({ on }) {
    db.prepare("INSERT INTO gov_settings (key, value) VALUES ('elections_auto', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(on ? 1 : 0);
}

function staffView() {
    settle();
    const e = current();
    const last = latest();
    return {
        status: e?.status || "none", openedAt: e?.opened_at || null, candidacyEnd: e?.candidacy_end || null, voteEnd: e?.vote_end || null,
        voters: e ? turnout(e.id) : 0, candidates: e ? running(e.id).map((c) => ({ id: c.id, name: c.name, slogan: c.slogan, program: c.program })) : [],
        auto: Boolean(setting()), nextAt: !e && last && setting() ? last.ended_at + NEXT_MS : null,
        cancelled: !e && last?.status === "cancelled" ? last.ended_reason : "", last: lastResult()
    };
}

module.exports = { DAY, CANDIDACY_MS, VOTE_MS, NEXT_MS, onEvent, settle, startSweep, run, leave, vote, forgetRaw, view, open, cancel, removeCandidate, setAuto, staffView };
