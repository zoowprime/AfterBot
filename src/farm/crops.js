// =========================================
// FERME — cultures (parcelles) et fournil
// -----------------------------------------
// Parcelles : la ferme en a « plots » (réglage staff). Semer coûte 1 sac
// d'ENGRAIS pris dans son propre stockage (la ferme utilise son engrais).
// La culture pousse en temps réel (« <culture>_minutes »), puis reste mûre
// « rot_hours » heures ; passé ce délai elle pourrit et la parcelle est à nettoyer.
// Récolte = mini-jeu (fieldRules.js) : récolte = base × (0,4 + 0,8 × score/100),
// rangée dans le stockage. Une seule récolte à la fois par parcelle.
// Fournil : « bake_wheat » bottes de blé retirées au début → mini-jeu → pains
// (bake_bread × score, au moins 1 si un pain est sorti à temps).
// Une partie non terminée est abandonnée après 15 minutes.
// =========================================

const { db, transaction } = require("../database/db");
const company = require("../company/company");
const { getItem } = require("../inventory/catalogue");
const farm = require("./farm");
const rules = require("./fieldRules");

const { CompanyError } = company;
const ABANDON_MS = 15 * 60_000;
const FERTILIZER = "engrais";

// Cultures : id = préfixe des réglages, item = ce que donne la récolte
const CROPS = [
    { id: "tomate", name: "Tomates", item: "tomate", emoji: "🍅" },
    { id: "salade", name: "Salades", item: "salade", emoji: "🥬" },
    { id: "oignon", name: "Oignons", item: "oignon", emoji: "🧅" },
    { id: "pomme_de_terre", name: "Pommes de terre", item: "pomme_de_terre", emoji: "🥔" },
    { id: "ble", name: "Blé", item: "ble", emoji: "🌾" },
    { id: "chanvre", name: "Chanvre", item: "graines_cannabis", emoji: "🌱" }
];
const CROP = new Map(CROPS.map((c) => [c.id, c]));

db.exec(`
    CREATE TABLE IF NOT EXISTS farm_plots (
        company_id  INTEGER NOT NULL,
        slot        INTEGER NOT NULL,
        crop        TEXT NOT NULL,
        planted_by  TEXT NOT NULL,
        planted_at  INTEGER NOT NULL,
        ready_at    INTEGER NOT NULL,
        PRIMARY KEY (company_id, slot)
    );
    CREATE TABLE IF NOT EXISTS farm_games (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        kind        TEXT NOT NULL,                     -- harvest | bake
        company_id  INTEGER NOT NULL,
        actor_id    TEXT NOT NULL,
        slot        INTEGER,                           -- parcelle (récolte)
        crop        TEXT NOT NULL DEFAULT '',
        params      TEXT NOT NULL,
        status      TEXT NOT NULL DEFAULT 'playing',   -- playing | done | abandoned
        score       INTEGER,
        amount      INTEGER NOT NULL DEFAULT 0,        -- quantité produite
        started_at  INTEGER NOT NULL,
        finished_at INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS idx_farm_games ON farm_games(company_id, id DESC);
`);

const nameOfItem = (id) => getItem(id)?.name || id;

function sweep() {
    db.prepare("UPDATE farm_games SET status = 'abandoned', finished_at = ? WHERE status = 'playing' AND started_at < ?").run(Date.now(), Date.now() - ABANDON_MS);
}

/* ---------- Parcelles ---------- */

function plotState(row, now = Date.now()) {
    if (!row) return "empty";
    if (now < row.ready_at) return "growing";
    if (now > row.ready_at + farm.getSetting("rot_hours") * 3_600_000) return "rotten";
    return "ready";
}

