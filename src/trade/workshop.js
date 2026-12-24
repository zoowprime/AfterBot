// =========================================
// COMMERCE — l'atelier : fabriquer ce que le secteur vend (armurerie, liquor…)
// -----------------------------------------
// Les recettes sont dans market.js (makes). Écran : onglet Actions, « Atelier ».
//   1. start    les matières quittent le STOCKAGE de l'entreprise, le mini-jeu s'ouvre
//   2. finish   l'objet fabriqué va dans le stockage (le score reste au journal)
//   3. cancel   les matières reviennent dans le stockage
// Un seul établi à la fois par joueur ; oublié plus de 15 minutes, il est rangé tout seul.
// =========================================

const { db, transaction } = require("../database/db");
const company = require("../company/company");
const metal = require("../metal/metal");
const { getItem, categoryOf } = require("../inventory/catalogue");
const market = require("./market");
const trade = require("./trade");

const { CompanyError } = company;
const MIN_MS = 6_000;
const ABANDON_MS = 15 * 60_000;

db.exec(`
    CREATE TABLE IF NOT EXISTS trade_crafts (
        id         INTEGER PRIMARY KEY AUTOINCREMENT,
        company_id INTEGER NOT NULL,
        actor_id   TEXT NOT NULL,
        item_id    TEXT NOT NULL,
        quantity   INTEGER NOT NULL,
        inputs     TEXT NOT NULL,                     -- [[objet, quantité]]
        game       TEXT NOT NULL,
        status     TEXT NOT NULL DEFAULT 'running',   -- running | done | cancelled
        score      INTEGER NOT NULL DEFAULT 0,
        started_at INTEGER NOT NULL,
        ended_at   INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS idx_trade_crafts ON trade_crafts(actor_id, status);
`);

const lines = (list) => list.map(([id, quantity]) => ({ itemId: id, name: trade.nameOfItem(id), quantity }));
const craftOut = (r) => r && {
    id: r.id, recipeId: r.item_id, name: trade.nameOfItem(r.item_id), kind: r.game, inputs: lines(JSON.parse(r.inputs)),
    outputs: lines([[r.item_id, r.quantity]]), startedAt: r.started_at, score: r.score
};

function cancelRow(r) {
    company.putBack(r.company_id, JSON.parse(r.inputs));
    db.prepare("UPDATE trade_crafts SET status = 'cancelled', ended_at = ? WHERE id = ?").run(Date.now(), r.id);
}

function sweep() {
    const old = db.prepare("SELECT * FROM trade_crafts WHERE status = 'running' AND started_at < ?").all(Date.now() - ABANDON_MS);
    if (old.length) transaction(() => old.forEach(cancelRow));
}

const running = (actorId) => db.prepare("SELECT * FROM trade_crafts WHERE actor_id = ? AND status = 'running'").get(String(actorId)) || null;

function start({ actorId, companyId, itemId }) {
    const a = trade.requireWorker(actorId, companyId);
    const recipes = market.recipesOf(a.company.sector);
    const recipe = Object.hasOwn(recipes, String(itemId)) ? recipes[itemId] : null;
    if (!recipe) throw new CompanyError("Ton entreprise ne fabrique pas cet objet.");
    sweep();
    return transaction(() => {
        const open = running(actorId);
        if (open?.company_id === a.company.id) throw new CompanyError("Tu as déjà une fabrication en cours : termine-la ou annule-la.");
        if (open) cancelRow(open);
        const missing = recipe.cost.map(([id, n]) => [id, n - metal.stockCount(a.company.id, id)]).filter(([, n]) => n > 0);
        if (missing.length) throw new CompanyError(`Il manque dans le stockage : ${missing.map(([id, n]) => `${n} × ${trade.nameOfItem(id)}`).join(", ")}.`);
        for (const [id, n] of recipe.cost) metal.takeStock(a.company.id, id, n);
        const id = Number(db.prepare("INSERT INTO trade_crafts (company_id, actor_id, item_id, quantity, inputs, game, started_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
            .run(a.company.id, String(actorId), String(itemId), recipe.quantity, JSON.stringify(recipe.cost), recipe.game, Date.now()).lastInsertRowid);
        return craftOut(db.prepare("SELECT * FROM trade_crafts WHERE id = ?").get(id));
    });
}

function own(actorId, companyId, id) {
    trade.requireWorker(actorId, companyId);
    const r = running(actorId);
    if (!r || r.id !== Number(id) || r.company_id !== Number(companyId)) throw new CompanyError("Aucune fabrication en cours.");
    return r;
}

function finish({ actorId, companyId, id, score }) {
    return transaction(() => {
        const r = own(actorId, companyId, id);
        if (Date.now() - r.started_at < MIN_MS) throw new CompanyError("Pas si vite : termine la fabrication.");
        const s = Math.max(0, Math.min(100, Math.round(Number(score) || 0)));
        company.addToStock(r.company_id, r.item_id, r.quantity);
        company.log(r.company_id, "produce", { actorId, itemId: r.item_id, quantity: r.quantity, note: `Atelier, score ${s}/100` });
        db.prepare("UPDATE trade_crafts SET status = 'done', score = ?, ended_at = ? WHERE id = ?").run(s, Date.now(), r.id);
        return craftOut({ ...r, score: s });
    });
}

function cancel({ actorId, companyId, id }) {
    return transaction(() => {
        const r = own(actorId, companyId, id);
        cancelRow(r);
        return craftOut(r);
    });
}

function view(actorId, companyId) {
    const a = trade.requireWorker(actorId, companyId);
    sweep();
    trade.receive(a.company.id);
    const count = (id) => metal.stockCount(a.company.id, id);
    const mine = running(actorId);
    return {
        company: { id: a.company.id, name: a.company.name, sector: a.company.sector },
        craft: mine?.company_id === a.company.id ? craftOut(mine) : null,
        recipes: Object.entries(market.recipesOf(a.company.sector)).map(([id, r]) => ({
            id, name: trade.nameOfItem(id), group: categoryOf(getItem(id)).name, quantity: r.quantity, stock: count(id),
            inputs: r.cost.map(([i, n]) => ({ itemId: i, name: trade.nameOfItem(i), quantity: n, have: count(i) }))
        }))
    };
}

module.exports = { MIN_MS, start, finish, cancel, view };
