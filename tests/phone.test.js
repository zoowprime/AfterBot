// Tests des apps entre joueurs : Messages, appels, AirDrop, Snapmatic, PNJ
process.env.DATABASE_PATH = ":memory:";
const test = require("node:test");
const assert = require("node:assert");
const crypto = require("crypto");
const { db } = require("../src/database/db");
const bank = require("../src/economy/bank");
const { createApiServer } = require("../src/api/server");
const { runNpcActions } = require("../src/phone/snapmatic");

const client = { config: { discord: { clientId: "1" }, api: { port: 0, phoneUrl: "http://localhost:5173", clientSecret: "x" } } };
let server, base;

function login(discordId) {
    const token = crypto.randomBytes(8).toString("hex");
    db.prepare("INSERT INTO sessions (token_hash, discord_id, expires_at) VALUES (?, ?, ?)")
        .run(crypto.createHash("sha256").update(token).digest("hex"), discordId, Date.now() + 60000);
    require("../src/session/presence").checkIn(discordId); // le joueur est pointé « en jeu »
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

// Ouvre /api/live (premier appel = reset) puis renvoie une fonction qui attend le prochain évènement
async function listen(cookie) {
    const first = (await call(cookie, "GET", "/api/live")).body;
    let { boot, cursor } = first;
    return async () => {
        const r = (await call(cookie, "GET", `/api/live?boot=${boot}&after=${cursor}`)).body;
        cursor = r.cursor;
        return r.events;
    };
}

const unusedNumber = () => {
    for (let i = 0; ; i++) {
        const n = `555-${String(i).padStart(4, "0")}`;
        if (!bank.getPlayerByPhone(n)) return n;
    }
};

test.before(async () => {
    server = createApiServer(client).listen(0);
    await new Promise((r) => server.once("listening", r));
    base = `http://127.0.0.1:${server.address().port}`;
});
test.after(() => server.close());

const A = bank.createPlayer({ discordId: "A", firstName: "Ana", lastName: "Diaz" }).player;
const B = bank.createPlayer({ discordId: "B", firstName: "Bob", lastName: "Lee" }).player;
const C = bank.createPlayer({ discordId: "C", firstName: "Cléo", lastName: "Roy" }).player;

test("messages à deux et en groupe", async () => {
    const ca = login("A"), cb = login("B"), cc = login("C");
    const nextB = await listen(cb);

    let r = await call(ca, "POST", "/api/messages/direct", { number: B.phone_number.slice(4) });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const id = r.body.conversation.id;
    assert.equal(r.body.conversation.number, B.phone_number);

    const waiting = nextB();
    r = await call(ca, "POST", `/api/messages/${id}/send`, { text: "Salut Bob" });
    assert.equal(r.body.conversation.messages.at(-1).status, "delivered");
    const events = await waiting;
    assert.equal(events[0].type, "messages");
    assert.equal(events[0].data.text, "Salut Bob");

    r = await call(cb, "GET", "/api/messages");
    assert.equal(r.body.conversations[0].unread, 1);
    await call(cb, "POST", `/api/messages/${id}/read`);
    r = await call(ca, "GET", `/api/messages/${id}`);
    assert.equal(r.body.conversation.messages.at(-1).status, "read");

    r = await call(ca, "POST", "/api/messages/direct", { number: unusedNumber() });
    assert.equal(r.status, 400);

    r = await call(ca, "POST", "/api/messages/groups", { name: "Équipe", numbers: [B.phone_number, C.phone_number] });
    const gid = r.body.conversation.id;
    assert.deepEqual(r.body.conversation.members.sort(), [B.phone_number, C.phone_number].sort());
    await call(cc, "POST", `/api/messages/${gid}/send`, { text: "Yo" });
    r = await call(cb, "DELETE", `/api/messages/${gid}/members/${C.phone_number}`);
    assert.equal(r.status, 400); // seul le créateur retire
    await call(ca, "DELETE", `/api/messages/${gid}/members/${C.phone_number}`);
    r = await call(cc, "GET", `/api/messages/${gid}`);
    assert.equal(r.status, 404);
    r = await call(cb, "GET", `/api/messages/${gid}`);
    assert.equal(r.body.conversation.messages.at(-1).event.action, "remove");
});

test("point GPS dans une discussion", async () => {
    const ca = login("A");
    const cb = login("B");
    const nextB = await listen(cb);
    const { id } = (await call(ca, "POST", "/api/messages/direct", { number: B.phone_number })).body.conversation;
    const waiting = nextB();
    let r = await call(ca, "POST", `/api/messages/${id}/send`, { text: "ignoré", spot: { x: 478.123, y: 498, name: "  Parking \n du port " } });
    assert.equal(r.status, 200);
    assert.deepEqual(r.body.conversation.messages.at(-1).spot, { x: 478.12, y: 498, name: "Parking du port" });
    assert.equal((await waiting)[0].data.text, "📍 Parking du port");

    // L'autre joueur reçoit le même point ; un message normal n'en a pas
    r = await call(cb, "GET", `/api/messages/${id}`);
    assert.deepEqual(r.body.conversation.messages.at(-1).spot, { x: 478.12, y: 498, name: "Parking du port" });
    r = await call(cb, "POST", `/api/messages/${id}/send`, { text: "J'arrive" });
    assert.equal(r.body.conversation.messages.at(-1).spot, undefined);

    // Sans nom, ou hors de la carte
    r = await call(ca, "POST", `/api/messages/${id}/send`, { spot: { x: 0, y: 1024 } });
    assert.equal(r.body.conversation.messages.at(-1).text, "📍 Point GPS");
    for (const spot of [{ x: -1, y: 5 }, { x: 5, y: 1025 }, { x: "5", y: 5 }, {}]) {
        assert.equal((await call(ca, "POST", `/api/messages/${id}/send`, { spot })).status, 400);
    }
});

test("appel : sonnerie, décroché, signal, fin", async () => {
    const ca = login("A"), cb = login("B");
    // C n'a pas le téléphone ouvert : injoignable
    let r = await call(ca, "POST", "/api/calls", { number: C.phone_number });
    assert.equal(r.body.status, "unavailable");

    const nextB = await listen(cb);
    const nextA = await listen(ca);
    r = await call(ca, "POST", "/api/calls", { number: B.phone_number });
    assert.equal(r.body.status, "ringing");
    const callId = r.body.callId;
    let ev = await nextB();
    assert.equal(ev[0].data.kind, "incoming");
    assert.equal(ev[0].data.from, A.phone_number);

    await call(cb, "POST", `/api/calls/${callId}/answer`);
    ev = await nextA();
    assert.equal(ev[0].data.kind, "answered");
    ev = await nextB(); // son autre appareil (téléphone ou AfterPad) arrête de sonner
    assert.equal(ev[0].data.kind, "elsewhere");
    await call(ca, "POST", `/api/calls/${callId}/signal`, { signal: { type: "offer", sdp: "x" } });
    ev = await nextB();
    assert.equal(ev[0].data.signal.type, "offer");
    await call(cb, "POST", `/api/calls/${callId}/end`);
    ev = await nextA();
    assert.ok(ev.some((e) => e.data.kind === "ended"));

    r = await call(cb, "GET", "/api/calls/recents");
    assert.equal(r.body.recents[0].direction, "in");
    r = await call(ca, "GET", "/api/calls/recents");
    assert.ok(r.body.recents.some((x) => x.direction === "out" && x.number === C.phone_number));
});

test("AirDrop", async () => {
    const ca = login("A"), cb = login("B");
    let r = await call(ca, "POST", "/api/airdrop", { to: B.phone_number, card: { firstName: "Ana", phone: A.phone_number } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    r = await call(cb, "GET", "/api/airdrop");
    assert.equal(r.body.inbox[0].card.firstName, "Ana");
    assert.equal(r.body.inbox[0].fromName, "Ana Diaz");
    r = await call(cb, "DELETE", `/api/airdrop/${r.body.inbox[0].id}`);
    assert.equal(r.body.inbox.length, 0);
});

test("Snapmatic : profil, publication, réactions des PNJ, messages", async () => {
    const ca = login("A"), cb = login("B");
    let r = await call(ca, "POST", "/api/snap/profile", { username: "ana.d", displayName: "Ana", bio: "" });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    r = await call(cb, "POST", "/api/snap/profile", { username: "ana.d", displayName: "Bob", bio: "" });
    assert.equal(r.status, 400);
    await call(cb, "POST", "/api/snap/profile", { username: "bob", displayName: "Bob", bio: "" });

    // Téléversement d'une photo
    const up = await fetch(base + "/api/media", {
        method: "POST",
        headers: { cookie: ca, "content-type": "image/jpeg", origin: "http://localhost:5173" },
        body: Buffer.from([0xff, 0xd8, 0xff, 0xd9])
    }).then((x) => x.json());
    assert.ok(up.id);
    r = await call(ca, "POST", "/api/snap/posts", { media: up, caption: "Coucher de soleil sur la plage" });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    // Un autre joueur ne peut pas réutiliser ce fichier
    r = await call(cb, "POST", "/api/snap/posts", { media: up, caption: "vol" });
    assert.equal(r.status, 400);

    // On avance l'horloge des PNJ
    db.prepare("UPDATE npc_actions SET due_at = 0").run();
    runNpcActions();
    const state = (await call(cb, "GET", "/api/snap")).body;
    const post = state.posts[0];
    assert.ok(post.likes.length >= 2);
    assert.ok(post.comments.length >= 1);
    assert.ok(post.comments.every((c) => c.authorId.startsWith("npc-")));
    assert.ok(state.users["npc-riley"].avatarCfg);

    const meA = (await call(ca, "GET", "/api/snap")).body.me;
    r = await call(cb, "POST", "/api/snap/chats/direct", { userId: meA });
    await call(cb, "POST", `/api/snap/chats/${r.body.id}/messages`, { text: "Belle photo", postRef: { postId: post.id } });
    const sa = (await call(ca, "GET", "/api/snap")).body;
    assert.equal(sa.conversations[0].unread, 1);
    assert.equal(sa.conversations[0].messages[0].postRef.postId, post.id);

    // Média accessible
    const file = await fetch(base + `/api/media/${up.id}`, { headers: { cookie: cb } });
    assert.equal(file.status, 200);

    // Reset du joueur : tout son Snapmatic part avec lui
    bank.resetPlayer("A");
    const after = (await call(cb, "GET", "/api/snap")).body;
    assert.equal(after.posts.length, 0);
    assert.equal(after.conversations.length, 0);
});