function plotsView(companyId, now = Date.now()) {
    const count = farm.getSetting("plots");
    const rows = new Map(db.prepare("SELECT * FROM farm_plots WHERE company_id = ?").all(Number(companyId)).map((r) => [r.slot, r]));
    const busy = new Map(db.prepare("SELECT slot, actor_id FROM farm_games WHERE company_id = ? AND kind = 'harvest' AND status = 'playing'").all(Number(companyId)).map((r) => [r.slot, r.actor_id]));
    const out = [];
    // Parcelles au-delà du réglage : gardées tant qu'elles ont une culture
    const max = Math.max(count, ...[...rows.keys()].map((s) => s + 1));
    for (let slot = 0; slot < max; slot++) {
        const r = rows.get(slot);
        if (slot >= count && !r) continue;
        const state = plotState(r, now);
        const crop = r ? CROP.get(r.crop) : null;
        out.push({
            slot, state, crop: crop ? { id: crop.id, name: crop.name, emoji: crop.emoji } : null,
            plantedBy: r ? company.nameOf(r.planted_by) || "" : null,
            plantedAt: r?.planted_at || null, readyAt: r?.ready_at || null,
            progress: r ? Math.max(0, Math.min(1, (now - r.planted_at) / Math.max(1, r.ready_at - r.planted_at))) : 0,
            rotAt: r ? r.ready_at + farm.getSetting("rot_hours") * 3_600_000 : null,
            harvesting: busy.has(slot) ? company.nameOf(busy.get(slot)) || "Quelqu'un" : null
        });
    }
    return out;
}

function plotRow(companyId, slot) {
    return db.prepare("SELECT * FROM farm_plots WHERE company_id = ? AND slot = ?").get(Number(companyId), Number(slot)) || null;
}

function plant({ actorId, companyId, slot, crop }) {
    const a = farm.requireFarmer(actorId, companyId);
    const c = CROP.get(String(crop));
    if (!c) throw new CompanyError("Choisis une culture.");
    const s = Number(slot);
    if (!Number.isInteger(s) || s < 0 || s >= farm.getSetting("plots")) throw new CompanyError("Cette parcelle n'existe pas.");
    return transaction(() => {
        if (plotRow(a.company.id, s)) throw new CompanyError("Cette parcelle est déjà occupée.");
        farm.takeStock(a.company.id, FERTILIZER, 1, "sac d'engrais");
        const now = Date.now();
        const ready = now + farm.getSetting(`${c.id}_minutes`) * 60_000;
        db.prepare("INSERT INTO farm_plots (company_id, slot, crop, planted_by, planted_at, ready_at) VALUES (?, ?, ?, ?, ?, ?)")
            .run(a.company.id, s, c.id, String(actorId), now, ready);
        company.log(a.company.id, "plant", { actorId, itemId: FERTILIZER, quantity: 1, note: `Parcelle ${s + 1} : ${c.name}` });
        return { slot: s, crop: c.id, readyAt: ready };
    });
}

// Nettoyer une parcelle pourrie (ou arracher une culture : patron seulement)
function clear({ actorId, companyId, slot }) {
    const a = farm.requireFarmer(actorId, companyId);
    const r = plotRow(a.company.id, slot);
    if (!r) throw new CompanyError("Cette parcelle est déjà vide.");
    const state = plotState(r);
    if (state !== "rotten" && !a.isBoss) throw new CompanyError("Seul le patron peut arracher une culture qui n'a pas pourri.");
    sweep();
    if (db.prepare("SELECT 1 FROM farm_games WHERE company_id = ? AND slot = ? AND kind = 'harvest' AND status = 'playing'").get(a.company.id, Number(slot))) {
        throw new CompanyError("Quelqu'un est en train de récolter cette parcelle.");
    }
    db.prepare("DELETE FROM farm_plots WHERE company_id = ? AND slot = ?").run(a.company.id, Number(slot));
    company.log(a.company.id, "clear", { actorId, note: `Parcelle ${Number(slot) + 1} : ${CROP.get(r.crop)?.name || r.crop} ${state === "rotten" ? "pourrie" : "arrachée"}` });
    return { ok: true, state };
}

/* ---------- Parties (récolte, fournil) ---------- */

function myGame(actorId) {
    return db.prepare("SELECT * FROM farm_games WHERE actor_id = ? AND status = 'playing'").get(String(actorId)) || null;
}

