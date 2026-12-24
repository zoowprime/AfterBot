// Tests du concessionnaire (catalogue, parc, commandes, vente, clés, coffre) : node --test tests/*.test.js
process.env.DATABASE_PATH = ":memory:";
const test = require("node:test");
const assert = require("node:assert");
const crypto = require("crypto");
const { db } = require("../src/database/db");
const bank = require("../src/economy/bank");
const inv = require("../src/inventory/inventory");
const company = require("../src/company/company");
const invoices = require("../src/farm/invoices");
const dealership = require("../src/dealership/dealership");
const vehicles = require("../src/dealership/vehicles");
const { MODELS, CATEGORIES, trunkOf } = require("../src/dealership/models");
const { renderRegistration } = require("../src/dealership/render");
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
const HOUR = 3_600_000;
const CAR = MODELS[0].id;
let server, base, id;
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
    const res = await fetch(base + url, { method, headers: { cookie: login(who), "content-type": "application/json", origin: "http://localhost:5173" }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, body: res.headers.get("content-type")?.includes("json") ? await res.json() : Buffer.from(await res.arrayBuffer()) };
}
const api = (who, method, url, body) => call(who, method, `/api/panel/dealership/${id}${url}`, body);
async function ok(promise) {
    const r = await promise;
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    return r.body;
}
async function refused(promise, pattern) {
    const r = await promise;
    assert.strictEqual(r.status, 400, JSON.stringify(r.body));
    if (pattern) assert.match(r.body.error, pattern);
}
const stock = () => dealership.stockOf(id).get(CAR) || 0;
const park = (n) => dealership.moveStock(id, CAR, n);
const priceOf = () => dealership.entryOf(id, CAR).price;
const cash = (who, n) => db.prepare("INSERT INTO inventory_items (discord_id, item_id, quantity, added_at, cell) VALUES (?, 'argent', ?, 0, 14)").run(who, n);
const sale = (more) => ({ modelId: CAR, buyerId: "OUT", plate: "vc 001", color: "Rouge", ...more });

// Vend et fait payer en liquide : renvoie le véhicule
async function buy(plate, buyerId = "OUT") {
    park(1);
    await ok(api("EMP", "POST", "/sales", sale({ plate, buyerId })));
    cash(buyerId, priceOf());
    const bill = (await ok(call(buyerId, "GET", "/api/panel/invoices"))).popup[0];
    await ok(call(buyerId, "POST", `/api/panel/invoices/${bill.id}/pay`, { method: "cash" }));
    return vehicles.mine(buyerId).find((v) => v.plate === plate);
}

test.before(async () => {
    server = createApiServer(client).listen(0);
    await new Promise((r) => server.once("listening", r));
    base = `http://127.0.0.1:${server.address().port}`;
    for (const [who, first] of [["BOSS", "Bob"], ["EMP", "Eve"], ["CHEF", "Carl"], ["OUT", "Oscar"], ["THIEF", "Tom"], ["RESP", "Rex"], ["MODO", "Max"]]) {
        bank.createPlayer({ discordId: who, firstName: first, lastName: "Test" });
        inv.createCharacter({ discordId: who, firstName: first, lastName: "Test", nationality: "Américaine", sex: "Homme", birthplace: "Vice City", age: 30, photo: null });
    }
    id = company.createCompany({ bossId: "BOSS", name: "Vice Motors", staffId: "RESP", sector: "dealership" }).id;
    for (const who of ["EMP", "CHEF"]) company.staffHire({ companyId: id, employeeId: who, staffId: "RESP" });
});
test.after(() => server.close());

