// Tests de Rydeme (distances, prix, courses, part du chauffeur, classement) : node --test tests/taxi.test.js
process.env.DATABASE_PATH = ":memory:";
const test = require("node:test");
const assert = require("node:assert");
const crypto = require("crypto");
const { db } = require("../src/database/db");
const bank = require("../src/economy/bank");
const inv = require("../src/inventory/inventory");
const company = require("../src/company/company");
const invoices = require("../src/farm/invoices");
const roads = require("../src/taxi/roads");
const taxi = require("../src/taxi/taxi");
const { weekStart, monthStart } = require("../src/planning/dates");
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
const A = { x: 494.5, y: 515.2, name: "Downtown" };
const B = { x: 492.8, y: 473.9, name: "Crosstown" };
let server, base, taxiId;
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
    const res = await fetch(`${base}/api${url}`, { method, headers: { cookie: login(who), "content-type": "application/json", origin: "http://localhost:5173" }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, body: await res.json() };
}
const phone = (who, method, url = "", body = undefined) => call(who, method, `/taxi${url}`, body);
const desk = (who, method, url = "", body = undefined) => call(who, method, `/panel/taxi/${taxiId}${url}`, body);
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
const buckme = (who) => db.prepare("SELECT current_balance AS n FROM players WHERE discord_id = ?").get(who).n;
async function orderOne(who, from = A, to = B) {
    const q = await ok(phone(who, "POST", "/quote", { from, to }));
    return (await ok(phone(who, "POST", "/rides", { from, to, total: q.price }))).home.ride;
}
async function fullRide(driver, client, from = A, to = B) {
    const ride = await orderOne(client, from, to);
    for (const op of ["accept", "start", "finish"]) await ok(desk(driver, "POST", `/rides/${ride.id}/${op}`));
    await ok(phone(client, "POST", `/rides/${ride.id}/pay`));
    return ride;
}

test.before(async () => {
    for (const p of ["BOSS", "D1", "D2", "CLIENT", "CLIENT2", "OTHER"]) {
        inv.createCharacter({ discordId: p, firstName: p, lastName: "Test", nationality: "Américaine", sex: "Homme", birthplace: "Vice City", age: 30, photo: null });
        bank.createPlayer({ discordId: p, firstName: p, lastName: "Test" });
        db.prepare("UPDATE players SET buckme_unlocked = 1, current_balance = 5000000 WHERE discord_id = ?").run(p);
    }
    taxiId = company.createCompany({ bossId: "BOSS", name: "Rydeme", staffId: "S", sector: "taxi" }).id;
    for (const d of ["D1", "D2"]) company.hire({ bossId: "BOSS", employeeId: d });
    server = createApiServer(client).listen(0);
    await new Promise((r) => server.once("listening", r));
    base = `http://127.0.0.1:${server.address().port}`;
});
test.after(() => server.close());

test("distance : par la route, la même dans les deux sens, jamais plus courte que la ligne droite", () => {
    const there = roads.route(A, B);
    const straight = Math.hypot(A.x - B.x, A.y - B.y) * roads.METERS;
    assert.ok(there.meters >= straight * 0.99 && there.meters < straight * 3, `${there.meters} m pour ${straight} m`);
    assert.ok(Math.abs(there.meters - roads.route(B, A).meters) <= 2);
    assert.deepStrictEqual([there.line[0], there.line.at(-1)], [[A.x, A.y], [B.x, B.y]]);
    assert.strictEqual(roads.route(A, { x: 1020, y: 1020 }), null);
});

test("semaine et mois commencent à minuit, heure de Paris", () => {
    const now = Date.parse("2026-12-25T12:00:00Z");              // vendredi
    assert.strictEqual(new Date(weekStart(now)).toISOString(), "2026-12-20T23:00:00.000Z");
    assert.strictEqual(new Date(monthStart(now)).toISOString(), "2026-11-30T23:00:00.000Z");
    assert.strictEqual(weekStart(Date.parse("2026-12-27T12:00:00Z")), weekStart(now));    // dimanche : même semaine
});

