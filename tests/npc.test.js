// Tests des PNJ de Leonida (population, circuit fermé, achats, emplois, onglet Staff) : node --test tests/*.test.js
process.env.DATABASE_PATH = ":memory:";
const test = require("node:test");
const assert = require("node:assert");
const crypto = require("crypto");
const { db, transaction } = require("../src/database/db");
const inv = require("../src/inventory/inventory");
const company = require("../src/company/company");
const { SECTORS } = require("../src/company/sectors");
const invoices = require("../src/farm/invoices");
const hospitalFunds = require("../src/hospital/finance");
const gov = require("../src/government/government");
const permits = require("../src/government/permits");
const market = require("../src/trade/market");
const trade = require("../src/trade/trade");
const presence = require("../src/session/presence");
const cast = require("../src/npc/cast");
const fund = require("../src/npc/fund");
const npcs = require("../src/npc/npcs");
const life = require("../src/npc/life");
const { createApiServer } = require("../src/api/server");

const client = {
    config: { discord: { clientId: "1" }, api: { port: 0, phoneUrl: "http://localhost:5173", clientSecret: "x" }, channels: {} },
    panelDirectory: {
        isWhitelisted: async () => true,
        staffGrade: async (id) => ({ RESP: "respStaff", MOD: "moderateur" })[id] || null,
        member: async (id) => ({ id, username: id, displayName: id, avatar: null, roles: new Set() }),
        search: async () => []
    }
};
const ids = {};
const people = () => db.prepare("SELECT * FROM npc_people").all();
const shops = () => Object.values(ids).reduce((s, id) => s + invoices.balanceOf(id), 0);
const world = () => fund.total() + shops();
const paris = (day, hour) => Date.parse(`2027-01-${String(day).padStart(2, "0")}T00:00:00Z`) + (hour - 1) * 3_600_000;    // hiver : Paris = UTC + 1
const found = (boss, sector) => {
    inv.createCharacter({ discordId: boss, firstName: "Patron", lastName: boss.toLowerCase().replace(/[^a-z]/g, ""), nationality: "Américaine", sex: "Homme", birthplace: "Vice City", age: 30, photo: null });
    ids[sector] = company.createCompany({ bossId: boss, name: `Maison ${sector}`, staffId: "S", sector }).id;
};
const SHELF = { fastfood: ["burger", "frites", "soda", "menu_classique"], store247: ["eau", "chips", "canne_peche", "casquette"], farm: ["tomate", "pain", "oeuf", "engrais"], liquor: ["biere", "soda"], garage: ["tournevis", "jeu_cles"] };
const restock = () => { for (const [s, items] of Object.entries(SHELF)) if (ids[s]) for (const i of items) { const have = company.getStock(ids[s]).find((x) => x.item_id === i)?.quantity || 0; if (have < 200) company.addToStock(ids[s], i, 200 - have); } };

test("250 PNJ : identités uniques, cohérentes, et aucune entreprise de PNJ dans un secteur de joueur", () => {
    const all = people();
    assert.strictEqual(all.filter((p) => p.kind === "resident").length, 150);
    assert.strictEqual(all.filter((p) => p.kind === "street").length, 100);
    assert.strictEqual(new Set(all.map(npcs.fullName)).size, 250);
    assert.ok(all.filter((p) => p.kind === "street").every((p) => p.habit), "les 100 réservés consomment tous");
    const some = all.filter((p) => p.kind === "resident" && p.habit).length;
    assert.ok(some > 15 && some < 60, `habitants qui achètent aussi de la drogue : ${some}`);
    for (const p of all) {
        const s = JSON.parse(p.sectors);
        assert.ok(s.length >= 2 && s.length <= 4 && p.age >= 21 && !p.active && !p.wallet);
        assert.ok(JSON.parse(p.circle).length >= 2 && !JSON.parse(p.circle).includes(p.id));
    }
    const playable = SECTORS.map((s) => s.name.toLowerCase());
    for (const c of cast.COMPANIES) assert.ok(!playable.includes(c.trade.toLowerCase()), c.trade);
    // Chaque commerce ouvert aux particuliers a des clients
    for (const s of Object.keys(market.MARKET)) if (market.offersOf(s).some((o) => o.clients && !o.only)) assert.ok(all.some((p) => JSON.parse(p.sectors).includes(s)), s);
    assert.strictEqual(fund.total(), fund.START);
});

