// Tests des PNJ : confiance, entreprises en difficulté, pénuries : node --test tests/*.test.js
process.env.DATABASE_PATH = ":memory:";
const test = require("node:test");
const assert = require("node:assert");
const { db, transaction } = require("../src/database/db");
const inv = require("../src/inventory/inventory");
const company = require("../src/company/company");
const invoices = require("../src/farm/invoices");
const vault = require("../src/economy/bankVault");
const office = require("../src/economy/bankOffice");
const trade = require("../src/trade/trade");
const money = require("../src/government/money");
const news = require("../src/government/news");
const cast = require("../src/npc/cast");
const fund = require("../src/npc/fund");
const npcs = require("../src/npc/npcs");
const life = require("../src/npc/life");
const firms = require("../src/npc/firms");
const trust = require("../src/npc/trust");
const requests = require("../src/npc/requests");

const DAY = 24 * 3_600_000;
const at = (day, hour = 9) => Date.parse("2027-01-01T00:00:00Z") + (day - 1) * DAY + (hour - 1) * 3_600_000;
const ids = {};
for (const [id, sector] of Object.entries({ SHOP: "store247", MECA: "garage", META: "metallurgy", BANK: "bank", GOVE: "government" })) {
    inv.createCharacter({ discordId: id, firstName: "Jo", lastName: id.toLowerCase(), nationality: "Américaine", sex: "Homme", birthplace: "Vice Dale", age: 30, photo: null });
    ids[sector] = company.createCompany({ bossId: id, name: `Maison ${sector}`, staffId: "S", sector }).id;
}
require("../src/economy/bankTeam").sync();
require("../src/government/government").theCompany();
invoices.moveFunds(ids.store247, 5_000_000, "funding", "Test", "S");
npcs.setTarget({ count: 60, rng: cast.seeded(2) });
const all = () => fund.total() + vault.balance() + ["store247", "garage", "metallurgy", "government"].reduce((s, k) => s + invoices.balanceOf(ids[k]), 0);
const firm = (key) => db.prepare("SELECT * FROM npc_companies WHERE key = ?").get(key);
const priceOf = (item) => trade.suppliers(company.getCompany(ids.store247)).find((s) => s.id === trade.WHOLESALER).items.find((i) => i.id === item).price;
const crash = (key, now) => transaction(() => firms.startRaw(firm(key), now));
const quiet = () => 0.999;

test("en difficulté : annoncée ; sauvée par les commandes, l'État et la banque", () => {
    const before = all();
    crash("packaging", at(3));
    assert.match(news.list()[0].title, /au bord de la faillite/);
    assert.strictEqual(priceOf("eau"), 2, "pas encore de pénurie");
    trade.order({ actorId: "SHOP", companyId: ids.store247, supplierId: trade.WHOLESALER, lines: [{ itemId: "eau", quantity: 500 }, { itemId: "cafe", quantity: 10 }] });
    assert.strictEqual(firm("packaging").raised, 100_000, "seuls ses produits comptent");
    assert.throws(() => money.helpFirm({ actorId: "SHOP", id: firm("packaging").id, amount: 100 }));
    assert.throws(() => money.helpFirm({ actorId: "GOVE", id: firm("packaging").id, amount: 0 }));
    money.helpFirm({ actorId: "GOVE", id: firm("packaging").id, amount: 1000 });
    const actor = { id: "BANK", name: "Jo", access: office.accessOf("BANK") };
    assert.match(firms.lend(actor, { id: firm("packaging").id, dollars: 3000 }), /sauvée/);
    assert.throws(() => firms.lend(actor, { id: firm("packaging").id, dollars: 3000 }), /plus besoin/);
    assert.strictEqual(firms.crisis(), null);
    assert.strictEqual(all(), before);
    const chest = vault.balance();
    npcs.setSettings({ values: { crisis_every: 0 } });
    for (let d = 4; d < 100; d++) life.settleDay(at(d), quiet);
    assert.strictEqual(firm("packaging").loan, 0);
    assert.strictEqual(vault.balance() - chest, 315_000, "prêt et intérêt remboursés");
    assert.strictEqual(all(), before);
});

