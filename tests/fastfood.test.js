// Tests des fast-foods (cuissons, assemblage, comptoir, ventes) : node --test tests/*.test.js
process.env.DATABASE_PATH = ":memory:";
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { db } = require("../src/database/db");
const bank = require("../src/economy/bank");
const inv = require("../src/inventory/inventory");
const { getItem } = require("../src/inventory/catalogue");
const company = require("../src/company/company");
const { stockCount } = require("../src/metal/metal");
const invoices = require("../src/farm/invoices");
const kitchen = require("../src/fastfood/kitchen");
const fastfood = require("../src/fastfood/fastfood");
const rules = require("../src/fastfood/kitchenRules");
const { COOK, PREP, BURGERS, MENUS, FARM_GOODS, KITCHEN_GOODS } = require("../src/fastfood/recipes");
const market = require("../src/trade/market");
const { actionsOf } = require("../src/actions/access");
const { createApiServer } = require("../src/api/server");

let id, farmId, server, base;
const stock = (item) => stockCount(id, item);
const put = (cost, n = 1) => cost.forEach(([item, q]) => company.addToStock(id, item, q * n));
const played = (jobId) => db.prepare("UPDATE fastfood_jobs SET started_at = started_at - 120000 WHERE id = ?").run(jobId);
const rested = () => db.prepare("UPDATE fastfood_jobs SET finished_at = finished_at - 60000 WHERE status = 'done'").run();

// Joueur parfait
const perfect = {
    grill: (p) => p.list.flatMap((s, i) => { const flip = s.at + 1000 / s.rates[0]; return [[flip, i], [flip + 1000 / s.rates[1], i]]; }),
    fryer: (p) => ({ fry: p.fry.list.map((s, i) => [s.at + 1000 / s.rate, i]), shake: Array.from({ length: p.shake.beats }, (_, i) => rules.beatAt(p.shake, i) + 30) }),
    stack: (p) => {
        let t = 500;
        return p.layers.flatMap((layer, k) => {
            const take = t;
            let held = p.hand;
            while (Math.abs(rules.swing(p, k, held)) > 0.05) held += 10;
            t += held + p.pause + 50;
            return [[take, p.trays.indexOf(layer)], [take + held, -1]];
        });
    }
};
function cook(itemId, quantity = 1, gesturesOf = null) {
    const job = kitchen.start({ actorId: "EMP", companyId: id, itemId, quantity });
    played(job.id);
    const out = kitchen.finish({ actorId: "EMP", companyId: id, id: job.id, gestures: (gesturesOf || perfect[job.kind])(job.params) });
    rested();
    return out;
}

test.before(async () => {
    for (const [who, first] of [["BOSS", "Bob"], ["EMP", "Eve"], ["OUT", "Oscar"], ["FARMER", "Fred"]]) {
        bank.createPlayer({ discordId: who, firstName: first, lastName: "Test" });
        inv.createCharacter({ discordId: who, firstName: first, lastName: "Test", nationality: "Américaine", sex: "Homme", birthplace: "Vice City", age: 30, photo: null });
    }
    id = company.createCompany({ bossId: "BOSS", name: "Vice Burger", staffId: "S", sector: "fastfood" }).id;
    farmId = company.createCompany({ bossId: "FARMER", name: "La ferme", staffId: "S", sector: "farm" }).id;
    company.hire({ bossId: "BOSS", employeeId: "EMP" });
    server = createApiServer({
        config: { discord: { clientId: "1" }, api: { port: 0, phoneUrl: "http://localhost:5173", clientSecret: "x" }, channels: {} },
        panelDirectory: { isWhitelisted: async () => true, staffGrade: async () => null, member: async (m) => ({ id: m, username: m, displayName: m, avatar: null, roles: new Set() }), search: async () => [] }
    }).listen(0);
    await new Promise((r) => server.once("listening", r));
    base = `http://127.0.0.1:${server.address().port}`;
});
test.after(() => server.close());

