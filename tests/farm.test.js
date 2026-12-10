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

test("factures : papier chez l'acheteur, paiement liquide ou Buckme, caisse, reprise par le patron", async () => {
    const emp = login("EMP");
    const buyer = login("OUT");
    const made = await call(emp, "POST", `/api/panel/farm/${farmId}/invoices`, { buyerId: "OUT", lines: [{ itemId: "tomate", quantity: 10, price: 3 }, { itemId: "pain", quantity: 2, price: 5 }], note: "Livraison" });
    assert.strictEqual(made.status, 200, JSON.stringify(made.body));
    assert.strictEqual(made.body.total, 4000);
    assert.strictEqual(inv.countOf("OUT", "facture"), 1);
    // Produit non agricole et facture à soi-même refusés
    assert.strictEqual((await call(emp, "POST", `/api/panel/farm/${farmId}/invoices`, { buyerId: "OUT", lines: [{ itemId: "argent", quantity: 1, price: 3 }] })).status, 400);
    assert.strictEqual((await call(emp, "POST", `/api/panel/farm/${farmId}/invoices`, { buyerId: "EMP", lines: [{ itemId: "pain", quantity: 1, price: 3 }] })).status, 400);

    // L'acheteur la voit à l'écran
    let mine = await call(buyer, "GET", "/api/panel/invoices");
    assert.strictEqual(mine.status, 200);
    assert.strictEqual(mine.body.popup.length, 1);
    // Pas assez de liquide
    assert.strictEqual((await call(buyer, "POST", `/api/panel/invoices/${made.body.id}/pay`, { method: "cash" })).status, 400);
    inv.staffAdd({ discordId: "OUT", itemId: "argent", quantity: 50, staffId: "RESP" });
    const paid = await call(buyer, "POST", `/api/panel/invoices/${made.body.id}/pay`, { method: "cash" });
    assert.strictEqual(paid.status, 200, JSON.stringify(paid.body));
    assert.strictEqual(inv.countOf("OUT", "argent"), 10);
    assert.strictEqual((await call(buyer, "POST", `/api/panel/invoices/${made.body.id}/pay`, { method: "cash" })).status, 400);
    mine = await call(buyer, "GET", "/api/panel/invoices");
    assert.strictEqual(mine.body.popup.length, 0);
    assert.strictEqual(mine.body.invoices[0].status, "paid");

    // Paiement Buckme (compte courant débloqué)
    bank.setBuckmeUnlocked("OUT", true);
    db.prepare("UPDATE players SET current_balance = 10000 WHERE discord_id = 'OUT'").run();
    const second = await call(emp, "POST", `/api/panel/farm/${farmId}/invoices`, { buyerId: "OUT", lines: [{ itemId: "engrais", quantity: 1, price: 60 }] });
    const opts = (await call(buyer, "GET", "/api/panel/invoices")).body.options;
    assert.ok(opts.accounts.some((a) => a.key === "buckme"));
    assert.strictEqual((await call(buyer, "POST", `/api/panel/invoices/${second.body.id}/pay`, { method: "imperial" })).status, 400);
    const viaBank = await call(buyer, "POST", `/api/panel/invoices/${second.body.id}/pay`, { method: "buckme" });
    assert.strictEqual(viaBank.status, 200, JSON.stringify(viaBank.body));
    assert.strictEqual(bank.getPlayer("OUT").current_balance, 4000);

    // Caisse : 40 $ + 60 $ ; l'employé ne reprend pas, le patron oui
    const sales = await call(emp, "GET", `/api/panel/farm/${farmId}/sales`);
    assert.strictEqual(sales.body.balance, 10000);
    assert.strictEqual((await call(emp, "POST", `/api/panel/farm/${farmId}/payout`, { amount: 10 })).status, 400);
    const out = await call(login("BOSS"), "POST", `/api/panel/farm/${farmId}/payout`, { amount: 100 });
    assert.strictEqual(out.status, 200, JSON.stringify(out.body));
    assert.strictEqual(bank.getPlayer("BOSS").current_balance, 10000);

    // Annulation par le vendeur
    const third = await call(emp, "POST", `/api/panel/farm/${farmId}/invoices`, { buyerId: "OUT", lines: [{ itemId: "salade", quantity: 1, price: 4 }] });
    assert.strictEqual((await call(emp, "POST", `/api/panel/farm/${farmId}/invoices/${third.body.id}/cancel`)).status, 200);
    assert.strictEqual((await call(buyer, "POST", `/api/panel/invoices/${third.body.id}/pay`, { method: "cash" })).status, 400);
});

