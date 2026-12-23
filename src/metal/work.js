// =========================================
// MÉTALLURGIE — les trois étapes et le classement
// -----------------------------------------
//   Récolte    chargement → minerai (et un peu de charbon)
//   Traitement chargement → métal traité (minerai retiré du stockage au début)
//   Fonte      l'objet au CHOIX du joueur, en 3 gestes (chauffer, couler, frapper) :
//              le score décide combien de pièces sont réussies
// Attente (« rest_minutes », 7 min) contre le farm :
//   - le joueur attend après chaque étape terminée, quelle que soit la suivante ;
//   - le lot aussi : le minerai récolté et le métal traité ne sont utilisables
//     qu'après ce délai, même par un collègue.
// Une étape non terminée est abandonnée après 15 minutes ; les matières reviennent.
// Les gestes sont rejoués ici (metalRules.js) : le panel n'envoie pas de score.
// =========================================

const { db, transaction } = require("../database/db");
const company = require("../company/company");
const { getItem } = require("../inventory/catalogue");
const metal = require("./metal");
const rules = require("./metalRules");
const { COAL, VEINS, REFINE, RECIPES, MATERIALS } = require("./recipes");

const { CompanyError } = company;
const ABANDON_MS = 15 * 60_000;
const MIN_ORE = 2;
const FAIL_SCORE = 15;   // en dessous : la coulée entière est ratée
const DAY = 86_400_000;

db.exec(`
    CREATE TABLE IF NOT EXISTS metal_jobs (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        company_id  INTEGER NOT NULL,
        actor_id    TEXT NOT NULL,
        kind        TEXT NOT NULL,                     -- harvest | refine | smelt
        target      TEXT NOT NULL,                     -- filon, minerai ou objet fondu
        quantity    INTEGER NOT NULL DEFAULT 0,        -- minerai du lot, pièces demandées
        inputs      TEXT NOT NULL DEFAULT '[]',        -- matières retirées du stockage [[objet, quantité]]
        params      TEXT NOT NULL,
        status      TEXT NOT NULL DEFAULT 'playing',   -- playing | done | abandoned
        score       INTEGER,
        item_id     TEXT NOT NULL DEFAULT '',          -- objet produit
        amount      INTEGER NOT NULL DEFAULT 0,
        started_at  INTEGER NOT NULL,
        finished_at INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS idx_metal_jobs ON metal_jobs(company_id, status, finished_at);
    CREATE INDEX IF NOT EXISTS idx_metal_jobs_actor ON metal_jobs(actor_id, status, finished_at);
`);

const nameOfItem = (id) => getItem(id)?.name || id;
const restMs = () => metal.getSetting("rest_minutes") * 60_000;
const list = (cost, times = 1) => cost.map(([id, n]) => ({ itemId: id, name: nameOfItem(id), quantity: n * times }));

/* ---------- Attente ---------- */

function waitLeft(actorId, now = Date.now()) {
    const last = db.prepare("SELECT MAX(finished_at) AS at FROM metal_jobs WHERE actor_id = ? AND status = 'done'").get(String(actorId)).at;
    return last ? Math.max(0, last + restMs() - now) : 0;
}

// Quantité d'un objet encore au repos, et temps avant que le prochain lot soit prêt
function resting(companyId, itemId, now = Date.now()) {
    const row = db.prepare("SELECT SUM(amount) AS n, MIN(finished_at) AS at FROM metal_jobs WHERE company_id = ? AND status = 'done' AND item_id = ? AND kind IN ('harvest', 'refine') AND finished_at > ?")
        .get(Number(companyId), itemId, now - restMs());
    // Le charbon n'a pas d'étape de traitement : utilisable tout de suite
    const quantity = itemId === COAL ? 0 : Math.min(row.n || 0, metal.stockCount(companyId, itemId));
    return { quantity, left: quantity ? row.at + restMs() - now : 0 };
}

const ready = (companyId, itemId) => metal.stockCount(companyId, itemId) - resting(companyId, itemId).quantity;

/* ---------- Début ---------- */

// Remet des matières dans le stockage sans vérifier les 4 tonnes : elles en viennent
function putBack(row) {
    if (!company.getCompany(row.company_id)) return;
    for (const [id, n] of JSON.parse(row.inputs)) {
        db.prepare("INSERT INTO rp_company_stock (company_id, item_id, quantity) VALUES (?, ?, ?) ON CONFLICT(company_id, item_id) DO UPDATE SET quantity = quantity + excluded.quantity")
            .run(row.company_id, id, n);
    }
}

function close(row) {
    db.prepare("UPDATE metal_jobs SET status = 'abandoned', finished_at = ? WHERE id = ?").run(Date.now(), row.id);
    putBack(row);
}

function sweep() {
    const old = db.prepare("SELECT * FROM metal_jobs WHERE status = 'playing' AND started_at < ?").all(Date.now() - ABANDON_MS);
    if (old.length) transaction(() => old.forEach(close));
}

const playing = (actorId) => db.prepare("SELECT * FROM metal_jobs WHERE actor_id = ? AND status = 'playing'").get(String(actorId)) || null;