test("activation : personne sans entreprise de joueur, puis au hasard selon les secteurs créés", () => {
    assert.deepStrictEqual(npcs.setTarget({ count: 40 }), { target: 40, active: 0 });
    found("BURGER", "fastfood");
    transaction(() => npcs.reconcileRaw());
    const active = people().filter((p) => p.active);
    assert.strictEqual(active.length, 40);
    assert.ok(active.every((p) => p.kind === "resident" && JSON.parse(p.sectors).includes("fastfood") && p.wallet > 0));
    assert.strictEqual(active.filter((p) => p.shop_id === ids.fastfood).length, 2, "deux y travaillent");
    assert.strictEqual(fund.total(), fund.START, "l'argent de départ vient de la réserve");
    // Baisser puis remonter ne redonne pas d'argent
    const given = active.reduce((s, p) => s + p.wallet, 0);
    npcs.setTarget({ count: 0 });
    assert.strictEqual(people().filter((p) => p.active || p.shop_id).length, 0);
    assert.strictEqual(people().reduce((s, p) => s + p.wallet, 0), given);
    assert.throws(() => npcs.setTarget({ count: 151 }), company.CompanyError);
    assert.throws(() => npcs.setTarget({ count: "" }), company.CompanyError);
});

test("horaires : 15 h à 3 h, heure de Paris", () => {
    for (const [h, on] of [[14, false], [15, true], [23, true], [2, true], [3, false], [9, false]]) assert.strictEqual(life.inHours(paris(10, h) + 60_000), on, `${h} h`);
});

test("achats : prix gonflé, dernières unités, licence et plafond", () => {
    npcs.setTarget({ count: 60 });
    const c = company.getCompany(ids.fastfood);
    const evening = (day, random = cast.seeded(day)) => { for (let t = paris(day, 15); t < paris(day + 1, 3); t += 60_000) life.tick(t, random); };
    company.addToStock(c.id, "burger", 5);
    evening(2);
    assert.strictEqual(invoices.balanceOf(c.id), 0, "les 5 dernières unités sont pour les joueurs");
    company.addToStock(c.id, "burger", 200);
    invoices.setCompanyPrices({ actorId: "BURGER", companyId: c.id, values: { burger: 5000 }, access: trade.requireLead });
    evening(3);
    assert.strictEqual(invoices.balanceOf(c.id), 0, "prix gonflé : aucun achat");
    invoices.setCompanyPrices({ actorId: "BURGER", companyId: c.id, values: { burger: null }, access: trade.requireLead });
    const before = world();
    evening(4);
    const closed = invoices.balanceOf(c.id);
    assert.ok(closed > 0, "fermée : quelques ventes");
    assert.strictEqual(world(), before);
    // Ouverte avec le patron en jeu : nettement plus
    presence.checkIn("BURGER");
    db.prepare("UPDATE rp_companies SET is_open = 1 WHERE id = ?").run(c.id);
    evening(5);
    const open = invoices.balanceOf(c.id) - closed;
    assert.ok(open > closed * 1.5, `ouverte ${open}, fermée ${closed}`);
    // Une seule ligne d'achats par soirée dans la caisse du patron
    assert.strictEqual(invoices.ledger(c.id, 100).filter((l) => l.kind === "npc_sale").length, 2);
    // Plafond : jamais dépassé
    npcs.setSettings({ values: { cap: 60, visits: 12 } });
    evening(6);
    const day = fund.dayTotal("sale", c.id, paris(6, 20)) - fund.dayTotal("refund", c.id, paris(6, 20));
    assert.ok(day > 0 && day <= 6000, `plafond : ${day}`);
    npcs.setSettings({ values: { cap: 1500, visits: 2 } });
    // Pause
    npcs.setPaused(true);
    const paused = invoices.balanceOf(c.id);
    evening(7);
    assert.strictEqual(invoices.balanceOf(c.id), paused);
    npcs.setPaused(false);
});

