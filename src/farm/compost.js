// =========================================
// FERME — compostage : production d'engrais (mini-jeu en 3 phases)
// -----------------------------------------
// 1. start  : le fermier lance un lot ; le serveur tire les paramètres.
//             Refusé s'il a fini un lot il y a moins de « compost_cooldown »
//             minutes, ou si le stock d'engrais de la ferme est au maximum.
// 2. Le panel fait jouer Mélanger / Retourner le tas / Ensacher et renvoie
//    les gestes BRUTS ; finish les REJOUE (compostRules.js) → score 0-100.
// 3. Sacs d'engrais = lot_min + (lot_max - lot_min) × score / 100, rangés dans
//    le stockage de la ferme (jamais au-delà du stock maximum).
// Une partie non terminée est abandonnée après 15 minutes.
// =========================================

const { db, transaction } = require("../database/db");
const company = require("../company/company");
const farm = require("./farm");
const rules = require("./compostRules");

const { CompanyError } = company;
const ITEM = "engrais";
const ABANDON_MS = 15 * 60_000;

db.exec(`
    CREATE TABLE IF NOT EXISTS farm_compost (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        company_id  INTEGER NOT NULL,
        actor_id    TEXT NOT NULL,
        params      TEXT NOT NULL,
        status      TEXT NOT NULL DEFAULT 'playing',   -- playing | done | abandoned
        score       INTEGER,
        detail      TEXT NOT NULL DEFAULT '{}',
        sacks       INTEGER NOT NULL DEFAULT 0,
        started_at  INTEGER NOT NULL,
        finished_at INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS idx_farm_compost ON farm_compost(company_id, id DESC);
    CREATE INDEX IF NOT EXISTS idx_farm_compost_actor ON farm_compost(actor_id, status);
`);

const STATUS_LABELS = { playing: "En cours", done: "Ensaché", abandoned: "Abandonné" };

function sweep() {
    db.prepare("UPDATE farm_compost SET status = 'abandoned' WHERE status = 'playing' AND started_at < ?").run(Date.now() - ABANDON_MS);
}

function sacksFor(score) {
    const min = farm.getSetting("compost_lot_min");
    const max = farm.getSetting("compost_lot_max");
    return Math.round(min + ((max - min) * Math.max(0, Math.min(100, score))) / 100);
}

// Temps restant avant de pouvoir relancer un lot (ms, 0 = prêt)
function cooldownLeft(actorId, now = Date.now()) {
    const last = db.prepare("SELECT finished_at FROM farm_compost WHERE actor_id = ? AND status = 'done' ORDER BY finished_at DESC LIMIT 1").get(String(actorId));
    if (!last) return 0;
    return Math.max(0, last.finished_at + farm.getSetting("compost_cooldown") * 60_000 - now);
}

function rowView(r) {
    return {
        id: r.id, status: r.status, statusLabel: STATUS_LABELS[r.status] || r.status, score: r.score,
        detail: JSON.parse(r.detail || "{}"), sacks: r.sacks, actor: company.nameOf(r.actor_id) || "", actorId: r.actor_id,
        startedAt: r.started_at, finishedAt: r.finished_at || null
    };
}

function view(actorId, companyId) {
    const a = farm.requireFarmer(actorId, companyId);
    sweep();
    const rows = db.prepare("SELECT * FROM farm_compost WHERE company_id = ? ORDER BY id DESC LIMIT 20").all(a.company.id);
    const mine = db.prepare("SELECT * FROM farm_compost WHERE actor_id = ? AND status = 'playing' AND company_id = ?").get(String(actorId), a.company.id);
    const max = farm.getSetting("engrais_max");
    return {
        stock: farm.stockCount(a.company.id, ITEM),
        max,
        cooldownLeft: cooldownLeft(actorId),
        lot: { min: farm.getSetting("compost_lot_min"), max: farm.getSetting("compost_lot_max") },
        mine: mine ? { ...rowView(mine), params: JSON.parse(mine.params) } : null,
        recent: rows.filter((r) => r.status !== "playing").map(rowView)
    };
}