const jobOut = (r) => ({ id: r.id, kind: r.kind, target: r.target, quantity: r.quantity, params: JSON.parse(r.params), itemId: producedBy(r), itemName: nameOfItem(producedBy(r)), inputs: list(JSON.parse(r.inputs)) });

function producedBy(r) {
    if (r.kind === "harvest") return VEINS.find((v) => v.id === r.target).item;
    if (r.kind === "refine") return REFINE.find((v) => v.id === r.target).to;
    return r.target;
}

// Vérifie ce qui est PRÊT (hors lots au repos), puis retire du stockage
function consume(companyId, cost) {
    for (const [id, n] of cost) {
        const have = ready(companyId, id);
        if (have >= n) continue;
        const rest = resting(companyId, id);
        const later = rest.quantity ? ` ${rest.quantity} de plus au repos, prêt dans ${Math.ceil(rest.left / 60_000)} min.` : "";
        throw new CompanyError(`Il faut ${n} × ${nameOfItem(id)}, il y en a ${have} de prêt.${later}`);
    }
    for (const [id, n] of cost) metal.takeStock(companyId, id, n);
}

// Étape demandée → matières à retirer et partie à jouer
function plan(companyId, kind, target, quantity, random) {
    if (kind === "harvest") {
        if (!VEINS.some((v) => v.id === target)) throw new CompanyError("Choisis un filon.");
        return { quantity: 0, cost: [], params: rules.makeLoad(metal.getSetting("harvest_seconds"), random) };
    }
    if (kind === "refine") {
        const r = REFINE.find((x) => x.id === target);
        if (!r) throw new CompanyError("Choisis un minerai.");
        const n = Math.min(metal.getSetting("refine_lot"), Math.max(MIN_ORE, ready(companyId, r.from)));
        return { quantity: n, cost: [[r.from, n]], params: rules.makeLoad(metal.getSetting("refine_seconds"), random) };
    }
    if (kind === "smelt") {
        const r = RECIPES.find((x) => x.id === target);
        if (!r) throw new CompanyError("Choisis l'objet à fondre.");
        const n = Number(quantity);
        const max = metal.getSetting("smelt_max");
        if (!Number.isInteger(n) || n < 1 || n > max) throw new CompanyError(`Une coulée fait entre 1 et ${max} pièces.`);
        return { quantity: n, cost: r.cost.map(([id, c]) => [id, c * n]), params: rules.makeSmelt(random) };
    }
    throw new CompanyError("Étape inconnue.");
}

