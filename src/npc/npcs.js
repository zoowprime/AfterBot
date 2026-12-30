// =========================================
// PNJ DE LEONIDA — la population et l'onglet Staff
// -----------------------------------------
// Décision de Lenzo : 250 PNJ créés d'un coup, 150 habitants et 100 réservés à la vente de drogue.
// Le staff choisit COMBIEN sont actifs ; ils sont tirés au hasard parmi ceux qui fréquentent un
// secteur où une entreprise de joueur existe. S'il n'y en a pas assez, les autres s'activent tout
// seuls quand un nouveau secteur ouvre.
// Personne ne choisit QUEL PNJ arrive : seulement le nombre.
// Quelques actifs travaillent aussi dans les entreprises des joueurs (staffShopsRaw). Leur paie :
// une petite part de ce que les PNJ y ont acheté la veille, jamais plus ; leur entreprise de PNJ
// complète. Un patron n'y perd donc jamais l'argent gagné avec de vrais joueurs.
//   cast.js  identités   ·   fund.js  argent   ·   life.js  journées et achats
//   work.js  ouvriers de la ferme et de la métallurgie
//   firms.js  crises et faillites   ·   trust.js  confiance dans les commerces
//   family.js  couples, enfants, décès   ·   accounts.js  comptes à la banque
// Les 100 clients de la drogue ont leur propre nombre d'actifs (street_target). Ils n'achètent rien d'autre : buyers.js.
// Demandes faites aux joueurs en jeu (réparation, course, soins, plainte…) : requests.js.
// Un PNJ désactivé garde son argent sur lui, bloqué. Sa somme de départ n'est versée qu'une fois.
// Montants en centimes ; salaires en centimes par jour.
// =========================================

const { db, transaction } = require("../database/db");
const company = require("../company/company");
const { getSector } = require("../company/sectors");
const market = require("../trade/market");
const cast = require("./cast");
const fund = require("./fund");
const work = require("./work");

const { CompanyError } = company;
const COUNTS = { resident: 150, street: 100 };
const START_DAYS = 3;               // argent de départ : 3 jours de salaire
const MIN_COMPANIES = 3;
const EVENTS_KEPT = 60 * 24 * 3_600_000;

const SETTINGS = {
    open_hour: { label: "Début des sorties (heure de Paris)", value: 15, min: 0, max: 23 },
    close_hour: { label: "Fin des sorties (heure de Paris)", value: 3, min: 0, max: 23 },
    visits: { label: "Sorties par jour et par habitant", value: 2, min: 1, max: 12 },
    cap: { label: "Gain maximum par jour et par entreprise ($)", value: 1500, min: 0, max: 100_000 },
    closed_percent: { label: "Activité d'une entreprise fermée (%)", value: 25, min: 0, max: 100 },
    jobs: { label: "PNJ employés par entreprise de joueur, au plus", value: 2, min: 0, max: 5 },
    jobs_big: { label: "PNJ employés par ferme ou métallurgie, au plus", value: 6, min: 0, max: 20 },
    output: { label: "Ferme et métallurgie : matières produites par ouvrier PNJ et par jour (unités)", value: 6, min: 0, max: 50 },
    output_max: { label: "Ferme et métallurgie : les ouvriers PNJ s'arrêtent à ce stock (unités par matière)", value: 60, min: 0, max: 1000 },
    wage_percent: { label: "Paie de ces PNJ : part des achats des PNJ de la veille et de la production (%)", value: 15, min: 0, max: 50 },
    street_cap: { label: "Vente de drogue : gain maximum par jour et par joueur ($)", value: 3000, min: 0, max: 100_000 },
    requests: { label: "Demandes des habitants par heure et par entreprise en service", value: 3, min: 0, max: 12 },
    accounts: { label: "Demandes d'ouverture de compte par heure, quand un banquier est en jeu", value: 4, min: 0, max: 20 },
    year_days: { label: "Un an de la vie d'un PNJ dure (jours réels)", value: 14, min: 1, max: 365 },
    crisis_every: { label: "Une entreprise de PNJ en difficulté environ tous les (jours, 0 = jamais)", value: 14, min: 0, max: 365 },
    crisis_days: { label: "Jours pour la sauver", value: 4, min: 1, max: 30 },
    crisis_need: { label: "Somme à réunir pour la sauver ($)", value: 5000, min: 100, max: 100_000 },
    shortage_days: { label: "Durée de la pénurie après une faillite (jours)", value: 7, min: 1, max: 60 },
    crisis_percent: { label: "Prix du grossiste pendant une pénurie (% du prix normal)", value: 150, min: 100, max: 500 },
    keep: { label: "Stock laissé aux joueurs (unités par produit)", value: 5, min: 0, max: 1000 }
};

