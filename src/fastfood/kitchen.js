// =========================================
// FAST-FOOD — la cuisine : cuissons, comptoir, burgers et menus
// -----------------------------------------
//   Cuisson     plaque ou friteuse : 1 à « batch_max » fournées, un mini-jeu
//   Burger      assemblage selon le ticket : 1 à « stack_max » burgers identiques, un mini-jeu
//   Comptoir    préparations rapides et menus, sans geste
// Les ingrédients sortent du stockage au début et reviennent si la partie est abandonnée
// (par le joueur, ou toute seule après 15 minutes). Le score décide de la quantité servie.
// Les gestes sont rejoués ici (kitchenRules.js) : le panel n'envoie pas de score.
// =========================================

const { db, transaction } = require("../database/db");
const company = require("../company/company");
const { getItem } = require("../inventory/catalogue");
const { stockCount, takeStock } = require("../metal/metal");
const fastfood = require("./fastfood");
const rules = require("./kitchenRules");
const { COOK, PREP, BURGERS, DECOYS, MAX_TRAYS, MENUS, FARM_GOODS, KITCHEN_GOODS } = require("./recipes");

const { CompanyError } = company;
const ABANDON_MS = 15 * 60_000;
const FAIL_SCORE = 15;   // en dessous : tout part à la poubelle

db.exec(`
    CREATE TABLE IF NOT EXISTS fastfood_jobs (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        company_id  INTEGER NOT NULL,
        actor_id    TEXT NOT NULL,
        kind        TEXT NOT NULL,                     -- grill | fryer | stack
        item_id     TEXT NOT NULL,                     -- objet préparé
        quantity    INTEGER NOT NULL,                  -- quantité visée (score parfait)
        inputs      TEXT NOT NULL DEFAULT '[]',        -- ingrédients sortis du stockage [[objet, quantité]]
        params      TEXT NOT NULL,
        status      TEXT NOT NULL DEFAULT 'playing',   -- playing | done | abandoned
        score       INTEGER,
        amount      INTEGER NOT NULL DEFAULT 0,        -- quantité obtenue
        started_at  INTEGER NOT NULL,
        finished_at INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS idx_fastfood_jobs ON fastfood_jobs(company_id, status, finished_at);
    CREATE INDEX IF NOT EXISTS idx_fastfood_jobs_actor ON fastfood_jobs(actor_id, status, finished_at);
`);

const nameOfItem = (id) => getItem(id)?.name || id;
const listOf = (cost, companyId) => cost.map(([id, n]) => ({ itemId: id, name: nameOfItem(id), quantity: n, have: stockCount(companyId, id) }));

function wholeNumber(quantity, max, what) {
    const n = Number(quantity);
    if (!Number.isInteger(n) || n < 1 || n > max) throw new CompanyError(`${what} : entre 1 et ${max}.`);
    return n;
}

/* ---------- Pause ---------- */

function waitLeft(actorId, now = Date.now()) {
    const last = db.prepare("SELECT MAX(finished_at) AS at FROM fastfood_jobs WHERE actor_id = ? AND status = 'done'").get(String(actorId)).at;
    return last ? Math.max(0, last + fastfood.getSetting("rest_seconds") * 1000 - now) : 0;
}

/* ---------- Début ---------- */

// Remet les ingrédients dans le stockage sans vérifier les 4 tonnes : ils en viennent
function close(row) {
    db.prepare("UPDATE fastfood_jobs SET status = 'abandoned', finished_at = ? WHERE id = ?").run(Date.now(), row.id);
    if (!company.getCompany(row.company_id)) return;
    for (const [id, n] of JSON.parse(row.inputs)) {
        db.prepare("INSERT INTO rp_company_stock (company_id, item_id, quantity) VALUES (?, ?, ?) ON CONFLICT(company_id, item_id) DO UPDATE SET quantity = quantity + excluded.quantity")
            .run(row.company_id, id, n);
    }
}

function sweep() {
    const old = db.prepare("SELECT * FROM fastfood_jobs WHERE status = 'playing' AND started_at < ?").all(Date.now() - ABANDON_MS);
    if (old.length) transaction(() => old.forEach(close));
}

