// Tests de l'illégal, étape 1 (gérant, commande de tablettes, livraison, vente) : node --test tests/
process.env.DATABASE_PATH = ":memory:";
const test = require("node:test");
const assert = require("node:assert");
const crypto = require("crypto");
const { db } = require("../src/database/db");
const bank = require("../src/economy/bank");
const inv = require("../src/inventory/inventory");
const company = require("../src/company/company");
const illegal = require("../src/illegal/illegal");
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
let server, base;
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
// Fait arriver toutes les livraisons tout de suite
const arriveAll = () => db.prepare("UPDATE illegal_orders SET eta = 0").run();

test.before(async () => {
    server = createApiServer(client).listen(0);
    await new Promise((r) => server.once("listening", r));
    base = `http://127.0.0.1:${server.address().port}`;
    for (const [id, first] of [["BOSS", "Nico"], ["BIKER", "Bill"], ["POOR", "Paul"], ["RESP", "Rex"], ["NOBODY", "Nat"]]) {
        bank.createPlayer({ discordId: id, firstName: first, lastName: "Test" });
        inv.createCharacter({ discordId: id, firstName: first, lastName: "Test", nationality: "Américaine", sex: "Homme", birthplace: "Vice City", age: 30, photo: null });
    }
});
test.after(() => server.close());

test("hors session la tablette est fermée, et seul un Resp. staff nomme le gérant", async () => {
    const off = await call(login("BOSS", { inGame: false }), "GET", "/api/panel/illegal");
    assert.equal(off.status, 423);

    const modo = await call(login("MODO"), "POST", "/api/panel/staff/players/BOSS/illegal-manager", { on: true });
    assert.equal(modo.status, 403);

    const nobody = await call(login("NOBODY"), "POST", "/api/panel/illegal/orders", { quantity: 1 });
    assert.equal(nobody.status, 400);
    assert.match(nobody.body.error, /gérant/);

    const named = await call(login("RESP"), "POST", "/api/panel/staff/players/BOSS/illegal-manager", { on: true });
    assert.equal(named.status, 200, JSON.stringify(named.body));
    assert.ok(illegal.isManager("BOSS"));
    const fiche = await call(login("RESP"), "GET", "/api/panel/staff/players/BOSS");
    assert.equal(fiche.body.illegalManager, true);
});

test("commande : payée en liquide, limitée par la place et les plafonds, livrée après le délai", async () => {
    const boss = login("BOSS");
    // Pas de liquide
    const broke = await call(boss, "POST", "/api/panel/illegal/orders", { quantity: 1 });
    assert.equal(broke.status, 400);
    assert.match(broke.body.error, /liquide/);

    inv.staffAdd({ discordId: "BOSS", itemId: "argent", quantity: 55000, staffId: "RESP" });
    const view = await call(boss, "GET", "/api/panel/illegal");
    assert.equal(view.body.manager, true);
    assert.equal(view.body.shop.price, 5000);

    // Plus que le plafond par commande
    const tooMany = await call(boss, "POST", "/api/panel/illegal/orders", { quantity: 11 });
    assert.equal(tooMany.status, 400);

    const order = await call(boss, "POST", "/api/panel/illegal/orders", { quantity: 10 });
    assert.equal(order.status, 200, JSON.stringify(order.body));
    assert.equal(inv.countOf("BOSS", "argent"), 5000);
    // 15 cases - papiers (2) - téléphone (1) - argent (1) = 11, mais le poids limite à 10 ; 10 sont réservées
    assert.equal(order.body.shop.capacity.free, 0);

    // La place est réservée par la livraison en attente
    inv.staffAdd({ discordId: "BOSS", itemId: "argent", quantity: 10000, staffId: "RESP" });
    const noRoom = await call(boss, "POST", "/api/panel/illegal/orders", { quantity: 2 });
    assert.equal(noRoom.status, 400);
    assert.match(noRoom.body.error, /stocker/);
    inv.staffRemove({ discordId: "BOSS", itemId: "argent", quantity: 10000, staffId: "RESP" });

    // Pas encore arrivée
    const early = await call(boss, "POST", `/api/panel/illegal/orders/${order.body.order.id}/collect`, {});
    assert.equal(early.status, 400);
    arriveAll();
    const got = await call(boss, "POST", `/api/panel/illegal/orders/${order.body.order.id}/collect`, {});
    assert.equal(got.status, 200, JSON.stringify(got.body));
    assert.equal(inv.countOf("BOSS", illegal.TABLET), 10);
    const again = await call(boss, "POST", `/api/panel/illegal/orders/${order.body.order.id}/collect`, {});
    assert.equal(again.status, 400);
});

