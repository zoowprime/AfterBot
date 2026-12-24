// Tests du garage (customs GTA 6, usure des outils, prix, kits de réparation) : node --test tests/garage.test.js
process.env.DATABASE_PATH = ":memory:";
const test = require("node:test");
const assert = require("node:assert");
const crypto = require("crypto");
const { db, transaction } = require("../src/database/db");
const inv = require("../src/inventory/inventory");
const { getItem } = require("../src/inventory/catalogue");
const company = require("../src/company/company");
const invoices = require("../src/farm/invoices");
const market = require("../src/trade/market");
const vehicles = require("../src/dealership/vehicles");
const models = require("../src/dealership/models");
const vitrine = require("../src/vitrine/vitrine");
const customs = require("../src/garage/customs");
const tools = require("../src/garage/tools");
const { createApiServer } = require("../src/api/server");

const client = {
    config: { discord: { clientId: "1" }, api: { port: 0, phoneUrl: "http://localhost:5173", clientSecret: "x" }, channels: {} },
    panelDirectory: {
        isWhitelisted: async () => true,
        staffGrade: async () => null,
        member: async (id) => ({ id, username: id, displayName: id, avatar: null, roles: new Set() }),
        search: async () => []
    }
};
const DRAFTER = "obey_8f_drafter";
let server, base, garageId, car;
const cookies = {};
function login(who) {
    if (cookies[who]) return cookies[who];
    const token = crypto.randomBytes(8).toString("hex");
    db.prepare("INSERT INTO sessions (token_hash, discord_id, expires_at) VALUES (?, ?, ?)")
        .run(crypto.createHash("sha256").update(token).digest("hex"), who, Date.now() + 600000);
    require("../src/session/presence").checkIn(who);
    return (cookies[who] = `ap_session=${token}`);
}
async function call(who, method, url, body) {
    const res = await fetch(`${base}/api/panel${url}`, { method, headers: { cookie: login(who), "content-type": "application/json", origin: "http://localhost:5173" }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, body: await res.json() };
}
const api = (who, method, url = "", body = undefined) => call(who, method, `/garage/${garageId}${url}`, body);
async function ok(promise) {
    const r = await promise;
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    return r.body;
}
async function refused(promise, pattern) {
    const r = await promise;
    assert.strictEqual(r.status, 400, JSON.stringify(r.body));
    assert.match(r.body.error, pattern);
}
const stock = (item) => company.getStock(garageId).find((s) => s.item_id === item)?.quantity || 0;
const tool = (view, id) => view.tools.find((t) => t.id === id);
const job = (lines, more = {}) => ({ modelId: DRAFTER, plate: "abc 123", lines, ...more });
const cash = (who, dollars) => inv.addRaw(who, "argent", dollars);

test.before(async () => {
    for (const p of ["BOSS", "MECA", "MECA2", "CLIENT", "DEALER"]) inv.createCharacter({ discordId: p, firstName: p, lastName: "Test", nationality: "Américaine", sex: "Homme", birthplace: "Vice City", age: 30, photo: null });
    garageId = company.createCompany({ bossId: "BOSS", name: "Garage Test", staffId: "S", sector: "garage" }).id;
    const dealer = company.createCompany({ bossId: "DEALER", name: "Concession", staffId: "S", sector: "dealership" });
    company.hire({ bossId: "BOSS", employeeId: "MECA" });
    company.hire({ bossId: "BOSS", employeeId: "MECA2" });
    const m = models.getModel(DRAFTER);
    transaction(() => vehicles.register({ plate: "ABC 123", model: { ...m, label: models.labelOf(m) }, color: "Noir", ownerId: "CLIENT", company: dealer, sellerId: "DEALER", price: 1 }));
    car = db.prepare("SELECT * FROM rp_vehicles").get();
    server = createApiServer(client).listen(0);
    await new Promise((r) => server.once("listening", r));
    base = `http://127.0.0.1:${server.address().port}`;
});
test.after(() => server.close());

test("données : chaque véhicule relevé existe, chaque pièce a sa catégorie, son outil et son prix", () => {
    for (const [id, d] of Object.entries(customs.DATA)) {
        assert.ok(models.getModel(id), id);
        for (const [part, n] of Object.entries(d.parts || {})) {
            assert.ok(customs.getCategory(part)?.part, `${id} : ${part}`);
            assert.ok(Number.isInteger(n) && n > 0, `${id} : ${part}`);
        }
    }
    const keys = new Map(customs.PRICES.map((p) => [p.key, p.advised]));
    assert.strictEqual(keys.size, customs.PRICES.length);
    const metalSells = market.offersFor("metallurgy", "garage").map((o) => o.itemId);
    for (const id of [...Object.keys(tools.TOOLS), ...tools.SUPPLIES]) assert.ok(getItem(id) && metalSells.includes(id), `la métallurgie ne vend pas ${id} au garage`);
    for (const m of models.MODELS) {
        for (const c of customs.customsOf(m.id)) {
            assert.ok(tools.TOOLS[c.tool], c.id);
            for (const o of c.options) assert.ok(keys.get(o.priceKey) > 0 && o.name, `${m.id} : ${c.id} ${o.id}`);
        }
    }
});

test("customs selon le véhicule", () => {
    const of = (id) => customs.customsOf(id).map((c) => c.id);
    assert.ok(of(DRAFTER).includes("kit") && of(DRAFTER).includes("volant"));
    const boat = models.MODELS.find((m) => m.category === "bateau");
    for (const c of ["pneus", "jantes", "chassis", "volant", "nitro", "kit"]) assert.ok(!of(boat.id).includes(c), c);
    const bike = models.MODELS.find((m) => m.category === "moto" && customs.DATA[m.id]?.specialist === "moto_sport");
    assert.ok(of(bike.id).includes("kit_moto") && !of(bike.id).includes("kit") && !of(bike.id).includes("volant"));
});

test("accès : équipe du garage seulement, prix pour la direction seulement", async () => {
    await refused(api("CLIENT", "GET"), /./);
    assert.strictEqual((await ok(api("MECA", "GET"))).prices, null);
    await refused(api("MECA", "POST", "/prices", { values: { livree: 10 } }), /./);
    await refused(api("BOSS", "POST", "/prices", { values: { livree: -5 } }), /prix entre/);
    await refused(api("BOSS", "POST", "/prices", { values: { livree: 1.5 } }), /prix entre/);
    const v = await ok(api("BOSS", "POST", "/prices", { values: { livree: 5000, "peinture:brillante": 450, inconnu: 3 } }));
    assert.strictEqual(v.garage.prices.find((p) => p.key === "livree").price, 5000);
    const m = await ok(api("MECA", "GET", `/models/${DRAFTER}`));
    assert.strictEqual(m.categories.find((c) => c.id === "livree").options[0].price, 5000);
    await ok(call("BOSS", "POST", `/trade/${garageId}/managers`, { memberId: "MECA2", on: true }));
    await ok(api("MECA2", "POST", "/prices", { values: { livree: null } }));
    assert.ok(!(await ok(api("BOSS", "GET"))).prices.find((p) => p.key === "livree").own);
});

test("poser : plaque et modèle vérifiés, outils exigés, facture, puis customs sur le véhicule", async () => {
    const paint = { category: "peinture", option: "brillante", color: "Rouge" };
    await refused(api("MECA", "POST", "/jobs", job([paint], { plate: "ZZZ 999" })), /Aucun véhicule/);
    await refused(api("MECA", "POST", "/jobs", job([{ category: "pneus", option: "sport" }], { modelId: models.MODELS.find((m) => m.category === "suv")?.id || models.MODELS.find((m) => m.id !== DRAFTER).id })), /autre modèle/);
    await refused(api("MECA", "POST", "/jobs", job([])), /au moins une/);
    await refused(api("MECA", "POST", "/jobs", job([{ ...paint, color: " " }])), /couleur/);
    await refused(api("MECA", "POST", "/jobs", job([paint, paint])), /par catégorie/);
    await refused(api("MECA", "POST", "/jobs", job([{ category: "benne", option: "1" }])), /n'existe pas/);
    await refused(api("MECA", "POST", "/jobs", job([{ category: "peinture", option: "origine" }])), /déjà d'origine/);
    await refused(api("MECA", "POST", "/jobs", job([paint])), /Il manque à l'atelier : Pistolet/);
    company.addToStock(garageId, "pistolet_peinture", 1);
    company.addToStock(garageId, "jeu_cles", 1);
    company.addToStock(garageId, "boulonnerie", 2);
    const lines = [paint, { category: "capot", option: "1" }, { category: "moteur", option: "2" }];
    await refused(api("MECA", "POST", "/jobs", job(lines, { total: 1 })), /prix viennent de changer/);
    const { garage } = await ok(api("MECA", "POST", "/jobs", job(lines, { total: 450 + 900 + 1800 })));
    assert.deepStrictEqual([tool(garage, "pistolet_peinture").left, tool(garage, "jeu_cles").left], [14, 38]);
    assert.deepStrictEqual([stock("pistolet_peinture"), stock("jeu_cles"), stock("boulonnerie")], [0, 0, 1]);
    await refused(api("MECA", "POST", "/jobs", job([paint])), /déjà une facture/);
    assert.strictEqual((await ok(api("MECA", "GET", "/plates/ABC123"))).mounted.length, 0, "rien avant le paiement");
    cash("CLIENT", 5000);
    const before = invoices.balanceOf(garageId);
    await ok(call("CLIENT", "POST", `/invoices/${garage.jobs[0].id}/pay`, { method: "cash" }));
    assert.ok(invoices.balanceOf(garageId) > before);
    const v = await ok(api("MECA", "GET", "/plates/abc%20123"));
    assert.deepStrictEqual([v.color, v.mounted.length], ["Rouge", 3]);
    const mine = await ok(call("CLIENT", "GET", `/vehicles/${car.id}`));
    assert.strictEqual(mine.customs.find((c) => c.category === "moteur").optionName, "Niveau 2");
});

test("annuler rend l'usure et les fournitures ; remettre d'origine retire la custom", async () => {
    company.addToStock(garageId, "cle_choc", 1);
    company.addToStock(garageId, "kit_custom", 1);
    const { garage } = await ok(api("MECA", "POST", "/jobs", job([{ category: "kit", option: "elite" }])));
    assert.strictEqual(stock("kit_custom"), 0);
    const id = garage.jobs[0].id;
    const after = await ok(api("BOSS", "POST", `/jobs/${id}/cancel`));
    assert.strictEqual(tool(after.garage, "cle_choc").left, 30);
    assert.strictEqual(stock("kit_custom"), 1);
    const back = await ok(api("MECA", "POST", "/jobs", job([{ category: "moteur", option: "origine" }])));
    cash("CLIENT", 1000);
    await ok(call("CLIENT", "POST", `/invoices/${back.garage.jobs[0].id}/pay`, { method: "cash" }));
    assert.ok(!(await ok(api("MECA", "GET", "/plates/ABC123"))).mounted.some((m) => m.category === "moteur"));
});

test("un outil usé casse, le suivant du stock prend le relais", () => {
    db.prepare("UPDATE garage_tools SET uses_left = 1 WHERE item_id = 'pistolet_peinture'").run();
    assert.throws(() => tools.spend(garageId, { pistolet_peinture: 2 }, {}), /Il manque/);
    company.addToStock(garageId, "pistolet_peinture", 1);
    assert.deepStrictEqual(tools.spend(garageId, { pistolet_peinture: 2 }, {}), ["Pistolet à peinture"]);
    assert.strictEqual(tools.view(garageId).tools.find((t) => t.id === "pistolet_peinture").left, 14);
    assert.strictEqual(stock("pistolet_peinture"), 0);
});

test("kit de réparation : dans la Vitrine du garage, puis utilisable par le joueur", async () => {
    company.addToStock(garageId, "kit_reparation", 2);
    db.prepare("UPDATE rp_companies SET is_open = 1 WHERE id = ?").run(garageId);
    const kit = market.offersOf("garage").find((o) => o.itemId === "kit_reparation");
    assert.ok(kit.clients);
    assert.ok(vitrine.catalogue("CLIENT", garageId).items.some((i) => i.id === "kit_reparation"), "commandable en ligne");
    inv.addRaw("CLIENT", "kit_reparation", 1);
    const slot = inv.getSlots("CLIENT").find((s) => s.item_id === "kit_reparation");
    const r = await ok(call("CLIENT", "POST", "/inventory/use", { slotId: slot.id }));
    assert.match(r.message, /répares ton véhicule/);
});
