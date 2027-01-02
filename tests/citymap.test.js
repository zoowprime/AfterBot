// Tests de la carte de Leonida (icônes, droits, photos) : node --test tests/citymap.test.js
process.env.DATABASE_PATH = ":memory:";
const test = require("node:test");
const assert = require("node:assert");
const crypto = require("crypto");
const { db } = require("../src/database/db");
const inv = require("../src/inventory/inventory");
const company = require("../src/company/company");
const jobs = require("../src/company/jobs");
const presence = require("../src/session/presence");
const factions = require("../src/illegal/factions");
const { TABLET } = require("../src/illegal/illegal");
const { createApiServer } = require("../src/api/server");

const client = {
    config: { discord: { clientId: "1" }, api: { port: 0, phoneUrl: "http://localhost:5173", clientSecret: "x" }, channels: {} },
    panelDirectory: {
        isWhitelisted: async () => true, staffGrade: async (id) => (id === "MODO" ? "moderateur" : null),
        member: async (id) => ({ id, username: id, displayName: id, avatar: null, roles: new Set() }), search: async () => []
    }
};
const ORIGIN = "http://localhost:5173";
const cookies = {};
let server, base, shop;
function login(who) {
    if (cookies[who]) return cookies[who];
    const token = crypto.randomBytes(8).toString("hex");
    db.prepare("INSERT INTO sessions (token_hash, discord_id, expires_at) VALUES (?, ?, ?)").run(crypto.createHash("sha256").update(token).digest("hex"), who, Date.now() + 600000);
    return (cookies[who] = `ap_session=${token}`);
}
async function call(who, url = "", body) {
    const res = await fetch(`${base}/api/panel/map${url}`, {
        method: body ? "POST" : "GET", headers: { cookie: login(who), "content-type": Buffer.isBuffer(body) ? "image/jpeg" : "application/json", origin: ORIGIN },
        body: body && (Buffer.isBuffer(body) ? body : JSON.stringify(body))
    });
    return { status: res.status, body: await res.json() };
}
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
const person = (id, first) => inv.createCharacter({ discordId: id, firstName: first, lastName: "Test", sex: "H", age: 30, nationality: "USA", birthplace: "Vice City" });

test.before(async () => {
    server = createApiServer(client).listen(0);
    await new Promise((r) => server.once("listening", r));
    base = `http://127.0.0.1:${server.address().port}`;
    for (const [id, name] of [["BOSS", "Paula"], ["EMP", "Emile"], ["OTHER", "Oscar"]]) person(id, name);
    shop = company.createCompany({ bossId: "BOSS", name: "Burger Bay", staffId: "MODO", sector: "fastfood" });
    company.hire({ bossId: "BOSS", employeeId: "EMP" });
    company.createCompany({ bossId: "OTHER", name: "Auto Vice", staffId: "MODO", sector: "garage" });
});
test.after(() => server.close());

test("le patron place son entreprise, avec le nom et le statut de l'entreprise", async () => {
    assert.strictEqual(presence.isActive("BOSS"), false); // la carte s'ouvre aussi hors session
    const before = await ok(call("BOSS"));
    assert.deepStrictEqual(before.mine, { link: `company:${shop.id}`, name: "Burger Bay", category: "food", activity: shop.activity, pointId: null });
    assert.deepStrictEqual([before.staff, before.companies], [false, []]);
    const link = `company:${shop.id}`;
    await refused(call("EMP", "/points", { link, x: 500, y: 500 }), /patron/);
    await refused(call("OTHER", "/points", { link, x: 500, y: 500 }), /patron/);
    await refused(call("BOSS", "/points", { link: "bank", x: 500, y: 500 }), /patron/);
    await refused(call("BOSS", "/points", { name: "Ma planque", category: "bar", x: 500, y: 500 }), /staff/);
    await refused(call("BOSS", "/points", { link, category: "police", x: 500, y: 500 }), /réservée/);
    await refused(call("BOSS", "/points", { link, x: 5000, y: 500 }), /endroit/);
    await refused(call("BOSS", "/points", { link, x: null, y: 500 }), /endroit/);
    const out = await ok(call("BOSS", "/points", { link, name: "Faux nom", description: "  Les meilleurs burgers.  ", x: 500.123, y: 510 }));
    const point = out.map.points[0];
    assert.deepStrictEqual([point.name, point.state, point.category, point.description, point.x, point.canEdit], ["Burger Bay", "closed", "food", "Les meilleurs burgers.", 500.12, true]);
    await refused(call("BOSS", "/points", { link, x: 1, y: 1 }), /déjà sur la carte/);

    jobs.setOpen("EMP", shop.id, true);
    company.renameCompany({ companyId: shop.id, name: "Burger Beach", staffId: "MODO" });
    const seen = (await ok(call("EMP"))).points[0];
    assert.deepStrictEqual([seen.name, seen.state, seen.canEdit], ["Burger Beach", "open", false]);
});

