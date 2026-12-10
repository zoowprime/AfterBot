// =========================================
// FERME — élevage : poules, moutons, cochons, vaches
// -----------------------------------------
// Proposition acceptée par Lenzo : peu fréquent, mais de GROS lots quand on abat.
//   - Enclos : une place par bête, capacité réglée par le staff. Le premier
//     troupeau est donné par le staff (Staff → Fermes).
//   - Croissance en temps réel : un petit devient adulte après N heures.
//   - Soins par enclos : nourrir (du blé du stockage), abreuver, nettoyer
//     (donne du fumier, qui sert au compostage). Un soin dure care_hours.
//     Sans nourriture depuis neglect_hours : les bêtes sont malades (plus de
//     produits, plus de naissances, abattage à moitié).
//   - Produits (enclos bien soigné) : œufs et lait chaque jour, laine tous les
//     shear_days jours. Mini-jeux : ramassage, traite, tonte.
//   - Naissance : 2 adultes, une place libre, une attente par espèce.
//   - Abattage (patron) : une bête adulte, mini-jeu de découpe, gros lot de
//     viande (et cuir, laine) selon la bête.
// Tout va dans le stockage de la ferme. Valeurs : réglages du staff (farm.js).
// =========================================

const { db, transaction } = require("../database/db");
const company = require("../company/company");
const { getItem } = require("../inventory/catalogue");
const farm = require("./farm");
const rules = require("./animalRules");

const { CompanyError } = company;
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const ABANDON_MS = 15 * 60_000;

const SPECIES = [
    { id: "poule", name: "Poules", one: "poule", young: "poussin", pen: "Poulailler", emoji: "🐔", product: { game: "eggs", item: "oeuf", setting: "oeufs", every: () => DAY, verb: "Ramasser les œufs" }, meat: "viande_volaille", manure: 0.25 },
    { id: "mouton", name: "Moutons", one: "mouton", young: "agneau", pen: "Bergerie", emoji: "🐑", product: { game: "shear", item: "laine", setting: "laine", every: () => farm.getSetting("shear_days") * DAY, verb: "Tondre" }, meat: "viande_mouton", extras: [["laine", "laine_abattage"]], manure: 1 },
    { id: "cochon", name: "Cochons", one: "cochon", young: "porcelet", pen: "Porcherie", emoji: "🐖", product: null, meat: "viande_porc", manure: 1 },
    { id: "vache", name: "Vaches", one: "vache", young: "veau", pen: "Étable", emoji: "🐄", product: { game: "milk", item: "lait", setting: "lait", every: () => DAY, verb: "Traire" }, meat: "viande_boeuf", extras: [["cuir", "cuir_vache"]], manure: 2 }
];
const SP = new Map(SPECIES.map((s) => [s.id, s]));
const CARE = { feed: "fed_at", water: "watered_at", clean: "cleaned_at" };
const CARE_DONE = { feed: "Enclos nourri", water: "Enclos abreuvé", clean: "Enclos nettoyé" };

db.exec(`
    CREATE TABLE IF NOT EXISTS farm_animals (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        company_id  INTEGER NOT NULL,
        species     TEXT NOT NULL,
        born_at     INTEGER NOT NULL,
        adult_at    INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_farm_animals ON farm_animals(company_id, species);
    CREATE TABLE IF NOT EXISTS farm_pens (
        company_id   INTEGER NOT NULL,
        species      TEXT NOT NULL,
        fed_at       INTEGER NOT NULL DEFAULT 0,
        watered_at   INTEGER NOT NULL DEFAULT 0,
        cleaned_at   INTEGER NOT NULL DEFAULT 0,
        collected_at INTEGER NOT NULL DEFAULT 0,
        bred_at      INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (company_id, species)
    );
`);

const nameOfItem = (id) => getItem(id)?.name || id;

function sweep() {
    db.prepare("UPDATE farm_games SET status = 'abandoned', finished_at = ? WHERE status = 'playing' AND started_at < ?").run(Date.now(), Date.now() - ABANDON_MS);
}

function requireSpecies(id) {
    const s = SP.get(String(id));
    if (!s) throw new CompanyError("Espèce inconnue.");
    return s;
}

