// Tests des PNJ : production, familles, banque, impôts : node --test tests/*.test.js
process.env.DATABASE_PATH = ":memory:";
const test = require("node:test");
const assert = require("node:assert");
const { db, transaction } = require("../src/database/db");
const inv = require("../src/inventory/inventory");
const bank = require("../src/economy/bank");
const vault = require("../src/economy/bankVault");
const office = require("../src/economy/bankOffice");
const team = require("../src/economy/bankTeam");
const plans = require("../src/economy/bankPlans");
const company = require("../src/company/company");
const jobs = require("../src/company/jobs");
const invoices = require("../src/farm/invoices");
const money = require("../src/government/money");
const presence = require("../src/session/presence");
const cast = require("../src/npc/cast");
const fund = require("../src/npc/fund");
const npcs = require("../src/npc/npcs");
const life = require("../src/npc/life");
const accounts = require("../src/npc/accounts");
const family = require("../src/npc/family");
const requests = require("../src/npc/requests");
const work = require("../src/npc/work");

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const paris = (day, hour) => Date.parse("2027-01-01T00:00:00Z") + (day - 1) * DAY + (hour - 1) * HOUR;
const ids = {};
for (const [id, sector] of Object.entries({ FARM: "farm", META: "metallurgy", FAST: "fastfood", BANK: "bank", GOVE: "government" })) {
    inv.createCharacter({ discordId: id, firstName: "Jo", lastName: id.toLowerCase(), nationality: "Américaine", sex: "Homme", birthplace: "Vice Dale", age: 30, photo: null });
    ids[sector] = company.createCompany({ bossId: id, name: `Maison ${sector}`, staffId: "S", sector }).id;
}
team.sync();
require("../src/government/government").theCompany();
const stock = (sector, item) => company.getStock(ids[sector]).find((s) => s.item_id === item)?.quantity || 0;
const people = (where = "1 = 1") => db.prepare(`SELECT * FROM npc_people WHERE ${where} ORDER BY id`).all();
const all = () => fund.total() + vault.balance() + Object.entries(ids).reduce((s, [k, id]) => s + (k === "bank" ? 0 : invoices.balanceOf(id)), 0);
const newTown = (rng) => { npcs.setTarget({ count: 0 }); return npcs.setTarget({ count: 60, rng }); };

test("ferme et métallurgie : plus d'ouvriers, qui produisent des matières premières jusqu'à la limite", () => {
    newTown(cast.seeded(3));
    const at = (s) => people(`active = 1 AND shop_id = ${ids[s]}`).length;
    assert.deepStrictEqual([at("farm"), at("metallurgy"), at("fastfood")], [6, 6, 2]);
    const before = all();
    life.settleDay(paris(5, 9), () => 0.5);
    const made = (s) => work.RAW[s].reduce((n, i) => n + stock(s, i), 0);
    assert.deepStrictEqual([made("farm"), made("metallurgy")], [36, 36]);
    assert.strictEqual(all(), before, "de la marchandise, jamais d'argent");
    for (let d = 6; d < 40; d++) life.settleDay(paris(d, 9), () => 0.5);
    for (const s of ["farm", "metallurgy"]) for (const i of work.RAW[s]) assert.strictEqual(stock(s, i), 60, i);
    // Le patron paie une part de ce qu'ils ont produit, jamais plus que sa caisse
    invoices.moveFunds(ids.metallurgy, 100_000, "funding", "Test", "S");
    company.getStock(ids.metallurgy).forEach((s) => db.prepare("DELETE FROM rp_company_stock WHERE id = ?").run(s.id));
    life.settleDay(paris(41, 9), () => 0.5);
    const paid = 100_000 - invoices.balanceOf(ids.metallurgy);
    assert.ok(paid > 0 && paid < 20_000, String(paid));
});