test("photo du bâtiment : le contenu est vérifié, seuls le patron et le staff l'envoient", async () => {
    const id = (await ok(call("BOSS"))).points[0].id;
    const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), crypto.randomBytes(900_000)]);
    await refused(call("EMP", `/points/${id}/photo`, jpeg), /patron/);
    await refused(call("BOSS", `/points/${id}/photo`, Buffer.from("<script>alert(1)</script>")), /image/);
    assert.strictEqual((await call("BOSS", `/points/${id}/photo`, Buffer.concat([jpeg, Buffer.alloc(3_000_000)]))).status, 413);
    const { map } = await ok(call("BOSS", `/points/${id}/photo`, jpeg));
    const res = await fetch(`${base}${map.points[0].photo}`, { headers: { cookie: login("OTHER") } });
    assert.strictEqual(res.headers.get("content-type"), "image/jpeg");
    assert.ok(Buffer.from(await res.arrayBuffer()).equals(jpeg));
    assert.strictEqual((await fetch(`${base}${map.points[0].photo}`)).status, 401);
    assert.strictEqual((await ok(call("MODO", `/points/${id}/photo/remove`, {}))).map.points[0].photo, null);
});

test("le staff gère tout : lieux libres, entreprises, lieux du jeu", async () => {
    const start = await ok(call("MODO"));
    assert.strictEqual(start.staff, true);
    assert.deepStrictEqual(start.companies.map((c) => c.name), ["Auto Vice"]);
    await refused(call("MODO", "/points", { name: "X", category: "police", x: 1, y: 1 }), /nom/);
    await refused(call("MODO", "/points", { name: "Mairie", category: "licorne", x: 1, y: 1 }), /icône/);
    const { id, map } = await ok(call("MODO", "/points", { name: "Mairie", category: "government", state: "open", x: 472, y: 568 }));
    assert.strictEqual(map.points.find((p) => p.id === id).state, "open");
    await refused(call("BOSS", `/points/${id}`, { name: "Pris !" }), /staff/);
    await refused(call("BOSS", `/points/${id}/delete`, {}), /staff/);
    const moved = (await ok(call("MODO", `/points/${id}`, { x: 480, y: 570 }))).map.points.find((p) => p.id === id);
    assert.deepStrictEqual([moved.x, moved.name, moved.category], [480, "Mairie", "government"]);
    // Le staff donne une icône officielle ; le patron peut ensuite changer le reste sans la perdre
    const burger = map.points[0].id;
    await ok(call("MODO", `/points/${burger}`, { category: "hospital" }));
    await ok(call("BOSS", `/points/${burger}`, { category: "hospital", description: "Clinique" }));
    await refused(call("MODO", "/points", { link: "bank", x: 490, y: 515 }), /existe plus|entreprise/);

    await refused(call("BOSS", "/hidden", { id: "bank-001", on: true }), /staff/);
    assert.deepStrictEqual((await ok(call("MODO", "/hidden", { id: "bank-001", on: true, name: "Fleeca" }))).map.hidden, ["bank-001"]);
    assert.deepStrictEqual((await ok(call("MODO", "/hidden", { id: "bank-001", on: false }))).map.hidden, []);
    assert.ok(db.prepare("SELECT COUNT(*) AS n FROM staff_actions WHERE action = 'map'").get().n >= 5);
});

