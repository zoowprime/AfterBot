// Tests de l'app Vitrine (catalogues, commandes des joueurs, achats pour son entreprise) : node --test tests/*.test.js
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
const { SECTORS } = require("../src/company/sectors");
const market = require("../src/trade/market");
const trade = require("../src/trade/trade");
const { createApiServer } = require("../src/api/server");

const client = {
    config: { discord: { clientId: "1" }, api: { port: 0, phoneUrl: "http://localhost:5173", clientSecret: "x" }, channels: {} },
    panelDirectory: { isWhitelisted: async () => true, staffGrade: async () => null, member: async (id) => ({ id, username: id, displayName: id, avatar: null, roles: new Set() }), search: async () => [] }
};
let server, base;
const ids = {};
const cookies = {};
function login(who) {
    if (cookies[who]) return cookies[who];
    const token = crypto.randomBytes(8).toString("hex");
    db.prepare("INSERT INTO sessions (token_hash, discord_id, expires_at) VALUES (?, ?, ?)").run(crypto.createHash("sha256").update(token).digest("hex"), who, Date.now() + 600000);
    require("../src/session/presence").checkIn(who);
    return (cookies[who] = `ap_session=${token}`);
}
async function call(who, method, url, body) {
    const res = await fetch(base + url, { method, headers: { cookie: login(who), "content-type": "application/json", origin: "http://localhost:5173" }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, body: await res.json() };
}
const phone = (who, method, url = "", body = undefined) => call(who, method, `/api/vitrine${url}`, body);
const answer = (who, sector, id, op, body = {}) => call(who, "POST", `/api/panel/vitrine/${ids[sector]}/orders/${id}/${op}`, body);
async function ok(promise) {
    const r = await promise;
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    return r.body;
}
async function refused(promise, pattern, status = 400) {
    const r = await promise;
    assert.strictEqual(r.status, status, JSON.stringify(r.body));
    if (pattern) assert.match(r.body.error, pattern);
}
const stock = (sector, item) => company.getStock(ids[sector]).find((s) => s.item_id === item)?.quantity || 0;
const buy = (who, sector, itemId, quantity, price, more = {}) => phone(who, "POST", `/companies/${ids[sector]}/order`, { lines: [{ itemId, quantity }], total: quantity * price, ...more });
const newest = () => db.prepare("SELECT * FROM vitrine_orders ORDER BY id DESC").get();
const statusOf = (id) => db.prepare("SELECT status FROM vitrine_orders WHERE id = ?").get(id).status;

test.before(async () => {
    server = createApiServer(client).listen(0);
    await new Promise((r) => server.once("listening", r));
    base = `http://127.0.0.1:${server.address().port}`;
    for (const p of ["GUN", "GUN_EMP", "METAL", "COP", "CAR", "CAR_EMP", "GOV", "CIV", "CIV2"]) {
        inv.createCharacter({ discordId: p, firstName: p.replace(/\d|_/g, ""), lastName: "Test", nationality: "Américaine", sex: "Homme", birthplace: "Vice City", age: 30, photo: null });
        await ok(call(p, "GET", "/api/panel/me")); // téléphone attribué
    }
    for (const [boss, sector] of [["GUN", "gunshop"], ["METAL", "metallurgy"], ["COP", "police"], ["CAR", "dealership"], ["GOV", "government"]]) {
        ids[sector] = company.createCompany({ bossId: boss, name: `Maison ${sector}`, staffId: "S", sector }).id;
        invoices.moveFunds(ids[sector], 5_000_000, "funding", "Test", "S");
    }
    company.hire({ bossId: "GUN", employeeId: "GUN_EMP" });
    company.hire({ bossId: "CAR", employeeId: "CAR_EMP" });
    db.prepare("UPDATE rp_companies SET is_open = 1 WHERE id IN (?, ?)").run(ids.gunshop, ids.dealership);
    db.prepare("UPDATE players SET buckme_unlocked = 1, current_balance = 50000000 WHERE discord_id = 'CIV'").run();
});
test.after(() => server.close());

test("la liste suit les secteurs : ceux qui vendent aux joueurs, ouverts ou fermés", async () => {
    const { companies, works, wallet } = await ok(phone("CIV", "GET"));
    assert.strictEqual(works, false);
    assert.strictEqual(wallet.balance, 50000000);
    assert.deepStrictEqual(companies.map((c) => c.sector).sort(), ["dealership", "gunshop", "metallurgy"], "ni police ni gouvernement");
    const metal = companies.find((c) => c.sector === "metallurgy");
    assert.strictEqual(metal.open, false);
    assert.strictEqual(metal.count, null);
    await refused(phone("CIV", "GET", `/companies/${ids.metallurgy}`), /fermé/);
    await refused(phone("CIV", "GET", `/companies/${ids.police}`), /fermé|catalogue/);
    assert.ok((await ok(phone("METAL", "GET", `/companies/${ids.metallurgy}`))).company.mine, "l'équipe voit le sien même fermé");
    // Un secteur qui vend aux joueurs n'a rien à faire pour apparaître
    const selling = SECTORS.filter((s) => s.id === "dealership" || market.offersOf(s.id).some((o) => o.clients)).map((s) => s.id);
    assert.ok(["farm", "store247", "fastfood", "garage", "liquor"].every((s) => selling.includes(s)));
});

test("catalogue : ce que la direction propose, sans quantité ; armes de la police pour la police", async () => {
    company.addToStock(ids.gunshop, "batte", 2);
    trade.editEntry({ actorId: "GUN", companyId: ids.gunshop, itemId: "marteau", hidden: true });
    const guns = await ok(phone("CIV", "GET", `/companies/${ids.gunshop}`));
    assert.ok(guns.items.some((i) => i.id === "batte"));
    assert.ok(!guns.items.some((i) => i.id === "marteau" || i.id === "duke_556"));
    assert.ok((await ok(phone("COP", "GET", `/companies/${ids.gunshop}`))).items.some((i) => i.id === "duke_556"));
    const cars = await ok(phone("CIV", "GET", `/companies/${ids.dealership}`));
    assert.strictEqual(cars.kind, "vehicle");
    for (const i of [...guns.items, ...cars.items]) for (const secret of ["stock", "hidden", "advised", "ownPrice", "cost"]) assert.ok(!(secret in i), secret);
});

test("commande : refusée si elle est fausse, sans argent ni stock touchés si elle est bonne", async () => {
    const price = trade.entries(company.getCompany(ids.gunshop)).find((e) => e.id === "batte").price;
    await refused(buy("CIV", "gunshop", "batte", 1, 1), /prix viennent de changer/);
    await refused(buy("CIV", "gunshop", "marteau", 1, 1), /plus dans le catalogue/);
    await refused(buy("CIV", "gunshop", "duke_556", 1, 1), /plus dans le catalogue/);
    await refused(buy("CIV", "gunshop", "batte", -1, price), /quantité/);
    await refused(buy("CIV", "metallurgy", "cric", 1, 1), /fermé/);
    await refused(buy("GUN_EMP", "gunshop", "batte", 1, price), /Tu travailles ici/);
    await ok(buy("CIV", "gunshop", "batte", 2, price, { note: "Pour ce soir" }));
    assert.strictEqual(stock("gunshop", "batte"), 2);
    assert.strictEqual(bank.getPlayer("CIV").current_balance, 50000000);
    await refused(phone("CIV2", "POST", `/orders/${newest().id}/cancel`), /introuvable/);
    await refused(phone("CIV", "POST", `/orders/${newest().id}/pay`), /pas à payer/);
    await ok(phone("CIV", "POST", `/orders/${newest().id}/cancel`));
    await refused(answer("GUN", "gunshop", newest().id, "prepare"), /annulé/);
});

test("préparée puis payée : prix promis, stock réservé, produits livrés, caisse remplie", async () => {
    const price = trade.entries(company.getCompany(ids.gunshop)).find((e) => e.id === "batte").price;
    await ok(buy("CIV", "gunshop", "batte", 1, price));
    const { id } = newest();
    trade.editEntry({ actorId: "GUN", companyId: ids.gunshop, itemId: "batte", price: price + 50 });
    const tablet = await ok(call("GUN_EMP", "GET", `/api/panel/trade/${ids.gunshop}`));
    assert.strictEqual(tablet.clientOrders[0].id, id);
    await refused(answer("CIV2", "gunshop", id, "prepare"), /ne travailles pas/);
    await refused(answer("METAL", "metallurgy", id, "prepare"), /introuvable/);
    await ok(answer("GUN_EMP", "gunshop", id, "prepare"));
    await refused(answer("GUN_EMP", "gunshop", id, "prepare"), /déjà traitée/);
    assert.strictEqual(stock("gunshop", "batte"), 1);
    await refused(phone("CIV", "POST", `/orders/${id}/cancel`), /vendeur/);
    const till = invoices.balanceOf(ids.gunshop);
    const paid = await ok(phone("CIV", "POST", `/orders/${id}/pay`));
    assert.strictEqual(paid.home.orders.find((o) => o.id === id).status, "paid");
    assert.strictEqual(inv.countOf("CIV", "batte"), 1);
    assert.strictEqual(invoices.balanceOf(ids.gunshop), till + price * 95); // 5 % de taxe au gouvernement
    assert.strictEqual(bank.getPlayer("CIV").current_balance, 50000000 - price * 100);
    await refused(phone("CIV", "POST", `/orders/${id}/pay`), /déjà payée/);
    // Un employé ne peut toujours pas choisir son prix dans une vente ordinaire
    await refused(call("GUN_EMP", "POST", `/api/panel/trade/${ids.gunshop}/sales`, { buyerId: "CIV", lines: [{ itemId: "batte", quantity: 1, price: 1 }], onSold: true }), /direction/);
});

test("stock vide : la commande attend ; facture annulée ou refus : le client est fixé", async () => {
    const price = trade.entries(company.getCompany(ids.gunshop)).find((e) => e.id === "batte").price;
    await ok(buy("CIV", "gunshop", "batte", 2, price));
    const { id } = newest();
    await refused(answer("GUN", "gunshop", id, "prepare"), /reste 1/);
    assert.strictEqual(statusOf(id), "pending");
    company.addToStock(ids.gunshop, "batte", 1);
    await ok(answer("GUN", "gunshop", id, "prepare"));
    await ok(call("GUN", "POST", `/api/panel/trade/${ids.gunshop}/sales/${newest().invoice_id}/cancel`));
    assert.strictEqual(statusOf(id), "cancelled");
    assert.strictEqual(stock("gunshop", "batte"), 2);
    await ok(buy("CIV", "gunshop", "batte", 1, price));
    await ok(answer("GUN_EMP", "gunshop", newest().id, "refuse", { answer: "Reviens demain" }));
    const seen = (await ok(phone("CIV", "GET"))).orders.find((o) => o.id === newest().id);
    assert.deepStrictEqual([seen.status, seen.answer], ["refused", "Reviens demain"]);
});

test("véhicule : commandé même sans parc, vendu avec sa plaque et la couleur du client", async () => {
    const car = dealership.entries(ids.dealership).find((v) => v.price < 400_000);
    await refused(buy("CIV", "dealership", car.id, 1, car.price), /couleur/);
    await refused(buy("CIV", "dealership", car.id, 2, car.price, { color: "Noir" }), /Un véhicule/);
    await ok(buy("CIV", "dealership", car.id, 1, car.price, { color: "Noir mat" }));
    const { id } = newest();
    await refused(answer("CAR_EMP", "dealership", id, "prepare", { plate: "VIT 001" }), /plus sur le parc/);
    dealership.moveStock(ids.dealership, car.id, 1);
    await refused(answer("CAR_EMP", "dealership", id, "prepare", {}), /Plaque/);
    assert.strictEqual((await ok(call("CAR_EMP", "GET", `/api/panel/dealership/${ids.dealership}`))).clientOrders[0].color, "Noir mat");
    await ok(answer("CAR_EMP", "dealership", id, "prepare", { plate: "VIT 001" }));
    await ok(phone("CIV", "POST", `/orders/${id}/pay`));
    const v = db.prepare("SELECT * FROM rp_vehicles WHERE plate = 'VIT 001'").get();
    assert.deepStrictEqual([v.owner_id, v.color, v.price], ["CIV", "Noir mat", car.price]);
    assert.strictEqual(statusOf(id), "paid");
});

test("limite de commandes, entreprise fermée pour de bon, personnage réinitialisé", async () => {
    const price = trade.entries(company.getCompany(ids.gunshop)).find((e) => e.id === "batte").price;
    for (let i = 0; i < 5; i++) await ok(buy("CIV2", "gunshop", "batte", 1, price));
    await refused(buy("CIV2", "gunshop", "batte", 1, price), /déjà 5/);
    company.resetCharacter({ discordId: "CIV2", staffId: "S" });
    await new Promise((r) => setTimeout(r, 5));
    inv.createCharacter({ discordId: "CIV2", firstName: "Autre", lastName: "Vie", nationality: "Américaine", sex: "Homme", birthplace: "Vice City", age: 30, photo: null });
    assert.deepStrictEqual((await ok(phone("CIV2", "GET"))).orders, []);
    assert.strictEqual(statusOf(newest().id), "cancelled");
    await ok(buy("CIV2", "gunshop", "batte", 1, price));
    company.deleteCompany({ companyId: ids.gunshop, staffId: "S" });
    assert.strictEqual((await ok(phone("CIV2", "GET"))).orders[0].status, "cancelled");
});

test("pour mon entreprise : mêmes fournisseurs, mêmes droits et même caisse que la tablette", async () => {
    assert.strictEqual((await ok(phone("CIV", "GET", "/work"))).work, null);
    ids.gunshop = company.createCompany({ bossId: "GUN", name: "Armes II", staffId: "S", sector: "gunshop" }).id;
    invoices.moveFunds(ids.gunshop, 1_000_000, "funding", "Test", "S");
    company.hire({ bossId: "GUN", employeeId: "GUN_EMP" });
    const { work } = await ok(phone("GUN_EMP", "GET", "/work"));
    assert.strictEqual(work.isLead, false);
    assert.strictEqual(work.balance, null, "la caisse reste cachée aux employés");
    const part = work.suppliers.find((s) => s.id === ids.metallurgy).items.find((i) => i.id === "canon_court");
    const body = { supplierId: ids.metallurgy, lines: [{ itemId: part.id, quantity: 2 }], total: part.price * 2 };
    await refused(phone("GUN_EMP", "POST", "/work/order", body), /Réservé/);
    await refused(phone("CIV", "POST", "/work/order", body), /pas d'entreprise/);
    const sent = await ok(phone("GUN", "POST", "/work/order", body));
    assert.strictEqual(sent.work.balance, 1_000_000 - part.price * 200);
    const tablet = await ok(call("METAL", "GET", `/api/panel/trade/${ids.metallurgy}`));
    assert.strictEqual(tablet.requests[0].id, sent.work.orders[0].id, "la même commande sur la tablette du fournisseur");
    await ok(phone("GUN", "POST", `/work/orders/${sent.work.orders[0].id}/cancel`));
    assert.strictEqual(invoices.balanceOf(ids.gunshop), 1_000_000);
});