test("données : modèles valides, coffres de Lenzo (camion 24, camionnette 12, voiture 8)", () => {
    const seen = new Set();
    const categories = new Set(CATEGORIES.map((c) => c.id));
    for (const m of MODELS) {
        assert.match(m.id, /^[a-z0-9_]+$/);
        assert.ok(!seen.has(m.id), `double : ${m.id}`);
        seen.add(m.id);
        assert.ok(m.name && categories.has(m.category), m.id);
        assert.ok(Number.isInteger(m.price) && m.price > 0 && m.price <= dealership.MAX_PRICE, `prix de ${m.id}`);
    }
    const slots = (category) => trunkOf({ category }).maxSlots;
    assert.deepStrictEqual([slots("camion"), slots("van"), slots("berline"), slots("supercar")], [24, 12, 8, 8]);
});

test("catalogue : ouvert aux clients, sans le parc ; fermé, l'équipe seulement", async () => {
    await refused(api("OUT", "GET", "/catalogue"), /fermé/);
    await ok(api("EMP", "GET", "/catalogue"));
    db.prepare("UPDATE rp_companies SET is_open = 1 WHERE id = ?").run(id);
    park(2);
    const seen = await ok(api("OUT", "GET", "/catalogue"));
    assert.strictEqual(seen.vehicles.length, MODELS.length);
    assert.doesNotMatch(JSON.stringify(seen), /"(stock|cost|advised|hidden|parked|ownPrice)"/);
    await refused(api("OUT", "GET", ""), /ne travailles pas/);
    await refused(api("OUT", "GET", "/registry"));
    park(-2);
});

test("direction : le patron choisit ses responsables, eux seuls modifient le catalogue", async () => {
    await refused(api("CHEF", "POST", `/catalogue/${CAR}`, { price: 10 }), /Réservé/);
    await refused(api("EMP", "POST", "/managers", { memberId: "EMP", on: true }), /patron/);
    await ok(api("BOSS", "POST", "/managers", { memberId: "CHEF", on: true }));
    await ok(api("CHEF", "POST", `/catalogue/${CAR}`, { price: 500, description: "Belle affaire" }));
    let car = (await ok(api("OUT", "GET", "/catalogue"))).vehicles.find((v) => v.id === CAR);
    assert.deepStrictEqual([car.price, car.description], [500, "Belle affaire"]);
    await ok(api("CHEF", "POST", `/catalogue/${CAR}`, { hidden: true }));
    assert.ok(!(await ok(api("OUT", "GET", "/catalogue"))).vehicles.some((v) => v.id === CAR));
    await ok(api("CHEF", "POST", `/catalogue/${CAR}`, { hidden: false }));
    car = (await ok(api("OUT", "GET", "/catalogue"))).vehicles.find((v) => v.id === CAR);
    assert.strictEqual(car.price, 500);
    for (const price of [0, -5, 1.5, "abc", 1e12]) await refused(api("BOSS", "POST", `/catalogue/${CAR}`, { price }));
});

test("commandes : payées par la caisse, 2 h d'attente, annulables avant l'arrivée", async () => {
    await refused(api("EMP", "POST", "/orders", { modelId: CAR, quantity: 1 }), /Réservé/);
    await refused(api("BOSS", "POST", "/orders", { modelId: CAR, quantity: 1 }), /caisse/);
    const cost = Math.round(MODELS[0].price * 0.7);
    cash("BOSS", cost * 3);
    await refused(api("CHEF", "POST", "/cash/in", { amount: 5, method: "cash" }), /patron/);
    await ok(api("BOSS", "POST", "/cash/in", { amount: cost * 3, method: "cash" }));
    assert.strictEqual(inv.countOf("BOSS", "argent"), 0);
    const { view } = await ok(api("CHEF", "POST", "/orders", { modelId: CAR, quantity: 2 }));
    assert.strictEqual(view.coming, 2);
    assert.ok(Math.abs(view.orders[0].eta - Date.now() - 2 * HOUR) < 5000);
    assert.strictEqual(invoices.balanceOf(id), cost * 100);
    const second = (await ok(api("CHEF", "POST", "/orders", { modelId: CAR, quantity: 1 }))).view.orders[0];
    await ok(api("CHEF", "POST", `/orders/${second.id}/cancel`));
    await refused(api("CHEF", "POST", `/orders/${second.id}/cancel`), /annulée/);
    assert.strictEqual(invoices.balanceOf(id), cost * 100);
    assert.strictEqual((await ok(api("EMP", "GET", ""))).parked, 0);
    db.prepare("UPDATE dealer_orders SET eta = eta - ?").run(2 * HOUR);
    assert.strictEqual((await ok(api("EMP", "GET", ""))).parked, 2);
    await ok(api("EMP", "GET", ""));
    assert.strictEqual(stock(), 2);
    await refused(api("CHEF", "POST", `/orders/${view.orders[0].id}/cancel`), /arrivée/);
    for (const quantity of [0, 6, 1.5]) await refused(api("BOSS", "POST", "/orders", { modelId: CAR, quantity }));
    db.prepare("INSERT INTO dealer_settings VALUES ('max_stock', 3)").run();
    await refused(api("BOSS", "POST", "/orders", { modelId: CAR, quantity: 2 }), /1 place/);
    db.prepare("DELETE FROM dealer_settings").run();
});