test("le stockage de l'entreprise compte comme place, et la livraison peut y aller", async () => {
    const boss = login("BOSS");
    company.createCompany({ bossId: "BOSS", name: "Bikers Garage", staffId: "RESP" });
    illegal.setSettings({ values: { tablet_price: 1000 }, staffId: "RESP" });
    const view = await call(boss, "GET", "/api/panel/illegal");
    assert.ok(view.body.shop.capacity.storage > 10);
    const order = await call(boss, "POST", "/api/panel/illegal/orders", { quantity: 5 });
    assert.equal(order.status, 200, JSON.stringify(order.body));
    arriveAll();
    const got = await call(boss, "POST", `/api/panel/illegal/orders/${order.body.order.id}/collect`, { to: "company" });
    assert.equal(got.status, 200, JSON.stringify(got.body));
    const stock = company.getStock(company.membershipOf("BOSS").company.id);
    assert.equal(stock.find((s) => s.item_id === illegal.TABLET).quantity, 5);

    // Plafond par 24 h (20 par défaut : 15 déjà commandées)
    const day = await call(boss, "POST", "/api/panel/illegal/orders", { quantity: 6 });
    assert.equal(day.status, 400);
    assert.match(day.body.error, /24 h/);
});

test("vente : offre au prix du gérant, payée en liquide, la tablette change de main", async () => {
    const boss = login("BOSS");
    const biker = login("BIKER");
    const offer = await call(boss, "POST", "/api/panel/illegal/offers", { buyerId: "BIKER", price: 5000 });
    assert.equal(offer.status, 200, JSON.stringify(offer.body));
    const dup = await call(boss, "POST", "/api/panel/illegal/offers", { buyerId: "BIKER", price: 12000 });
    assert.equal(dup.status, 400);

    const seen = await call(biker, "GET", "/api/panel/illegal");
    assert.equal(seen.body.offers.length, 1);
    const id = seen.body.offers[0].id;

    // Pas assez de liquide
    const broke = await call(biker, "POST", `/api/panel/illegal/offers/${id}/accept`, {});
    assert.equal(broke.status, 400);
    inv.staffAdd({ discordId: "BIKER", itemId: "argent", quantity: 15000, staffId: "RESP" });
    const cashBefore = inv.countOf("BOSS", "argent");
    // Seul l'acheteur peut accepter
    const other = await call(login("POOR"), "POST", `/api/panel/illegal/offers/${id}/accept`, {});
    assert.equal(other.status, 400);
    const ok = await call(biker, "POST", `/api/panel/illegal/offers/${id}/accept`, {});
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.equal(inv.countOf("BIKER", illegal.TABLET), 1);
    assert.equal(inv.countOf("BIKER", "argent"), 10000);
    assert.equal(inv.countOf("BOSS", "argent"), cashBefore + 5000);
    assert.equal(inv.countOf("BOSS", illegal.TABLET), 9);

    // Refus et annulation
    const o2 = await call(boss, "POST", "/api/panel/illegal/offers", { buyerId: "POOR", price: 0 });
    const poor = login("POOR");
    const declined = await call(poor, "POST", `/api/panel/illegal/offers/${o2.body.sent[0].id}/decline`, {});
    assert.equal(declined.status, 200);
    const o3 = await call(boss, "POST", "/api/panel/illegal/offers", { buyerId: "POOR", price: 100 });
    const cancelled = await call(boss, "POST", `/api/panel/illegal/offers/${o3.body.sent[0].id}/cancel`, {});
    assert.equal(cancelled.status, 200);
});