const playing = (actorId) => db.prepare("SELECT * FROM fastfood_jobs WHERE actor_id = ? AND status = 'playing'").get(String(actorId)) || null;
const jobOut = (r) => ({ id: r.id, kind: r.kind, itemId: r.item_id, itemName: nameOfItem(r.item_id), quantity: r.quantity, params: JSON.parse(r.params) });

function consume(companyId, cost) {
    const missing = cost.map(([id, n]) => [id, n - stockCount(companyId, id)]).filter(([, n]) => n > 0);
    if (missing.length) throw new CompanyError(`Il manque dans le stockage : ${missing.map(([id, n]) => `${n} × ${nameOfItem(id)}`).join(", ")}.`);
    for (const [id, n] of cost) takeStock(companyId, id, n);
}
const times = (cost, n) => cost.map(([id, q]) => [id, q * n]);

// Objet demandé → partie à jouer, ingrédients et quantité visée
function plan(itemId, quantity, random) {
    const cook = COOK.find((x) => x.id === itemId);
    if (cook) {
        const n = wholeNumber(quantity, fastfood.getSetting("batch_max"), "Nombre de fournées");
        return { kind: cook.station, quantity: cook.out * n, cost: times(cook.cost, n), params: cook.station === "grill" ? rules.makeGrill(random) : rules.makeFry(random) };
    }
    const burger = BURGERS.find((x) => x.id === itemId);
    if (!burger) throw new CompanyError("Choisis ce que tu veux préparer.");
    const n = wholeNumber(quantity, fastfood.getSetting("stack_max"), "Nombre de burgers");
    const extras = DECOYS.filter((x) => !burger.layers.includes(x)).slice(0, Math.max(0, MAX_TRAYS - new Set(burger.layers).size));
    return { kind: "stack", quantity: n, cost: times(burger.cost, n), params: rules.makeStack(burger.layers, extras, random) };
}