function start({ actorId, companyId, random = Math.random }) {
    const a = farm.requireFarmer(actorId, companyId);
    sweep();
    return transaction(() => {
        const open = db.prepare("SELECT * FROM farm_compost WHERE actor_id = ? AND status = 'playing'").get(String(actorId));
        if (open) {
            if (open.company_id === a.company.id) return { id: open.id, params: JSON.parse(open.params), resumed: true };
            db.prepare("UPDATE farm_compost SET status = 'abandoned' WHERE id = ?").run(open.id);
        }
        const wait = cooldownLeft(actorId);
        if (wait > 0) throw new CompanyError(`Le tas n'est pas prêt : reviens dans ${Math.ceil(wait / 60_000)} min.`);
        if (farm.stockCount(a.company.id, ITEM) >= farm.getSetting("engrais_max")) {
            throw new CompanyError("Le stock d'engrais de la ferme est plein : vends-en avant de relancer un lot.");
        }
        const params = rules.makeParams(random);
        const info = db.prepare("INSERT INTO farm_compost (company_id, actor_id, params, started_at) VALUES (?, ?, ?, ?)")
            .run(a.company.id, String(actorId), JSON.stringify(params), Date.now());
        return { id: Number(info.lastInsertRowid), params, resumed: false };
    });
}

function ownPlaying(actorId, companyId, id) {
    farm.requireFarmer(actorId, companyId);
    sweep();
    const r = db.prepare("SELECT * FROM farm_compost WHERE id = ? AND company_id = ?").get(Number(id), Number(companyId));
    if (!r || r.actor_id !== String(actorId)) throw new CompanyError("Ce lot n'est pas le tien.");
    if (r.status !== "playing") throw new CompanyError("Ce lot est déjà terminé.");
    return r;
}

function finish({ actorId, companyId, id, gestures, now = Date.now() }) {
    const r = ownPlaying(actorId, companyId, id);
    const params = JSON.parse(r.params);
    if (now - r.started_at < rules.minDuration(params)) throw new CompanyError("Trop rapide : joue les trois étapes jusqu'au bout.");
    const { score, detail } = rules.scoreAll(params, gestures || {});
    return transaction(() => {
        // Fumier de l'élevage : s'il y en a assez, le lot en utilise et donne des sacs en plus
        const dung = farm.getSetting("compost_fumier");
        const withDung = dung > 0 && farm.stockCount(r.company_id, "fumier") >= dung;
        if (withDung) farm.takeStock(r.company_id, "fumier", dung, "sacs de fumier");
        const wanted = sacksFor(score) + (withDung ? farm.getSetting("compost_fumier_bonus") : 0);
        const room = Math.max(0, farm.getSetting("engrais_max") - farm.stockCount(r.company_id, ITEM));
        const sacks = Math.min(wanted, room);
        if (sacks > 0) company.addToStock(r.company_id, ITEM, sacks);
        db.prepare("UPDATE farm_compost SET status = 'done', score = ?, detail = ?, sacks = ?, finished_at = ? WHERE id = ?")
            .run(score, JSON.stringify(detail), sacks, now, r.id);
        company.log(r.company_id, "produce", { actorId, itemId: ITEM, quantity: sacks, note: `Compostage, score ${score}/100` });
        return { score, detail, sacks, capped: sacks < wanted, lost: wanted - sacks, dung: withDung ? dung : 0 };
    });
}

function abandon({ actorId, companyId, id }) {
    const r = ownPlaying(actorId, companyId, id);
    db.prepare("UPDATE farm_compost SET status = 'abandoned', finished_at = ? WHERE id = ?").run(Date.now(), r.id);
    return { ok: true };
}

module.exports = { ITEM, sacksFor, cooldownLeft, view, start, finish, abandon };
