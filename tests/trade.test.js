// Tests du commerce entre entreprises (circuit, commandes, stock, ventes, armurerie, atelier) : node --test tests/*.test.js
process.env.DATABASE_PATH = ":memory:";
const test = require("node:test");
const assert = require("node:assert");
const crypto = require("crypto");
const { db } = require("../src/database/db");
const inv = require("../src/inventory/inventory");
const { ITEMS, getItem } = require("../src/inventory/catalogue");
const { SECTORS } = require("../src/company/sectors");
const company = require("../src/company/company");
const invoices = require("../src/farm/invoices");
const hospitalFunds = require("../src/hospital/finance");
const market = require("../src/trade/market");
const range = require("../src/gunshop/range");
const trade = require("../src/trade/trade");
const { createApiServer } = require("../src/api/server");

const client = {
    config: { discord: { clientId: "1" }, api: { port: 0, phoneUrl: "http://localhost:5173", clientSecret: "x" }, channels: {} },
    panelDirectory: {
        isWhitelisted: async () => true,
        staffGrade: async (id) => (id === "RESP" ? "respStaff" : null),
        member: async (id) => ({ id, username: id, displayName: id, avatar: null, roles: new Set() }),
        search: async () => []
    }
};
let server, base;
const ids = {};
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
    return { status: res.status, body: await res.json() };
}
const api = (who, sector, method, url = "", body = undefined) => call(who, method, `/api/panel/trade/${ids[sector]}${url}`, body);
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
const stock = (sector, item) => company.getStock(ids[sector]).find((s) => s.item_id === item)?.quantity || 0;
const fill = (sector, item, n) => company.addToStock(ids[sector], item, n);
const money = (sector) => trade.balanceOf(company.getCompany(ids[sector])) / 100;
const arrive = () => { db.prepare("UPDATE trade_orders SET eta = 1 WHERE status = 'shipped'").run(); trade.receive(); };
const lastOrder = () => db.prepare("SELECT * FROM trade_orders ORDER BY id DESC").get();

test.before(async () => {
    const people = ["GUN", "GUN_EMP", "GUN_EMP2", "METAL", "FARM", "COP", "COP2", "HOSP", "CAR", "LIQ", "CLASSIC", "CIV"];
    for (const p of people) inv.createCharacter({ discordId: p, firstName: p.replace(/\d|_/g, ""), lastName: "Test", nationality: "Américaine", sex: "Homme", birthplace: "Vice City", age: 30, photo: null });
    for (const [boss, sector] of [["GUN", "gunshop"], ["METAL", "metallurgy"], ["FARM", "farm"], ["COP", "police"], ["HOSP", "hospital"], ["CAR", "dealership"], ["LIQ", "liquor"], ["CLASSIC", ""]]) {
        ids[sector] = company.createCompany({ bossId: boss, name: `Entreprise ${sector || "classique"}`, staffId: "S", sector }).id;
    }
    company.hire({ bossId: "GUN", employeeId: "GUN_EMP" });
    company.hire({ bossId: "GUN", employeeId: "GUN_EMP2" });
    company.hire({ bossId: "COP", employeeId: "COP2" });
    for (const s of ["gunshop", "metallurgy", "farm", "police", "dealership", "liquor", ""]) invoices.moveFunds(ids[s], 5_000_000, "funding", "Test", "S");
    server = createApiServer(client).listen(0);
    await new Promise((r) => server.once("listening", r));
    base = `http://127.0.0.1:${server.address().port}`;
});
test.after(() => server.close());

