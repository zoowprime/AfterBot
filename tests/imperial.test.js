// Tests Buck Me Imperial : accès client, banquier, journal d'audit. node --test tests/
process.env.DATABASE_PATH = ":memory:";
const test = require("node:test");
const assert = require("node:assert");
const crypto = require("crypto");
const { db } = require("../src/database/db");
const bank = require("../src/economy/bank");
const imperial = require("../src/economy/imperial");
const { createApiServer } = require("../src/api/server");
const command = require("../src/commands/imperial");

const client = { config: { discord: { clientId: "1" }, api: { port: 0, phoneUrl: "http://localhost:5173", clientSecret: "x" } } };
let server, base;

function login(discordId) {
    const token = crypto.randomBytes(8).toString("hex");
    db.prepare("INSERT INTO sessions (token_hash, discord_id, expires_at) VALUES (?, ?, ?)")
        .run(crypto.createHash("sha256").update(token).digest("hex"), discordId, Date.now() + 60000);
    return `ap_session=${token}`;
}

async function call(cookie, method, url, body) {
    const res = await fetch(base + url, {
        method,
        headers: { cookie, "content-type": "application/json", origin: "http://localhost:5173" },
        body: body ? JSON.stringify(body) : undefined
    });
    return { status: res.status, body: await res.json() };
}

const staff = { id: "900", name: "Banquier Winchester" };

test.before(async () => {
    server = createApiServer(client).listen(0);
    await new Promise((r) => server.once("listening", r));
    base = `http://127.0.0.1:${server.address().port}`;
});
test.after(() => server.close());

test("activation, code, suspension, réactivation, révocation + journal", async () => {
    bank.createPlayer({ discordId: "I1", firstName: "Victoria", lastName: "Winchester" });
    const c = login("I1");

    let r = await call(c, "GET", "/api/imperial");
    assert.deepEqual(r.body, { status: "none", unlocked: false });
    r = await call(c, "POST", "/api/imperial/unlock", { code: "123456" });
    assert.equal(r.status, 400);

    const { code } = imperial.activate({ discordId: "I1", staff, note: "Dossier validé" });
    assert.match(code, /^\d{6}$/);
    assert.throws(() => imperial.activate({ discordId: "I1", staff }), /déjà/);

    r = await call(c, "GET", "/api/imperial");
    assert.deepEqual(r.body, { status: "active", unlocked: false });
    r = await call(c, "POST", "/api/imperial/unlock", { code: code === "000000" ? "111111" : "000000" });
    assert.equal(r.status, 400); assert.match(r.body.error, /Code incorrect/);
    r = await call(c, "POST", "/api/imperial/unlock", { code });
    assert.equal(r.status, 200);
    assert.equal(r.body.unlocked, true);
    assert.equal(r.body.client.holder, "Victoria Winchester");
    assert.equal(r.body.client.advisor, "Banquier Winchester");

    // Suspendu : l'app se referme et le code ne marche plus
    imperial.changeStatus({ discordId: "I1", action: "suspend", staff, note: "Contrôle" });
    r = await call(c, "GET", "/api/imperial");
    assert.deepEqual(r.body, { status: "suspended", unlocked: false });
    r = await call(c, "POST", "/api/imperial/unlock", { code });
    assert.match(r.body.error, /pas actif/);
    assert.throws(() => imperial.changeStatus({ discordId: "I1", action: "suspend", staff }), /Suspendu/);

    imperial.changeStatus({ discordId: "I1", action: "reactivate", staff });
    r = await call(c, "POST", "/api/imperial/unlock", { code });
    assert.equal(r.body.unlocked, true);

    // Nouveau code : l'ancien est refusé, il faut retaper
    const second = imperial.newCode({ discordId: "I1", staff }).code;
    assert.equal((await call(c, "GET", "/api/imperial")).body.unlocked, false);
    assert.equal(imperial.verifyCode("I1", second), true);

    imperial.changeStatus({ discordId: "I1", action: "revoke", staff, note: "Fin de relation" });
    assert.throws(() => imperial.changeStatus({ discordId: "I1", action: "reactivate", staff }), /Révoqué/);
    assert.throws(() => imperial.activate({ discordId: "I1", staff }), /révoqué/);
    assert.equal(imperial.verifyCode("I1", second), false);

    const history = imperial.getHistory("I1");
    assert.deepEqual(history.map((h) => h.action), ["revoke", "new_code", "reactivate", "suspend", "activate"]);
    assert.equal(history[0].old_value, "active");
    assert.equal(history[0].new_value, "revoked");
    assert.equal(history[0].staff_name, "Banquier Winchester");
    assert.equal(history[4].note, "Dossier validé");
});

test("reset du téléphone : l'accès part, le journal reste", () => {
    bank.createPlayer({ discordId: "I2", firstName: "Hugo", lastName: "Stern" });
    imperial.activate({ discordId: "I2", staff });
    bank.resetPlayer("I2");
    assert.equal(imperial.getStatus("I2"), "none");
    assert.equal(imperial.getHistory("I2").length, 1);
});

test("/imperial activer : code en MP, réponse et log", async () => {
    bank.createPlayer({ discordId: "I3", firstName: "Ada", lastName: "Noir" });
    const dms = [];
    const target = {
        id: "I3", username: "ada", tag: "ada", toString: () => "<@I3>",
        displayAvatarURL: () => "https://cdn.discordapp.com/embed/avatars/0.png",
        send: async (m) => dms.push(m)
    };
    const replies = [], logs = [];
    const interaction = {
        user: { id: "900", username: "Banquier", tag: "Banquier", toString: () => "<@900>" },
        member: { displayName: "Banquier" },
        replied: false,
        client: {
            config: { channels: { logs: "LOGS" } },
            channels: { fetch: async () => ({ send: async (m) => logs.push(m) }) }
        },
        options: {
            getUser: () => target,
            getString: () => null,
            getSubcommand: () => "activer"
        },
        reply: async (p) => { interaction.replied = true; replies.push(p); }
    };
    await command.execute(interaction);
    assert.equal(imperial.getStatus("I3"), "active");
    assert.equal(dms.length, 1);
    assert.match(JSON.stringify(dms[0].embeds[0].toJSON()), /\|\|\d{6}\|\|/);
    assert.match(replies[0].embeds[0].toJSON().title, /activé/);
    assert.equal(logs.length, 1);
});