db.exec(`
    CREATE TABLE IF NOT EXISTS npc_people (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        kind        TEXT NOT NULL,                  -- resident | street
        first_name  TEXT NOT NULL,
        last_name   TEXT NOT NULL,
        sex         TEXT NOT NULL,
        age         INTEGER NOT NULL,
        district    TEXT NOT NULL,
        company_id  INTEGER NOT NULL,               -- npc_companies
        shop_id     INTEGER NOT NULL DEFAULT 0,     -- entreprise de joueur où il travaille (rp_companies), 0 = aucune
        job         TEXT NOT NULL,
        salary      INTEGER NOT NULL,
        personality TEXT NOT NULL,
        hobbies     TEXT NOT NULL,                  -- JSON
        sectors     TEXT NOT NULL,                  -- JSON : secteurs de joueurs fréquentés
        habit       TEXT NOT NULL DEFAULT '',       -- JSON { district, item, perWeek } : drogue, sinon vide
        circle      TEXT NOT NULL DEFAULT '[]',     -- JSON : ses proches (id)
        avatar      TEXT NOT NULL,                  -- JSON
        wallet      INTEGER NOT NULL DEFAULT 0 CHECK (wallet >= 0),
        funded      INTEGER NOT NULL DEFAULT 0,     -- 1 = a déjà reçu son argent de départ
        active      INTEGER NOT NULL DEFAULT 0,
        sick_until  INTEGER NOT NULL DEFAULT 0,
        next_at     INTEGER NOT NULL DEFAULT 0      -- prochaine sortie
    );
    CREATE INDEX IF NOT EXISTS idx_npc_people ON npc_people(active, next_at);
    CREATE TABLE IF NOT EXISTS npc_events (
        id       INTEGER PRIMARY KEY AUTOINCREMENT,
        npc_id   INTEGER NOT NULL,
        at       INTEGER NOT NULL,
        kind     TEXT NOT NULL,                     -- buy | refund | life | drug | service
        shop_id  INTEGER NOT NULL DEFAULT 0,        -- entreprise du joueur
        amount   INTEGER NOT NULL DEFAULT 0,        -- - dépense, + rentrée
        text     TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_npc_events ON npc_events(npc_id, id DESC);
`);

const has = new Set(db.prepare("PRAGMA table_info(npc_people)").all().map((c) => c.name));
for (const [name, type] of Object.entries({
    bank: "INTEGER NOT NULL DEFAULT 0 CHECK (bank >= 0)",       // son compte à la banque
    bank_status: "TEXT NOT NULL DEFAULT ''",                    // '' | open | frozen
    account: "TEXT NOT NULL DEFAULT ''",                        // numéro de compte
    ask_at: "INTEGER NOT NULL DEFAULT 0",                       // ne redemande pas de compte avant
    partner_id: "INTEGER NOT NULL DEFAULT 0",
    married: "INTEGER NOT NULL DEFAULT 0",
    parents: "TEXT NOT NULL DEFAULT '[]'",                      // JSON : ses parents (id)
    days: "INTEGER NOT NULL DEFAULT 0"                          // jours vécus depuis son dernier anniversaire
})) if (!has.has(name)) db.exec(`ALTER TABLE npc_people ADD COLUMN ${name} ${type}`);

