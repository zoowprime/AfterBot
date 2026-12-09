// Tests de la ferme (secteur, compostage, réglages staff) : node --test tests/
process.env.DATABASE_PATH = ":memory:";
const test = require("node:test");
const assert = require("node:assert");
const crypto = require("crypto");
const { db } = require("../src/database/db");
const bank = require("../src/economy/bank");
const inv = require("../src/inventory/inventory");
const company = require("../src/company/company");
const farm = require("../src/farm/farm");
const compost = require("../src/farm/compost");
const rules = require("../src/farm/compostRules");
const { createApiServer } = require("../src/api/server");

const GRADES = { RESP: "respStaff", MODO: "moderateur" };
const client = {
    config: { discord: { clientId: "1" }, api: { port: 0, phoneUrl: "http://localhost:5173", clientSecret: "x" }, channels: {} },
    panelDirectory: {
        isWhitelisted: async () => true,
        staffGrade: async (id) => GRADES[id] || null,
        member: async (id) => ({ id, username: id, displayName: id, avatar: null, roles: new Set() }),
        search: async () => []
    }
};
let server, base, farmId;
function login(id, { inGame = true } = {}) {
    const token = crypto.randomBytes(8).toString("hex");
    db.prepare("INSERT INTO sessions (token_hash, discord_id, expires_at) VALUES (?, ?, ?)")
        .run(crypto.createHash("sha256").update(token).digest("hex"), id, Date.now() + 60000);
    if (inGame) require("../src/session/presence").checkIn(id);
    return `ap_session=${token}`;
}
async function call(cookie, method, url, body) {
    const res = await fetch(base + url, { method, headers: { cookie, "content-type": "application/json", origin: "http://localhost:5173" }, body: body ? JSON.stringify(body) : undefined });
    const type = res.headers.get("content-type") || "";
    return { status: res.status, body: type.includes("json") ? await res.json() : null };
}