test("licence suspendue par le gouvernement : aucun achat ; sinon la taxe va au trésor", () => {
    found("GOV", "government");
    gov.theCompany();
    const c = company.getCompany(ids.fastfood);
    const evening = (day) => { for (let t = paris(day, 15); t < paris(day + 1, 3); t += 60_000) life.tick(t, cast.seeded(day * 7 + t % 997)); };
    permits.changeRaw({ actorId: "GOV", companyId: c.id, on: false, reason: "Contrôle" });
    const till = invoices.balanceOf(c.id);
    evening(8);
    assert.ok(invoices.balanceOf(c.id) <= till);
    assert.strictEqual(fund.dayTotal("sale", c.id, paris(8, 20)), 0);
    permits.changeRaw({ actorId: "GOV", companyId: c.id, on: true });
    const before = world();
    const treasury = invoices.balanceOf(ids.government);
    evening(9);
    const sales = fund.dayTotal("sale", c.id, paris(9, 20));
    assert.ok(sales > 0);
    const tax = invoices.balanceOf(ids.government) - treasury - fund.dayTotal("incometax", 0, paris(9, 20));
    assert.ok(tax > 0 && tax <= sales * 0.05);
    assert.strictEqual(world(), before);
});

test("grossiste et fournisseurs de l'hôpital : l'argent des joueurs revient aux PNJ", () => {
    found("SHOP", "store247");
    invoices.moveFunds(ids.store247, 500_000, "funding", "Test", "S");
    const before = world();
    trade.order({ actorId: "SHOP", companyId: ids.store247, supplierId: trade.WHOLESALER, lines: [{ itemId: "eau", quantity: 101 }] });
    assert.strictEqual(world(), before);
    found("DOC", "hospital");
    hospitalFunds.moveRaw(ids.hospital, 100_000, "fund", "Test", "S");
    const npc = fund.total();
    hospitalFunds.buy({ actorId: "DOC", companyId: ids.hospital, channel: "supplier", itemId: "menthe", quantity: 7 });
    assert.strictEqual(fund.total(), npc + 5_600);
    hospitalFunds.buy({ actorId: "DOC", companyId: ids.hospital, channel: "black", itemId: "pavot", quantity: 1, random: () => 0.9 });
    assert.strictEqual(fund.total(), npc + 5_600, "le marché noir n'est pas une entreprise de Leonida");
    delete ids.hospital;
});

test("un mois complet avec 150 habitants : pas un centime créé, aucun secteur ne s'enrichit trop", () => {
    for (const [b, s] of [["FARMER", "farm"], ["LIQ", "liquor"], ["GAR", "garage"]]) found(b, s);
    npcs.setTarget({ count: 150 });
    const rng = cast.seeded(42);
    const before = world();
    const start = Object.fromEntries(Object.entries(ids).map(([k, id]) => [k, invoices.balanceOf(id)]));
    for (const id of Object.values(ids)) db.prepare("UPDATE rp_companies SET is_open = 1 WHERE id = ?").run(id);
    let t = Date.parse("2027-02-01T05:00:00Z");
    for (let d = 0; d < 30; d++) {
        for (const boss of ["BURGER", "SHOP", "FARMER", "LIQ", "GAR"]) if (d % 2) presence.checkIn(boss); else presence.forget(boss);
        restock();
        for (let m = 0; m < 1440; m += 5) life.tick((t += 300_000), rng);
        assert.strictEqual(world(), before, `jour ${d + 1}`);
    }
    const gains = Object.fromEntries(Object.entries(ids).map(([k, id]) => [k, Math.round((invoices.balanceOf(id) - start[k]) / 100)]));
    console.log("Gains en 30 jours ($) :", JSON.stringify(gains), "· réserve :", Math.round(fund.reserve() / 100));
    for (const [k, v] of Object.entries(gains)) assert.ok(v >= 0 && v <= 1500 * 31, `${k} : ${v}`);
    assert.ok(gains.fastfood > 0 && gains.government > 0);
    assert.ok(fund.reserve() > fund.START / 4, "la réserve tient");
    // Un héritage ou un nouveau métier du dernier matin peut dépasser le plafond : il s'applique au matin suivant
    life.settleDay(t + 86_400_000, () => 0.5);
    assert.strictEqual(world(), before);
    const wallets = people().filter((p) => p.active).map((p) => p.wallet / p.salary);
    assert.ok(Math.max(...wallets) <= 21, "aucun PNJ n'accumule");
    // Employés chez les joueurs : leur paie reste une petite part des achats des PNJ
    const sum = (kind) => db.prepare("SELECT SUM(amount) AS n FROM npc_days WHERE kind = ?").get(kind).n;
    assert.ok(sum("shopwage") > 0 && sum("shopwage") <= sum("sale") * 0.15);
});