test("registre : chaque secteur a son entrée, chaque objet existe, a un prix et une provenance", () => {
    for (const s of SECTORS) assert.ok(Object.hasOwn(market.MARKET, s.id), `secteur sans entrée : ${s.id}`);
    const sold = new Set();
    for (const sector of Object.keys(market.MARKET)) {
        const prices = new Map((market.offersOf(sector).length ? invoices.prices(sector) : []).map((p) => [p.itemId, p.price]));
        for (const o of market.offersOf(sector)) {
            assert.ok(getItem(o.itemId), `${sector} : ${o.itemId}`);
            assert.ok(prices.get(o.itemId) >= 1, `${sector} : ${o.itemId} sans prix`);
            for (const to of o.to === "*" ? [] : o.to) {
                assert.ok(Object.hasOwn(market.MARKET, to), `${sector} vend à ${to}`);
                sold.add(`${to}:${o.itemId}`);
            }
        }
        for (const id of Object.keys(market.importsOf(sector))) assert.ok(getItem(id), id);
    }
    // Rien ne sort de nulle part : ce qu'un commerce vend est produit par lui, acheté à un autre ou importé.
    // (Ferme, métallurgie, hôpital et fast-food ont leur propre production, dans leur module.)
    for (const sector of ["gunshop", "garage", "store247", "liquor"]) {
        const makes = market.recipesOf(sector);
        const source = (id) => Object.hasOwn(makes, id) || Object.hasOwn(market.importsOf(sector), id) || market.suppliersOf(sector).some((s) => s !== sector && market.offersFor(s, sector).some((o) => o.itemId === id));
        for (const o of market.offersOf(sector)) assert.ok(source(o.itemId), `${sector} vend ${o.itemId} sans pouvoir s'en procurer`);
        for (const [id, r] of Object.entries(makes)) for (const [part] of r.cost) assert.ok(source(part), `${sector} : ${id} demande ${part}`);
    }
});

test("armurerie : les limites de Lenzo, et tout le reste en illégal", () => {
    const all = { ...range.PUBLIC, ...range.POLICE };
    const inCategory = (c) => ITEMS.filter((i) => i.category === c).map((i) => i.id);
    const sold = (c) => inCategory(c).filter((id) => Object.hasOwn(all, id));
    for (const c of ["pistolets", "revolvers", "corps_a_corps"]) assert.deepStrictEqual(sold(c), inCategory(c), c);
    for (const c of ["mitrailleuses", "lanceurs", "explosifs"]) assert.strictEqual(sold(c).length, 0, c);
    assert.ok(sold("mitraillettes").length <= 2);
    assert.strictEqual(sold("fusils_tactiques").length, 1);
    for (const c of ["fusils_pompe", "fusils_precision", "fusils_assaut"]) assert.ok(sold(c).length > 0 && sold(c).length < inCategory(c).length, c);
    assert.ok(sold("fusils_assaut").every((id) => !Object.hasOwn(range.PUBLIC, id)), "fusils d'assaut : police seulement");
    assert.ok(all.gilet_pare_balles && all.parachute);
    // L'illégal fabrique toutes les armes du catalogue
    const { BUSINESSES } = require("../src/illegal/businesses");
    const illegal = new Set(BUSINESSES.flatMap((b) => b.recipes.map((r) => r.id)));
    const { CATEGORIES } = require("../src/inventory/catalogue");
    const weapons = CATEGORIES.filter((c) => c.group === "armes" && !["munitions", "pieces_armes"].includes(c.id)).flatMap((c) => inCategory(c.id));
    for (const id of weapons) assert.ok(illegal.has(id), `${id} n'est pas fabricable en illégal`);
    const { supplyItems } = require("../src/illegal/supply");
    assert.deepStrictEqual(supplyItems().filter((i) => i.price < 1 && i.itemId !== "cocaine_pure").map((i) => i.itemId), [], "matière sans prix à l'étranger");
});