test("prix conseillés : réglés par le staff", async () => {
    assert.strictEqual((await call(login("MODO"), "POST", "/api/panel/staff/farm/prices", { values: { tomate: 9 } })).status, 403);
    const ok = await call(login("RESP"), "POST", "/api/panel/staff/farm/prices", { values: { tomate: 9 } });
    assert.strictEqual(ok.status, 200, JSON.stringify(ok.body));
    assert.strictEqual(ok.body.prices.find((p) => p.itemId === "tomate").price, 9);
    assert.strictEqual((await call(login("RESP"), "POST", "/api/panel/staff/farm/prices", { values: { tomate: 0 } })).status, 400);
});

const animalRules = require("../src/farm/animalRules");
const livestock = require("../src/farm/livestock");

test("règles de l'élevage : un joueur parfait fait 100, un absent 0", () => {
    let seed = 11;
    const rnd = () => (seed = (seed * 9301 + 49297) % 233280) / 233280;
    const m = animalRules.makeMilk(rnd);
    assert.strictEqual(animalRules.scoreMilk(m, m.list.map((b) => [b.t, b.side])), 100);
    assert.strictEqual(animalRules.scoreMilk(m, []), 0);
    // Mauvais côté : rien
    assert.strictEqual(animalRules.scoreMilk(m, m.list.map((b) => [b.t, 1 - b.side])), 0);

    const sh = animalRules.makeShear(rnd);
    assert.strictEqual(animalRules.scoreShear(sh, sh.list.map((s) => [animalRules.shearIn(s), animalRules.shearOut(s)])), 100);
    assert.strictEqual(animalRules.scoreShear(sh, []), 0);
    // Un seul appui tout du long ne vaut pas grand-chose
    assert.ok(animalRules.scoreShear(sh, [[0, animalRules.shearEnd(sh)]]) < 30);

    const c = animalRules.makeCut(rnd);
    // Joueur parfait : attendre que le repère passe sur la marque
    const presses = [];
    let start = c.lead;
    c.list.forEach((cut, i) => {
        let t = start;
        while (Math.abs(animalRules.cutPos(c, i, t - start) - cut.target) > 0.01) t += 1;
        presses.push(t);
        start = t + c.gap;
    });
    assert.strictEqual(animalRules.scoreCut(c, presses), 100);
    assert.strictEqual(animalRules.scoreCut(c, []), 0);
});

