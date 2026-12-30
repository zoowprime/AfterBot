// AfterPad : achat, données communes avec le téléphone, vol, mode perdu. node --test tests/
process.env.DATABASE_PATH = ":memory:";
const test = require("node:test");
const assert = require("node:assert");
const crypto = require("crypto");
const { db } = require("../src/database/db");
const bank = require("../src/economy/bank");
const inv = require("../src/inventory/inventory");
const tablets = require("../src/phone/tablets");
const { createApiServer } = require("../src/api/server");

const member = (id) => ({ id, username: id, displayName: id, avatar: null, roles: new Set() });
const client = {
    config: { discord: { clientId: "1" }, api: { port: 0, phoneUrl: "http://localhost:5173", clientSecret: "x" } },
    panelDirectory: { isWhitelisted: async () => true, staffGrade: async () => null, member: async (id) => member(id), search: async () => [] }
};
let server, base;

function login(discordId) {
    const token = crypto.randomBytes(8).toString("hex");
    db.prepare("INSERT INTO sessions (token_hash, discord_id, expires_at) VALUES (?, ?, ?)")
        .run(crypto.createHash("sha256").update(token).digest("hex"), discordId, Date.now() + 60000);
    require("../src/session/presence").checkIn(discordId);
    return `ap_session=${token}`;
}
async function call(cookie, method, url, body) {
    const res = await fetch(base + url, {
        method, headers: { cookie, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined
    });
    return { status: res.status, body: await res.json() };
}
function player(id, dollars = 0) {
    inv.createCharacter({ discordId: id, firstName: id, lastName: "Test", nationality: "Américaine", sex: "Femme", birthplace: "Vice City", age: 30, photo: null });
    const p = bank.createPlayer({ discordId: id, firstName: id, lastName: "Test" }).player;
    if (dollars) {
        bank.setBuckmeUnlocked(id, true);
        bank.staffMove({ accountNumber: p.account_number, amountCents: dollars * 100, credit: true });
    }
    return p;
}
const slotOf = (id, prefix) => inv.getSlots(id).find((s) => s.item_id.startsWith(prefix));

test.before(async () => {
    server = createApiServer(client).listen(0);
    await new Promise((r) => server.once("listening", r));
    base = `http://127.0.0.1:${server.address().port}`;
});
test.after(() => { server.closeAllConnections(); server.close(); });

test("achat : payé une fois, dans l'inventaire, refusé sans argent ou sans place", async () => {
    player("Ana", 2000); player("Pau");
    const c = login("Ana"), p = login("Pau");
    assert.equal((await call(c, "GET", "/api/tablet")).body.tablet, null);
    assert.equal((await call(p, "POST", "/api/tablet/buy", { pay: "cash", color: "minuit" })).status, 400);
    assert.equal((await call(p, "POST", "/api/tablet/buy", { pay: "buckme", color: "minuit" })).status, 400);
    assert.equal((await call(c, "POST", "/api/tablet/buy", { pay: "buckme", color: "rouge" })).status, 400);
    assert.equal(bank.getPlayer("Ana").current_balance, 2000_00);

    const r = await call(c, "POST", "/api/tablet/buy", { pay: "buckme", color: "lilas" });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual([r.body.tablet.held, r.body.tablet.color, r.body.buckme], [true, "lilas", (2000 - tablets.PRICE) * 100]);
    const item = (await call(c, "GET", "/api/panel/inventory")).body.items.find((i) => i.tablet);
    assert.deepEqual([item.name, item.icon, item.weight, item.tablet.own], ["Mon AfterPad", "afterpad", 450, true]);
    assert.equal((await call(c, "GET", "/api/panel/me")).body.session.tablet.id, r.body.tablet.id);
    assert.match((await call(c, "POST", "/api/tablet/buy", { pay: "buckme", color: "lilas" })).body.error, /déjà/);

    // Inventaire plein : rien n'est débité
    player("Ful", 2000);
    const f = login("Ful");
    await call(f, "GET", "/api/me");
    while (inv.getSlots("Ful").length < 15) inv.staffAdd({ discordId: "Ful", itemId: "lunettes_soleil", quantity: 1 });
    assert.match((await call(f, "POST", "/api/tablet/buy", { pay: "buckme", color: "minuit" })).body.error, /plein/);
    assert.equal(bank.getPlayer("Ful").current_balance, 2000_00);
    assert.equal(tablets.stateOf("Ful"), null);
});

test("mêmes données que le téléphone, prévenues en direct ; marche sans le téléphone", async () => {
    const p = player("Syn", 2000); player("Vol");
    const c = login("Syn");
    await call(c, "GET", "/api/me");
    const { tablet } = (await call(c, "POST", "/api/tablet/buy", { pay: "buckme", color: "minuit" })).body;
    const url = `/api/t/${tablet.id}`;
    const me = (await call(c, "GET", `${url}/me`)).body;
    assert.deepEqual([me.player.phone, me.own], [p.phone_number, true]);

    const first = (await call(c, "GET", "/api/live")).body;
    await call(c, "POST", `${url}/phone/state`, { key: "afterphone.system.theme", value: "\"dark\"", from: "pad" });
    const events = (await call(c, "GET", `/api/live?boot=${first.boot}&after=${first.cursor}`)).body.events;
    assert.deepEqual(events.map((e) => [e.type, e.data]), [["phoneState", { key: "afterphone.system.theme", from: "pad" }]]);
    await call(c, "POST", "/api/phone/state", { key: "afterphone.system.silent", value: "true" });
    assert.deepEqual((await call(c, "GET", "/api/phone/state?key=afterphone.system.theme")).body.state, { "afterphone.system.theme": "\"dark\"" });
    assert.equal(Object.keys((await call(c, "GET", `${url}/phone/state`)).body.state).length, 2);

    inv.give({ fromId: "Syn", toId: "Vol", slotId: slotOf("Syn", "afterphone:").id, quantity: 1 });
    assert.equal((await call(c, "GET", "/api/buckme")).body.code, "phone_lost");
    assert.equal((await call(c, "GET", `${url}/buckme`)).status, 200);
});

test("vol : le voleur l'ouvre sans le code, le propriétaire la verrouille, la réactive ou la remplace", async () => {
    const p = player("Vic", 5000); player("Tim");
    const cv = login("Vic"), ct = login("Tim");
    await call(cv, "GET", "/api/me");
    await call(ct, "GET", "/api/me");
    const { tablet } = (await call(cv, "POST", "/api/tablet/buy", { pay: "buckme", color: "ocean" })).body;
    const url = `/api/t/${tablet.id}`;
    await call(cv, "POST", "/api/phone/state", { key: "afterphone.system.passcode", value: "\"1234\"" });
    assert.equal((await call(ct, "GET", `${url}/me`)).body.code, "handset_gone", "pas sur lui");
    inv.give({ fromId: "Vic", toId: "Tim", slotId: slotOf("Vic", "afterpad:").id, quantity: 1 });

    assert.equal((await call(cv, "GET", `${url}/me`)).body.code, "handset_gone");
    const me = (await call(ct, "GET", `${url}/me`)).body;
    assert.deepEqual([me.player.phone, me.own], [p.phone_number, false]);
    assert.deepEqual((await call(ct, "GET", `${url}/phone/state`)).body.state, {}, "pas le code");
    assert.equal((await call(ct, "POST", `${url}/tablet/buy`, { pay: "buckme", color: "ocean" })).status, 403);
    assert.equal((await call(ct, "POST", `${url}/tablet/lock`, { locked: false })).status, 403);

    assert.equal((await call(cv, "POST", "/api/tablet/lock", { locked: true })).body.tablet.locked, true);
    assert.match((await call(ct, "GET", `${url}/me`)).body.error, /verrouillé/);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM sessions WHERE token_hash LIKE '%:t%'").get().n, 0);
    await call(cv, "POST", "/api/tablet/lock", { locked: false });
    assert.equal((await call(ct, "GET", `${url}/me`)).status, 200);

    assert.equal((await call(cv, "POST", "/api/tablet/buy", { pay: "buckme", color: "argent" })).body.tablet.held, true);
    assert.match((await call(ct, "GET", `${url}/me`)).body.error, /bloqué/);
    assert.equal(slotOf("Tim", "afterpad:").item.name, "AfterPad bloqué");
});

test("staff : don, puis remise à zéro ; fermé hors session", async () => {
    player("Sta");
    const c = login("Sta");
    await call(c, "GET", "/api/me");
    inv.staffAdd({ discordId: "Sta", itemId: "afterpad", quantity: 1 });
    assert.throws(() => inv.staffAdd({ discordId: "Sta", itemId: "afterpad", quantity: 1 }), /déjà son AfterPad/);
    const url = `/api/t/${tablets.stateOf("Sta").id}`;
    assert.equal((await call(c, "GET", `${url}/messages`)).status, 200);
    require("../src/session/presence").checkOut("Sta");
    assert.equal((await call(c, "GET", `${url}/messages`)).body.code, "not_in_session");
    bank.resetPlayer("Sta");
    assert.equal(tablets.stateOf("Sta"), null);
    assert.equal(slotOf("Sta", "afterpad:"), undefined);
});

test("appel : l'autre écran arrête de sonner", async () => {
    const a = player("Cal"), b = player("Rep");
    const ca = login("Cal"), cb = login("Rep");
    await call(ca, "GET", "/api/live");
    const live = (await call(cb, "GET", "/api/live")).body;
    const { callId } = (await call(ca, "POST", "/api/calls", { number: b.phone_number })).body;
    assert.ok(callId && a);
    await call(cb, "POST", `/api/calls/${callId}/answer`);
    const kinds = (await call(cb, "GET", `/api/live?boot=${live.boot}&after=${live.cursor}`)).body.events.map((e) => e.data.kind);
    assert.deepEqual(kinds, ["incoming", "elsewhere"]);
    await call(cb, "POST", `/api/calls/${callId}/end`);
});
