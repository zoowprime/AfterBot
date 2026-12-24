// Tests de l'immobilier (biens, agence, location, clés, serrures, stockage) : node --test tests/*.test.js
process.env.DATABASE_PATH = ":memory:";
const test = require("node:test");
const assert = require("node:assert");
const crypto = require("crypto");
const { db } = require("../src/database/db");
const bank = require("../src/economy/bank");
const inv = require("../src/inventory/inventory");
const company = require("../src/company/company");
const invoices = require("../src/farm/invoices");
const re = require("../src/realestate/realestate");
const { SEED, TYPES } = require("../src/realestate/types");
const { nextFriday } = require("../src/realestate/calendar");
const { createApiServer } = require("../src/api/server");

const GRADES = { RESP: "respStaff", MODO: "moderateur" };
const client = {
    config: { discord: { clientId: "1" }, api: { port: 0, phoneUrl: "http://localhost:5173", clientSecret: "x" }, channels: {} },
    panelDirectory: {
        isWhitelisted: async () => true, staffGrade: async (id) => GRADES[id] || null,
        member: async (id) => ({ id, username: id, displayName: id, avatar: null, roles: new Set() }), search: async () => []
    }
};
const DAY = 86_400_000;
const cookies = {};
let server, base, id, gov;
function login(who) {
    if (cookies[who]) return cookies[who];
    const token = crypto.randomBytes(8).toString("hex");
    db.prepare("INSERT INTO sessions (token_hash, discord_id, expires_at) VALUES (?, ?, ?)").run(crypto.createHash("sha256").update(token).digest("hex"), who, Date.now() + 600000);
    require("../src/session/presence").checkIn(who);
    return (cookies[who] = `ap_session=${token}`);
}
async function call(who, method, url, body) {
    const res = await fetch(`${base}/api${url}`, { method, headers: { cookie: login(who), "content-type": "application/json", origin: "http://localhost:5173" }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, body: await res.json() };
}
const agency = (who, method, url = "", body) => call(who, method, `/panel/realestate/${id}${url}`, body);
const mine = async (who) => (await ok(call(who, "GET", "/panel/properties")));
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
const cash = (who, n) => inv.grantRaw(who, "argent", n);
const bySlug = (slug) => db.prepare("SELECT * FROM re_properties WHERE slug = ?").get(slug);
const HOUSE = bySlug("maison_sur_pilotis_des_kingfisher_corsair_key").id;
const FLAT = bySlug("archipelago_apartments_bayside").id;
const DEPOT = bySlug("apollo_aggregates_south_vice_dale").id;
const till = (c) => invoices.balanceOf(c) / 100;
const stock = (item, n) => company.putBack(id, [[item, n]]);
const inStock = (item) => company.getStock(id).find((s) => s.item_id === item)?.quantity || 0;

// Paie la dernière facture en liquide
async function pay(who) {
    const bill = (await ok(call(who, "GET", "/panel/invoices"))).invoices.find((i) => i.status === "unpaid");
    cash(who, bill.total / 100);
    await ok(call(who, "POST", `/panel/invoices/${bill.id}/pay`, { method: "cash" }));
    return bill.total / 100;
}
async function sell(kind, propertyId, clientId, more = {}) {
    await ok(agency("EMP", "POST", "/deals", { kind, propertyId, clientId, ...more }));
    return pay(clientId);
}
const lease = (propertyId) => db.prepare("SELECT * FROM re_leases WHERE property_id = ? AND ended_at = 0").get(propertyId);
const access = (who, propertyId) => call(who, "GET", `/panel/properties/${propertyId}`);

test.before(async () => {
    server = createApiServer(client).listen(0);
    await new Promise((r) => server.once("listening", r));
    base = `http://127.0.0.1:${server.address().port}`;
    for (const who of ["BOSS", "EMP", "OUT", "TOM", "GOV", "RESP", "MODO"]) {
        bank.createPlayer({ discordId: who, firstName: who, lastName: "Test" });
        inv.createCharacter({ discordId: who, firstName: who, lastName: "Test", nationality: "Américaine", sex: "Homme", birthplace: "Vice City", age: 30, photo: null });
    }
    id = company.createCompany({ bossId: "BOSS", name: "Vice Immo", staffId: "RESP", sector: "realestate" }).id;
    gov = company.createCompany({ bossId: "GOV", name: "État", staffId: "RESP", sector: "government" }).id;
    company.staffHire({ companyId: id, employeeId: "EMP", staffId: "RESP" });
});
test.after(() => server.close());

test("données : biens valides, huit confirmés, les autres à vérifier", () => {
    const seen = new Set();
    for (const p of SEED) {
        assert.match(p.id, /^[a-z0-9_]+$/);
        assert.ok(!seen.has(p.id), `double : ${p.id}`);
        seen.add(p.id);
        assert.ok(p.name && p.area && TYPES[p.type] && Number.isInteger(p.price) && p.price > 0, p.id);
        assert.ok(p.note, `${p.id} : d'où vient l'information ?`);
    }
    assert.strictEqual(SEED.filter((p) => p.confirmed).length, 8);
});

test("vendredi : strictement après, à l'heure de Paris, même au changement d'heure", () => {
    const iso = (from, hour = 18) => new Date(nextFriday(Date.parse(from), hour)).toISOString();
    assert.strictEqual(iso("2026-12-24T20:00:00Z"), "2026-12-25T17:00:00.000Z");
    assert.strictEqual(iso("2026-12-25T17:00:00Z"), "2027-01-01T17:00:00.000Z");
    assert.strictEqual(iso("2026-12-25T16:59:59Z"), "2026-12-25T17:00:00.000Z");
    assert.strictEqual(iso("2027-03-26T17:00:00Z"), "2027-04-02T16:00:00.000Z");   // heure d'été le 28 mars
    assert.strictEqual(iso("2026-12-24T23:30:00Z", 0), "2026-12-31T23:00:00.000Z");
});

test("achat au gouvernement : direction seulement, payé par la caisse, l'État encaisse", async () => {
    const cost = Math.round(re.getProperty(HOUSE).price * 0.6);
    await refused(agency("EMP", "POST", `/state/${HOUSE}`, {}), /Réservé/);
    await refused(agency("BOSS", "POST", `/state/${HOUSE}`, {}), /caisse/);
    invoices.moveFunds(id, 1_000_000_00, "funding", "test", "BOSS");
    await refused(agency("BOSS", "POST", `/state/${HOUSE}`, { total: 1 }), /prix vient de changer/);
    const unsure = db.prepare("SELECT id FROM re_properties WHERE confirmed = 0").get().id;
    await refused(agency("BOSS", "POST", `/state/${unsure}`, {}), /pas à vendre/);
    const out = await ok(agency("BOSS", "POST", `/state/${HOUSE}`, { total: cost }));
    assert.strictEqual(out.view.properties.length, 1);
    assert.strictEqual(till(id), 1_000_000 - cost);
    assert.strictEqual(till(gov), cost);
    await refused(agency("BOSS", "POST", `/state/${HOUSE}`, {}), /pas à vendre/);
    for (const p of [FLAT, DEPOT]) await ok(agency("BOSS", "POST", `/state/${p}`, {}));
    await refused(agency("OUT", "GET"), /ne travailles pas/);
});

test("catalogue : fermé aux clients si l'agence est fermée, rien d'interne", async () => {
    await refused(agency("OUT", "GET", "/catalogue"), /fermé/);
    db.prepare("UPDATE rp_companies SET is_open = 1").run();
    const seen = await ok(agency("OUT", "GET", "/catalogue"));
    assert.strictEqual(seen.properties.length, 3);
    assert.doesNotMatch(JSON.stringify(seen), /"(value|cost|note|lease|confirmed)"/);
    await refused(agency("EMP", "POST", `/listing/${HOUSE}`, { sale: 5 }), /Réservé/);
    await ok(agency("BOSS", "POST", `/listing/${HOUSE}`, { sale: 500000, forRent: false, listing: "Vue mer" }));
    const h = (await ok(agency("OUT", "GET", "/catalogue"))).properties.find((p) => p.id === HOUSE);
    assert.deepStrictEqual([h.sale, h.rent, h.description], [500000, null, "Vue mer"]);
});

test("vente : demande, facture, paiement : propriétaire et deux clés", async () => {
    await refused(agency("OUT", "POST", "/ask", { kind: "rent", propertyId: HOUSE }), /pas à louer/);
    await refused(agency("OUT", "POST", "/ask", { kind: "buy", propertyId: HOUSE, price: 1 }), /prix vient de changer/);
    await ok(agency("OUT", "POST", "/ask", { kind: "buy", propertyId: HOUSE, price: 500000, note: "Vite" }));
    await refused(agency("OUT", "POST", "/ask", { kind: "buy", propertyId: HOUSE }), /déjà fait/);
    await ok(agency("TOM", "POST", "/ask", { kind: "buy", propertyId: HOUSE }));
    const deal = (await ok(agency("EMP", "GET"))).deals.find((d) => d.clientId === "OUT");
    await refused(agency("EMP", "POST", `/deals/${deal.id}/prepare`, { price: 10 }), /direction/);
    await ok(agency("EMP", "POST", `/deals/${deal.id}/prepare`));
    // Retenu : plus au catalogue, et l'autre demande attend
    assert.ok(!(await ok(agency("TOM", "GET", "/catalogue"))).properties.some((p) => p.id === HOUSE));
    const other = (await ok(agency("EMP", "GET"))).deals.find((d) => d.clientId === "TOM");
    await refused(agency("EMP", "POST", `/deals/${other.id}/prepare`), /plus disponible/);
    await refused(access("OUT", HOUSE), /clé/);
    assert.strictEqual(await pay("OUT"), 500000);
    const h = (await mine("OUT")).properties[0];
    assert.deepStrictEqual([h.role, h.keys, h.id], ["owner", 2, HOUSE]);
    assert.strictEqual((await mine("TOM")).deals[0].status, "refused");
    assert.strictEqual((await ok(call("OUT", "GET", "/panel/inventory"))).items.find((s) => s.property)?.property.id, HOUSE);
});

test("stockage : poids, papiers, clé partagée", async () => {
    const slot = (who, item) => inv.getSlots(who).find((s) => s.item_id === item || s.item_id.startsWith(`${item}:`));
    inv.grantRaw("OUT", "pain", 5);
    await refused(access("TOM", HOUSE), /clé/);
    const v = await ok(call("OUT", "POST", `/panel/properties/${HOUSE}/move`, { from: "me", to: "home", slotId: slot("OUT", "pain").id, quantity: 3 }));
    assert.strictEqual(v.storage.slots[0].quantity, 3);
    await refused(call("OUT", "POST", `/panel/properties/${HOUSE}/move`, { from: "me", to: "home", slotId: slot("OUT", "carte_identite").id }), /papiers/);
    await refused(call("OUT", "POST", `/panel/properties/${HOUSE}/move`, { from: "me", to: "company", slotId: 1 }), /impossible/);
    // Une clé donnée ouvre à celui qui l'a
    const key = slot("OUT", "cle_propriete");
    db.prepare("UPDATE inventory_items SET quantity = 1 WHERE id = ?").run(key.id);
    inv.grantRaw("TOM", key.item_id, 1);
    const seen = await ok(access("TOM", HOUSE));
    assert.deepStrictEqual([seen.property.role, seen.storage.slots.length], ["key", 1]);
    await ok(call("TOM", "POST", `/panel/properties/${HOUSE}/move`, { from: "home", to: "me", slotId: seen.storage.slots[0].id, quantity: 1 }));
    await refused(call("TOM", "POST", `/panel/properties/${HOUSE}/give-up`), /pas à toi/);
    db.prepare("UPDATE re_properties SET kg = 1 WHERE id = ?").run(HOUSE);
    inv.grantRaw("OUT", "serrure", 2);
    await refused(call("OUT", "POST", `/panel/properties/${HOUSE}/move`, { from: "me", to: "home", slotId: slot("OUT", "serrure").id, quantity: 2 }), /Trop lourd/);
    db.prepare("UPDATE re_properties SET kg = NULL WHERE id = ?").run(HOUSE);
});

test("clés et serrure : payantes, pièces de la métallurgie, l'ancienne clé n'ouvre plus", async () => {
    await refused(agency("TOM", "POST", "/ask", { kind: "keys", propertyId: HOUSE, quantity: 1 }), /occupant/);
    await ok(agency("OUT", "POST", "/ask", { kind: "keys", propertyId: HOUSE, quantity: 3 }));
    const deal = (await ok(agency("EMP", "GET"))).deals.find((d) => d.kind === "keys");
    await refused(agency("EMP", "POST", `/deals/${deal.id}/prepare`), /manque 3/);
    stock("cle_vierge", 5);
    stock("serrure", 1);
    await ok(agency("EMP", "POST", `/deals/${deal.id}/prepare`));
    assert.strictEqual(inStock("cle_vierge"), 2);
    await ok(agency("EMP", "POST", `/deals/${deal.id}/cancel`));
    assert.strictEqual(inStock("cle_vierge"), 5);
    assert.strictEqual(await sell("keys", HOUSE, "OUT", { quantity: 3 }), 450);
    assert.strictEqual((await mine("OUT")).properties[0].keys, 4);
    await ok(access("TOM", HOUSE));
    await sell("lock", HOUSE, "OUT");
    assert.strictEqual(inStock("serrure"), 0);
    await refused(access("TOM", HOUSE), /serrure/);
    assert.strictEqual((await mine("TOM")).properties.length, 0);
    assert.strictEqual((await mine("OUT")).properties[0].keys, 2);
});

test("location : prorata, prélèvement du vendredi, impayé, fin de bail et affaires gardées", async () => {
    await ok(agency("BOSS", "POST", `/listing/${FLAT}`, { rent: 700 }));
    const days = (await ok(agency("EMP", "GET"))).firstWeek;
    assert.strictEqual(await sell("rent", FLAT, "TOM"), days * 100);
    const start = lease(FLAT).paid_until;
    assert.strictEqual(start, nextFriday(Date.now(), 18));
    await refused(call("TOM", "POST", `/panel/properties/${FLAT}/rent`, { method: "cash" }), /déjà payé/);
    // Prélevé sur Buckme
    db.prepare("UPDATE players SET buckme_unlocked = 1 WHERE discord_id = 'TOM'").run();
    const player = bank.getPlayer("TOM");
    bank.applyMovement({ kind: "player", row: player }, 700_00, { type: "test", label: "test" });
    const before = till(id);
    re.tick(start + 1000);
    assert.strictEqual(till(id), before + 700);
    const second = lease(FLAT);
    assert.strictEqual(second.paid_until, nextFriday(start, 18));
    re.tick(start + 2000);
    assert.strictEqual(till(id), before + 700);
    // Plus d'argent : un délai, puis la fin du bail
    re.tick(second.paid_until + 1000);
    assert.strictEqual(lease(FLAT).late, 1);
    db.prepare("UPDATE re_leases SET paid_until = ? WHERE id = ?").run(Date.now() - 1000, second.id);
    cash("TOM", 700);
    await ok(call("TOM", "POST", `/panel/properties/${FLAT}/rent`, { method: "cash" }));
    const now = lease(FLAT);
    assert.deepStrictEqual([now.late, now.paid_until > Date.now()], [0, true]);
    const row = inv.getSlots("TOM").find((s) => s.item_id === "pain");
    await ok(call("TOM", "POST", `/panel/properties/${FLAT}/move`, { from: "me", to: "home", slotId: row.id, quantity: row.quantity }));
    db.prepare("UPDATE re_leases SET paid_until = ? WHERE id = ?").run(Date.now() - 3 * DAY, now.id);
    re.tick();
    assert.strictEqual(lease(FLAT), undefined);
    const home = await mine("TOM");
    assert.strictEqual(home.properties.length, 0);
    assert.strictEqual(home.left[0].name, "Pain");
    await ok(call("TOM", "POST", `/panel/properties/left/${home.left[0].id}`, { quantity: 1 }));
    assert.strictEqual((await mine("TOM")).left.length, 0);
    assert.ok((await ok(agency("OUT", "GET", "/catalogue"))).properties.some((p) => p.id === FLAT));
});

test("congé : du locataire (annulable) ou de l'agence, à la fin de la semaine payée", async () => {
    await sell("rent", FLAT, "TOM");
    await ok(call("TOM", "POST", `/panel/properties/${FLAT}/leave`, { on: true }));
    await refused(agency("BOSS", "POST", `/notice/${FLAT}`, { on: false }), /locataire/);
    await ok(call("TOM", "POST", `/panel/properties/${FLAT}/leave`, { on: false }));
    await refused(agency("EMP", "POST", `/notice/${FLAT}`, { on: true }), /Réservé/);
    await ok(agency("BOSS", "POST", `/notice/${FLAT}`, { on: true }));
    await refused(call("TOM", "POST", `/panel/properties/${FLAT}/leave`, { on: false }), /mis fin/);
    re.tick(lease(FLAT).paid_until + 1);
    assert.strictEqual(lease(FLAT), undefined);
});

test("facture de location pas payée avant vendredi : annulée, le bien est libre", async () => {
    await ok(agency("EMP", "POST", "/deals", { kind: "rent", propertyId: FLAT, clientId: "TOM" }));
    assert.strictEqual(re.isFree(re.getProperty(FLAT)), false);
    re.tick(nextFriday(Date.now(), 18) + 1);
    assert.strictEqual(re.isFree(re.getProperty(FLAT)), true);
    assert.strictEqual((await mine("TOM")).deals[0].status, "cancelled");
});

test("app Vitrine : l'agence y est, un bien se demande et se paie", async () => {
    const shop = (await ok(call("TOM", "GET", "/vitrine"))).companies.find((c) => c.id === id);
    assert.strictEqual(shop.count, 4);                          // deux biens, à vendre et à louer
    const list = await ok(call("TOM", "GET", `/vitrine/companies/${id}`));
    assert.strictEqual(list.kind, "property");
    const item = list.items.find((i) => i.id === `rent:${DEPOT}`);
    const sent = await ok(call("TOM", "POST", `/vitrine/companies/${id}/order`, { lines: [{ itemId: item.id, quantity: 1 }], total: item.price }));
    const order = sent.home.orders[0];
    assert.deepStrictEqual([order.kind, order.status], ["property", "pending"]);
    await ok(call("TOM", "POST", `/vitrine/orders/${order.id}/cancel`));
    await ok(call("TOM", "POST", `/vitrine/companies/${id}/order`, { lines: [{ itemId: item.id, quantity: 1 }], total: item.price }));
    const deal = (await ok(agency("EMP", "GET"))).deals[0];
    await ok(agency("EMP", "POST", `/deals/${deal.id}/prepare`));
    const ready = (await ok(call("TOM", "GET", "/vitrine"))).orders[0];
    assert.strictEqual(ready.status, "billed");
    bank.applyMovement({ kind: "player", row: bank.getPlayer("TOM") }, ready.total * 100, { type: "test", label: "test" });
    await ok(call("TOM", "POST", `/vitrine/orders/${ready.id}/pay`));
    assert.strictEqual(lease(DEPOT).tenant_id, "TOM");
});

test("personnage mort : ses biens au gouvernement, sa location s'arrête, l'agence doit racheter", async () => {
    company.resetCharacter({ discordId: "OUT", staffId: "RESP" });
    const h = re.getProperty(HOUSE);
    assert.deepStrictEqual([h.owner_kind, h.owner_id, h.agency_id], ["state", null, null]);
    assert.strictEqual(db.prepare("SELECT COUNT(*) AS n FROM re_storage WHERE property_id = ?").get(HOUSE).n, 0);
    assert.ok(!(await ok(agency("TOM", "GET", "/catalogue"))).properties.some((p) => p.id === HOUSE));
    assert.ok((await ok(agency("EMP", "GET"))).state.some((p) => p.id === HOUSE));
    await ok(agency("BOSS", "POST", `/state/${HOUSE}`, {}));
    company.resetCharacter({ discordId: "TOM", staffId: "RESP" });
    assert.strictEqual(lease(DEPOT), undefined);
    assert.strictEqual(re.getProperty(DEPOT).owner_kind, "agency");
    inv.createCharacter({ discordId: "TOM", firstName: "Tim", lastName: "Neuf", nationality: "Américaine", sex: "Homme", birthplace: "Vice City", age: 30, photo: null });
    db.prepare("UPDATE re_deals SET created_at = created_at - 1000 WHERE client_id = 'TOM'").run();
    assert.strictEqual((await mine("TOM")).deals.length, 0);   // rien de l'ancien personnage
});

test("staff : ajouter, valider, régler, reprendre", async () => {
    await refused(call("RESP", "POST", "/panel/staff/realestate/properties", { name: "X" }), /nom/);
    assert.strictEqual((await call("MODO", "POST", "/panel/staff/realestate/properties", {})).status, 403);
    const body = { name: "Villa du port", area: "Key Lento", type: "villa", price: 900000 };
    const out = await ok(call("RESP", "POST", "/panel/staff/realestate/properties", body));
    const villa = out.properties.find((p) => p.name === body.name);
    assert.deepStrictEqual([villa.confirmed, villa.ownerKind, villa.maxSlots], [true, "state", 80]);
    await ok(call("RESP", "POST", "/panel/staff/realestate/properties", { ...body }));
    await ok(call("RESP", "POST", "/panel/staff/realestate/properties", { id: villa.id, slots: 100, hidden: true }));
    assert.deepStrictEqual([re.getProperty(villa.id).slots, re.getProperty(villa.id).name, re.getProperty(villa.id).hidden], [100, body.name, 1]);
    await ok(call("RESP", "POST", "/panel/staff/realestate/settings", { values: { buy_percent: 50 } }));
    assert.strictEqual(re.getSetting("buy_percent"), 50);
    await refused(call("RESP", "POST", `/panel/staff/realestate/properties/${HOUSE}/take-back`, {}), /motif/);
    await ok(call("RESP", "POST", `/panel/staff/realestate/properties/${HOUSE}/take-back`, { motif: "Inactif" }));
    assert.strictEqual(re.getProperty(HOUSE).owner_kind, "state");
});

test("céder son bien, puis agence fermée : tout revient au gouvernement, le locataire finit sa semaine", async () => {
    await sell("buy", DEPOT, "TOM");
    await sell("rent", FLAT, "TOM");
    await ok(call("TOM", "POST", `/panel/properties/${DEPOT}/give-up`));
    assert.strictEqual(re.getProperty(DEPOT).owner_kind, "state");
    company.deleteCompany({ companyId: id, staffId: "RESP", reason: "test" });
    assert.strictEqual(re.getProperty(FLAT).owner_kind, "state");
    assert.strictEqual((await mine("TOM")).properties[0].lease.ending, true);
    await ok(access("TOM", FLAT));
    re.tick(lease(FLAT).paid_until + 1);
    assert.strictEqual(lease(FLAT), undefined);
    assert.strictEqual((await mine("TOM")).properties.length, 0);
});