test("impôt : prélevé sur les salaires, changé par le gouvernement, rendu en aides", () => {
    const before = all();
    const chest = invoices.balanceOf(ids.government);
    life.settleDay(paris(43, 9), () => 0.5);
    const due = invoices.balanceOf(ids.government) - chest;
    assert.ok(due > 0);
    assert.throws(() => money.setIncome({ actorId: "FARM", rate: 0 }));
    assert.throws(() => money.setIncome({ actorId: "GOVE", rate: 21 }));
    money.setIncome({ actorId: "GOVE", rate: 0 });
    assert.throws(() => money.setIncome({ actorId: "GOVE", rate: 9 }), /24 heures/);
    const now = invoices.balanceOf(ids.government);
    life.settleDay(paris(44, 9), () => 0.5);
    assert.strictEqual(invoices.balanceOf(ids.government), now);
    const purses = fund.total();
    money.grant({ actorId: "GOVE", sector: "citizens", amount: 5000, reason: "Prime de fin d'année" });
    assert.strictEqual(fund.total() - purses, 500_000);
    assert.strictEqual(all(), before);
});

test("banque : demandes au banquier en jeu seulement, compte ouvert, gelé, clôturé", () => {
    const now = paris(50, 18);
    const count = () => db.prepare("SELECT COUNT(*) AS n FROM npc_requests WHERE kind = 'account' AND status = 'open'").get().n;
    npcs.setSettings({ values: { requests: 0, accounts: 20 } });
    for (let i = 0; i < 60; i++) requests.spawn(now, () => 0);
    assert.strictEqual(count(), 0, "personne au guichet");
    presence.setActive?.("BANK", true);
    db.prepare("UPDATE rp_companies SET is_open = 1 WHERE id = ?").run(ids.bank);
    const real = presence.activeIds;
    presence.activeIds = () => ["BANK"];
    for (let i = 0; i < 60; i++) requests.spawn(now, () => 0);
    presence.activeIds = real;
    assert.strictEqual(count(), 3, "trois à la fois au plus");
    const [r, second] = requests.liveFor("BANK", now);
    assert.strictEqual(requests.liveFor("FARM", now).length, 0);
    const before = all();
    const row = db.prepare("SELECT * FROM npc_requests WHERE id = ?").get(r.id);
    db.prepare("UPDATE npc_people SET wallet = wallet + 500000 WHERE id = ?").run(row.npc_id);
    requests.accept({ actorId: "BANK", id: r.id, now });
    assert.match(requests.finish({ actorId: "BANK", id: r.id, now: now + HOUR / 20 }), /Compte ouvert/);
    const p = npcs.one(row.npc_id);
    assert.ok(p.bank > 400_000 && p.bank <= plans.ceilingCents("buckme") && p.wallet > 0);
    assert.strictEqual(all(), before + 500_000);
    requests.refuse({ actorId: "BANK", id: second.id, now });
    assert.ok(!accounts.waiting(now).some((x) => x.id === db.prepare("SELECT npc_id AS n FROM npc_requests WHERE id = ?").get(second.id).n));

    const actor = { id: "BANK", name: "Jo", access: office.accessOf("BANK") };
    assert.throws(() => accounts.act(actor, { id: p.id, op: "freeze" }), /motif/);
    accounts.act(actor, { id: p.id, op: "freeze", reason: "Vérification" });
    assert.strictEqual(fund.spendable(npcs.one(p.id)), p.wallet);
    accounts.act(actor, { id: p.id, op: "unfreeze" });
    accounts.act(actor, { id: p.id, op: "close", reason: "Demande du client" });
    assert.strictEqual(npcs.one(p.id).wallet, p.wallet + p.bank);
    assert.throws(() => accounts.act(actor, { id: p.id, op: "freeze", reason: "Encore" }), /plus de compte/);
    assert.strictEqual(all(), before + 500_000);
    assert.ok(office.listAudit({ limit: 10 }).some((a) => a.action === "account_open"));
});

