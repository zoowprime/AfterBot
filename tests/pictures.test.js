// Tests de la photo de profil et du Memoji (panel, téléphone, notifications)
process.env.DATABASE_PATH = ":memory:";
const test = require("node:test");
const assert = require("node:assert");
const crypto = require("crypto");
const { db } = require("../src/database/db");
const bank = require("../src/economy/bank");
const inv = require("../src/inventory/inventory");
const presence = require("../src/session/presence");
const pictures = require("../src/phone/pictures");
const { createApiServer } = require("../src/api/server");

const client = {
    config: { discord: { clientId: "1" }, api: { port: 0, phoneUrl: "http://localhost:5173", clientSecret: "x" } },
    panelDirectory: { isWhitelisted: async (id) => id !== "NOWL", staffGrade: async () => null }
};
let server, base;

function login(discordId, inGame = true) {
    const token = crypto.randomBytes(8).toString("hex");
    db.prepare("INSERT INTO sessions (token_hash, discord_id, expires_at) VALUES (?, ?, ?)")
        .run(crypto.createHash("sha256").update(token).digest("hex"), discordId, Date.now() + 60000);
    if (inGame) presence.checkIn(discordId);
    return `ap_session=${token}`;
}

async function call(cookie, method, url, body) {
    const res = await fetch(base + url, {
        method,
        headers: { cookie, "content-type": "application/json", origin: "http://localhost:5173" },
        body: body ? JSON.stringify(body) : undefined
    });
    const type = res.headers.get("content-type") || "";
    return { status: res.status, type, body: type.includes("json") ? await res.json() : Buffer.from(await res.arrayBuffer()) };
}

async function listen(cookie) {
    let { boot, cursor } = (await call(cookie, "GET", "/api/live")).body;
    return async () => {
        const r = (await call(cookie, "GET", `/api/live?boot=${boot}&after=${cursor}`)).body;
        cursor = r.cursor;
        return r.events;
    };
}

const image = (text, type = "jpeg") => `data:image/${type};base64,${Buffer.from(text).toString("base64")}`;

test.before(async () => {
    server = createApiServer(client).listen(0);
    await new Promise((r) => server.once("listening", r));
    base = `http://127.0.0.1:${server.address().port}`;
});
test.after(() => server.close());

const A = bank.createPlayer({ discordId: "A", firstName: "Ana", lastName: "Diaz" }).player;
const B = bank.createPlayer({ discordId: "B", firstName: "Bob", lastName: "Lee" }).player;

test("panel : créer, relire et supprimer son Memoji, même hors session", async () => {
    const c = login("HORS", false);
    assert.equal((await call(c, "GET", "/api/panel/me")).body.memoji, null);
    let r = await call(c, "POST", "/api/panel/memoji", { config: { v: 1, hair: "afro" }, image: image("memoji") });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual(r.body.config, { v: 1, hair: "afro" });
    assert.equal(r.body.kind, "memoji");

    const url = (await call(c, "GET", "/api/panel/me")).body.memoji;
    assert.equal(url, r.body.url);
    r = await call(c, "GET", url);
    assert.equal(r.type, "image/jpeg");
    assert.equal(r.body.toString(), "memoji");

    r = await call(c, "DELETE", "/api/panel/memoji");
    assert.deepEqual(r.body, { config: null, url: null, kind: null });
    assert.equal((await call(c, "GET", "/api/panel/memoji/image")).status, 404);
});

test("accès refusé sans connexion, sans whitelist, et au téléphone hors session", async () => {
    assert.equal((await call("", "GET", "/api/panel/memoji")).status, 401);
    assert.equal((await call(login("NOWL"), "GET", "/api/panel/memoji")).status, 403);
    assert.equal((await call("", "GET", `/api/pictures/${A.phone_number}`)).status, 401);
    bank.createPlayer({ discordId: "D", firstName: "Dan", lastName: "Kay" });
    assert.equal((await call(login("D", false), "GET", `/api/pictures/${A.phone_number}`)).status, 423);
});

test("images et réglages refusés s'ils ne sont pas valables", async () => {
    const c = login("A");
    const bad = [
        { config: {}, image: "https://exemple.fr/a.png" },
        { config: {}, image: "data:image/svg+xml;base64,PHN2Zz4=" },
        { config: {}, image: "data:image/png;base64,<script>" },
        { config: "x", image: image("a") },
        { config: [], image: image("a") },
        { config: { a: "x".repeat(7000) }, image: image("a") },
        {}
    ];
    for (const body of bad) assert.equal((await call(c, "POST", "/api/panel/memoji", body)).status, 400);
    assert.equal((await call(c, "POST", "/api/memoji", { config: {}, image: image("a".repeat(200_000)) })).status, 413);
    assert.equal((await call(c, "POST", "/api/picture", { photo: "data:text/html;base64,AAAA" })).status, 400);
    assert.equal(pictures.pictureUrl("A"), null);
});