function gameOut(r) {
    return { id: r.id, kind: r.kind, slot: r.slot, crop: r.crop, params: JSON.parse(r.params), resumed: true };
}

// Une seule partie à la fois par fermier (récolte, fournil ; le compostage est à part)
function freeOrResume(actorId, companyId, kind, slot) {
    const open = myGame(actorId);
    if (!open) return null;
    if (open.company_id === companyId && open.kind === kind && (kind !== "harvest" || open.slot === slot)) return gameOut(open);
    throw new CompanyError("Tu as déjà une partie en cours : termine-la ou abandonne-la d'abord.");
}

function harvestStart({ actorId, companyId, slot, random = Math.random }) {
    const a = farm.requireFarmer(actorId, companyId);
    sweep();
    const s = Number(slot);
    return transaction(() => {
        const resumed = freeOrResume(actorId, a.company.id, "harvest", s);
        if (resumed) return resumed;
        const r = plotRow(a.company.id, s);
        const state = plotState(r);
        if (state === "empty") throw new CompanyError("Rien n'est planté sur cette parcelle.");
        if (state === "growing") throw new CompanyError("Ce n'est pas encore mûr.");
        if (state === "rotten") throw new CompanyError("La récolte a pourri : nettoie la parcelle.");
        if (db.prepare("SELECT 1 FROM farm_games WHERE company_id = ? AND slot = ? AND kind = 'harvest' AND status = 'playing'").get(a.company.id, s)) {
            throw new CompanyError("Quelqu'un récolte déjà cette parcelle.");
        }
        const params = rules.makeHarvest(random);
        const info = db.prepare("INSERT INTO farm_games (kind, company_id, actor_id, slot, crop, params, started_at) VALUES ('harvest', ?, ?, ?, ?, ?, ?)")
            .run(a.company.id, String(actorId), s, r.crop, JSON.stringify(params), Date.now());
        return { id: Number(info.lastInsertRowid), kind: "harvest", slot: s, crop: r.crop, params, resumed: false };
    });
}

function bakeStart({ actorId, companyId, random = Math.random }) {
    const a = farm.requireFarmer(actorId, companyId);
    sweep();
    return transaction(() => {
        const resumed = freeOrResume(actorId, a.company.id, "bake", null);
        if (resumed) return resumed;
        farm.takeStock(a.company.id, "ble", farm.getSetting("bake_wheat"), "bottes de blé");
        const params = { ...rules.makeBake(random), wheat: farm.getSetting("bake_wheat") };
        const info = db.prepare("INSERT INTO farm_games (kind, company_id, actor_id, crop, params, started_at) VALUES ('bake', ?, ?, 'pain', ?, ?)")
            .run(a.company.id, String(actorId), JSON.stringify(params), Date.now());
        company.log(a.company.id, "bake", { actorId, itemId: "ble", quantity: params.wheat, note: "Fournée lancée" });
        return { id: Number(info.lastInsertRowid), kind: "bake", slot: null, crop: "pain", params, resumed: false };
    });
}

function ownGame(actorId, companyId, id) {
    farm.requireFarmer(actorId, companyId);
    sweep();
    const r = db.prepare("SELECT * FROM farm_games WHERE id = ? AND company_id = ?").get(Number(id), Number(companyId));
    if (!r || r.actor_id !== String(actorId) || (r.kind !== "harvest" && r.kind !== "bake")) throw new CompanyError("Cette partie n'est pas la tienne.");
    if (r.status !== "playing") throw new CompanyError("Cette partie est déjà terminée.");
    return r;
}

function harvestYield(cropId, score) {
    return Math.max(1, Math.round(farm.getSetting(`${cropId}_yield`) * (0.4 + (0.8 * score) / 100)));
}