function pen(companyId, species) {
    const now = Date.now();
    db.prepare("INSERT OR IGNORE INTO farm_pens (company_id, species, fed_at, watered_at, cleaned_at) VALUES (?, ?, ?, ?, ?)").run(Number(companyId), species, now, now, now);
    return db.prepare("SELECT * FROM farm_pens WHERE company_id = ? AND species = ?").get(Number(companyId), species);
}

function animals(companyId, species) {
    return db.prepare("SELECT * FROM farm_animals WHERE company_id = ? AND species = ? ORDER BY id").all(Number(companyId), species);
}

function penState(companyId, s, now = Date.now()) {
    const p = pen(companyId, s.id);
    const list = animals(companyId, s.id);
    const adults = list.filter((a) => a.adult_at <= now);
    const care = farm.getSetting("care_hours") * HOUR;
    const sick = list.length > 0 && now - p.fed_at > farm.getSetting("neglect_hours") * HOUR;
    const cared = now - p.fed_at < care && now - p.watered_at < care && now - p.cleaned_at < care;
    const product = s.product
        ? { ...s.product, readyAt: p.collected_at + s.product.every(), per: farm.getSetting(s.product.setting) }
        : null;
    return { p, list, adults, sick, cared, product, capacity: farm.getSetting(`pen_${s.id}`) };
}

/* ---------- Vue ---------- */

function myGame(actorId) {
    return db.prepare("SELECT * FROM farm_games WHERE actor_id = ? AND status = 'playing'").get(String(actorId)) || null;
}
const ANIMAL_GAMES = ["eggs", "milk", "shear", "butcher"];
function gameOut(r) {
    return { id: r.id, kind: r.kind, species: r.crop, animalId: r.slot, params: JSON.parse(r.params), resumed: true };
}

function view(actorId, companyId, now = Date.now()) {
    const a = farm.requireFarmer(actorId, companyId);
    sweep();
    const care = farm.getSetting("care_hours") * HOUR;
    const busy = new Map(db.prepare(`SELECT crop, actor_id FROM farm_games WHERE company_id = ? AND status = 'playing' AND kind IN ('eggs', 'milk', 'shear')`)
        .all(a.company.id).map((r) => [r.crop, r.actor_id]));
    const pens = SPECIES.map((s) => {
        const st = penState(a.company.id, s, now);
        const grow = farm.getSetting(`grow_${s.id}`) * HOUR;
        return {
            species: s.id, name: s.name, pen: s.pen, emoji: s.emoji, one: s.one, young: s.young,
            capacity: st.capacity, count: st.list.length, adults: st.adults.length, sick: st.sick, cared: st.cared,
            animals: st.list.map((x) => ({ id: x.id, adult: x.adult_at <= now, bornAt: x.born_at, adultAt: x.adult_at, progress: Math.max(0, Math.min(1, (now - x.born_at) / Math.max(1, x.adult_at - x.born_at))) })),
            care: Object.fromEntries(Object.entries(CARE).map(([k, col]) => [k, { at: st.p[col], ok: now - st.p[col] < care, again: st.p[col] + care / 2 }])),
            feedCost: farm.getSetting("feed_ble"),
            product: st.product && {
                game: st.product.game, item: st.product.item, itemName: nameOfItem(st.product.item), verb: st.product.verb,
                readyAt: st.product.readyAt, perAdult: st.product.per, busy: busy.has(s.id) ? company.nameOf(busy.get(s.id)) || "Quelqu'un" : null
            },
            breedAt: st.p.bred_at + farm.getSetting("breed_hours") * HOUR,
            growHours: grow / HOUR,
            meat: { item: s.meat, itemName: nameOfItem(s.meat), amount: farm.getSetting(`meat_${s.id}`), extras: (s.extras || []).map(([item, key]) => ({ item, itemName: nameOfItem(item), amount: farm.getSetting(key) })) }
        };
    });
    const mine = myGame(actorId);
    const recent = db.prepare(`SELECT * FROM farm_games WHERE company_id = ? AND status = 'done' AND kind IN ('eggs', 'milk', 'shear', 'butcher') ORDER BY id DESC LIMIT 10`).all(a.company.id);
    return {
        pens,
        wheat: farm.stockCount(a.company.id, "ble"),
        manure: farm.stockCount(a.company.id, "fumier"),
        isBoss: a.isBoss,
        mine: mine && mine.company_id === a.company.id && ANIMAL_GAMES.includes(mine.kind) ? gameOut(mine) : null,
        recent: recent.map((r) => ({ id: r.id, kind: r.kind, actor: company.nameOf(r.actor_id) || "", score: r.score, amount: r.amount, species: r.crop, at: r.finished_at }))
    };
}

