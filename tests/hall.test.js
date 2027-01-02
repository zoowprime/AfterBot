// Tests du Hall of Fame (lecture publique, fiches et photos par le staff) : node --test tests/hall.test.js
process.env.DATABASE_PATH = ":memory:";
const test = require("node:test");
const assert = require("node:assert");
const crypto = require("crypto");
const { db } = require("../src/database/db");
const { createApiServer } = require("../src/api/server");

const ROLES = { whitelist: "WL", recruteur: "RE", moderateur: "MO", respStaff: "RS", admin: "AD" };
const people = { WLIST: ["WL"], RECRUE: ["RE"], MODO: ["MO"], ADMIN: ["AD"] };
const guild = { members: { fetch: async ({ user }) => {
    if (!people[user]) throw Object.assign(new Error("Unknown Member"), { code: 10007 });
    return { id: user, user: { id: user, username: user, displayAvatarURL: () => null }, nickname: null, roles: { cache: new Map(people[user].map((r) => [r, {}])) } };
} } };
const client = {
    config: { roles: ROLES, discord: { clientId: "1", guildId: "G" }, api: { port: 0, phoneUrl: "http://localhost:5173", clientSecret: "x" }, channels: {}, voiceChannels: {} },
    guilds: { fetch: async () => guild },
    users: { fetch: async (id) => ({ id, tag: id, displayAvatarURL: () => null }) }
};

let server, base;
const cookies = {};
function login(who) {
    if (!cookies[who]) {
        const token = crypto.randomBytes(8).toString("hex");
        db.prepare("INSERT INTO sessions (token_hash, discord_id, expires_at) VALUES (?, ?, ?)").run(crypto.createHash("sha256").update(token).digest("hex"), who, Date.now() + 600000);
        cookies[who] = `ap_session=${token}`;
    }
    return cookies[who];
}
async function call(who, method, url, body) {
    const image = Buffer.isBuffer(body);
    const res = await fetch(`${base}/api/hall${url}`, { method, headers: { ...(who ? { cookie: login(who) } : {}), "content-type": image ? "image/jpeg" : "application/json", origin: "http://localhost:5173" }, body: image ? body : body ? JSON.stringify(body) : undefined });
    return { status: res.status, type: res.headers.get("content-type"), body: res.headers.get("content-type").includes("json") ? await res.json() : Buffer.from(await res.arrayBuffer()) };
}
const ok = async (p) => { const r = await p; assert.strictEqual(r.status, 200, JSON.stringify(r.body)); return r.body; };
const refused = async (p, pattern, status = 400) => { const r = await p; assert.strictEqual(r.status, status, JSON.stringify(r.body)); assert.match(r.body.error, pattern); };
const card = (extra) => ({ name: "Tony Vega", role: "Patron du port", end: "Mort RP", text: "Il tenait le port.\n\nPersonne ne l'a remplacé.", focus: [30, 10], ...extra });
const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(40, 7)]);

test.before(async () => {
    server = createApiServer(client).listen(0);
    await new Promise((r) => server.once("listening", r));
    base = `http://127.0.0.1:${server.address().port}`;
});
test.after(() => server.close());

test("lecture pour tous, écriture à partir de modérateur", async () => {
    assert.deepStrictEqual(await ok(call(null, "GET", "")).then((h) => [h.people, h.staff]), [[], false]);
    for (const who of ["WLIST", "RECRUE", "INCONNU"]) {
        assert.strictEqual((await ok(call(who, "GET", ""))).staff, false);
        for (const url of ["", "/1", "/1/photo", "/1/photo/remove", "/1/move", "/1/delete"]) await refused(call(who, "POST", url, card()), /modérateur/, 403);
    }
    await refused(call(null, "POST", "", card()), /Non connecté/, 401);
    for (const who of ["MODO", "ADMIN"]) assert.strictEqual((await ok(call(who, "GET", ""))).staff, true);
});

test("fiche : ajout, champs vérifiés, modification, ordre, retrait", async () => {
    await refused(call("MODO", "POST", "", card({ name: " " })), /nom/);
    await refused(call("MODO", "POST", "", card({ end: "Parti" })), /terminée/);
    await refused(call("MODO", "POST", "", card({ text: "court" })), /description/);
    const a = await ok(call("MODO", "POST", "", card()));
    const b = await ok(call("MODO", "POST", "", card({ name: "Lola  Cruz", role: "", focus: [400, "x"] })));
    assert.deepStrictEqual(b.people.map((p) => [p.name, p.focus, p.photo]), [["Tony Vega", [30, 10], null], ["Lola Cruz", [100, 20], null]]);
    assert.deepStrictEqual((await ok(call("MODO", "POST", `/${b.id}/move`, { up: true }))).people.map((p) => p.id), [b.id, a.id]);
    assert.deepStrictEqual((await ok(call("MODO", "POST", `/${b.id}/move`, { up: true }))).people.map((p) => p.id), [b.id, a.id]);
    assert.strictEqual((await ok(call("ADMIN", "POST", `/${a.id}`, card({ end: "Arrêt du personnage" })))).people[1].end, "Arrêt du personnage");
    assert.deepStrictEqual((await ok(call("MODO", "POST", `/${b.id}/delete`))).people.map((p) => p.id), [a.id]);
    await refused(call("MODO", "POST", `/${b.id}`, card()), /n'existe plus/);
    assert.deepStrictEqual(db.prepare("SELECT details FROM staff_actions WHERE action = 'hall' ORDER BY id").all().map((r) => r.details),
        ["Fiche ajoutée : Tony Vega", "Fiche ajoutée : Lola Cruz", "Fiche modifiée : Tony Vega", "Fiche retirée : Lola Cruz"]);
});

test("photo : vraie image seulement, visible sans connexion, effacée avec la fiche", async () => {
    const { id } = await ok(call("MODO", "POST", "", card({ name: "Ray Stone" })));
    const photoOf = (h) => h.people.find((p) => p.id === id).photo;
    await refused(call("MODO", "POST", `/${id}/photo`, Buffer.from("<svg onload=alert(1)></svg>")), /image/);
    const first = photoOf(await ok(call("MODO", "POST", `/${id}/photo`, jpeg)));
    const second = photoOf(await ok(call("MODO", "POST", `/${id}/photo`, jpeg)));
    assert.notStrictEqual(first, second);
    const seen = await call(null, "GET", second.replace("/api/hall", ""));
    assert.deepStrictEqual([seen.status, seen.type, seen.body.equals(jpeg)], [200, "image/jpeg", true]);
    assert.strictEqual(photoOf(await ok(call("MODO", "POST", `/${id}/photo/remove`))), null);
    await ok(call("MODO", "POST", `/${id}/photo`, jpeg));
    await ok(call("MODO", "POST", `/${id}/delete`));
    assert.strictEqual((await call(null, "GET", `/${id}/photo`)).status, 404);
});