function finish({ actorId, companyId, id, gestures, now = Date.now() }) {
    const r = ownGame(actorId, companyId, id);
    const params = JSON.parse(r.params);
    if (r.kind === "harvest") {
        if (now - r.started_at < rules.harvestMinDuration(params)) throw new CompanyError("Trop rapide : récolte jusqu'au bout.");
        const score = rules.scoreHarvest(params, gestures);
        const crop = CROP.get(r.crop);
        return transaction(() => {
            const plot = plotRow(r.company_id, r.slot);
            if (!plot || plot.crop !== r.crop) throw new CompanyError("Cette parcelle a changé pendant la récolte.");
            const amount = harvestYield(crop.id, score);
            company.addToStock(r.company_id, crop.item, amount);
            db.prepare("DELETE FROM farm_plots WHERE company_id = ? AND slot = ?").run(r.company_id, r.slot);
            db.prepare("UPDATE farm_games SET status = 'done', score = ?, amount = ?, finished_at = ? WHERE id = ?").run(score, amount, now, r.id);
            company.log(r.company_id, "harvest", { actorId, itemId: crop.item, quantity: amount, note: `Parcelle ${r.slot + 1}, score ${score}/100` });
            return { kind: "harvest", score, amount, item: crop.item, itemName: nameOfItem(crop.item) };
        });
    }
    // Fournil
    if (now - r.started_at < rules.bakeMinDuration(params)) throw new CompanyError("Trop rapide : laisse cuire les pains.");
    const score = rules.scoreBake(params, gestures);
    return transaction(() => {
        const outs = rules.bakeOut(params, gestures).filter((t, i) => rules.loafPoints(params, i, t) > 0).length;
        const amount = outs === 0 ? 0 : Math.max(1, Math.round((farm.getSetting("bake_bread") * score) / 100));
        if (amount > 0) company.addToStock(r.company_id, "pain", amount);
        db.prepare("UPDATE farm_games SET status = 'done', score = ?, amount = ?, finished_at = ? WHERE id = ?").run(score, amount, now, r.id);
        company.log(r.company_id, "produce", { actorId, itemId: "pain", quantity: amount, note: `Fournil, score ${score}/100` });
        return { kind: "bake", score, amount, item: "pain", itemName: nameOfItem("pain") };
    });
}

// Abandon : la récolte reste sur la parcelle ; le blé d'une fournée est rendu
function abandon({ actorId, companyId, id }) {
    const r = ownGame(actorId, companyId, id);
    return transaction(() => {
        db.prepare("UPDATE farm_games SET status = 'abandoned', finished_at = ? WHERE id = ?").run(Date.now(), r.id);
        if (r.kind === "bake") company.addToStock(r.company_id, "ble", JSON.parse(r.params).wheat || 0);
        return { ok: true };
    });
}

function view(actorId, companyId) {
    const a = farm.requireFarmer(actorId, companyId);
    sweep();
    const recent = db.prepare("SELECT * FROM farm_games WHERE company_id = ? AND status = 'done' AND kind IN ('harvest', 'bake') ORDER BY id DESC LIMIT 12").all(a.company.id);
    const mine = myGame(actorId);
    return {
        fertilizer: farm.stockCount(a.company.id, FERTILIZER),
        crops: CROPS.map((c) => ({
            id: c.id, name: c.name, emoji: c.emoji, item: c.item, itemName: nameOfItem(c.item),
            minutes: farm.getSetting(`${c.id}_minutes`), yield: farm.getSetting(`${c.id}_yield`)
        })),
        plots: plotsView(a.company.id),
        rotHours: farm.getSetting("rot_hours"),
        bake: { wheat: farm.getSetting("bake_wheat"), bread: farm.getSetting("bake_bread"), have: farm.stockCount(a.company.id, "ble") },
        mine: mine && mine.company_id === a.company.id && (mine.kind === "harvest" || mine.kind === "bake") ? gameOut(mine) : null,
        recent: recent.map((r) => ({
            id: r.id, kind: r.kind, actor: company.nameOf(r.actor_id) || "", score: r.score, amount: r.amount,
            itemName: r.kind === "bake" ? nameOfItem("pain") : nameOfItem(CROP.get(r.crop)?.item || r.crop), at: r.finished_at
        }))
    };
}

module.exports = { CROPS, plotState, plotsView, plant, clear, harvestStart, bakeStart, finish, abandon, view, harvestYield };