test("commander : compagnie ouverte et chauffeur en service obligatoires", async () => {
    await refused(phone("CLIENT", "POST", "/quote", { from: A, to: B }), /fermé/);
    await refused(desk("OTHER", "GET"), /./);
    const out = await ok(desk("D1", "POST", "/duty", { on: true }));
    assert.ok(out.taxi.duty.on);
    assert.ok(company.getCompany(taxiId).is_open);
    await ok(desk("D1", "POST", "/duty", { on: false }));
    const q = await ok(phone("CLIENT", "POST", "/quote", { from: A, to: B }));
    assert.strictEqual(q.price, Math.max(20, Math.round(10 + 12 * q.meters / 1000)));
    await refused(phone("CLIENT", "POST", "/rides", { from: A, to: B, total: q.price }), /Aucun chauffeur/);
    await ok(desk("D1", "POST", "/duty", { on: true }));
    await refused(phone("CLIENT", "POST", "/rides", { from: A, to: B, total: 1 }), /tarif/);
    await refused(phone("CLIENT", "POST", "/quote", { from: A, to: A }), /pied/);
    await refused(phone("CLIENT", "POST", "/quote", { from: A, to: { x: "a", y: 2 } }), /destination/);
    await refused(phone("D1", "POST", "/rides", { from: A, to: B, total: q.price }), /en service/);
});