test("recettes : objets connus, tout vient des fermes ou de la cuisine, chaque vente rapporte", () => {
    const farmSells = new Set(market.offersFor("farm", "fastfood").map((o) => o.itemId));
    const PRICES = market.MARKET.fastfood.sells[0].items;
    const imports = market.importsOf("fastfood");
    for (const sold of Object.keys(PRICES)) assert.ok(imports[sold] || [...COOK, ...PREP, ...BURGERS, ...MENUS].some((r) => r.id === sold), `${sold} : cuisiné ou acheté`);
    for (const g of FARM_GOODS) assert.ok(farmSells.has(g), `${g} vendu par les fermes`);
    const made = new Set([...COOK, ...PREP, ...BURGERS, ...MENUS].map((r) => r.id));
    for (const g of KITCHEN_GOODS) assert.ok(made.has(g), g);
    // Coût en produits de ferme, aux prix conseillés
    const costOf = (item) => {
        if (farmSells.has(item)) return invoices.PRODUCTS[item];
        const r = [...COOK, ...PREP, ...BURGERS, ...MENUS].find((x) => x.id === item);
        return r.cost.reduce((s, [i, n]) => s + costOf(i) * n, 0) / (r.out || 1);
    };
    for (const r of [...COOK, ...PREP, ...BURGERS, ...MENUS]) {
        assert.ok(getItem(r.id), r.id);
        for (const [i] of r.cost) assert.ok(farmSells.has(i) || made.has(i), `${r.id} : ${i}`);
        if (PRICES[r.id]) assert.ok(PRICES[r.id] > costOf(r.id) * 1.2, `${r.id} : ${costOf(r.id)} $ de produits`);
    }
    for (const m of MENUS) {
        const content = getItem(m.id).use.content;
        assert.equal(content.reduce((s, [i, n]) => s + getItem(i).weight * n, 0), getItem(m.id).weight, m.id);
        assert.ok(PRICES[m.id] < content.reduce((s, [i, n]) => s + PRICES[i] * n, 0), `${m.id} : moins cher qu'à l'unité`);
    }
});

test("plaque : parfait, raté, brûlé, un seul côté", () => {
    const p = rules.makeGrill(() => 0.5);
    assert.equal(rules.scoreGrill(p, perfect.grill(p)), 100);
    assert.equal(rules.scoreGrill(p, []), 0);
    assert.equal(rules.scoreGrill(p, null), 0);
    assert.equal(rules.scoreGrill(p, p.list.map((s, i) => [s.at + 1000 / s.rates[0], i])), 0, "jamais sorti");
    assert.equal(rules.scoreGrill(p, p.list.flatMap((s, i) => [[s.at + 1600 / s.rates[0], i], [s.at + 2600 / s.rates[0], i]])), 0, "brûlé avant d'être retourné");
    // Une seconde d'écart reste une bonne cuisson
    const late = rules.scoreGrill(p, perfect.grill(p).map(([t, i], k) => [t + (k % 2 ? 2000 : 1000), i]));
    assert.ok(late > 85 && late < 100, String(late));
});

test("friteuse : l'huile compte plus que le sel", () => {
    const p = rules.makeFry(() => 0.5);
    const g = perfect.fryer(p);
    assert.equal(rules.scoreFrying(p, g).score, 100);
    assert.equal(rules.scoreFrying(p, { fry: g.fry, shake: [] }).score, 70);
    assert.equal(rules.scoreFrying(p, { fry: [], shake: g.shake }).score, 0);
    assert.equal(rules.scoreFrying(p, "n'importe quoi").score, 0);
    // Marteler ne marche pas
    assert.ok(rules.scoreShake(p.shake, Array.from({ length: 60 }, (_, i) => 1500 + i * 120)) < 40);
});

test("assemblage : ordre du ticket, mauvais bac, lâcher trop tôt", () => {
    const p = rules.makeStack(BURGERS[2].layers, ["tomate"], () => 0.3);
    assert.equal(new Set(p.trays).size, p.trays.length);
    const g = perfect.stack(p);
    assert.equal(rules.scoreStack(p, g), 100);
    assert.equal(rules.scoreStack(p, [[200, p.trays.indexOf("tomate")], ...g]), 95);
    assert.equal(rules.stackState(p, [[500, p.trays.indexOf(p.layers[0])], [600, -1]]).placed.length, 0, "à peine en main");
    assert.equal(rules.scoreStack(p, []), 0);
});

test("cuisson : ingrédients retirés, quantité selon le score, abandon et reprise", () => {
    assert.throws(() => kitchen.start({ actorId: "EMP", companyId: id, itemId: "steak_grille" }), /Il manque/);
    put([["viande_boeuf", 6]]);
    const job = kitchen.start({ actorId: "EMP", companyId: id, itemId: "steak_grille", quantity: 2 });
    assert.equal(stock("viande_boeuf"), 2);
    assert.equal(job.quantity, 8);
    assert.equal(kitchen.start({ actorId: "EMP", companyId: id, itemId: "frites" }).id, job.id, "reprend la partie ouverte");
    assert.throws(() => kitchen.finish({ actorId: "EMP", companyId: id, id: job.id, gestures: perfect.grill(job.params) }), /Trop rapide/);
    assert.throws(() => kitchen.finish({ actorId: "BOSS", companyId: id, id: job.id, gestures: [] }), /pas la tienne/);
    kitchen.abandon({ actorId: "EMP", companyId: id, id: job.id });
    assert.equal(stock("viande_boeuf"), 6);
    const out = cook("steak_grille", 3);
    assert.deepEqual([out.score, out.amount, stock("steak_grille"), stock("viande_boeuf")], [100, 12, 12, 0]);
    put([["pomme_de_terre", 6]]);
    const bad = cook("frites", 1, () => ({}));
    assert.deepEqual([bad.amount, stock("frites"), stock("pomme_de_terre")], [0, 0, 0]);
    assert.throws(() => kitchen.start({ actorId: "EMP", companyId: id, itemId: "frites", quantity: 4 }), /fournées/);
    assert.throws(() => kitchen.start({ actorId: "OUT", companyId: id, itemId: "frites" }), /ne travailles pas/);
    assert.throws(() => kitchen.start({ actorId: "FARMER", companyId: farmId, itemId: "frites" }), /pas un fast-food/);
});

