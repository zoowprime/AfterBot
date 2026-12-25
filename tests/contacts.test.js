// Tests des contacts : adresses de cambriolage, bruit, alarme de villa, vol et livraison de véhicules : node --test tests/
process.env.DATABASE_PATH = ":memory:";
const test = require("node:test");
const assert = require("node:assert");
const crypto = require("crypto");
const { db } = require("../src/database/db");
const bank = require("../src/economy/bank");
const inv = require("../src/inventory/inventory");
const illegal = require("../src/illegal/illegal");
const heist = require("../src/heist/heist");
const contacts = require("../src/heist/contacts");
const { HOMES, placeOf } = require("../src/heist/places");
const { getModel, MODELS } = require("../src/dealership/models");
const { getItem } = require("../src/inventory/catalogue");
const { createApiServer } = require("../src/api/server");

const client = {
    config: { discord: { clientId: "1" }, api: { port: 0, phoneUrl: "http://localhost:5173", clientSecret: "x" }, channels: {} },
    users: { fetch: async () => ({ send: async () => {} }) },
    panelDirectory: {
        isWhitelisted: async () => true, staffGrade: async (id) => (id === "RESP" ? "respStaff" : null),
        member: async (id) => ({ id, username: id, displayName: id, avatar: null, roles: new Set() }), search: async () => []
    }
};
let server, base;
function login(id) {
    const token = crypto.randomBytes(8).toString("hex");
    db.prepare("INSERT INTO sessions (token_hash, discord_id, expires_at) VALUES (?, ?, ?)")
        .run(crypto.createHash("sha256").update(token).digest("hex"), id, Date.now() + 60000);
    require("../src/session/presence").checkIn(id);
    return `ap_session=${token}`;
}
async function call(cookie, method, url, body) {
    const res = await fetch(base + url, { method, headers: { cookie, "content-type": "application/json", origin: "http://localhost:5173" }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, body: await res.json().catch(() => null) };
}
const MIN = 60_000;
const give = (id, item, n = 1) => inv.staffAdd({ discordId: id, itemId: item, quantity: n, staffId: "RESP" });
const has = (id, item) => inv.countOf(id, item);
let count = 0;
function player(...items) {
    const id = `P${++count}`;
    bank.createPlayer({ discordId: id, firstName: `Joueur${count}`, lastName: "Test" });
    inv.createCharacter({ discordId: id, firstName: `Joueur${count}`, lastName: "Test", nationality: "Américaine", sex: "Homme", birthplace: "Vice City", age: 30, photo: null });
    give(id, "argent", 10_000);
    for (const i of items) give(id, ...[i].flat());
    return id;
}
// Un cambriolage commencé, dans une maison (0) ou une villa (0.9)
function burglar(kind, ...items) {
    const id = player("contact_cambriolage", "crochet", ...items);
    const now = Date.now();
    contacts.order({ discordId: id, kind: "home", tier: "home", now, random: () => (kind === "villa" ? 0.9 : 0) });
    const h = contacts.burgle({ discordId: id, now, random: () => 0 });
    assert.equal(placeOf(h.place).type, kind);
    return { id, h, now };
}
const doIt = (id, h, target, method, now, score = 100) => {
    heist.open({ discordId: id, heistId: h.id, target, method, now });
    return heist.finish({ discordId: id, heistId: h.id, target, score, random: () => 0.999, now: now + 12_000 });
};

test.before(async () => {
    server = createApiServer(client).listen(0);
    await new Promise((r) => server.once("listening", r));
    base = `http://127.0.0.1:${server.address().port}`;
    bank.createPlayer({ discordId: "RESP", firstName: "Resp", lastName: "Staff" });
});
test.after(() => server.close());

test("lieux : identifiants uniques, dans la carte, contacts et outils connus", () => {
    for (const list of [HOMES, contacts.SPOTS, contacts.BUYERS]) {
        assert.equal(new Set(list.map((p) => p.id)).size, list.length);
        for (const p of list) assert.ok(p.name && p.area && p.x > 0 && p.x < 1024 && p.y > 0 && p.y < 1024, p.id);
    }
    for (const c of Object.values(contacts.CONTACTS)) assert.ok(getItem(c.item));
    for (const id of illegal.IMPORTS) assert.ok(getItem(id) && illegal.getSetting(`import_${id}`) >= 0, id);
    for (const t of Object.values(contacts.TIERS)) {
        assert.ok(MODELS.filter((m) => t.categories.includes(m.category) && m.price >= t.price[0] && m.price <= t.price[1]).length >= 10);
    }
});

test("adresse : contact sur soi, payée en liquide, une à la fois, logement caché du menu braquage", () => {
    const id = player();
    assert.throws(() => contacts.order({ discordId: id, kind: "home", tier: "home" }), /numéro de Tito/);
    give(id, "contact_cambriolage");
    assert.throws(() => contacts.order({ discordId: id, kind: "home", tier: "lux" }), /ne propose pas/);
    const j = contacts.order({ discordId: id, kind: "home", tier: "home" });
    assert.equal(has(id, "argent"), 10_000 - illegal.getSetting("tip_home"));
    assert.equal(has(id, "contact_cambriolage"), 1);
    assert.throws(() => contacts.order({ discordId: id, kind: "home", tier: "home" }), /Termine d'abord/);
    // On ne choisit jamais un logement soi-même
    give(id, "klose_k17");
    assert.throws(() => heist.start({ discordId: id, place: j.data.place }), /Choisis le lieu/);
    assert.ok(!heist.view(id).places.some((p) => p.id.startsWith("home:")) && !heist.view(id).types.some((t) => t.id === "home" || t.id === "villa"));
    // Info expirée : plus rien à cambrioler
    assert.throws(() => contacts.burgle({ discordId: id, now: j.expires_at + 1 }), /plus valable/);
    const poor = player("contact_cambriolage");
    inv.removeByItem(poor, "argent", 10_000);
    assert.throws(() => contacts.order({ discordId: poor, kind: "home", tier: "home" }), /en liquide/);
    assert.equal(contacts.currentOf(poor, "home"), null);
});

test("maison : porte d'abord, sans pistolet, discret puis bruyant, aucune alerte si l'équipe part avant", () => {
    const { id, h, now } = burglar("home", "pied_de_biche", ["perceuse"]);
    assert.throws(() => heist.open({ discordId: id, heistId: h.id, target: "living1", method: "rummage", now }), /porte d'entrée/);
    assert.throws(() => heist.search({ discordId: id, heistId: h.id, spot: heist.byId(h.id).state.spots[0].id, now }), /Entre d'abord/);
    const quiet = heist.byId(h.id).alarm_at;
    assert.equal(quiet, now + 5 * MIN);
    assert.ok(doIt(id, h, "entry1", "pick", now).ok);
    assert.equal(heist.byId(h.id).alarm_at, quiet, "le crochet ne fait pas de bruit");
    const loot = doIt(id, h, "living1", "rummage", now + 20_000);
    assert.ok(loot.cash > 0 && loot.goods >= 1);
    assert.equal(has(id, "electronique_volee"), loot.goods);
    assert.ok(doIt(id, h, "bedroom1", "rummage", now + 40_000).jewels >= 1);
    doIt(id, h, "safe1", "drill", now + 60_000);
    assert.equal(heist.byId(h.id).alarm_at, quiet - 90_000, "la perceuse s'entend");
    // Parti à temps : personne n'a appelé
    heist.leave({ discordId: id, heistId: h.id, now: now + 90_000 });
    assert.ok(heist.byId(h.id).closed_at);
    assert.equal(heist.alarms(now + 9 * MIN).filter((a) => a.sector === `heist:${h.id}`).length, 0);
    assert.throws(() => contacts.order({ discordId: id, kind: "home", tier: "home", now: now + 5 * MIN }), /oublier/);
});

test("maison : pied-de-biche et ratés avancent l'appel au VCPD", () => {
    const { id, h, now } = burglar("home", "pied_de_biche");
    assert.equal(doIt(id, h, "entry1", "crowbar", now, 0).ok, false);
    assert.equal(heist.byId(h.id).alarm_at, now + 5 * MIN - 2 * MIN - 20_000);
    assert.ok(doIt(id, h, "entry1", "crowbar", now + 20_000).ok);
    const at = heist.byId(h.id).alarm_at;
    assert.equal(at, now + MIN - 20_000);
    assert.equal(heist.alarms(at - 1).some((a) => a.sector === `heist:${h.id}`), false);
    const alert = heist.alarms(at).find((a) => a.sector === `heist:${h.id}`);
    assert.equal(alert.kind, "burglary");
});

test("villa : l'alarme sonne une minute après l'entrée, sauf si on la coupe", () => {
    const a = burglar("villa");
    doIt(a.id, a.h, "entry1", "pick", a.now);
    assert.equal(heist.byId(a.h.id).alarm_at, a.now + 12_000 + MIN);
    assert.throws(() => heist.open({ discordId: a.id, heistId: a.h.id, target: "panel1", method: "hack", now: a.now + 3 * MIN }), /Trop tard/);
    const b = burglar("villa", "boitier_piratage");
    doIt(b.id, b.h, "entry1", "pick", b.now);
    const out = doIt(b.id, b.h, "panel1", "hack", b.now + 20_000);
    assert.ok(out.silenced);
    assert.equal(heist.byId(b.h.id).alarm_at, b.now + 5 * MIN);
    assert.equal(has(b.id, "boitier_piratage"), 0);
});

// Un véhicule volé, moteur en marche
function thief(tier, door, ...items) {
    const id = player("contact_vehicules", "tournevis", ...items);
    const now = Date.now();
    contacts.order({ discordId: id, kind: "car", tier, now });
    contacts.begin({ discordId: id, now });
    contacts.open({ discordId: id, method: door, now });
    assert.throws(() => contacts.finish({ discordId: id, score: 100, now: now + 1000 }), /Pas si vite/);
    assert.ok(contacts.finish({ discordId: id, score: 100, now: now + 8000, random: () => 0.999 }).ok);
    contacts.open({ discordId: id, method: "wires", now: now + 10_000 });
    assert.ok(contacts.finish({ discordId: id, score: 100, now: now + 20_000, random: () => 0.999 }).ok);
    return { id, now: now + 20_000, job: contacts.currentOf(id, "car") };
}

test("véhicule moyen : outils, garage révélé moteur en marche, pas de livraison éclair, une seule vente", () => {
    const id = player("contact_vehicules");
    const j = contacts.order({ discordId: id, kind: "car", tier: "mid" });
    const price = getModel(j.data.model).price;
    assert.ok(price >= 22_000 && price <= 80_000);
    contacts.begin({ discordId: id });
    assert.throws(() => contacts.open({ discordId: id, method: "pick" }), /Il te faut sur toi/);
    assert.throws(() => contacts.open({ discordId: id, method: "wires" }), /pas possible/);
    const car = contacts.view(id).contacts[1].job;
    assert.equal(car.buyer, null);
    assert.ok(!JSON.stringify(car).includes("value"), "le prix de vente reste secret");

    const t = thief("mid", "pick", "crochet");
    assert.ok(contacts.view(t.id, t.now).contacts[1].job.buyer);
    assert.throws(() => contacts.deliver({ discordId: t.id, now: t.now + 5000 }), /pas pu arriver si vite/);
    const at = t.now + contacts.travelMs(t.job);
    const before = has(t.id, "argent");
    const { total } = contacts.deliver({ discordId: t.id, now: at });
    assert.equal(has(t.id, "argent"), before + total);
    assert.ok(total >= 1000 && total <= 6000, String(total));
    assert.throws(() => contacts.deliver({ discordId: t.id, now: at }), /terminé/);
    assert.throws(() => contacts.order({ discordId: t.id, kind: "car", tier: "mid", now: at }), /oublier/);
});

test("luxe : le traceur renseigne le VCPD jusqu'à ce qu'il soit grillé", () => {
    const t = thief("lux", "glass", "marteau", ["boitier_piratage"]);
    const alarm = t.job.data.alarmAt;
    const mine = (now) => contacts.alarms(now).find((a) => a.sector === `car:${t.job.id}`);
    assert.equal(mine(alarm - 1), undefined);
    const first = mine(alarm + 1);
    assert.ok(first.toward && first.tracking && first.plate === t.job.data.plate);
    assert.ok(mine(alarm + contacts.PING_MS + 1).at > first.at);
    contacts.open({ discordId: t.id, method: "tracker", now: alarm + 1000 });
    assert.ok(contacts.finish({ discordId: t.id, score: 90, now: alarm + 10_000 }).ok);
    assert.equal(mine(alarm + 3 * contacts.PING_MS).tracking, false);
    assert.equal(has(t.id, "boitier_piratage"), 0);
    // Trop tard : le véhicule est perdu
    assert.throws(() => contacts.deliver({ discordId: t.id, now: t.job.expires_at + 1 }), /terminé/);
    assert.equal(contacts.currentOf(t.id, "car", t.job.expires_at + 1), null);
});

test("routes : sur place obligatoire, cambriolage visible dans l'écran braquage, revente, arrêt par le staff", async () => {
    const id = player("contact_cambriolage", "contact_vehicules", "crochet");
    const me = login(id);
    assert.equal((await call(null, "GET", "/api/panel/contacts")).status, 401);
    const order = await call(me, "POST", "/api/panel/contacts/order", { kind: "home", tier: "home" });
    assert.equal(order.status, 200, JSON.stringify(order.body));
    assert.ok(order.body.contacts[0].job.place.x);
    assert.equal((await call(me, "POST", "/api/panel/contacts/burgle", {})).status, 400);
    assert.equal((await call(me, "POST", "/api/panel/contacts/burgle", { onSite: true })).body.burgling, true);
    const live = (await call(me, "GET", "/api/panel/heist")).body.heist;
    assert.ok(live.place.home && live.targets.find((t) => t.kind === "living").locked);
    const opened = await call(me, "POST", `/api/panel/heist/${live.id}/open`, { target: "entry1", method: "pick" });
    assert.equal(opened.body.game.game, "lock");
    await call(me, "POST", `/api/panel/heist/${live.id}/leave`, {});
    // Revente
    give(id, "electronique_volee", 2);
    const pawn = (await call(me, "GET", "/api/panel/heist")).body.pawns[0].id;
    const sold = await call(me, "POST", "/api/panel/heist/pawn", { pawn, item: "electronique_volee", quantity: 2, onSite: true });
    assert.equal(sold.status, 200, JSON.stringify(sold.body));
    assert.equal((await call(me, "POST", "/api/panel/heist/pawn", { pawn, item: "argent", quantity: 2, onSite: true })).status, 400);
    // Véhicule
    await call(me, "POST", "/api/panel/contacts/order", { kind: "car", tier: "mid" });
    assert.equal((await call(me, "POST", "/api/panel/contacts/car/begin", { onSite: true })).status, 200);
    assert.equal((await call(me, "POST", "/api/panel/contacts/car/open", { method: "pick" })).body.game.game, "lock");
    const staff = login("RESP");
    const list = (await call(staff, "GET", "/api/panel/staff/heists")).body.cars;
    const row = list.find((c) => c.by.id === id);
    assert.ok(row.live);
    assert.equal((await call(staff, "POST", "/api/panel/staff/heists", { stopCar: row.id })).status, 200);
    assert.equal(contacts.currentOf(id, "car"), null);
});

test("import : le gérant commande contacts et outils, sans toucher au quota de tablettes", () => {
    const boss = player();
    assert.throws(() => illegal.orderGoods({ managerId: boss, itemId: "pied_de_biche", quantity: 1 }));
    illegal.setManager({ discordId: boss, on: true, staffId: "RESP" });
    assert.throws(() => illegal.orderGoods({ managerId: boss, itemId: "klose_k17", quantity: 1 }), /ne s'importe pas/);
    const cash = has(boss, "argent");
    const o = illegal.orderGoods({ managerId: boss, itemId: "pied_de_biche", quantity: 2 });
    assert.equal(has(boss, "argent"), cash - 2 * illegal.getSetting("import_pied_de_biche"));
    db.prepare("UPDATE illegal_orders SET eta = 0").run();
    illegal.collect({ managerId: boss, orderId: o.id, to: "inventory" });
    assert.equal(has(boss, "pied_de_biche"), 2);
});