test("staff : réglages modifiables (Resp. staff+), journal complet", async () => {
    const modo = await call(login("MODO"), "POST", "/api/panel/staff/illegal/settings", { values: { tablet_price: 100 } });
    assert.equal(modo.status, 403);
    const bad = await call(login("RESP"), "POST", "/api/panel/staff/illegal/settings", { values: { tablet_delay: -4 } });
    assert.equal(bad.status, 400);
    const set = await call(login("RESP"), "POST", "/api/panel/staff/illegal/settings", { values: { tablet_price: 7500, tablet_delay: 30 } });
    assert.equal(set.status, 200, JSON.stringify(set.body));
    assert.equal(illegal.getSetting("tablet_price"), 7500);

    const view = await call(login("MODO"), "GET", "/api/panel/staff/illegal");
    assert.equal(view.status, 200);
    assert.equal(view.body.managers.length, 1);
    const kinds = view.body.log.map((l) => l.kind);
    for (const k of ["manager_add", "order", "collect", "offer", "sale", "decline", "cancel", "settings"]) assert.ok(kinds.includes(k), k);
});

test("mode test du staff : commandes gratuites et immédiates, tablette hors session, nettoyage à la sortie", async () => {
    const modo = await call(login("MODO"), "POST", "/api/panel/staff/illegal/test", { on: true });
    assert.equal(modo.status, 403);
    illegal.setManager({ discordId: "RESP", on: true, staffId: "RESP" });
    const on = await call(login("RESP"), "POST", "/api/panel/staff/illegal/test", { on: true });
    assert.equal(on.status, 200, JSON.stringify(on.body));
    // Hors session : la tablette s'ouvre quand même en mode test
    const off = login("RESP", { inGame: false });
    require("../src/session/presence").checkOut?.("RESP");
    const view = await call(off, "GET", "/api/panel/illegal");
    assert.equal(view.status, 200, JSON.stringify(view.body));
    assert.equal(view.body.test, true);
    const cash = inv.countOf("RESP", "argent");
    const order = await call(off, "POST", "/api/panel/illegal/orders", { quantity: 2 });
    assert.equal(order.status, 200, JSON.stringify(order.body));
    assert.equal(inv.countOf("RESP", "argent"), cash);
    const got = await call(off, "POST", `/api/panel/illegal/orders/${order.body.order.id}/collect`, {});
    assert.equal(got.status, 200, JSON.stringify(got.body));
    const give = await call(off, "POST", "/api/panel/staff/illegal/test/tablet", {});
    assert.equal(give.status, 200);
    assert.equal(inv.countOf("RESP", illegal.TABLET), 3);
    // Matières de craft d'un business (de quoi fabriquer chaque recette une fois)
    const kit = await call(off, "POST", "/api/panel/staff/illegal/test/kit", { business: "weed" });
    assert.equal(kit.status, 200, JSON.stringify(kit.body));
    assert.ok(inv.countOf("RESP", "graines_cannabis") > 0);
    assert.equal((await call(off, "POST", "/api/panel/staff/illegal/test/kit", { business: "nope" })).status, 400);
    const stop = await call(off, "POST", "/api/panel/staff/illegal/test", { on: false });
    assert.equal(stop.status, 200);
    assert.equal(inv.countOf("RESP", illegal.TABLET), 0);
    // Mode test arrêté : de nouveau fermé hors session
    const closed = await call(off, "GET", "/api/panel/illegal");
    assert.equal(closed.status, 423);
});