test("de la ferme au menu : toute la chaîne", () => {
    put([["pain", 4], ["salade", 1], ["tomate", 3], ["oignon", 2], ["lait", 3], ["oeuf", 1], ["pomme_de_terre", 6]]);
    kitchen.prepare({ actorId: "EMP", companyId: id, itemId: "crudites", quantity: 1 });
    kitchen.prepare({ actorId: "EMP", companyId: id, itemId: "sauce_burger", quantity: 1 });
    kitchen.prepare({ actorId: "EMP", companyId: id, itemId: "cheddar", quantity: 1 });
    kitchen.prepare({ actorId: "EMP", companyId: id, itemId: "milkshake", quantity: 2 });
    assert.equal(cook("frites").amount, 6);
    assert.equal(cook("cheeseburger", 4).amount, 4);
    assert.throws(() => kitchen.prepare({ actorId: "EMP", companyId: id, itemId: "menu_cheese", quantity: 5 }), /Il manque/);
    kitchen.prepare({ actorId: "EMP", companyId: id, itemId: "menu_cheese", quantity: 4 });
    assert.deepEqual([stock("menu_cheese"), stock("cheeseburger"), stock("frites"), stock("milkshake")], [4, 0, 2, 0]);
    // Le client ouvre son menu
    inv.addRaw("OUT", "menu_cheese", 1);
    const slot = inv.getSlots("OUT").find((s) => s.item_id === "menu_cheese");
    assert.equal(getItem("menu_cheese").use.kind, "pack");
    assert.ok(slot);
});

test("onglet Actions, pause et réglages", () => {
    assert.deepEqual(actionsOf("EMP").work.actions, ["kitchen"]);
    fastfood.setSettings({ values: { rest_seconds: 60 } });
    put([["viande_porc", 2]]);
    cook("bacon_grille");
    db.prepare("UPDATE fastfood_jobs SET finished_at = ? WHERE id = (SELECT MAX(id) FROM fastfood_jobs)").run(Date.now());
    assert.throws(() => kitchen.start({ actorId: "EMP", companyId: id, itemId: "burger" }), /Souffle/);
    assert.throws(() => fastfood.setSettings({ values: { batch_max: 0 } }), /entre 1 et 20/);
    fastfood.setSettings({ values: { rest_seconds: 10 } });
    rested();
});

test("adresses du panel", async () => {
    const call = async (who, method, url, body) => {
        const token = crypto.randomBytes(8).toString("hex");
        db.prepare("INSERT INTO sessions (token_hash, discord_id, expires_at) VALUES (?, ?, ?)").run(crypto.createHash("sha256").update(token).digest("hex"), who, Date.now() + 600000);
        require("../src/session/presence").checkIn(who);
        const res = await fetch(`${base}/api/panel/fastfood/${url}`, { method, headers: { cookie: `ap_session=${token}`, "content-type": "application/json", origin: "http://localhost:5173" }, body: body && JSON.stringify(body) });
        return { status: res.status, body: await res.json() };
    };
    const seen = await call("EMP", "GET", String(id));
    assert.equal(seen.status, 200);
    assert.equal(seen.body.burgers.length, BURGERS.length);
    assert.equal((await call("OUT", "GET", String(id))).status, 400);
    const prep = await call("EMP", "POST", `${id}/prep`, { itemId: "cheddar", quantity: 1 });
    assert.equal(prep.status, 400);
    assert.match(prep.body.error, /Il manque/);
});

test("règles identiques dans le panel", { skip: !fs.existsSync(path.join(__dirname, "../../AfterPhone/src/panel/fastfood/kitchenRules.js")) }, () => {
    const body = (f) => fs.readFileSync(f, "utf8").split("const GRILL")[1].split(/module\.exports|export \{/)[0].replace(/\r/g, "").trim();
    assert.equal(body(path.join(__dirname, "../../AfterPhone/src/panel/fastfood/kitchenRules.js")), body(path.join(__dirname, "../src/fastfood/kitchenRules.js")));
});