/* ---------- Soins ---------- */

function careFor({ actorId, companyId, species, action, now = Date.now() }) {
    const a = farm.requireFarmer(actorId, companyId);
    const s = requireSpecies(species);
    const col = CARE[action];
    if (!col) throw new CompanyError("Soin inconnu.");
    return transaction(() => {
        const st = penState(a.company.id, s, now);
        if (!st.list.length) throw new CompanyError(`Le ${s.pen.toLowerCase()} est vide.`);
        const care = farm.getSetting("care_hours") * HOUR;
        if (now - st.p[col] < care / 2) throw new CompanyError("C'est déjà fait : reviens plus tard.");
        let manure = 0;
        if (action === "feed") {
            const cost = farm.getSetting("feed_ble");
            if (cost > 0) farm.takeStock(a.company.id, "ble", cost, "bottes de blé");
        }
        if (action === "clean") {
            manure = Math.ceil(st.list.length * s.manure);
            if (manure > 0) company.addToStock(a.company.id, "fumier", manure);
        }
        db.prepare(`UPDATE farm_pens SET ${col} = ? WHERE company_id = ? AND species = ?`).run(now, a.company.id, s.id);
        company.log(a.company.id, "care", { actorId, itemId: action === "clean" ? "fumier" : action === "feed" ? "ble" : null, quantity: action === "clean" ? manure : action === "feed" ? farm.getSetting("feed_ble") : null, note: `${CARE_DONE[action]} : ${s.pen}` });
        return { species: s.id, action, manure, message: action === "clean" && manure > 0 ? `${CARE_DONE[action]} : ${manure} sac${manure > 1 ? "s" : ""} de fumier rangé${manure > 1 ? "s" : ""}.` : `${CARE_DONE[action]}.` };
    });
}

/* ---------- Naissance ---------- */

function breed({ actorId, companyId, species, now = Date.now() }) {
    const a = farm.requireFarmer(actorId, companyId);
    const s = requireSpecies(species);
    return transaction(() => {
        const st = penState(a.company.id, s, now);
        if (st.sick) throw new CompanyError("Les bêtes sont malades : nourris-les d'abord.");
        if (!st.cared) throw new CompanyError("L'enclos doit être nourri, abreuvé et propre.");
        if (st.adults.length < 2) throw new CompanyError(`Il faut au moins 2 ${s.name.toLowerCase()} adultes.`);
        if (st.list.length >= st.capacity) throw new CompanyError(`Plus de place : ${st.capacity} au plus.`);
        const wait = st.p.bred_at + farm.getSetting("breed_hours") * HOUR - now;
        if (wait > 0) throw new CompanyError(`Pas encore : prochaine naissance possible dans ${Math.ceil(wait / HOUR)} h.`);
        const grow = farm.getSetting(`grow_${s.id}`) * HOUR;
        const id = Number(db.prepare("INSERT INTO farm_animals (company_id, species, born_at, adult_at) VALUES (?, ?, ?, ?)").run(a.company.id, s.id, now, now + grow).lastInsertRowid);
        db.prepare("UPDATE farm_pens SET bred_at = ? WHERE company_id = ? AND species = ?").run(now, a.company.id, s.id);
        company.log(a.company.id, "birth", { actorId, note: `Naissance : un ${s.young} (${s.pen})` });
        return { id, species: s.id, adultAt: now + grow, message: `Un ${s.young} est né ! Adulte dans ${Math.round(grow / HOUR)} h.` };
    });
}

/* ---------- Parties (ramassage, traite, tonte, découpe) ---------- */

const MAKE = { eggs: rules.makeEggs, milk: rules.makeMilk, shear: rules.makeShear, butcher: rules.makeCut };
const SCORE = { eggs: rules.scoreEggs, milk: rules.scoreMilk, shear: rules.scoreShear, butcher: rules.scoreCut };
const MIN = { eggs: rules.eggsMinDuration, milk: rules.milkMinDuration, shear: rules.shearMinDuration, butcher: rules.cutMinDuration };