test("vente : plaque, facture, puis véhicule inscrit, deux clés et carte grise", async () => {
    await refused(api("OUT", "POST", "/sales", sale()), /ne travailles pas/);
    for (const plate of ["", "TROPLONGUE", "AB-12", "é12"]) await refused(api("EMP", "POST", "/sales", sale({ plate })), /Plaque/);
    await refused(api("EMP", "POST", "/sales", sale({ color: " " })), /couleur/);
    await refused(api("EMP", "POST", "/sales", sale({ price: 400 })), /direction/);
    await refused(api("EMP", "POST", "/sales", sale({ buyerId: "EMP" })), /acheteur/);
    await ok(api("CHEF", "POST", "/sales", sale({ price: 400 })));
    assert.strictEqual(stock(), 1);
    await refused(api("EMP", "POST", "/sales", sale({ plate: "VC001" })), /déjà prise/);
    // Annulée : retour sur le parc, plaque libre
    const pending = (await ok(api("CHEF", "GET", ""))).sales[0];
    assert.strictEqual((await ok(api("EMP", "GET", ""))).sales[0].canCancel, false);
    await refused(api("EMP", "POST", `/invoices/${pending.invoiceId}/cancel`));
    await ok(api("CHEF", "POST", `/invoices/${pending.invoiceId}/cancel`));
    assert.strictEqual(stock(), 2);

    await ok(api("EMP", "POST", "/sales", sale()));
    const bill = (await ok(call("OUT", "GET", "/api/panel/invoices"))).popup[0];
    assert.strictEqual(bill.trade, "Concessionnaire");
    await refused(call("OUT", "POST", `/api/panel/invoices/${bill.id}/pay`, { method: "cash" }), /liquide/);
    assert.strictEqual(vehicles.mine("OUT").length, 0);
    // Inventaire plein : clés et papiers sont remis quand même
    cash("OUT", 500);
    for (let i = inv.getSlots("OUT").length; i < 15; i++) db.prepare("INSERT INTO inventory_items (discord_id, item_id, quantity, added_at, cell) VALUES ('OUT', 'cuir', 1, 0, ?)").run(i + 20);
    // L'entreprise change de secteur avant le paiement : l'acheteur a quand même son véhicule
    db.prepare("UPDATE rp_companies SET sector = 'garage' WHERE id = ?").run(id);
    await ok(call("OUT", "POST", `/api/panel/invoices/${bill.id}/pay`, { method: "cash" }));
    db.prepare("UPDATE rp_companies SET sector = 'dealership' WHERE id = ?").run(id);
    const [v] = vehicles.mine("OUT");
    assert.deepStrictEqual([v.plate, v.own, v.keys, v.maxSlots], ["VC 001", true, 2, 8]);
    assert.strictEqual(inv.countOf("OUT", `carte_grise:${v.id}`), 1);
    assert.strictEqual(stock(), 1);
    const { vehicles: found } = await ok(api("EMP", "GET", "/registry?q=vc001"));
    assert.deepStrictEqual([found[0].owner, found[0].plate, found[0].price], ["Oscar Test", "VC 001", 500]);
    assert.strictEqual((await ok(api("EMP", "GET", "/registry?q=%25"))).vehicles.length, 0);
    await refused(api("EMP", "POST", "/sales", sale({ plate: "VC001" })), /déjà prise/);
    db.prepare("DELETE FROM inventory_items WHERE discord_id = 'OUT' AND item_id = 'cuir'").run();
});