test("remplacer, supprimer, ajouter, fermer une entreprise : l'argent reste dans le circuit", () => {
    const before = world();
    const p = people().find((x) => x.active && !x.shop_id);
    const out = npcs.replace({ id: p.id });
    assert.ok(people().find((x) => x.id === out.id).active);
    npcs.remove({ id: out.id });
    assert.strictEqual(people().length, 249);
    npcs.add({ kind: "resident" });
    assert.throws(() => npcs.add({ kind: "resident" }), /maximum/);
    const firm = fund.companies()[0];
    npcs.removeFirm({ id: firm.id });
    assert.ok(!people().some((x) => x.company_id === firm.id));
    assert.strictEqual(world(), before);
    company.deleteCompany({ companyId: ids.garage, staffId: "S", reason: "Test" });
    transaction(() => npcs.reconcileRaw());
    assert.ok(!people().some((x) => x.shop_id === ids.garage), "l'entreprise a fermé : ses PNJ retrouvent un emploi");
});

test("onglet Staff : droits, et ce qui touche à la drogue caché aux modérateurs", async () => {
    const server = createApiServer(client).listen(0);
    await new Promise((r) => server.once("listening", r));
    const call = async (who, method, url, body) => {
        const token = crypto.randomBytes(8).toString("hex");
        db.prepare("INSERT INTO sessions (token_hash, discord_id, expires_at) VALUES (?, ?, ?)").run(crypto.createHash("sha256").update(token).digest("hex"), who, Date.now() + 600000);
        const res = await fetch(`http://127.0.0.1:${server.address().port}/api/panel/staff/npcs${url}`, { method, headers: { cookie: `ap_session=${token}`, "content-type": "application/json", origin: "http://localhost:5173" }, body: body ? JSON.stringify(body) : undefined });
        return { status: res.status, body: await res.json() };
    };
    try {
        assert.strictEqual((await call("BURGER", "GET", "")).status, 403);
        const mod = await call("MOD", "GET", "");
        assert.strictEqual(mod.status, 200);
        assert.ok(mod.body.people.every((p) => p.buysDrugs === undefined));
        const user = people().find((p) => p.habit);
        assert.strictEqual((await call("MOD", "GET", `/${user.id}`)).body.habit, null);
        assert.ok((await call("RESP", "GET", `/${user.id}`)).body.habit.item);
        assert.strictEqual((await call("MOD", "POST", "/target", { count: 5 })).status, 403);
        const set = await call("RESP", "POST", "/target", { count: 25 });
        assert.strictEqual(set.status, 200);
        assert.strictEqual(set.body.residents.active, 25);
        assert.strictEqual((await call("RESP", "POST", "/settings", { values: { open_hour: 3 } })).status, 400);
        assert.strictEqual(npcs.getSetting("open_hour"), 15, "réglage refusé : rien n'est gardé");
        assert.strictEqual((await call("RESP", "POST", "/toggle", { id: 1, on: true })).status, 404, "on ne choisit pas qui arrive");
    } finally {
        server.close();
    }
});