function startGame(actorId, companyId, kind, species, animalId, random) {
    const open = myGame(actorId);
    if (open) {
        if (open.company_id === companyId && open.kind === kind && open.crop === species && (kind !== "butcher" || open.slot === animalId)) return gameOut(open);
        throw new CompanyError("Tu as déjà une partie en cours : termine-la ou abandonne-la d'abord.");
    }
    const params = MAKE[kind](random);
    const info = db.prepare("INSERT INTO farm_games (kind, company_id, actor_id, slot, crop, params, started_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
        .run(kind, companyId, String(actorId), animalId ?? null, species, JSON.stringify(params), Date.now());
    return { id: Number(info.lastInsertRowid), kind, species, animalId: animalId ?? null, params, resumed: false };
}

function collectStart({ actorId, companyId, species, random = Math.random, now = Date.now() }) {
    const a = farm.requireFarmer(actorId, companyId);
    const s = requireSpecies(species);
    if (!s.product) throw new CompanyError(`Les ${s.name.toLowerCase()} ne donnent rien à ramasser : seulement de la viande.`);
    sweep();
    return transaction(() => {
        const open = myGame(actorId);
        if (open && open.kind === s.product.game && open.crop === s.id && open.company_id === a.company.id) return gameOut(open);
        const st = penState(a.company.id, s, now);
        if (!st.adults.length) throw new CompanyError(`Pas de ${s.one} adulte.`);
        if (st.sick) throw new CompanyError("Les bêtes sont malades : nourris-les d'abord.");
        if (!st.cared) throw new CompanyError("Les bêtes ne produisent que si l'enclos est nourri, abreuvé et propre.");
        if (now < st.product.readyAt) throw new CompanyError(`Pas encore : reviens dans ${Math.ceil((st.product.readyAt - now) / HOUR)} h.`);
        if (db.prepare("SELECT 1 FROM farm_games WHERE company_id = ? AND crop = ? AND kind = ? AND status = 'playing'").get(a.company.id, s.id, s.product.game)) {
            throw new CompanyError("Quelqu'un s'en occupe déjà.");
        }
        return startGame(actorId, a.company.id, s.product.game, s.id, null, random);
    });
}

function butcherStart({ actorId, companyId, animalId, random = Math.random, now = Date.now() }) {
    const a = farm.requireFarmer(actorId, companyId);
    if (!a.isBoss) throw new CompanyError("Seul le patron décide d'abattre une bête.");
    sweep();
    return transaction(() => {
        const beast = db.prepare("SELECT * FROM farm_animals WHERE id = ? AND company_id = ?").get(Number(animalId), a.company.id);
        if (!beast) throw new CompanyError("Cette bête n'est plus là.");
        if (beast.adult_at > now) throw new CompanyError("Elle n'est pas encore adulte.");
        if (db.prepare("SELECT 1 FROM farm_games WHERE kind = 'butcher' AND slot = ? AND status = 'playing' AND actor_id != ?").get(beast.id, String(actorId))) {
            throw new CompanyError("Quelqu'un s'en occupe déjà.");
        }
        return startGame(actorId, a.company.id, "butcher", beast.species, beast.id, random);
    });
}

function ownGame(actorId, companyId, id) {
    farm.requireFarmer(actorId, companyId);
    sweep();
    const r = db.prepare("SELECT * FROM farm_games WHERE id = ? AND company_id = ?").get(Number(id), Number(companyId));
    if (!r || r.actor_id !== String(actorId) || !ANIMAL_GAMES.includes(r.kind)) throw new CompanyError("Cette partie n'est pas la tienne.");
    if (r.status !== "playing") throw new CompanyError("Cette partie est déjà terminée.");
    return r;
}

function finish({ actorId, companyId, id, gestures, now = Date.now() }) {
    const r = ownGame(actorId, companyId, id);
    const params = JSON.parse(r.params);
    if (now - r.started_at < MIN[r.kind](params)) throw new CompanyError("Trop rapide : va jusqu'au bout.");
    const score = SCORE[r.kind](params, gestures);
    const s = SP.get(r.crop);
    return transaction(() => {
        const st = penState(r.company_id, s, now);
        const lots = [];
        if (r.kind === "butcher") {
            const beast = db.prepare("SELECT * FROM farm_animals WHERE id = ? AND company_id = ?").get(r.slot, r.company_id);
            if (!beast) throw new CompanyError("Cette bête n'est plus là.");
            const k = (0.6 + (0.4 * score) / 100) * (st.sick ? 0.5 : 1);
            lots.push([s.meat, Math.max(1, Math.round(farm.getSetting(`meat_${s.id}`) * k))]);
            for (const [item, key] of s.extras || []) {
                const n = Math.round(farm.getSetting(key) * (st.sick ? 0.5 : 1));
                if (n > 0) lots.push([item, n]);
            }
            db.prepare("DELETE FROM farm_animals WHERE id = ?").run(beast.id);
        } else {
            if (!st.adults.length) throw new CompanyError(`Plus de ${s.one} adulte.`);
            const n = Math.round(st.adults.length * st.product.per * (0.5 + (0.5 * score) / 100));
            if (n > 0) lots.push([s.product.item, n]);
            db.prepare("UPDATE farm_pens SET collected_at = ? WHERE company_id = ? AND species = ?").run(now, r.company_id, s.id);
        }
        for (const [item, n] of lots) company.addToStock(r.company_id, item, n);
        const amount = lots[0]?.[1] || 0;
        db.prepare("UPDATE farm_games SET status = 'done', score = ?, amount = ?, finished_at = ? WHERE id = ?").run(score, amount, now, r.id);
        const text = lots.map(([item, n]) => `${n} × ${nameOfItem(item)}`).join(", ") || "rien";
        company.log(r.company_id, r.kind === "butcher" ? "slaughter" : "produce", { actorId, itemId: lots[0]?.[0] || null, quantity: amount, note: `${s.pen} : ${text}, score ${score}/100` });
        return { kind: r.kind, score, amount, item: lots[0]?.[0] || null, itemName: lots[0] ? nameOfItem(lots[0][0]) : "rien", lots: lots.map(([item, n]) => ({ item, itemName: nameOfItem(item), amount: n })) };
    });
}

function abandon({ actorId, companyId, id }) {
    const r = ownGame(actorId, companyId, id);
    db.prepare("UPDATE farm_games SET status = 'abandoned', finished_at = ? WHERE id = ?").run(Date.now(), r.id);
    return { ok: true };
}

/* ---------- Staff : troupeau ---------- */

function staffGive({ companyId, species, count, adult = true, now = Date.now() }) {
    const c = company.getCompany(Number(companyId));
    if (!c || !farm.isFarm(c)) throw new CompanyError("Cette entreprise n'est pas une ferme.");
    const s = requireSpecies(species);
    const n = Number(count);
    if (!Number.isInteger(n) || n === 0 || Math.abs(n) > 200) throw new CompanyError("Nombre invalide (de -200 à 200, sans 0).");
    return transaction(() => {
        pen(c.id, s.id);
        const have = animals(c.id, s.id);
        if (n > 0) {
            const cap = farm.getSetting(`pen_${s.id}`);
            if (have.length + n > cap) throw new CompanyError(`${s.pen} : ${cap} places au plus (${have.length} déjà).`);
            const grow = farm.getSetting(`grow_${s.id}`) * HOUR;
            const insert = db.prepare("INSERT INTO farm_animals (company_id, species, born_at, adult_at) VALUES (?, ?, ?, ?)");
            for (let i = 0; i < n; i++) insert.run(c.id, s.id, adult ? now - grow : now, adult ? now : now + grow);
        } else {
            if (have.length < -n) throw new CompanyError(`Il n'y a que ${have.length} ${s.name.toLowerCase()}.`);
            const ids = have.slice(n).map((x) => x.id);
            db.prepare(`DELETE FROM farm_animals WHERE id IN (${ids.map(() => "?").join(", ")})`).run(...ids);
        }
        return { company: c.name, species: s.id, name: s.name, count: animals(c.id, s.id).length };
    });
}

function staffFarms() {
    const rows = db.prepare("SELECT id, name FROM rp_companies WHERE sector = 'farm' ORDER BY name").all();
    return rows.map((c) => ({
        id: c.id, name: c.name,
        herd: Object.fromEntries(SPECIES.map((s) => [s.id, db.prepare("SELECT COUNT(*) AS n FROM farm_animals WHERE company_id = ? AND species = ?").get(c.id, s.id).n]))
    }));
}

module.exports = { SPECIES, view, careFor, breed, collectStart, butcherStart, finish, abandon, staffGive, staffFarms, ANIMAL_GAMES };