function start({ actorId, companyId, itemId, quantity = 1, random = Math.random }) {
    const a = fastfood.requireCook(actorId, companyId);
    sweep();
    return transaction(() => {
        const open = playing(actorId);
        if (open) {
            if (open.company_id === a.company.id) return { ...jobOut(open), resumed: true };
            close(open);
        }
        const wait = waitLeft(actorId);
        if (wait > 0) throw new CompanyError(`Souffle un peu : tu peux reprendre dans ${Math.ceil(wait / 1000)} s.`);
        const p = plan(String(itemId || ""), quantity, random);
        consume(a.company.id, p.cost);
        const info = db.prepare("INSERT INTO fastfood_jobs (company_id, actor_id, kind, item_id, quantity, inputs, params, started_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
            .run(a.company.id, String(actorId), p.kind, String(itemId), p.quantity, JSON.stringify(p.cost), JSON.stringify(p.params), Date.now());
        return { ...jobOut(db.prepare("SELECT * FROM fastfood_jobs WHERE id = ?").get(Number(info.lastInsertRowid))), resumed: false };
    });
}

/* ---------- Fin ---------- */

function own(actorId, companyId, id) {
    fastfood.requireCook(actorId, companyId);
    sweep();
    const r = db.prepare("SELECT * FROM fastfood_jobs WHERE id = ? AND company_id = ?").get(Number(id), Number(companyId));
    if (!r || r.actor_id !== String(actorId)) throw new CompanyError("Cette préparation n'est pas la tienne.");
    if (r.status !== "playing") throw new CompanyError("Cette préparation est déjà terminée.");
    return r;
}

const JUDGE = {
    grill: { min: rules.grillMinDuration, score: (p, g) => ({ score: rules.scoreGrill(p, g) }) },
    fryer: { min: rules.fryingMinDuration, score: rules.scoreFrying },
    stack: { min: rules.stackMinDuration, score: (p, g) => ({ score: rules.scoreStack(p, g) }) }
};
const KIND_NOTES = { grill: "Plaque", fryer: "Friteuse", stack: "Assemblage" };

function finish({ actorId, companyId, id, gestures, now = Date.now() }) {
    const r = own(actorId, companyId, id);
    const params = JSON.parse(r.params);
    const judge = JUDGE[r.kind];
    const { score, detail = null } = judge.score(params, gestures);
    // Une partie ratée peut finir plus tôt ; une partie qui rapporte prend forcément ce temps
    if (score >= FAIL_SCORE && now - r.started_at < judge.min(params, gestures)) throw new CompanyError("Trop rapide : va jusqu'au bout de la préparation.");
    const amount = score < FAIL_SCORE ? 0 : Math.max(1, Math.round(r.quantity * (0.4 + (0.6 * score) / 100)));
    return transaction(() => {
        if (amount) {
            company.addToStock(r.company_id, r.item_id, amount);
            company.log(r.company_id, "produce", { actorId, itemId: r.item_id, quantity: amount, note: `${KIND_NOTES[r.kind]}, score ${score}/100` });
        }
        db.prepare("UPDATE fastfood_jobs SET status = 'done', score = ?, amount = ?, finished_at = ? WHERE id = ?").run(score, amount, now, r.id);
        return { kind: r.kind, score, detail, item: r.item_id, itemName: nameOfItem(r.item_id), amount, asked: r.quantity, wait: waitLeft(actorId, now) };
    });
}

function abandon({ actorId, companyId, id }) {
    const r = own(actorId, companyId, id);
    transaction(() => close(r));
    return { ok: true };
}

/* ---------- Comptoir : préparations et menus ---------- */

function prepare({ actorId, companyId, itemId, quantity }) {
    const a = fastfood.requireCook(actorId, companyId);
    const p = PREP.find((x) => x.id === itemId) || MENUS.find((x) => x.id === itemId);
    if (!p) throw new CompanyError("Cette préparation n'existe pas.");
    const n = wholeNumber(quantity, fastfood.getSetting("prep_max"), "Quantité");
    const made = n * (p.out || 1);
    return transaction(() => {
        consume(a.company.id, times(p.cost, n));
        company.addToStock(a.company.id, p.id, made);
        company.log(a.company.id, "assemble", { actorId, itemId: p.id, quantity: made });
        return { itemId: p.id, itemName: nameOfItem(p.id), quantity: made };
    });
}

/* ---------- Ce que la cuisine affiche ---------- */

function view(actorId, companyId) {
    const a = fastfood.requireCook(actorId, companyId);
    sweep();
    const id = a.company.id;
    const mine = playing(actorId);
    const recipe = (r) => ({ id: r.id, name: nameOfItem(r.id), description: getItem(r.id).description || "", out: r.out || 1, stock: stockCount(id, r.id), cost: listOf(r.cost, id) });
    const goods = (ids) => ids.map((x) => ({ itemId: x, name: nameOfItem(x), quantity: stockCount(id, x) }));
    const rows = db.prepare("SELECT * FROM fastfood_jobs WHERE company_id = ? AND status = 'done' ORDER BY finished_at DESC, id DESC LIMIT 10").all(id);
    return {
        wait: waitLeft(actorId),
        max: { batch: fastfood.getSetting("batch_max"), stack: fastfood.getSetting("stack_max"), prep: fastfood.getSetting("prep_max") },
        farmGoods: goods(FARM_GOODS),
        kitchenGoods: goods(KITCHEN_GOODS),
        cook: COOK.map((r) => ({ ...recipe(r), station: r.station })),
        prep: PREP.map(recipe),
        burgers: BURGERS.map((r) => ({ ...recipe(r), layers: r.layers })),
        menus: MENUS.map(recipe),
        mine: mine && mine.company_id === id ? jobOut(mine) : null,
        recent: rows.map((r) => ({ id: r.id, kind: r.kind, actor: company.nameOf(r.actor_id) || "", itemId: r.item_id, itemName: nameOfItem(r.item_id), amount: r.amount, score: r.score, at: r.finished_at }))
    };
}

module.exports = { waitLeft, start, finish, abandon, prepare, view };