test("commande : fournisseur visible avec son stock, argent bloqué, expédition, livraison", async () => {
    fill("metallurgy", "carcasse_pistolet", 5);
    let v = await ok(api("GUN", "gunshop", "GET"));
    const metalShop = v.suppliers.find((s) => s.id === ids.metallurgy);
    const part = metalShop.items.find((i) => i.id === "carcasse_pistolet");
    assert.strictEqual(part.stock, 5);
    assert.ok(!metalShop.items.some((i) => i.id === "kit_reparation"), "les kits sont pour les garages");
    const body = { supplierId: ids.metallurgy, lines: [{ itemId: "carcasse_pistolet", quantity: 3 }], total: part.price * 3 };
    await refused(api("GUN_EMP", "gunshop", "POST", "/orders", body), /Réservé/);
    await refused(api("GUN", "gunshop", "POST", "/orders", { ...body, total: 1 }), /prix viennent de changer/);
    await refused(api("GUN", "gunshop", "POST", "/orders", { ...body, lines: [{ itemId: "kit_reparation", quantity: 1 }], total: undefined }), /ne vend plus/);
    await refused(api("GUN", "gunshop", "POST", "/orders", { ...body, lines: [{ itemId: "carcasse_pistolet", quantity: -2 }], total: undefined }), /quantité/);
    const [gun, metal] = [money("gunshop"), money("metallurgy")];
    v = await ok(api("GUN", "gunshop", "POST", "/orders", body));
    assert.strictEqual(money("gunshop"), gun - body.total);
    assert.strictEqual(money("metallurgy"), metal, "payé seulement à l'envoi");
    const id = v.view.orders[0].id;
    await refused(api("GUN", "gunshop", "POST", `/requests/${id}/ship`), /introuvable/);
    await ok(api("METAL", "metallurgy", "POST", `/requests/${id}/ship`));
    assert.strictEqual(stock("metallurgy", "carcasse_pistolet"), 2);
    assert.strictEqual(money("metallurgy"), metal + body.total);
    await refused(api("METAL", "metallurgy", "POST", `/requests/${id}/ship`), /déjà partie/);
    await refused(api("GUN", "gunshop", "POST", `/orders/${id}/cancel`), /déjà partie/);
    trade.receive();
    assert.strictEqual(stock("gunshop", "carcasse_pistolet"), 0, "pas avant l'heure");
    arrive();
    assert.strictEqual(stock("gunshop", "carcasse_pistolet"), 3);
    arrive();
    assert.strictEqual(stock("gunshop", "carcasse_pistolet"), 3, "une seule fois");
});

test("commande refusée, annulée ou sans stock : la caisse est remboursée", async () => {
    const before = money("gunshop");
    const body = { supplierId: ids.metallurgy, lines: [{ itemId: "lunette", quantity: 1 }] };
    await ok(api("GUN", "gunshop", "POST", "/orders", body));
    await refused(api("METAL", "metallurgy", "POST", `/requests/${lastOrder().id}/ship`), /manque/);
    await ok(api("METAL", "metallurgy", "POST", `/requests/${lastOrder().id}/refuse`, { answer: "Rupture" }));
    assert.strictEqual(money("gunshop"), before);
    await ok(api("GUN", "gunshop", "POST", "/orders", body));
    await ok(api("GUN", "gunshop", "POST", `/orders/${lastOrder().id}/cancel`));
    await refused(api("GUN", "gunshop", "POST", `/orders/${lastOrder().id}/cancel`), /close/);
    assert.strictEqual(money("gunshop"), before);
});

test("grossiste : imports, et produits d'un secteur absent, plus chers", async () => {
    const v = await ok(api("CLASSIC", "", "GET"));
    const shop = v.suppliers.find((s) => s.id === 0);
    const kit = shop.items.find((i) => i.id === "kit_reparation"); // aucun garage en ville
    assert.ok(kit.shortage);
    assert.strictEqual(kit.price, Math.ceil(390 * 1.5));
    await ok(api("CLASSIC", "", "POST", "/orders", { supplierId: 0, lines: [{ itemId: "kit_reparation", quantity: 2 }] }));
    arrive();
    assert.strictEqual(stock("", "kit_reparation"), 2);
    // La ferme existe : le grossiste ne vend pas de blé au liquor
    const l = await ok(api("LIQ", "liquor", "GET"));
    assert.ok(!l.suppliers.find((s) => s.id === 0).items.some((i) => i.id === "ble"));
    assert.ok(l.suppliers.find((s) => s.id === ids.farm).items.some((i) => i.id === "ble"));
});