test("carte grise : dessinée, montrable, réservée à son titulaire", async () => {
    const [v] = vehicles.mine("OUT");
    const items = (await ok(call("OUT", "GET", "/api/panel/inventory"))).items;
    const paper = items.find((i) => i.itemId === `carte_grise:${v.id}`);
    assert.strictEqual(paper.name, "Carte grise · VC 001");
    assert.strictEqual(items.find((i) => i.itemId === `cle_vehicule:${v.id}`).vehicle.id, v.id);
    const image = await ok(call("OUT", "GET", paper.image));
    assert.strictEqual(image.subarray(8, 12).toString(), "WEBP");
    assert.strictEqual((await call("EMP", "GET", paper.image)).status, 404);
    assert.throws(() => inv.drop({ discordId: "OUT", slotId: paper.id, quantity: 1 }), /papiers/);
    await ok(call("OUT", "POST", "/api/panel/inventory/show", { slotId: paper.id, toId: "EMP" }));
    const { shown } = await ok(call("EMP", "GET", "/api/panel/shown"));
    assert.strictEqual(shown[0].title, "Carte grise de Oscar Test");
    await ok(call("EMP", "GET", shown[0].image));
    assert.ok((await renderRegistration(vehicles.getVehicle(v.id), inv.getCharacter("OUT"))).length > 5000);
});

test("coffre : fermé on ne voit rien, clé donnée ou volée = accès, cases et poids", async () => {
    const [v] = vehicles.mine("OUT");
    const url = `/api/panel/vehicles/${v.id}`;
    const open = (who, on) => call(who, "POST", `${url}/open`, { open: on });
    const move = (who, body) => call(who, "POST", `${url}/move`, { quantity: 1, ...body });
    await refused(call("THIEF", "GET", url), /clé/);
    await refused(open("THIEF", true), /clé/);
    inv.staffAdd({ discordId: "OUT", itemId: "tomate", quantity: 5, staffId: "RESP" });
    const slot = () => inv.getSlots("OUT").find((s) => s.item_id === "tomate");
    assert.strictEqual((await ok(call("OUT", "GET", url))).trunk, null);
    await refused(move("OUT", { from: "me", to: "trunk", slotId: slot().id }), /fermé/);
    await ok(open("OUT", true));
    await ok(move("OUT", { from: "me", to: "trunk", slotId: slot().id, quantity: 3 }));
    const { trunk } = await ok(move("OUT", { from: "me", to: "trunk", slotId: slot().id, quantity: 2 }));
    assert.deepStrictEqual(trunk.slots.map((s) => [s.itemId, s.quantity]), [["tomate", 5]]);
    // Papiers refusés, déplacements impossibles
    await refused(move("OUT", { from: "me", to: "trunk", slotId: inv.getSlots("OUT").find((s) => s.item.document).id }), /papiers/);
    await refused(move("OUT", { from: "me", to: "company", slotId: 1 }));
    await refused(move("OUT", { from: "company", to: "trunk", slotId: 1 }), /entreprise/);
    for (const quantity of [0, -1, 99, 1.5]) await refused(move("OUT", { from: "trunk", to: "me", slotId: trunk.slots[0].id, quantity }));

    // Une clé change de main : le voleur ouvre et se sert
    const key = inv.getSlots("OUT").find((s) => s.item_id === `cle_vehicule:${v.id}`);
    inv.give({ fromId: "OUT", toId: "THIEF", slotId: key.id, quantity: 1 });
    const theirs = (await ok(call("THIEF", "GET", "/api/panel/vehicles"))).vehicles[0];
    assert.deepStrictEqual([theirs.own, theirs.owner], [false, "Oscar Test"]);
    await ok(move("THIEF", { from: "trunk", to: "me", slotId: trunk.slots[0].id, quantity: 5 }));
    assert.strictEqual(inv.countOf("THIEF", "tomate"), 5);
    await ok(open("THIEF", false));
    assert.strictEqual((await ok(call("OUT", "GET", url))).vehicle.open, false);

    // Limites
    await ok(open("OUT", true));
    const fill = db.prepare("INSERT INTO vehicle_trunk (vehicle_id, item_id, quantity) VALUES (?, 'cuir', 1)");
    for (let i = 0; i < v.maxSlots; i++) fill.run(v.id);
    inv.staffAdd({ discordId: "OUT", itemId: "tomate", quantity: 1, staffId: "RESP" });
    await refused(move("OUT", { from: "me", to: "trunk", slotId: slot().id }), /plein/);
    db.prepare("DELETE FROM vehicle_trunk").run();
});

