// Tests du serveur du téléphone : node --test tests/
process.env.DATABASE_PATH = ":memory:";
const test = require("node:test");
const assert = require("node:assert");
const crypto = require("crypto");
const { db } = require("../src/database/db");
const bank = require("../src/economy/bank");
const { createApiServer } = require("../src/api/server");

const client = { config: { discord: { clientId: "1" }, api: { port: 0, phoneUrl: "http://localhost:5173", clientSecret: "x" } } };
let server, base;

function login(discordId) {
    const token = crypto.randomBytes(8).toString("hex");
    db.prepare("INSERT INTO sessions (token_hash, discord_id, expires_at) VALUES (?, ?, ?)")
        .run(crypto.createHash("sha256").update(token).digest("hex"), discordId, Date.now() + 60000);
    require("../src/session/presence").checkIn(discordId); // le joueur est pointé « en jeu »
    return `ap_session=${token}`;
}

async function call(cookie, method, url, body, origin = "http://localhost:5173") {
    const res = await fetch(base + url, {
        method,
        headers: { cookie, "content-type": "application/json", origin },
        body: body ? JSON.stringify(body) : undefined
    });
    return { status: res.status, body: await res.json() };
}

test.before(async () => {
    server = createApiServer(client).listen(0);
    await new Promise((r) => server.once("listening", r));
    base = `http://127.0.0.1:${server.address().port}`;
});
test.after(() => server.close());

test("parcours complet", async () => {
    const a = bank.createPlayer({ discordId: "A", firstName: "Ana", lastName: "Diaz" }).player;
    const b = bank.createPlayer({ discordId: "B", firstName: "Bob", lastName: "Lee" }).player;
    const ca = login("A"), cb = login("B");

    assert.equal((await call("", "GET", "/api/me")).status, 401);
    assert.equal((await call(ca, "GET", "/api/me")).body.player.phone, a.phone_number);
    assert.equal((await call(ca, "GET", "/api/buckme")).body.unlocked, false);

    bank.setBuckmeUnlocked("A", true); bank.setBuckmeUnlocked("B", true);
    bank.staffMove({ accountNumber: a.account_number, amountCents: 1000_00, credit: true });

    let r = await call(ca, "POST", "/api/buckme/transfer", { toAccount: b.account_number, amountCents: 250_00, note: "café" });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.currentBalance, 750_00);
    r = await call(cb, "GET", "/api/buckme");
    assert.equal(r.body.currentBalance, 250_00);
    assert.equal(r.body.transactions[0].label, "Ana Diaz");

    r = await call(ca, "POST", "/api/buckme/transfer", { toAccount: b.account_number, amountCents: 99999_00 });
    assert.equal(r.status, 400); assert.match(r.body.error, /Solde insuffisant/);

    r = await call(ca, "POST", "/api/buckme/transfer", { toAccount: b.account_number, amountCents: 1 }, "https://evil.example");
    assert.equal(r.status, 403);

    r = await call(ca, "GET", `/api/accounts/${b.account_number}`);
    assert.equal(r.body.name, "Bob Lee");

    // Pro
    const { code, company } = bank.createCompany({ name: "Garage", ownerId: "A" });
    r = await call(ca, "GET", "/api/pro");
    assert.deepEqual([r.body.hasCompany, r.body.unlocked, r.body.company], [true, false, undefined]);
    assert.equal((await call(ca, "POST", "/api/pro/members", { phone: b.phone_number })).status, 403);
    r = await call(ca, "POST", "/api/pro/unlock", { code: code === "123456" ? "654321" : "123456" });
    assert.equal(r.status, 400);
    r = await call(ca, "POST", "/api/pro/unlock", { code });
    assert.equal(r.body.unlocked, true); assert.equal(r.body.company.accountNumber, company.account_number);
    r = await call(ca, "POST", "/api/pro/members", { phone: b.phone_number });
    assert.equal(r.body.members.length, 1);
    r = await call(cb, "GET", "/api/pro");
    assert.equal(r.body.role, "member"); assert.equal(r.body.unlocked, true);
    r = await call(cb, "DELETE", `/api/pro/members/A`);
    assert.equal(r.status, 400);
});

test("lien de connexion personnel : une seule fois", async () => {
    const { createLoginLink } = require("../src/api/loginLinks");
    bank.createPlayer({ discordId: "L", firstName: "Lia", lastName: "Mor" });
    const link = createLoginLink("http://localhost:5173", "L");
    const path = new URL(link).pathname + new URL(link).search;
    let res = await fetch(base + path, { redirect: "manual" });
    assert.equal(res.headers.get("location"), "http://localhost:5173/?login=ok");
    const cookie = res.headers.get("set-cookie").split(";")[0];
    const me = await fetch(base + "/api/me", { headers: { cookie } }).then((r) => r.json());
    assert.equal(me.player.firstName, "Lia");
    res = await fetch(base + path, { redirect: "manual" });
    assert.equal(res.headers.get("location"), "http://localhost:5173/?login=link_expired");
});

test("nouveau joueur / reset : le téléphone refait la configuration une seule fois", async () => {
    bank.createPlayer({ discordId: "R", firstName: "Rex", lastName: "Doe" });
    let cookie = login("R");
    let me = await call(cookie, "GET", "/api/me");
    assert.equal(me.body.player.phoneClaimed, false);
    const claim = await call(cookie, "POST", "/api/me/claim");
    assert.equal(claim.status, 200);
    me = await call(cookie, "GET", "/api/me");
    assert.equal(me.body.player.phoneClaimed, true);

    // Reset par le staff : déconnecté, puis nouveau joueur à reconfigurer
    bank.resetPlayer("R");
    assert.equal((await call(cookie, "GET", "/api/me")).status, 401);
    bank.createPlayer({ discordId: "R", firstName: "Rex", lastName: "Doe" });
    cookie = login("R");
    me = await call(cookie, "GET", "/api/me");
    assert.equal(me.body.player.phoneClaimed, false);
});