test("une course complète : facture, caisse, part du chauffeur, note", async () => {
    await ok(desk("D2", "POST", "/duty", { on: true }));
    const ride = await orderOne("CLIENT");
    await refused(phone("CLIENT", "POST", "/rides", { from: A, to: B, total: ride.price }), /déjà une course/);
    assert.strictEqual((await ok(desk("D2", "GET"))).waiting[0].id, ride.id);
    await ok(desk("D1", "POST", `/rides/${ride.id}/accept`));
    await refused(desk("D2", "POST", `/rides/${ride.id}/accept`), /autre chauffeur/);
    await refused(desk("D2", "POST", `/rides/${ride.id}/start`), /pas la tienne/);
    await refused(desk("D1", "POST", `/rides/${ride.id}/finish`), /pas là/);
    await refused(desk("D1", "POST", "/duty", { on: false }), /Termine/);
    await ok(desk("D1", "POST", `/rides/${ride.id}/arrive`));
    await ok(desk("D1", "POST", `/rides/${ride.id}/start`));
    await refused(phone("CLIENT", "POST", `/rides/${ride.id}/cancel`), /à bord/);
    await ok(desk("D1", "POST", `/rides/${ride.id}/finish`));
    const home = await ok(phone("CLIENT", "GET"));
    assert.strictEqual(home.past[0].status, "billed");
    await refused(phone("CLIENT", "POST", "/rides", { from: A, to: B, total: ride.price }), /Paie d'abord/);
    await refused(phone("OTHER", "POST", `/rides/${ride.id}/pay`), /introuvable/);
    const [client, driver, funds] = [buckme("CLIENT"), buckme("D1"), invoices.balanceOf(taxiId)];
    await ok(phone("CLIENT", "POST", `/rides/${ride.id}/pay`));
    const share = Math.floor(ride.price * 0.4);
    assert.strictEqual(buckme("CLIENT"), client - ride.price * 100);
    assert.strictEqual(buckme("D1"), driver + share * 100);
    assert.strictEqual(invoices.balanceOf(taxiId), funds + (ride.price - share) * 100);
    await refused(phone("CLIENT", "POST", `/rides/${ride.id}/pay`), /déjà payée/);
    await refused(phone("CLIENT", "POST", `/rides/${ride.id}/rate`, { stars: 9 }), /1 à 5/);
    await ok(phone("CLIENT", "POST", `/rides/${ride.id}/rate`, { stars: 5 }));
    await refused(phone("CLIENT", "POST", `/rides/${ride.id}/rate`, { stars: 1 }), /déjà noté/);
});

test("compteur : le chauffeur place les deux points et la course commence", async () => {
    const q = await ok(desk("D2", "POST", "/quote", { from: B, to: A }));
    await refused(desk("D2", "POST", "/rides", { clientId: "D2", from: B, to: A, total: q.price }), /toi-même/);
    const out = await ok(desk("D2", "POST", "/rides", { clientId: "CLIENT2", from: B, to: A, total: q.price }));
    assert.strictEqual(out.taxi.ride.status, "started");
    await ok(desk("D2", "POST", `/rides/${out.taxi.ride.id}/finish`));
    // Facture annulée depuis la caisse : la course aussi
    const { invoice_id } = db.prepare("SELECT invoice_id FROM taxi_rides WHERE id = ?").get(out.taxi.ride.id);
    invoices.cancel({ actorId: "BOSS", companyId: taxiId, invoiceId: invoice_id });
    assert.strictEqual(db.prepare("SELECT status FROM taxi_rides WHERE id = ?").get(out.taxi.ride.id).status, "cancelled");
});

test("chauffeur parti : sa course repart en attente ; sans réponse, elle s'annule", async () => {
    const ride = await orderOne("CLIENT2");
    await ok(desk("D2", "POST", `/rides/${ride.id}/accept`));
    db.prepare("DELETE FROM taxi_duty WHERE discord_id = 'D2'").run();
    assert.strictEqual((await ok(phone("CLIENT2", "GET"))).ride.status, "pending");
    db.prepare("UPDATE taxi_rides SET step_at = ? WHERE id = ?").run(Date.now() - taxi.WAIT_MS - 1000, ride.id);
    const home = await ok(phone("CLIENT2", "GET"));
    assert.strictEqual(home.ride, null);
    assert.match(home.past[0].reason, /Aucun chauffeur/);
});

test("tarifs : la direction seulement, et ils changent le prix", async () => {
    await refused(desk("D1", "POST", "/fares", { values: { per_km: 50 } }), /./);
    await refused(desk("BOSS", "POST", "/fares", { values: { share: 100 } }), /entre 0 et 90/);
    await refused(desk("BOSS", "POST", "/fares", { values: { base: "" } }), /nombre entier/);
    await ok(desk("BOSS", "POST", "/fares", { values: { per_km: 50 } }));
    const q = await ok(phone("CLIENT", "POST", "/quote", { from: A, to: B }));
    assert.strictEqual(q.price, Math.max(20, Math.round(10 + 50 * q.meters / 1000)));
});

test("classement : le meilleur coursier en tête, pour la direction", async () => {
    await ok(desk("D2", "POST", "/duty", { on: true }));
    await fullRide("D2", "CLIENT2");
    await fullRide("D2", "CLIENT2");
    await refused(desk("D1", "GET", "/ranking"), /./);
    const board = await ok(desk("BOSS", "GET", "/ranking"));
    assert.deepStrictEqual(board.week.map((d) => [d.id, d.rides]), [["D2", 2], ["D1", 1], ["BOSS", 0]]);
    assert.strictEqual(board.week[1].stars, 5);
    const tablet = await ok(call("BOSS", "GET", `/panel/trade/${taxiId}`));
    assert.strictEqual(tablet.taxi.best.rides, 2);
    const own = await ok(call("D1", "GET", `/panel/trade/${taxiId}`));
    assert.strictEqual(own.taxi.best, null);
    // Une course de l'an dernier ne compte que dans « depuis le début »
    db.prepare("UPDATE taxi_rides SET closed_at = 1 WHERE driver_id = 'D2' AND status = 'paid'").run();
    const later = await ok(desk("BOSS", "GET", "/ranking"));
    assert.strictEqual(later.week[0].id, "D1");
    assert.strictEqual(later.all[0].id, "D2");
});

test("le patron qui conduit : tout reste dans la caisse", async () => {
    await ok(desk("BOSS", "POST", "/duty", { on: true }));
    const funds = invoices.balanceOf(taxiId);
    const ride = await fullRide("BOSS", "CLIENT2");
    assert.strictEqual(invoices.balanceOf(taxiId), funds + ride.price * 100);
});