test("entreprise supprimée : son icône et sa photo partent avec elle", async () => {
    const id = (await ok(call("BOSS"))).mine.pointId;
    await ok(call("BOSS", `/points/${id}/photo`, Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(50)])));
    company.deleteCompany({ companyId: shop.id, staffId: "MODO", reason: "test" });
    const after = await ok(call("BOSS"));
    assert.strictEqual(after.mine, null);
    assert.ok(!after.points.some((p) => p.id === id));
    assert.strictEqual(db.prepare("SELECT COUNT(*) AS n FROM map_photos").get().n, 0);
    await refused(call("BOSS", `/points/${id}`, { description: "x" }), /plus sur la carte/);
});

test("territoires : dessinés par le staff, invisibles pour un joueur sans groupe", async () => {
    const ring = [[480, 480], [500.126, 480], [500, 500], [480, 500]];
    inv.staffAdd({ discordId: "EMP", itemId: TABLET, quantity: 1, staffId: "MODO" });
    const gang = factions.create({ discordId: "EMP", name: "Los Santeros" });
    const zone = { name: "  Little   Cuba ", color: "#FF2F7D", factionId: gang.id, ring };
    await refused(call("EMP", "/territories", zone), /staff/);
    await refused(call("MODO", "/territories", { ...zone, name: "" }), /nom/);
    await refused(call("MODO", "/territories", { ...zone, color: "red;" }), /couleur/);
    await refused(call("MODO", "/territories", { ...zone, factionId: 999 }), /groupe/);
    await refused(call("MODO", "/territories", { ...zone, ring: ring.slice(0, 2) }), /3 points/);
    await refused(call("MODO", "/territories", { ...zone, ring: [...ring, [2000, 1]] }), /dehors/);
    await refused(call("MODO", "/territories", { ...zone, ring: [...ring, ["1", 1]] }), /dehors/);
    const { id, map } = await ok(call("MODO", "/territories", zone));
    assert.deepStrictEqual(map.groups, [{ id: gang.id, name: "Los Santeros" }]);
    assert.deepStrictEqual(map.territories, [{ id, name: "Little Cuba", color: "#ff2f7d", factionId: gang.id, group: "Los Santeros", ring: [[480, 480], [500.13, 480], [500, 500], [480, 500]] }]);

    // Membre d'un groupe : les zones, sans la liste des groupes. Les autres : aucune trace dans la réponse
    const member = await ok(call("EMP"));
    assert.deepStrictEqual([member.territories.length, member.groups], [1, undefined]);
    for (const who of ["BOSS", "OTHER"]) {
        const seen = await ok(call(who));
        assert.ok(!("territories" in seen) && !("groups" in seen));
        assert.doesNotMatch(JSON.stringify(seen), /Little Cuba|Los Santeros/);
    }

    await refused(call("EMP", `/territories/${id}`, { name: "À nous" }), /staff/);
    await refused(call("EMP", `/territories/${id}/delete`, {}), /staff/);
    const renamed = (await ok(call("MODO", `/territories/${id}`, { name: "Cuba" }))).map.territories[0];
    assert.deepStrictEqual([renamed.name, renamed.color, renamed.group, renamed.ring.length], ["Cuba", "#ff2f7d", "Los Santeros", 4]);

    // Groupe dissous : la zone reste sans groupe, et l'ancien membre ne la voit plus
    factions.dissolve({ actorId: "EMP", confirmName: "Los Santeros" });
    assert.ok(!("territories" in (await ok(call("EMP")))));
    const orphan = (await ok(call("MODO"))).territories[0];
    assert.deepStrictEqual([orphan.group, orphan.factionId], ["", null]);
    assert.deepStrictEqual((await ok(call("MODO", `/territories/${id}/delete`, {}))).map.territories, []);
    await refused(call("MODO", `/territories/${id}`, { name: "Cuba" }), /plus sur la carte/);
});