const one = (id) => db.prepare("SELECT * FROM npc_people WHERE id = ?").get(Number(id)) || null;
const fullName = (p) => `${p.first_name} ${p.last_name}`;
const event = (npcId, kind, text, { shopId = 0, amount = 0, now = Date.now() } = {}) =>
    db.prepare("INSERT INTO npc_events (npc_id, at, kind, shop_id, amount, text) VALUES (?, ?, ?, ?, ?, ?)").run(npcId, now, kind, shopId, amount, text);

/* ---------- Création ---------- */

function insert(p, companyId) {
    return Number(db.prepare(`INSERT INTO npc_people (kind, first_name, last_name, sex, age, district, company_id, job, salary, personality, hobbies, sectors, habit, avatar)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(p.kind, p.first, p.last, p.sex, p.age, p.district, companyId, p.job, p.salary * 100, p.personality,
        JSON.stringify(p.hobbies), JSON.stringify(p.sectors), p.habit ? JSON.stringify(p.habit) : "", JSON.stringify(p.avatar)).lastInsertRowid);
}

// Une identité de plus, dans une entreprise de PNJ encore en activité
function createRaw(kind, rng, taken = new Set(db.prepare("SELECT first_name, last_name FROM npc_people").all().map(fullName))) {
    const list = fund.companies();
    const p = cast.person(rng, kind, taken, list.map((c) => c.key));
    return insert(p, cast.pick(rng, list.filter((c) => c.key === p.companyKey)).id);
}

// 2 à 4 proches : collègues, voisins, même loisir
function befriendRaw(id, rng, all = db.prepare("SELECT * FROM npc_people").all()) {
    const me = all.find((p) => p.id === id);
    const mine = JSON.parse(me.hobbies);
    const near = all.filter((p) => p.id !== id && (p.company_id === me.company_id || p.district === me.district || JSON.parse(p.hobbies).some((h) => mine.includes(h))));
    db.prepare("UPDATE npc_people SET circle = ? WHERE id = ?").run(JSON.stringify(cast.some(rng, near, cast.between(rng, 2, 4)).map((p) => p.id)), id);
}

function seed() {
    if (fund.get("seeded")) return;
    const rng = cast.seeded(1899);
    transaction(() => {
        fund.set("seeded", 1);
        fund.set("habits_2", 1);
        fund.set("reserve", fund.START);
        for (const c of cast.COMPANIES) {
            const { lastInsertRowid } = db.prepare("INSERT INTO npc_companies (key, name, trade) VALUES (?, ?, ?)").run(c.key, c.name, c.trade);
            fund.moveReserve(-fund.CAPITAL);
            fund.moveCash(lastInsertRowid, fund.CAPITAL);
        }
        const taken = new Set();
        for (const [kind, n] of Object.entries(COUNTS)) for (let i = 0; i < n; i++) createRaw(kind, rng, taken);
        const all = db.prepare("SELECT * FROM npc_people").all();
        for (const p of all) befriendRaw(p.id, rng, all);
    });
}
seed();
// PNJ créés avant la vente de drogue : ils achètent plus souvent (1 à 6 fois par semaine devient 4 à 14)
if (!fund.get("habits_2")) {
    transaction(() => {
        for (const p of db.prepare("SELECT id, habit FROM npc_people WHERE habit != ''").all()) {
            const h = JSON.parse(p.habit);
            db.prepare("UPDATE npc_people SET habit = ? WHERE id = ?").run(JSON.stringify({ ...h, perWeek: 2 + h.perWeek * 2 }), p.id);
        }
        fund.set("habits_2", 1);
    });
}

/* ---------- Réglages ---------- */

const getSetting = (key) => fund.get(`set:${key}`, SETTINGS[key].value);
const settings = () => Object.entries(SETTINGS).map(([id, s]) => ({ id, label: s.label, value: getSetting(id), min: s.min, max: s.max, default: s.value }));
const paused = () => Boolean(fund.get("paused"));

function setSettings({ values }) {
    return transaction(() => {
        const changed = [];
        for (const [key, raw] of Object.entries(values || {})) {
            if (!Object.hasOwn(SETTINGS, key)) continue;
            const s = SETTINGS[key];
            const n = Number(raw);
            if (!Number.isInteger(n) || n < s.min || n > s.max) throw new CompanyError(`${s.label} : nombre entier entre ${s.min} et ${s.max}.`);
            if (n === getSetting(key)) continue;
            fund.set(`set:${key}`, n);
            changed.push(`${s.label} : ${n}`);
        }
        if (getSetting("open_hour") === getSetting("close_hour")) throw new CompanyError("Le début et la fin des sorties doivent être différents.");
        return changed;
    });
}

/* ---------- Activation ---------- */

// Secteurs où une entreprise de joueur existe et vend aux particuliers
const sectorsInTown = () => new Set(company.listCompanies().map((c) => c.sector || "").filter((s) => cast.SERVICES.includes(s) || market.offersOf(s).some((o) => o.clients && !o.only)));
// Tous les secteurs de joueurs que ce PNJ fréquente : ses achats, puis les services qu'il utilise
const frequents = (p) => (p.kind === "street" ? [] : [...new Set([...JSON.parse(p.sectors), ...cast.servicesOf(p)])]);
const reach = (p, town) => frequents(p).filter((s) => town.has(s)).length;
const TARGET = { resident: "target", street: "street_target" };
const activeCount = (kind = "resident") => db.prepare("SELECT COUNT(*) AS n FROM npc_people WHERE kind = ? AND active = 1").get(kind).n;

function activateRaw(p) {
    if (!p.funded) {
        const gift = Math.min(p.salary * START_DAYS, fund.reserve());
        fund.moveReserve(-gift);
        db.prepare("UPDATE npc_people SET wallet = wallet + ?, funded = 1 WHERE id = ?").run(gift, p.id);
    }
    db.prepare("UPDATE npc_people SET active = 1, next_at = 0 WHERE id = ?").run(p.id);
}
const deactivateRaw = (id) => db.prepare("UPDATE npc_people SET active = 0 WHERE id = ?").run(id);

// Rapproche le nombre d'actifs du nombre choisi par le staff (dans une transaction)
function reconcileRaw(rng = Math.random) {
    for (const kind of Object.keys(TARGET)) drawRaw(kind, rng);
    staffShopsRaw(rng);
}
function drawRaw(kind, rng) {
    let missing = fund.get(TARGET[kind]) - activeCount(kind);
    if (missing < 0) {
        for (const p of cast.some(rng, db.prepare("SELECT id FROM npc_people WHERE kind = ? AND active = 1").all(kind), -missing)) deactivateRaw(p.id);
    }
    if (missing <= 0) return;
    const town = sectorsInTown();
    // Plus un habitant fréquente de secteurs ouverts, plus il a de chances d'être tiré. Un client de la drogue n'en a pas besoin
    const pool = db.prepare("SELECT * FROM npc_people WHERE kind = ? AND active = 0").all(kind).map((p) => ({ p, w: kind === "street" ? 1 : reach(p, town) })).filter((x) => x.w);
    while (missing-- > 0 && pool.length) {
        let r = rng() * pool.reduce((s, x) => s + x.w, 0);
        const i = Math.max(0, pool.findIndex((x) => (r -= x.w) < 0));
        activateRaw(pool.splice(i, 1)[0].p);
    }
}

// Des PNJ actifs travaillent chez les joueurs : un tiers des actifs au plus, bien répartis
function staffShopsRaw(rng) {
    const shops = company.listCompanies().filter((c) => Object.hasOwn(cast.SHOP_JOBS, c.sector || ""));
    const maxOf = (c) => getSetting(work.isProduction(c.sector) ? "jobs_big" : "jobs");
    const filled = (c) => count.get(c.id) / maxOf(c);
    const team = db.prepare("SELECT * FROM npc_people WHERE shop_id != 0").all();
    const count = new Map(shops.map((c) => [c.id, 0]));
    // Entreprise fermée, changée de secteur, équipe trop grande ou PNJ désactivé : il retourne à son ancien monde
    for (const p of team) {
        const c = shops.find((x) => x.id === p.shop_id);
        const right = c && cast.SHOP_JOBS[c.sector].includes(p.job);
        if (!p.active || !c || !right || count.get(c.id) >= maxOf(c)) {
            const next = newJobRaw(p, rng, fund.companies());
            if (p.active) event(p.id, "life", `Quitte ${c?.name || "son emploi"}. Nouvel emploi : ${next.job}, ${next.company}`);
        } else count.set(c.id, count.get(c.id) + 1);
    }
    let room = Math.floor(activeCount() / 3) - [...count.values()].reduce((a, b) => a + b, 0);
    const free = db.prepare("SELECT * FROM npc_people WHERE kind = 'resident' AND active = 1 AND shop_id = 0").all();
    while (room-- > 0 && free.length) {
        const c = shops.filter((x) => count.get(x.id) < maxOf(x)).sort((a, b) => filled(a) - filled(b))[0];
        if (!c) return;
        const p = free.splice(Math.floor(rng() * free.length), 1)[0];
        const [m, f, wage] = cast.SHOP_JOBS[c.sector];
        db.prepare("UPDATE npc_people SET shop_id = ?, job = ?, salary = ? WHERE id = ?").run(c.id, p.sex === "f" ? f : m, wage * 100, p.id);
        event(p.id, "life", `Trouve un emploi chez ${c.name}`);
        count.set(c.id, count.get(c.id) + 1);
    }
}

// Pour l'équipe d'une entreprise de joueur
const workersAt = (shopId) => db.prepare("SELECT * FROM npc_people WHERE shop_id = ? AND active = 1 ORDER BY last_name").all(Number(shopId))
    .map((p) => ({ id: p.id, name: fullName(p), job: p.job, avatar: JSON.parse(p.avatar) }));

function setTarget({ count, kind = "resident", rng }) {
    if (!Object.hasOwn(TARGET, kind)) throw new CompanyError("Type de PNJ inconnu.");
    const max = db.prepare("SELECT COUNT(*) AS n FROM npc_people WHERE kind = ?").get(kind).n;
    const n = count === "" || count === null || count === undefined ? NaN : Number(count);
    if (!Number.isInteger(n) || n < 0 || n > max) throw new CompanyError(`${kind === "street" ? "Clients de la drogue" : "Habitants"} actifs : nombre entier entre 0 et ${max}.`);
    return transaction(() => {
        fund.set(TARGET[kind], n);
        reconcileRaw(rng);
        return { target: n, active: activeCount(kind) };
    });
}

function setPaused(on) {
    fund.set("paused", on ? 1 : 0);
}

/* ---------- Un PNJ, une entreprise ---------- */

function requireNpc(id) {
    const p = one(id);
    if (!p) throw new CompanyError("Ce PNJ n'existe plus.");
    return p;
}

const text = (value, max, what) => {
    const t = String(value ?? "").replace(/\s+/g, " ").trim();
    if (t.length < 2 || t.length > max) throw new CompanyError(`${what} : entre 2 et ${max} caractères.`);
    return t;
};

function edit({ id, firstName, lastName, job, district, salary }) {
    const p = requireNpc(id);
    const n = Number(salary);
    if (!Number.isInteger(n) || n < 20 || n > 500) throw new CompanyError("Salaire : nombre entier entre 20 et 500 $ par jour.");
    if (!cast.DISTRICTS.includes(district)) throw new CompanyError("Choisis un quartier de la liste.");
    const first = text(firstName, 20, "Prénom");
    const last = text(lastName, 20, "Nom");
    if (db.prepare("SELECT 1 FROM npc_people WHERE first_name = ? AND last_name = ? AND id != ?").get(first, last, p.id)) throw new CompanyError("Un autre PNJ porte déjà ce nom.");
    db.prepare("UPDATE npc_people SET first_name = ?, last_name = ?, job = ?, district = ?, salary = ? WHERE id = ?").run(first, last, text(job, 40, "Métier"), district, n * 100, p.id);
    return `${first} ${last}`;
}

// Son argent retourne à la réserve
function deleteRaw(p) {
    fund.moveReserve(p.wallet + p.bank);
    db.prepare("UPDATE npc_people SET partner_id = 0, married = 0 WHERE partner_id = ?").run(p.id);
    require("./family").forgetRaw(p.id);
    require("./requests").dropRaw(p.id);
    db.prepare("DELETE FROM npc_events WHERE npc_id = ?").run(p.id);
    db.prepare("DELETE FROM npc_people WHERE id = ?").run(p.id);
}

function remove({ id }) {
    const p = requireNpc(id);
    transaction(() => {
        deleteRaw(p);
        if (p.active) fund.set(TARGET[p.kind], Math.max(0, fund.get(TARGET[p.kind]) - 1));
    });
    return fullName(p);
}

// Une nouvelle identité prend sa place, active s'il l'était
function replace({ id, rng = Math.random }) {
    const p = requireNpc(id);
    return transaction(() => {
        const newId = createRaw(p.kind, rng);
        deleteRaw(p);
        befriendRaw(newId, rng);
        if (p.active) activateRaw(one(newId));
        return { id: newId, from: fullName(p), to: fullName(one(newId)) };
    });
}

// Après une suppression : on peut revenir à 150 et 100
function add({ kind, rng = Math.random }) {
    if (!Object.hasOwn(COUNTS, kind)) throw new CompanyError("Type de PNJ inconnu.");
    if (db.prepare("SELECT COUNT(*) AS n FROM npc_people WHERE kind = ?").get(kind).n >= COUNTS[kind]) throw new CompanyError(`Il y en a déjà ${COUNTS[kind]}, le maximum.`);
    return transaction(() => {
        const id = createRaw(kind, rng);
        befriendRaw(id, rng);
        return { id, name: fullName(one(id)) };
    });
}

function requireFirm(id) {
    const c = fund.allCompanies().find((x) => x.id === Number(id));
    if (!c) throw new CompanyError("Cette entreprise de PNJ n'existe plus.");
    return c;
}

function renameFirm({ id, name }) {
    const c = requireFirm(id);
    const next = text(name, 40, "Nom de l'entreprise");
    db.prepare("UPDATE npc_companies SET name = ? WHERE id = ?").run(next, c.id);
    return { from: c.name, to: next };
}

// Un nouvel emploi dans une autre entreprise (licenciement, entreprise supprimée)
function newJobRaw(p, rng, firms) {
    const c = cast.pick(rng, firms);
    const { job, salary } = cast.jobIn(rng, c.key, p.sex);
    db.prepare("UPDATE npc_people SET company_id = ?, shop_id = 0, job = ?, salary = ? WHERE id = ?").run(c.id, job, salary * 100, p.id);
    return { job, company: c.name };
}

// Tous ses employés retrouvent du travail ailleurs
function layOffRaw(c, others, rng, why) {
    const staff = db.prepare("SELECT * FROM npc_people WHERE company_id = ?").all(c.id);
    for (const p of staff) {
        // Employé par un joueur : il garde son poste, seule l'entreprise qui complète sa paie change
        if (p.shop_id) {
            db.prepare("UPDATE npc_people SET company_id = ? WHERE id = ?").run(cast.pick(rng, others).id, p.id);
            continue;
        }
        const next = newJobRaw(p, rng, others);
        event(p.id, "life", `${c.name} ${why}. Nouvel emploi : ${next.job}, ${next.company}`);
    }
    return staff.length;
}

function removeFirm({ id, rng = Math.random }) {
    const c = requireFirm(id);
    const others = fund.companies().filter((x) => x.id !== c.id);
    if (others.length < MIN_COMPANIES) throw new CompanyError(`Il faut garder au moins ${MIN_COMPANIES} entreprises de PNJ : elles versent leurs salaires.`);
    return transaction(() => {
        const moved = layOffRaw(c, others, rng, "a fermé");
        fund.moveReserve(c.cash);
        db.prepare("DELETE FROM npc_companies WHERE id = ?").run(c.id);
        return { name: c.name, moved };
    });
}

/* ---------- Ce que voit le staff ---------- */

const shopName = (id) => company.getCompany(id)?.name || "Entreprise fermée";
const sectorName = (id) => getSector(id)?.name || "Entreprise";

function report(now) {
    const since = (days) => fund.dayOf(now - (days - 1) * 86_400_000);
    const sum = (kind, days) => db.prepare("SELECT COALESCE(SUM(amount), 0) AS a, COALESCE(SUM(n), 0) AS n FROM npc_days WHERE kind = ? AND day >= ?").get(kind, since(days));
    const net = new Map();
    for (const r of db.prepare("SELECT day, kind, ref, amount FROM npc_days WHERE kind IN ('sale', 'refund') AND day >= ?").all(since(30))) {
        const shop = net.get(r.ref) || { id: r.ref, total: 0, days: new Map() };
        const v = r.kind === "sale" ? r.amount : -r.amount;
        shop.total += v;
        if (r.day >= since(7)) shop.days.set(r.day, (shop.days.get(r.day) || 0) + v);
        net.set(r.ref, shop);
    }
    const cap = getSetting("cap") * 100;
    const shops = [...net.values()].map((s) => ({
        id: s.id, name: shopName(s.id), sector: sectorName(company.getCompany(s.id)?.sector), total: s.total,
        week: [...s.days.values()].reduce((a, b) => a + b, 0), full: [...s.days.values()].filter((v) => cap && v >= cap * 0.9).length
    })).sort((a, b) => b.total - a.total);
    const out = sum("sale", 30).a - sum("refund", 30).a;
    const alerts = shops.filter((s) => s.full >= 3).map((s) => `${s.name} atteint presque son plafond ${s.full} jours sur 7.`);
    const bySector = new Map();
    for (const s of shops) bySector.set(s.sector, (bySector.get(s.sector) || 0) + s.week);
    const week = [...bySector.values()].reduce((a, b) => a + b, 0);
    if (bySector.size >= 3) for (const [name, v] of bySector) if (week && v > week * 0.6) alerts.push(`${name} reçoit ${Math.round((v / week) * 100)} % des achats de la semaine.`);
    if (fund.reserve() < fund.START * 0.1) alerts.push("La réserve des PNJ est presque vide : ils achèteront de moins en moins.");
    return { days: 30, purchases: sum("sale", 30).n, out, tax: sum("tax", 30).a, wholesale: sum("wholesale", 30).a, wages: sum("wage", 30).a, incomeTax: sum("incometax", 30).a, relief: sum("relief", 30).a, bankFees: sum("bankfee", 30).a, shopWages: sum("shopwage", 30).a, living: sum("living", 30).a, drugs: sum("drug", 30), contraband: sum("contraband", 30).a, shops, alerts };
}

function personOut(p, firms, detail) {
    const personality = cast.PERSONALITIES[p.personality];
    return {
        id: p.id, kind: p.kind, name: fullName(p), age: p.age, district: p.district, job: p.job, company: p.shop_id ? shopName(p.shop_id) : firms.get(p.company_id)?.name || "", atPlayer: Boolean(p.shop_id), avatar: JSON.parse(p.avatar),
        active: Boolean(p.active), wallet: p.wallet, bank: p.bank, account: p.account, bankStatus: p.bank_status, buysDrugs: detail ? Boolean(p.habit) : undefined,
        sectors: frequents(p).map(sectorName), personality: personality?.[p.sex] || ""
    };
}

// detail : responsables et admins, qui voient aussi ce qui touche à la drogue
function view({ detail = false, now = Date.now() } = {}) {
    const people = db.prepare("SELECT * FROM npc_people ORDER BY active DESC, last_name, first_name").all();
    const list = fund.allCompanies();
    const firms = new Map(list.map((c) => [c.id, c]));
    const town = sectorsInTown();
    const residents = people.filter((p) => p.kind === "resident");
    const active = residents.filter((p) => p.active);
    return {
        paused: paused(), running: require("./life").inHours(now),
        residents: { total: residents.length, max: COUNTS.resident, active: active.length, target: fund.get("target"), eligible: residents.filter((p) => reach(p, town)).length },
        street: { total: people.length - residents.length, max: COUNTS.street, active: detail ? people.length - residents.length - people.filter((p) => p.kind === "street" && !p.active).length : undefined, target: detail ? fund.get("street_target") : undefined },
        sectors: [...town].map((id) => ({ id, name: sectorName(id), customers: active.filter((p) => frequents(p).includes(id)).length })),
        money: { start: fund.START, reserve: fund.reserve(), companies: list.reduce((s, c) => s + c.cash, 0), people: people.reduce((s, p) => s + p.wallet, 0), bank: people.reduce((s, p) => s + p.bank, 0) }, register: require("./family").register(), accounts: people.filter((p) => p.bank_status).length,
        settings: settings().filter((s) => detail || s.id !== "street_cap"), report: detail ? report(now) : { ...report(now), drugs: undefined, contraband: undefined }, districts: cast.DISTRICTS,
        people: people.map((p) => personOut(p, firms, detail)),
        companies: list.map((c) => ({ id: c.id, name: c.name, trade: c.trade, cash: c.cash, state: c.closed_until ? "closed" : c.trouble_until ? "trouble" : "", until: c.closed_until || c.trouble_until, need: c.need, raised: c.raised, loan: c.loan, staff: people.filter((p) => p.company_id === c.id && !p.shop_id).length }))
    };
}

function sheet({ id, detail = false }) {
    const p = requireNpc(id);
    const firms = new Map(fund.allCompanies().map((c) => [c.id, c]));
    const partner = p.partner_id ? one(p.partner_id) : null;
    const habit = detail && p.habit ? JSON.parse(p.habit) : null;
    return {
        ...personOut(p, firms, detail), firstName: p.first_name, lastName: p.last_name, salary: p.salary, hobbies: JSON.parse(p.hobbies), sick: p.sick_until > Date.now(),
        partner: partner && { id: partner.id, name: fullName(partner), married: Boolean(p.married) }, children: require("./family").childrenOf(p.id),
        circle: JSON.parse(p.circle).map(one).filter(Boolean).map((f) => ({ id: f.id, name: fullName(f) })),
        habit: habit && { district: habit.district, item: require("../inventory/catalogue").getItem(habit.item)?.name || habit.item, perWeek: habit.perWeek },
        events: db.prepare("SELECT * FROM npc_events WHERE npc_id = ? ORDER BY id DESC LIMIT 40").all(p.id).map((e) => ({ id: e.id, at: e.at, kind: e.kind, amount: e.amount, text: e.text }))
    };
}

const prune = (now) => db.prepare("DELETE FROM npc_events WHERE at < ?").run(now - EVENTS_KEPT);

module.exports = {
    COUNTS, SETTINGS, getSetting, settings, setSettings, paused, setPaused, setTarget, reconcileRaw, edit, remove, replace, add, renameFirm, removeFirm, newJobRaw, layOffRaw,
    one, createRaw, befriendRaw, activateRaw, deleteRaw, sectorsInTown, workersAt, frequents, view, sheet, event, prune, fullName
};