test("famille : couple, enfant, décès, héritage, et la place est reprise", () => {
    const now = paris(60, 9);
    const town = people("active = 1 AND kind = 'resident'");
    const f = town.find((p) => p.sex === "f" && p.age < 40);
    const m = town.find((p) => p.sex === "m" && Math.abs(p.age - f.age) <= 12);
    db.prepare("UPDATE npc_people SET partner_id = 0, married = 0").run();
    db.prepare("UPDATE npc_people SET district = ? WHERE id IN (?, ?)").run("Test", f.id, m.id);
    const pair = [npcs.one(f.id), npcs.one(m.id)];
    transaction(() => family.meetRaw(pair[0], pair, now, () => 0.5));
    assert.strictEqual(npcs.one(m.id).partner_id, f.id);
    const wedding = family.errands().find((e) => e.kind === "marry");
    transaction(() => family.errandDoneRaw(wedding.id, now));
    assert.strictEqual(npcs.one(f.id).married, 1);
    transaction(() => family.birthRaw(npcs.one(f.id), npcs.one(m.id), now, cast.seeded(4)));
    assert.strictEqual(family.childrenOf(m.id).length, 1);

    const before = all();
    const gone = npcs.one(m.id);
    const had = fund.spendable(npcs.one(f.id));
    transaction(() => family.deathRaw(gone, now, cast.seeded(5)));
    const widow = npcs.one(f.id);
    assert.strictEqual(widow.partner_id, 0);
    assert.strictEqual(fund.spendable(widow), had + gone.wallet + gone.bank);
    assert.strictEqual(family.childrenOf(f.id).length, 1);
    assert.strictEqual(npcs.one(m.id), null);
    assert.strictEqual(all(), before);
    assert.deepStrictEqual([people("kind = 'resident'").length, people("active = 1 AND kind = 'resident'").length], [150, 60]);

    // Dernier parent supprimé par le staff : rien ne reste en l'air
    db.prepare("UPDATE npc_children SET days = 100000").run();
    const kid = family.childrenOf(f.id)[0].name;
    transaction(() => family.deathRaw(npcs.one(town.find((p) => ![f.id, m.id].includes(p.id)).id), now, cast.seeded(6)));
    const grown = people().find((p) => JSON.parse(p.parents).includes(f.id));
    assert.ok(grown && grown.first_name.startsWith(kid) && grown.age >= 18);
    assert.strictEqual(db.prepare("SELECT COUNT(*) AS n FROM npc_children").get().n, 0);
});

test("orphelin : recueilli par un habitant actif, même si ses proches ne le sont pas", () => {
    newTown(cast.seeded(9));
    const parent = people("active = 1 AND kind = 'resident'")[0];
    const asleep = people("active = 0 AND kind = 'resident'")[0];
    db.prepare("UPDATE npc_people SET partner_id = 0, circle = ? WHERE id = ?").run(JSON.stringify([asleep.id]), parent.id);
    const { lastInsertRowid } = db.prepare("INSERT INTO npc_children (first_name, last_name, sex, parent_a, parent_b, family, avatar) VALUES ('Zoé', 'Test', 'f', ?, 0, ?, '{}')").run(parent.id, JSON.stringify([parent.id]));
    transaction(() => family.deathRaw(npcs.one(parent.id), paris(60, 9), cast.seeded(9)));
    const guardian = db.prepare("SELECT p.* FROM npc_children c JOIN npc_people p ON p.id = c.parent_a WHERE c.id = ?").get(lastInsertRowid);
    assert.strictEqual(guardian.active, 1);
    assert.strictEqual(guardian.kind, "resident");
    db.prepare("DELETE FROM npc_children WHERE id = ?").run(lastInsertRowid);
});

test("deux ans : population stable, pas un centime créé ni perdu", () => {
    npcs.setTarget({ count: 150 });
    npcs.setTarget({ count: 100, kind: "street" });
    const rng = cast.seeded(9);
    const before = all();
    for (let d = 70; d < 800; d++) {
        life.settleDay(paris(d, 9), rng);
        for (const p of accounts.waiting(paris(d, 18)).slice(0, 2)) transaction(() => accounts.openRaw({ actorId: "BANK", npc: p, now: paris(d, 18) }));
    }
    assert.strictEqual(all(), before);
    assert.deepStrictEqual([people("kind = 'resident'").length, people("kind = 'street'").length], [150, 100]);
    const by = Object.fromEntries(db.prepare("SELECT kind, COUNT(*) AS n FROM npc_register GROUP BY kind").all().map((r) => [r.kind, r.n]));
    const list = people("kind = 'resident'");
    console.log("État civil (500 dernières lignes) :", JSON.stringify(by), "· âge moyen", Math.round(list.reduce((s, p) => s + p.age, 0) / 150), "· couples", list.filter((p) => p.partner_id).length / 2,
        "· enfants", db.prepare("SELECT COUNT(*) AS n FROM npc_children").get().n, "· réserve", Math.round(fund.reserve() / 100), "· PNJ", Math.round(fund.total() / 100));
    for (const p of list) if (p.partner_id) assert.strictEqual(npcs.one(p.partner_id)?.partner_id, p.id);
    assert.ok(by.birth && by.death && by.couple && by.arrival);
});