test("stockage plein : la livraison attend ; fournisseur fermé : remboursé ; l'hôpital paie avec sa caisse", async () => {
    await ok(api("CLASSIC", "", "POST", "/orders", { supplierId: 0, lines: [{ itemId: "eau", quantity: 4 }] }));
    db.prepare("INSERT INTO rp_company_stock (company_id, item_id, quantity) VALUES (?, 'ble', 2000)").run(ids[""]);
    arrive();
    assert.strictEqual(lastOrder().status, "shipped");
    assert.ok((await ok(api("CLASSIC", "", "GET"))).orders[0].waiting);
    db.prepare("DELETE FROM rp_company_stock WHERE company_id = ? AND item_id = 'ble'").run(ids[""]);
    trade.receive();
    assert.strictEqual(stock("", "eau"), 4);

    hospitalFunds.moveRaw(ids.hospital, 100_000, "fund", "Test", "S");
    const garage = company.createCompany({ bossId: "CIV", name: "Garage éclair", staffId: "S", sector: "garage" });
    await ok(api("HOSP", "hospital", "POST", "/orders", { supplierId: garage.id, lines: [{ itemId: "kit_reparation", quantity: 1 }] }));
    assert.strictEqual(money("hospital"), 1000 - 390);
    company.deleteCompany({ companyId: garage.id, staffId: "S" });
    trade.receive();
    assert.strictEqual(money("hospital"), 1000);
});

test("catalogue : la direction modifie, les clients ne voient ni stock ni armes de la police", async () => {
    await refused(api("CIV", "gunshop", "GET", "/catalogue"), /fermé/);
    db.prepare("UPDATE rp_companies SET is_open = 1 WHERE id = ?").run(ids.gunshop);
    await refused(api("GUN_EMP", "gunshop", "POST", "/catalogue/batte", { price: 1 }), /Réservé/);
    await ok(api("GUN", "gunshop", "POST", "/managers", { memberId: "GUN_EMP", on: true }));
    await ok(api("GUN_EMP", "gunshop", "POST", "/catalogue/batte", { price: 200, description: "Alu" }));
    await ok(api("GUN_EMP", "gunshop", "POST", "/catalogue/marteau", { hidden: true }));
    await refused(api("GUN", "gunshop", "POST", "/catalogue/hauners_h_at", { price: 5 }), /ne vend pas/);
    const c = await ok(api("CIV", "gunshop", "GET", "/catalogue"));
    const batte = c.items.find((i) => i.id === "batte");
    assert.strictEqual(batte.price, 200);
    assert.strictEqual(batte.description, "Alu");
    assert.ok(c.items.every((i) => !("stock" in i) && !("advised" in i)));
    assert.ok(!c.items.some((i) => i.id === "marteau" || i.id === "duke_556"));
    assert.ok((await ok(api("COP2", "gunshop", "GET", "/catalogue"))).items.some((i) => i.id === "duke_556"));
    await refused(api("CIV", "gunshop", "GET"), /ne travailles pas/);
});

test("vente à un joueur : réservée, payée, livrée dans l'inventaire ; annulée, elle revient", async () => {
    fill("gunshop", "batte", 2);
    fill("gunshop", "duke_556", 1);
    const sell = (who, buyerId, lines) => api(who, "gunshop", "POST", "/sales", { buyerId, lines });
    await refused(sell("GUN_EMP2", "CIV", [{ itemId: "batte", quantity: 1, price: 5 }]), /direction/);
    await refused(sell("GUN", "CIV", [{ itemId: "duke_556", quantity: 1 }]), /réservé/);
    await refused(sell("GUN", "CIV", [{ itemId: "batte", quantity: 3 }]), /reste 2/);
    await ok(sell("GUN", "COP2", [{ itemId: "duke_556", quantity: 1 }]));
    let v = (await ok(sell("GUN_EMP2", "CIV", [{ itemId: "batte", quantity: 2 }]))).view;
    assert.strictEqual(stock("gunshop", "batte"), 0);
    await ok(api("GUN_EMP2", "gunshop", "POST", `/sales/${v.sales[0].id}/cancel`));
    assert.strictEqual(stock("gunshop", "batte"), 2);
    v = (await ok(sell("GUN_EMP2", "CIV", [{ itemId: "batte", quantity: 1 }]))).view;
    inv.addRaw("CIV", "argent", 500);
    const till = money("gunshop");
    await ok(call("CIV", "POST", `/api/panel/invoices/${v.sales[0].id}/pay`, { method: "cash" }));
    assert.strictEqual(inv.countOf("CIV", "batte"), 1);
    assert.strictEqual(money("gunshop"), till + 200);
    await refused(call("CIV", "POST", `/api/panel/invoices/${v.sales[0].id}/pay`, { method: "cash" }), /déjà payée/);
    assert.strictEqual(inv.countOf("CIV", "batte"), 1);
});