// Joueur parfait : rejoue les règles pour produire de bons gestes
function perfectGestures(p) {
    // Mélanger : appuyer quand la part de fumier est sous la zone
    const holds = [];
    let g = 0.5;
    let from = null;
    for (let t = 0; t < p.mix.duration; t += p.mix.step) {
        const hold = g < rules.mixZone(p.mix, t);
        if (hold && from === null) from = t;
        if (!hold && from !== null) { holds.push([from, t]); from = null; }
        g = Math.max(0, Math.min(1, g + (hold ? p.mix.up : -p.mix.down) * (p.mix.step / 1000)));
    }
    if (from !== null) holds.push([from, p.mix.duration]);
    // Retourner : tourner vite quand le tas dépasse 60 °C
    const samples = [];
    let angle = 0;
    let temp = p.turn.start;
    for (let t = 0; t <= p.turn.duration; t += 20) {
        samples.push([t, ((angle % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI) - Math.PI]);
        const speed = temp > 60 ? p.turn.target * 1.4 : p.turn.target * 0.25;
        angle += speed * 0.02;
        temp += (rules.heatAt(p.turn, t) - p.turn.cool * Math.min(speed / p.turn.target, 1.5)) * 0.02;
    }
    // Ensacher : fermer chaque sac pile à la ligne
    const presses = [];
    let start = p.bag.lead;
    for (const r of p.bag.rates) {
        const at = start + 1000 / r;
        presses.push(at);
        start = at + p.bag.gap;
    }
    return { mix: holds, turn: samples, bag: presses };
}

test.before(async () => {
    server = createApiServer(client).listen(0);
    await new Promise((r) => server.once("listening", r));
    base = `http://127.0.0.1:${server.address().port}`;
    for (const [id, first] of [["BOSS", "Bob"], ["EMP", "Eve"], ["OUT", "Oscar"], ["RESP", "Rex"]]) {
        bank.createPlayer({ discordId: id, firstName: first, lastName: "Test" });
        inv.createCharacter({ discordId: id, firstName: first, lastName: "Test", nationality: "Américaine", sex: "Homme", birthplace: "Vice City", age: 30, photo: null });
    }
    farmId = company.createCompany({ bossId: "BOSS", name: "Ferme du Lac", staffId: "RESP", sector: "farm" }).id;
    company.staffHire({ companyId: farmId, employeeId: "EMP", staffId: "RESP" });
});
test.after(() => server.close());

test("règles : un joueur parfait fait un très bon score, un joueur absent presque rien", () => {
    const p = rules.makeParams(() => 0.5);
    const good = rules.scoreAll(p, perfectGestures(p));
    assert.ok(good.score >= 85, `score parfait trop bas : ${JSON.stringify(good)}`);
    const none = rules.scoreAll(p, {});
    assert.ok(none.score <= 20, `score sans gestes trop haut : ${JSON.stringify(none)}`);
    assert.strictEqual(rules.scoreBag(p.bag, []), 0);
});

test("compostage : lancer, finir, sacs d'engrais dans le stockage, temps d'attente", async () => {
    const cookie = login("EMP");
    const view = await call(cookie, "GET", `/api/panel/farm/${farmId}`);
    assert.strictEqual(view.status, 200, JSON.stringify(view.body));
    assert.strictEqual(view.body.compost.stock, 0);

    const s = await call(cookie, "POST", `/api/panel/farm/${farmId}/compost/start`);
    assert.strictEqual(s.status, 200, JSON.stringify(s.body));
    // Trop rapide
    const fast = await call(cookie, "POST", `/api/panel/farm/${farmId}/compost/${s.body.id}/finish`, { gestures: perfectGestures(s.body.params) });
    assert.strictEqual(fast.status, 400);
    // On recule l'heure de départ pour simuler une vraie partie
    db.prepare("UPDATE farm_compost SET started_at = ? WHERE id = ?").run(Date.now() - 60_000, s.body.id);
    const fin = await call(cookie, "POST", `/api/panel/farm/${farmId}/compost/${s.body.id}/finish`, { gestures: perfectGestures(s.body.params) });
    assert.strictEqual(fin.status, 200, JSON.stringify(fin.body));
    assert.ok(fin.body.sacks >= 10, JSON.stringify(fin.body));
    assert.strictEqual(farm.stockCount(farmId, "engrais"), fin.body.sacks);

    // Temps d'attente du même fermier
    const again = await call(cookie, "POST", `/api/panel/farm/${farmId}/compost/start`);
    assert.strictEqual(again.status, 400);
    assert.match(again.body.error, /reviens dans/);
    // Le patron, lui, peut lancer son lot
    const boss = await call(login("BOSS"), "POST", `/api/panel/farm/${farmId}/compost/start`);
    assert.strictEqual(boss.status, 200);
    compost.abandon({ actorId: "BOSS", companyId: farmId, id: boss.body.id });
});

test("compostage : refusé hors de la ferme et hors session", async () => {
    assert.strictEqual((await call(login("OUT"), "GET", `/api/panel/farm/${farmId}`)).status, 400);
    assert.strictEqual((await call(login("GHOST", { inGame: false }), "GET", `/api/panel/farm/${farmId}`)).status, 423);
});

test("réglages staff : modérateur refusé, resp. staff modifie, stock plein bloque", async () => {
    const modo = await call(login("MODO"), "POST", "/api/panel/staff/farm/settings", { values: { engrais_max: 5 } });
    assert.strictEqual(modo.status, 403);
    const bad = await call(login("RESP"), "POST", "/api/panel/staff/farm/settings", { values: { compost_lot_min: 50, compost_lot_max: 10 } });
    assert.strictEqual(bad.status, 400);
    const ok = await call(login("RESP"), "POST", "/api/panel/staff/farm/settings", { values: { engrais_max: 5, compost_cooldown: 0 } });
    assert.strictEqual(ok.status, 200, JSON.stringify(ok.body));
    assert.strictEqual(farm.getSetting("engrais_max"), 5);
    const full = await call(login("BOSS"), "POST", `/api/panel/farm/${farmId}/compost/start`);
    assert.strictEqual(full.status, 400);
    assert.match(full.body.error, /plein/);
});

const fieldRules = require("../src/farm/fieldRules");
const crops = require("../src/farm/crops");

test("règles des champs : cueillir les mûrs, éviter les verts ; pains dorés", () => {
    let seed = 7;
    const h = fieldRules.makeHarvest(() => (seed = (seed * 9301 + 49297) % 233280) / 233280);
    assert.ok(h.list.some((it) => !it.ripe));
    const ripe = h.list.filter((it) => it.ripe).map((it) => [it.at + 200, it.id]);
    assert.strictEqual(fieldRules.scoreHarvest(h, ripe), 100);
    const all = h.list.map((it) => [it.at + 200, it.id]);
    assert.ok(fieldRules.scoreHarvest(h, all) < 100);
    // Clic après la disparition : ne compte pas
    assert.strictEqual(fieldRules.scoreHarvest(h, h.list.map((it) => [it.at + it.life + 50, it.id])), 0);

    const b = fieldRules.makeBake(() => 0.5);
    const perfect = b.rates.map((r, i) => [b.lead + 1000 / r, i]);
    assert.strictEqual(fieldRules.scoreBake(b, perfect), 100);
    assert.strictEqual(fieldRules.scoreBake(b, []), 0);
    // Pain brûlé : le clic arrive trop tard
    assert.strictEqual(fieldRules.scoreBake(b, b.rates.map((r, i) => [b.lead + 1500 / r, i])), 0);
});

test("cultures : semer avec l'engrais de la ferme, pousser, récolter, fournil", async () => {
    // Remet de l'engrais et des réglages courts
    farm.setSettings({ values: { engrais_max: 200, tomate_minutes: 1, ble_minutes: 1 } });
    company.addToStock(farmId, "engrais", 3);
    const before = farm.stockCount(farmId, "engrais");
    const cookie = login("EMP");

    const planted = await call(cookie, "POST", `/api/panel/farm/${farmId}/fields/0/plant`, { crop: "tomate" });
    assert.strictEqual(planted.status, 200, JSON.stringify(planted.body));
    assert.strictEqual(farm.stockCount(farmId, "engrais"), before - 1);
    assert.strictEqual((await call(cookie, "POST", `/api/panel/farm/${farmId}/fields/0/plant`, { crop: "salade" })).status, 400);
    // Pas encore mûr
    assert.strictEqual((await call(cookie, "POST", `/api/panel/farm/${farmId}/fields/0/harvest`)).status, 400);
    db.prepare("UPDATE farm_plots SET ready_at = ? WHERE company_id = ? AND slot = 0").run(Date.now() - 1000, farmId);

    const h = await call(cookie, "POST", `/api/panel/farm/${farmId}/fields/0/harvest`);
    assert.strictEqual(h.status, 200, JSON.stringify(h.body));
    // Le patron ne peut pas récolter la même parcelle en même temps
    assert.strictEqual((await call(login("BOSS"), "POST", `/api/panel/farm/${farmId}/fields/0/harvest`)).status, 400);
    db.prepare("UPDATE farm_games SET started_at = ? WHERE id = ?").run(Date.now() - 30_000, h.body.id);
    const gestures = h.body.params.list.filter((it) => it.ripe).map((it) => [it.at + 100, it.id]);
    const fin = await call(cookie, "POST", `/api/panel/farm/${farmId}/games/${h.body.id}/finish`, { gestures });
    assert.strictEqual(fin.status, 200, JSON.stringify(fin.body));
    assert.strictEqual(fin.body.amount, crops.harvestYield("tomate", 100));
    assert.strictEqual(farm.stockCount(farmId, "tomate"), fin.body.amount);
    assert.strictEqual(crops.plotsView(farmId)[0].state, "empty");

    // Pourriture : une culture mûre trop longtemps se nettoie
    await call(cookie, "POST", `/api/panel/farm/${farmId}/fields/1/plant`, { crop: "ble" });
    db.prepare("UPDATE farm_plots SET ready_at = ? WHERE company_id = ? AND slot = 1").run(Date.now() - 100 * 3_600_000, farmId);
    assert.strictEqual((await call(cookie, "POST", `/api/panel/farm/${farmId}/fields/1/harvest`)).status, 400);
    assert.strictEqual((await call(cookie, "POST", `/api/panel/farm/${farmId}/fields/1/clear`)).status, 200);

    // Fournil : il faut du blé
    assert.strictEqual((await call(cookie, "POST", `/api/panel/farm/${farmId}/bake/start`)).status, 400);
    company.addToStock(farmId, "ble", 2);
    const bake = await call(cookie, "POST", `/api/panel/farm/${farmId}/bake/start`);
    assert.strictEqual(bake.status, 200, JSON.stringify(bake.body));
    assert.strictEqual(farm.stockCount(farmId, "ble"), 0);
    db.prepare("UPDATE farm_games SET started_at = ? WHERE id = ?").run(Date.now() - 60_000, bake.body.id);
    const p = bake.body.params;
    const done = await call(cookie, "POST", `/api/panel/farm/${farmId}/games/${bake.body.id}/finish`, { gestures: p.rates.map((r, i) => [p.lead + 1000 / r, i]) });
    assert.strictEqual(done.status, 200, JSON.stringify(done.body));
    assert.strictEqual(farm.stockCount(farmId, "pain"), farm.getSetting("bake_bread"));

    // Abandon d'une fournée : le blé revient
    company.addToStock(farmId, "ble", 2);
    const again = await call(cookie, "POST", `/api/panel/farm/${farmId}/bake/start`);
    assert.strictEqual((await call(cookie, "POST", `/api/panel/farm/${farmId}/games/${again.body.id}/abandon`)).status, 200);
    assert.strictEqual(farm.stockCount(farmId, "ble"), 2);
});