test("élevage : troupeau du staff, soins, fumier, naissance, traite, abattage par le patron", async () => {
    const emp = login("EMP");
    const boss = login("BOSS");
    // Le staff donne 2 vaches adultes
    assert.strictEqual((await call(login("MODO"), "POST", "/api/panel/staff/farm/animals", { companyId: farmId, species: "vache", count: 2 })).status, 403);
    const given = await call(login("RESP"), "POST", "/api/panel/staff/farm/animals", { companyId: farmId, species: "vache", count: 2 });
    assert.strictEqual(given.status, 200, JSON.stringify(given.body));
    assert.strictEqual((await call(login("RESP"), "POST", "/api/panel/staff/farm/animals", { companyId: farmId, species: "vache", count: 50 })).status, 400);

    let view = await call(emp, "GET", `/api/panel/farm/${farmId}`);
    const vaches = view.body.livestock.pens.find((p) => p.species === "vache");
    assert.strictEqual(vaches.adults, 2);

    // Soins (on recule l'heure des soins pour pouvoir les refaire)
    db.prepare("UPDATE farm_pens SET fed_at = 0, watered_at = 0, cleaned_at = 0, bred_at = 0 WHERE company_id = ?").run(farmId);
    company.addToStock(farmId, "ble", 5);
    // Pas soignées : pas de lait
    assert.strictEqual((await call(emp, "POST", `/api/panel/farm/${farmId}/animals/vache/collect`)).status, 400);
    for (const op of ["feed", "water", "clean"]) {
        const r = await call(emp, "POST", `/api/panel/farm/${farmId}/animals/vache/${op}`);
        assert.strictEqual(r.status, 200, `${op} ${JSON.stringify(r.body)}`);
    }
    assert.strictEqual(farm.stockCount(farmId, "fumier"), 4);
    assert.strictEqual((await call(emp, "POST", `/api/panel/farm/${farmId}/animals/vache/feed`)).status, 400);

    // Naissance
    const born = await call(emp, "POST", `/api/panel/farm/${farmId}/animals/vache/breed`);
    assert.strictEqual(born.status, 200, JSON.stringify(born.body));
    assert.strictEqual((await call(emp, "POST", `/api/panel/farm/${farmId}/animals/vache/breed`)).status, 400);

    // Traite
    const milk = await call(emp, "POST", `/api/panel/farm/${farmId}/animals/vache/collect`);
    assert.strictEqual(milk.status, 200, JSON.stringify(milk.body));
    assert.strictEqual(milk.body.kind, "milk");
    db.prepare("UPDATE farm_games SET started_at = ? WHERE id = ?").run(Date.now() - 60_000, milk.body.id);
    const gestures = milk.body.params.list.map((b) => [b.t, b.side]);
    const fin = await call(emp, "POST", `/api/panel/farm/${farmId}/herd/${milk.body.id}/finish`, { gestures });
    assert.strictEqual(fin.status, 200, JSON.stringify(fin.body));
    assert.strictEqual(farm.stockCount(farmId, "lait"), 2 * 3);
    assert.strictEqual((await call(emp, "POST", `/api/panel/farm/${farmId}/animals/vache/collect`)).status, 400);

    // Abattage : patron seulement, adulte seulement
    view = await call(boss, "GET", `/api/panel/farm/${farmId}`);
    const list = view.body.livestock.pens.find((p) => p.species === "vache").animals;
    const calf = list.find((x) => !x.adult);
    const adult = list.find((x) => x.adult);
    assert.strictEqual((await call(emp, "POST", `/api/panel/farm/${farmId}/animals/butcher/${adult.id}`)).status, 400);
    assert.strictEqual((await call(boss, "POST", `/api/panel/farm/${farmId}/animals/butcher/${calf.id}`)).status, 400);
    const cut = await call(boss, "POST", `/api/panel/farm/${farmId}/animals/butcher/${adult.id}`);
    assert.strictEqual(cut.status, 200, JSON.stringify(cut.body));
    db.prepare("UPDATE farm_games SET started_at = ? WHERE id = ?").run(Date.now() - 60_000, cut.body.id);
    const done = await call(boss, "POST", `/api/panel/farm/${farmId}/herd/${cut.body.id}/finish`, { gestures: [] });
    assert.strictEqual(done.status, 200, JSON.stringify(done.body));
    // Score 0 : 60 % de 40 morceaux, plus 2 peaux
    assert.strictEqual(farm.stockCount(farmId, "viande_boeuf"), 24);
    assert.strictEqual(farm.stockCount(farmId, "cuir"), 2);
    assert.strictEqual(livestock.view("BOSS", farmId).pens.find((p) => p.species === "vache").count, 2);
});