test("la dernière image choisie est utilisée : Memoji ou photo", async () => {
    const c = login("A");
    await call(c, "POST", "/api/memoji", { config: { v: 1 }, image: image("memoji") });
    const first = pictures.pictureUrl("A");
    let r = await call(c, "POST", "/api/picture", { photo: image("photo", "png") });
    assert.equal(r.body.kind, "photo");
    assert.notEqual(pictures.pictureUrl("A"), first);
    r = await call(login("B"), "GET", pictures.pictureUrl("A"));
    assert.equal(r.type, "image/png");
    assert.equal(r.body.toString(), "photo");
    // Photo retirée : on revient au Memoji
    r = await call(c, "POST", "/api/picture", { photo: null });
    assert.equal(r.body.kind, "memoji");
    assert.equal(r.body.image, image("memoji"));
    assert.equal((await call(c, "GET", `/api/pictures/${B.phone_number}`)).status, 404);
});

test("messages et appels : l'image de l'expéditeur part avec la notification", async () => {
    const ca = login("A"), cb = login("B");
    const url = pictures.pictureUrl("A");
    const next = await listen(cb);
    const id = (await call(ca, "POST", "/api/messages/direct", { number: B.phone_number })).body.conversation.id;
    let waiting = next();
    await call(ca, "POST", `/api/messages/${id}/send`, { text: "Salut" });
    assert.equal((await waiting)[0].data.avatar, url);
    const conv = (await call(cb, "GET", "/api/messages")).body.conversations[0];
    assert.deepEqual(conv.pictures, { [A.phone_number]: url });

    waiting = next();
    const { callId } = (await call(ca, "POST", "/api/calls", { number: B.phone_number })).body;
    const incoming = (await waiting).find((e) => e.type === "call");
    assert.equal(incoming.data.kind, "incoming");
    assert.equal(incoming.data.avatar, url);
    await call(ca, "POST", `/api/calls/${callId}/end`);
});

test("Snapmatic : photo Snapmatic, sinon image de profil", async () => {
    const ca = login("A"), cb = login("B");
    await call(ca, "POST", "/api/snap/profile", { username: "ana.d", displayName: "Ana" });
    await call(cb, "POST", "/api/snap/profile", { username: "bob.l", displayName: "Bob" });
    const bobId = db.prepare("SELECT id FROM snap_users WHERE username = 'bob.l'").get().id;
    const next = await listen(cb);
    const waiting = next();
    await call(ca, "POST", `/api/snap/follow/${bobId}`);
    const events = [...(await waiting)];
    if (!events.some((e) => e.data.notify)) events.push(...(await next()));
    const { notify } = events.find((e) => e.data.notify).data;
    assert.equal(notify.title, "ana.d");
    assert.equal(notify.avatar, pictures.pictureUrl("A"));
});

test("personnage supprimé par le staff : l'image disparaît", () => {
    db.prepare("DELETE FROM characters WHERE discord_id = 'A'").run();
    inv.createCharacter({ discordId: "A", firstName: "Ana", lastName: "Diaz", sex: "F", age: 25, nationality: "FR", birthplace: "Vice City" });
    assert.ok(pictures.pictureUrl("A"));
    inv.resetCharacter({ discordId: "A", staffId: "S" });
    assert.equal(pictures.pictureUrl("A"), null);
});

test("inventaire : photo du personnage détouré à la place de la silhouette", async () => {
    const c = login("A");
    const photo = async () => (await call(c, "GET", "/api/panel/inventory")).body.body.photo;
    assert.equal(await photo(), null);

    let r = await call(c, "POST", "/api/panel/body-photo", { image: image("perso", "webp") });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const first = r.body.photo;
    assert.equal(await photo(), first);
    r = await call(c, "GET", first);
    assert.equal(r.type, "image/webp");
    assert.equal(r.body.toString(), "perso");

    // L'adresse change à chaque photo, et chacun ne voit que la sienne
    r = await call(c, "POST", "/api/panel/body-photo", { image: image("perso 2", "png") });
    assert.notEqual(r.body.photo, first);
    assert.equal((await call(login("B"), "GET", "/api/panel/body-photo")).status, 404);

    // Vu par le staff : pas d'adresse, elle montrerait la photo du staff et pas celle du joueur
    const { panelInventory } = require("../src/api/panelRoutes");
    assert.equal(panelInventory("A", { withImages: false }).body.photo, null);
    assert.equal(panelInventory("A").body.photo, r.body.photo);

    // Pas de JPEG (pas de transparence), pas d'adresse, pas d'image trop lourde
    for (const bad of [image("x", "jpeg"), "https://exemple.fr/a.png", null]) {
        assert.equal((await call(c, "POST", "/api/panel/body-photo", { image: bad })).status, 400);
    }
    assert.equal((await call(c, "POST", "/api/panel/body-photo", { image: image("x".repeat(310_000), "png") })).status, 413);

    await call(c, "DELETE", "/api/panel/body-photo");
    assert.equal(await photo(), null);

    // Personnage supprimé par le staff : la photo part avec lui
    await call(c, "POST", "/api/panel/body-photo", { image: image("perso", "webp") });
    pictures.removePictures("A");
    assert.equal(await photo(), null);
});