test("coffre et stockage d'entreprise : on charge les caisses sans les porter", async () => {
    const v = await buy("BOX 1", "CHEF");
    const url = `/api/panel/vehicles/${v.id}`;
    company.addToStock(id, "cuir", 40);
    const row = company.getStock(id).find((s) => s.item_id === "cuir");
    await ok(call("CHEF", "POST", `${url}/open`, { open: true }));
    const load = (quantity) => call("CHEF", "POST", `${url}/move`, { from: "company", to: "trunk", slotId: row.id, quantity });
    await refused(load(40), /lourd/);
    db.prepare("UPDATE rp_companies SET withdraw_open = 0 WHERE id = ?").run(id);
    await refused(load(10), /bloqué/);
    db.prepare("UPDATE rp_companies SET withdraw_open = 1 WHERE id = ?").run(id);
    const { trunk } = await ok(load(10));
    assert.strictEqual(trunk.weight, 30000);
    await ok(call("CHEF", "POST", `${url}/move`, { from: "trunk", to: "company", slotId: trunk.slots[0].id, quantity: 4 }));
    assert.strictEqual(company.getStock(id).find((s) => s.item_id === "cuir").quantity, 34);
});

test("staff : réglages réservés, registre, clés impossibles à donner sans véhicule", async () => {
    assert.strictEqual((await call("MODO", "POST", "/api/panel/staff/dealership/settings", { values: { delivery_minutes: 1 } })).status, 403);
    assert.strictEqual((await call("OUT", "GET", "/api/panel/staff/dealership/registry")).status, 403);
    await refused(call("RESP", "POST", "/api/panel/staff/dealership/settings", { values: { delivery_minutes: -1 } }));
    await ok(call("RESP", "POST", "/api/panel/staff/dealership/settings", { values: { delivery_minutes: 60 } }));
    assert.strictEqual(dealership.getSetting("delivery_minutes"), 60);
    await ok(call("RESP", "POST", "/api/panel/staff/dealership/prices", { values: { [MODELS[1].id]: 1234 } }));
    assert.strictEqual(dealership.entryOf(id, MODELS[1].id).price, 1234);
    assert.strictEqual((await ok(call("MODO", "GET", "/api/panel/staff/dealership/registry?q=oscar"))).vehicles.length, 1);
    assert.throws(() => inv.staffAdd({ discordId: "OUT", itemId: "cle_vehicule", quantity: 1, staffId: "RESP" }));
});