test("atelier : matières du stockage, objet fini dans le stockage, annulation rendue", async () => {
    await refused(api("GUN_EMP", "gunshop", "POST", "/workshop", { itemId: "klose_k17" }), /manque/);
    await refused(api("GUN_EMP", "gunshop", "POST", "/workshop", { itemId: "hauners_h_at" }), /ne fabrique pas/);
    fill("gunshop", "canon_court", 1);
    fill("gunshop", "mecanisme_arme", 1);
    const parts = stock("gunshop", "carcasse_pistolet");
    let { craft } = await ok(api("GUN_EMP", "gunshop", "POST", "/workshop", { itemId: "klose_k17" }));
    assert.strictEqual(craft.kind, "pistol");
    assert.strictEqual(stock("gunshop", "canon_court"), 0);
    await ok(api("GUN_EMP", "gunshop", "POST", `/workshop/${craft.id}/cancel`));
    assert.strictEqual(stock("gunshop", "canon_court"), 1);
    ({ craft } = await ok(api("GUN_EMP", "gunshop", "POST", "/workshop", { itemId: "klose_k17" })));
    await refused(api("GUN_EMP", "gunshop", "POST", `/workshop/${craft.id}/finish`, { score: 90 }), /Pas si vite/);
    db.prepare("UPDATE trade_crafts SET started_at = started_at - 10000 WHERE id = ?").run(craft.id);
    await ok(api("GUN_EMP", "gunshop", "POST", `/workshop/${craft.id}/finish`, { score: 90 }));
    assert.strictEqual(stock("gunshop", "klose_k17"), 1);
    assert.strictEqual(stock("gunshop", "carcasse_pistolet"), parts - 1);
    assert.ok((await ok(call("GUN_EMP", "GET", "/api/panel/actions"))).work.actions.includes("workshop"));
});

test("toutes les entreprises ouvrent leur tablette ; stock, caisse, réglages du staff", async () => {
    for (const [who, sector] of [["GUN", "gunshop"], ["METAL", "metallurgy"], ["FARM", "farm"], ["COP", "police"], ["HOSP", "hospital"], ["CAR", "dealership"], ["LIQ", "liquor"], ["CLASSIC", ""]]) {
        const v = await ok(api(who, sector, "GET"));
        assert.ok(v.suppliers.length, sector);
        await ok(api(who, sector, "GET", "/cash"));
    }
    inv.addRaw("CLASSIC", "pain", 3);
    const slot = inv.getSlots("CLASSIC").find((s) => s.item_id === "pain");
    await ok(api("CLASSIC", "", "POST", "/stock/deposit", { slotId: slot.id, quantity: 2 }));
    const v = await ok(api("CLASSIC", "", "GET"));
    await ok(api("CLASSIC", "", "POST", "/stock/withdraw", { stockId: v.stock.slots.find((s) => s.itemId === "pain").stockId, quantity: 1 }));
    assert.strictEqual(stock("", "pain"), 1);
    await refused(api("CIV", "", "POST", "/stock/withdraw", { stockId: 1, quantity: 1 }), /ne travailles pas/);
    await ok(call("RESP", "POST", "/api/panel/staff/trade/settings", { values: { delivery_minutes: 3 } }));
    const staff = await ok(call("RESP", "POST", "/api/panel/staff/trade/prices", { sector: "garage", values: { kit_reparation: 400 } }));
    assert.strictEqual(staff.sectors.find((s) => s.id === "garage").prices.find((p) => p.itemId === "kit_reparation").price, 400);
    assert.strictEqual(invoices.prices("metallurgy").find((p) => p.itemId === "kit_reparation").price, 280, "chaque secteur a son prix");
});