test("faillite : pénurie plus chère mais jamais bloquée, employés recasés, puis reprise", () => {
    const before = all();
    crash("packaging", at(100));
    life.settleDay(at(103), quiet);
    assert.ok(firm("packaging").trouble_until);
    life.settleDay(at(104, 10), quiet);
    const c = firm("packaging");
    assert.ok(c.closed_until && c.cash === 0);
    assert.strictEqual(db.prepare("SELECT COUNT(*) AS n FROM npc_people WHERE company_id = ?").get(c.id).n, 0);
    assert.deepStrictEqual([priceOf("eau"), priceOf("cafe")], [3, 2]);
    trade.order({ actorId: "SHOP", companyId: ids.store247, supplierId: trade.WHOLESALER, lines: [{ itemId: "eau", quantity: 10 }], total: 30 });
    assert.strictEqual(firm("packaging").cash, 0);
    life.settleDay(at(112), quiet);
    assert.strictEqual(firms.crisis(), null);
    assert.strictEqual(priceOf("eau"), 2);
    assert.strictEqual(all(), before);
});

test("carrière en faillite : les ouvriers de la métallurgie ralentissent", () => {
    crash("quarry", at(120));
    life.settleDay(at(125), quiet);
    assert.ok(firms.workersSlowed("metallurgy") && !firms.workersSlowed("farm"));
    life.settleDay(at(140), quiet);
    assert.ok(!firms.workersSlowed("metallurgy"));
});

test("confiance : monte, baisse, passe au conjoint, revient vers zéro", () => {
    const now = at(150, 18);
    const [p, q] = db.prepare("SELECT * FROM npc_people WHERE active = 1 LIMIT 2").all();
    db.prepare("UPDATE npc_people SET partner_id = 0").run();
    db.prepare("UPDATE npc_people SET partner_id = ?, wallet = wallet + 100000 WHERE id = ?").run(q.id, p.id);
    const add = (expires = now + 480_000) => Number(db.prepare("INSERT INTO npc_requests (npc_id, company_id, title, text, price, minutes, at, expires_at) VALUES (?, ?, 'Vidange', 'x', 50, 1, ?, ?)").run(p.id, ids.garage, now, expires).lastInsertRowid);
    const a = add();
    requests.accept({ actorId: "MECA", id: a, now });
    requests.finish({ actorId: "MECA", id: a, now: now + 60_000 });
    assert.deepStrictEqual([trust.of(p.id, ids.garage), trust.of(q.id, ids.garage)], [10, 5]);
    requests.refuse({ actorId: "MECA", id: add(), now });
    assert.strictEqual(trust.of(p.id, ids.garage), 6);
    const b = add();
    requests.accept({ actorId: "MECA", id: b, now });
    requests.drop({ actorId: "MECA", id: b, now });
    assert.strictEqual(trust.of(p.id, ids.garage), -4);
    assert.strictEqual(trust.word(p.id, ids.garage), "");
    transaction(() => { for (let i = 0; i < 9; i++) trust.changeRaw(p.id, ids.garage, "dropped"); });
    assert.strictEqual(trust.word(p.id, ids.garage), "wary");
    transaction(trust.dayRaw);
    assert.strictEqual(trust.of(p.id, ids.garage), -93);
});

test("un an de crises au hasard : l'argent ne bouge pas", () => {
    npcs.setSettings({ values: { crisis_every: 14 } });
    const before = all();
    const rng = cast.seeded(12);
    for (let d = 200; d < 565; d++) life.settleDay(at(d), rng);
    assert.strictEqual(all(), before);
    const count = (w) => news.list().length && db.prepare("SELECT COUNT(*) AS n FROM gov_news WHERE title LIKE ?").get(w).n;
    console.log("Un an : crises", count("%au bord%"), "· faillites", count("Faillite%"), "· reprises", count("%rouvre%"));
    assert.ok(count("Faillite%") > 5);
});