function start({ actorId, companyId, kind, target, quantity = 1, random = Math.random }) {
    const a = metal.requireWorker(actorId, companyId);
    sweep();
    return transaction(() => {
        const open = playing(actorId);
        if (open) {
            if (open.company_id === a.company.id) return { ...jobOut(open), resumed: true };
            close(open);
        }
        const wait = waitLeft(actorId);
        if (wait > 0) throw new CompanyError(`Souffle un peu : prochaine étape dans ${Math.ceil(wait / 60_000)} min.`);
        const p = plan(a.company.id, String(kind), String(target || ""), quantity, random);
        consume(a.company.id, p.cost);
        const info = db.prepare("INSERT INTO metal_jobs (company_id, actor_id, kind, target, quantity, inputs, params, started_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
            .run(a.company.id, String(actorId), String(kind), String(target), p.quantity, JSON.stringify(p.cost), JSON.stringify(p.params), Date.now());
        return { ...jobOut(db.prepare("SELECT * FROM metal_jobs WHERE id = ?").get(Number(info.lastInsertRowid))), resumed: false };
    });
}

/* ---------- Fin ---------- */

function own(actorId, companyId, id) {
    metal.requireWorker(actorId, companyId);
    sweep();
    const r = db.prepare("SELECT * FROM metal_jobs WHERE id = ? AND company_id = ?").get(Number(id), Number(companyId));
    if (!r || r.actor_id !== String(actorId)) throw new CompanyError("Cette étape n'est pas la tienne.");
    if (r.status !== "playing") throw new CompanyError("Cette étape est déjà terminée.");
    return r;
}

const between = (low, high, score) => low + ((high - low) * score) / 100;

// Ce que donne une étape : [[objet, quantité]], le premier est le produit principal
function yieldOf(r, score) {
    const s = metal.getSetting;
    const item = producedBy(r);
    if (r.kind === "harvest") {
        const out = [[item, Math.round(between(s("harvest_min"), s("harvest_max"), score))]];
        if (VEINS.find((v) => v.id === r.target).coal && s("harvest_coal") > 0) out.push([COAL, s("harvest_coal")]);
        return out;
    }
    if (r.kind === "refine") return [[item, Math.max(1, Math.round((r.quantity * between(s("refine_rate_min"), s("refine_rate_max"), score)) / 100))]];
    return [[item, score < FAIL_SCORE ? 0 : Math.max(1, Math.round(r.quantity * (0.4 + (0.6 * score) / 100)))]];
}

const KIND_NOTES = { harvest: "Récolte", refine: "Traitement", smelt: "Fonte" };

function finish({ actorId, companyId, id, gestures, now = Date.now() }) {
    const r = own(actorId, companyId, id);
    const params = JSON.parse(r.params);
    const min = r.kind === "smelt" ? rules.smeltMinDuration(params) : rules.loadMinDuration(params);
    if (now - r.started_at < min) throw new CompanyError("Trop rapide : va jusqu'au bout de l'étape.");
    const { score, detail = null } = r.kind === "smelt" ? rules.scoreSmelt(params, gestures) : { score: rules.scoreLoad(params, gestures) };
    return transaction(() => {
        const lots = yieldOf(r, score).filter(([, n]) => n > 0);
        for (const [item, n] of lots) {
            company.addToStock(r.company_id, item, n);
            company.log(r.company_id, "produce", { actorId, itemId: item, quantity: n, note: `${KIND_NOTES[r.kind]}, score ${score}/100` });
        }
        const item = producedBy(r);
        const amount = lots.find(([i]) => i === item)?.[1] || 0;
        db.prepare("UPDATE metal_jobs SET status = 'done', score = ?, item_id = ?, amount = ?, finished_at = ? WHERE id = ?").run(score, item, amount, now, r.id);
        return {
            kind: r.kind, score, detail, item, itemName: nameOfItem(item), amount, asked: r.kind === "smelt" ? r.quantity : null,
            extra: list(lots.filter(([i]) => i !== item)), wait: waitLeft(actorId, now)
        };
    });
}

function abandon({ actorId, companyId, id }) {
    const r = own(actorId, companyId, id);
    transaction(() => close(r));
    return { ok: true, returned: JSON.parse(r.inputs).length > 0 };
}

/* ---------- Classement (direction) ---------- */

const PERIODS = { week: 7 * DAY, month: 30 * DAY, all: null };

// Toute l'équipe, du plus d'étapes terminées au moins (à égalité : la quantité produite)
function ranking(companyId, period = "week") {
    const c = company.getCompany(companyId);
    const span = period in PERIODS ? PERIODS[period] : PERIODS.week;
    const rows = new Map(db.prepare(`SELECT actor_id, SUM(kind = 'harvest') AS harvest, SUM(kind = 'refine') AS refine, SUM(kind = 'smelt') AS smelt,
            COUNT(*) AS total, SUM(amount) AS amount, ROUND(AVG(score)) AS score, MAX(finished_at) AS last
        FROM metal_jobs WHERE company_id = ? AND status = 'done' AND finished_at >= ? GROUP BY actor_id`)
        .all(c.id, span ? Date.now() - span : 0).map((r) => [r.actor_id, r]));
    return [c.boss_id, ...company.getEmployees(c.id).map((e) => e.discord_id)]
        .map((id) => {
            const r = rows.get(id);
            return { id, name: company.nameOf(id) || "Inconnu", harvest: r?.harvest || 0, refine: r?.refine || 0, smelt: r?.smelt || 0, total: r?.total || 0, amount: r?.amount || 0, score: r?.score ?? null, last: r?.last || null };
        })
        .sort((x, y) => y.total - x.total || y.amount - x.amount || x.name.localeCompare(y.name, "fr"));
}

/* ---------- Ce que l'atelier affiche ---------- */

function view(actorId, companyId) {
    const a = metal.requireWorker(actorId, companyId);
    sweep();
    const s = metal.getSetting;
    const mine = playing(actorId);
    const rows = db.prepare("SELECT * FROM metal_jobs WHERE company_id = ? AND status = 'done' ORDER BY finished_at DESC, id DESC LIMIT 12").all(a.company.id);
    return {
        restMinutes: s("rest_minutes"),
        wait: waitLeft(actorId),
        materials: MATERIALS.map((id) => {
            const rest = resting(a.company.id, id);
            return { itemId: id, name: nameOfItem(id), quantity: metal.stockCount(a.company.id, id), resting: rest.quantity, restLeft: rest.left };
        }),
        harvest: { min: s("harvest_min"), max: s("harvest_max"), coal: s("harvest_coal"), veins: VEINS.map((v) => ({ id: v.id, name: v.name, itemId: v.item, itemName: nameOfItem(v.item), coal: v.coal })) },
        refine: { lot: s("refine_lot"), minOre: MIN_ORE, rateMin: s("refine_rate_min"), rateMax: s("refine_rate_max"), ores: REFINE.map((r) => ({ id: r.id, name: r.name, from: r.from, to: r.to, toName: nameOfItem(r.to) })) },
        smelt: { max: s("smelt_max"), recipes: RECIPES.map((r) => ({ id: r.id, name: nameOfItem(r.id), group: r.group, cost: list(r.cost), stock: metal.stockCount(a.company.id, r.id) })) },
        mine: mine && mine.company_id === a.company.id ? jobOut(mine) : null,
        recent: rows.map((r) => ({ id: r.id, kind: r.kind, actor: company.nameOf(r.actor_id) || "", itemId: r.item_id, itemName: nameOfItem(r.item_id), amount: r.amount, score: r.score, at: r.finished_at }))
    };
}

module.exports = { waitLeft, resting, ready, start, finish, abandon, ranking, view };
