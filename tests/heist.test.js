// Tests des braquages : départ, équipe, post-it, outils, butin, alarme, prêteur sur gages : node --test tests/
process.env.DATABASE_PATH = ":memory:";
const test = require("node:test");
const assert = require("node:assert");
const crypto = require("crypto");
const { db } = require("../src/database/db");
const bank = require("../src/economy/bank");
const inv = require("../src/inventory/inventory");
const illegal = require("../src/illegal/illegal");
const street = require("../src/illegal/street");
const heist = require("../src/heist/heist");
const { PLACES, PAWNS } = require("../src/heist/places");
const { TYPES, SPOTS, KINDS } = require("../src/heist/rules");
const { getItem } = require("../src/inventory/catalogue");
const { createApiServer } = require("../src/api/server");

const GRADES = { RESP: "respStaff", MODO: "moderateur" };
const dms = [];
const client = {
    config: { discord: { clientId: "1" }, api: { port: 0, phoneUrl: "http://localhost:5173", clientSecret: "x" }, channels: {} },
    users: { fetch: async (id) => ({ send: async (m) => dms.push({ id, m }) }) },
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
    return { status: res.status, body: await res.json().catch(() => null) };
}

const give = (id, item, n = 1) => inv.staffAdd({ discordId: id, itemId: item, quantity: n, staffId: "RESP" });
const has = (id, item) => inv.countOf(id, item);
const MIN = 60_000;
const low = () => 0;            // la première cachette a le post-it, les butins sont au plus bas
const never = () => 0.999;      // jamais de casse, butin au plus haut
let count = 0;
// Un joueur tout neuf, armé
function robber(...items) {
    const id = `R${++count}`;
    bank.createPlayer({ discordId: id, firstName: `Rob${count}`, lastName: "Test" });
    inv.createCharacter({ discordId: id, firstName: `Rob${count}`, lastName: "Test", nationality: "Américaine", sex: "Homme", birthplace: "Vice City", age: 30, photo: null });
    give(id, "klose_k17");
    for (const i of items) Array.isArray(i) ? give(id, ...i) : give(id, i);
    return id;
}
const free = (type) => PLACES.find((p) => p.type === type && heist.view("X").places.find((x) => x.id === p.id).status === "free").id;
const go = (id, type) => heist.start({ discordId: id, place: free(type), random: low });
const doIt = (id, h, target, method, end = {}) => {
    const now = Date.now();
    heist.open({ discordId: id, heistId: h.id, target, method, now });
    return heist.finish({ discordId: id, heistId: h.id, target, score: 100, random: never, now: now + 12_000, ...end });
};

test.before(async () => {
    server = createApiServer(client).listen(0);
    await new Promise((r) => server.once("listening", r));
    base = `http://127.0.0.1:${server.address().port}`;
    for (const id of ["RESP", "MODO"]) bank.createPlayer({ discordId: id, firstName: id, lastName: "Staff" });
});
test.after(() => server.close());

test("lieux et règles : identifiants uniques, objets connus, butin prévu partout", () => {
    for (const list of [PLACES, PAWNS]) assert.equal(new Set(list.map((p) => p.id)).size, list.length);
    for (const p of PLACES) assert.ok(TYPES[p.type] && SPOTS[p.type] && p.rich > 0 && p.area, p.id);
    for (const [type, t] of Object.entries(TYPES)) {
        for (const kind of Object.keys(t.content)) {
            if (!["door", "entry", "panel"].includes(kind)) assert.ok(KINDS[kind].loot?.[type] || KINDS[kind].jewels, `${type} ${kind}`);
            for (const m of KINDS[kind].methods) for (const id of m.tools) assert.ok(getItem(id), id);
        }
    }
});

test("départ : pistolet obligatoire, un seul braquage, lieu fermé ensuite", () => {
    const id = robber();
    inv.removeByItem(id, "klose_k17", 1);
    assert.throws(() => go(id, "shop"), /pistolet/);
    give(id, "klose_k17");
    const h = go(id, "shop");
    assert.throws(() => go(id, "shop"), /déjà sur un coup/);
    const other = robber();
    assert.throws(() => heist.start({ discordId: other, place: h.place }), /en cours ici/);
    heist.leave({ discordId: id, heistId: h.id });
    assert.throws(() => heist.start({ discordId: other, place: h.place }), /il y a peu/);
    assert.throws(() => go(id, "shop"), /oublier/);
    heist.staffReopen({ place: h.place, staffId: "RESP", now: Date.now() + 1 });
    assert.ok(heist.start({ discordId: other, place: h.place, now: Date.now() + 5 }).id);
});

test("équipe : code, quatre au plus, retour possible", () => {
    const lead = robber();
    const h = go(lead, "bank");
    const crew = [robber(), robber(), robber()];
    for (const id of crew) heist.join({ discordId: id, code: h.crew_code });
    assert.throws(() => heist.join({ discordId: robber(), code: h.crew_code }), /complète/);
    heist.leave({ discordId: crew[0], heistId: h.id });
    heist.join({ discordId: crew[0], code: h.crew_code });
    assert.equal(heist.currentOf(crew[0]).id, h.id);
    const lost = robber();
    for (let i = 0; i < 5; i++) assert.throws(() => heist.join({ discordId: lost, code: "nope" }), /Aucune équipe/);
    assert.throws(() => heist.join({ discordId: lost, code: h.crew_code }), /Trop de codes/);
    for (const id of [lead, ...crew]) assert.equal(heist.leave({ discordId: id, heistId: h.id }).over, id === crew[2]);
});

test("post-it : la fouille dure, donne le code, et le code ouvre le coffre", () => {
    const id = robber();
    const h = go(id, "shop");
    const [first, second] = SPOTS.shop.map(([s]) => s);
    const at = Date.now();
    assert.equal(heist.search({ discordId: id, heistId: h.id, spot: second, now: at }).ms, heist.SEARCH_MS);
    assert.throws(() => heist.searchEnd({ discordId: id, heistId: h.id, spot: second, now: at + 2000 }), /pas terminée/);
    assert.equal(heist.searchEnd({ discordId: id, heistId: h.id, spot: second, now: at + 5000 }).found, false);
    assert.equal(heist.view(id).heist.codes, null);
    assert.ok(!JSON.stringify(heist.view(id)).includes('"note"'), "la cachette n'est jamais envoyée");
    give(id, "lampe_torche");
    assert.equal(heist.search({ discordId: id, heistId: h.id, spot: first, now: at }).ms, heist.TORCH_MS);
    assert.equal(heist.searchEnd({ discordId: id, heistId: h.id, spot: first, now: at + 3000 }).found, true);
    const { code } = heist.view(id).heist.codes[0];
    const wrong = doIt(id, h, "safe1", "code", { code: code === "0000" ? "1111" : "0000" });
    assert.ok(wrong.wrong && wrong.left === 4 && !has(id, "argent"));
    const out = heist.finish({ discordId: id, heistId: h.id, target: "safe1", code, now: Date.now() + 2000, random: never });
    assert.ok(out.ok && out.cash > 0);
    assert.equal(has(id, "argent"), out.cash);
    assert.throws(() => doIt(id, h, "safe1", "code", { code }), /déjà vide/);
});

test("cinq codes faux bloquent le clavier, la perceuse reste possible", () => {
    const id = robber("perceuse");
    const h = go(id, "shop");
    const bad = h.state.targets.find((t) => t.kind === "safe").code === "0000" ? "1111" : "0000";
    for (let i = 0; i < 5; i++) assert.ok(doIt(id, h, "safe1", "code", { code: bad }).wrong);
    assert.throws(() => doIt(id, h, "safe1", "code", { code: bad }), /bloqué/);
    assert.equal(doIt(id, h, "safe1", "drill", { score: 10 }).ok, false);
    assert.ok(doIt(id, h, "safe1", "drill").ok);
    assert.equal(has(id, "perceuse"), 1);
});

test("on ne finit pas plus vite que le mini-jeu, et la perceuse peut casser", () => {
    const id = robber("perceuse");
    const h = go(id, "bank");
    const now = Date.now();
    heist.open({ discordId: id, heistId: h.id, target: "safe1", method: "drill", now });
    assert.throws(() => heist.finish({ discordId: id, heistId: h.id, target: "safe1", score: 100, now: now + 3000 }), /Pas si vite/);
    const out = heist.finish({ discordId: id, heistId: h.id, target: "safe1", score: 100, now: now + 12_000, random: low });
    assert.ok(out.ok && out.broken);
    assert.equal(has(id, "perceuse"), 0);
    assert.throws(() => doIt(id, h, "safe2", "drill"), /Il te faut sur toi/);
});

test("salle des coffres : fermée sans outil, deux bombes ou un boîtier", () => {
    const id = robber("boitier_piratage", ["bombe_collante", 2]);
    const h = go(id, "vault");
    assert.throws(() => doIt(id, h, "cart1", "grab"), /porte blindée/i);
    assert.equal(doIt(id, h, "door1", "hack", { score: 10 }).ok, false);
    assert.equal(has(id, "boitier_piratage"), 0, "le boîtier est perdu");
    assert.ok(doIt(id, h, "door1", "blast").door);
    assert.equal(has(id, "bombe_collante"), 0);
    const cart = doIt(id, h, "cart1", "grab");
    assert.ok(cart.cash > 8000);
    assert.equal(heist.alarms(Date.now() + 30_000).find((a) => a.sector === `heist:${h.id}`).door, true);
});

test("vitrines, prêteur sur gages", () => {
    const id = robber("marteau");
    const h = go(id, "jewelry");
    const out = doIt(id, h, "case1", "smash");
    assert.ok(out.ok && out.jewels > 0 && !out.cash);
    assert.ok(doIt(id, h, "till1", "threat").cash > 0);
    const before = has(id, "argent");
    assert.throws(() => heist.pawn({ discordId: id, pawn: PAWNS[0].id, quantity: 1 }), /Termine/);
    heist.leave({ discordId: id, heistId: h.id });
    assert.throws(() => heist.pawn({ discordId: id, pawn: PAWNS[0].id, quantity: 99 }), /pas autant/);
    const sold = heist.pawn({ discordId: id, pawn: PAWNS[0].id, quantity: out.jewels });
    assert.equal(has(id, "argent"), before + sold.total);
    assert.equal(has(id, "bijoux"), 0);
});

test("inventaire plein : rien n'est perdu", () => {
    const id = robber("marteau");
    const h = go(id, "jewelry");
    const now = Date.now();
    heist.open({ discordId: id, heistId: h.id, target: "case1", method: "smash", now });
    const real = inv.addRaw;
    inv.addRaw = () => { throw new inv.InventoryError("Inventaire plein."); };
    const end = () => heist.finish({ discordId: id, heistId: h.id, target: "case1", score: 80, now: now + 5000 });
    try {
        assert.throws(end, /plein/);
    } finally {
        inv.addRaw = real;
    }
    assert.ok(end().ok);
});

test("panel : sur place, équipe, alarme au VCPD en jeu après 20 secondes", async (t) => {
    t.mock.method(street, "policeOnDuty", () => ["COP"]);
    const id = robber();
    const me = login(id);
    const place = free("shop");
    assert.equal((await call(me, "POST", "/api/panel/heist", { place })).status, 400);
    const r = await call(me, "POST", "/api/panel/heist", { place, onSite: true });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const h = r.body.heist;
    assert.equal(h.alarmAt - r.body.now > 18_000, true);
    assert.ok(!heist.alarms().some((a) => a.sector === `heist:${h.id}`), "rien avant 20 s");
    assert.ok(heist.alarms(Date.now() + heist.ALARM_MS + 50).some((a) => a.sector === `heist:${h.id}`));
    const mate = login(robber());
    assert.equal((await call(mate, "POST", "/api/panel/heist/join", { code: h.crewCode, onSite: true })).status, 200);
    const open = await call(me, "POST", `/api/panel/heist/${h.id}/open`, { target: "till1", method: "threat" });
    assert.equal(open.body.game.game, "threat");
    assert.equal((await call(mate, "POST", `/api/panel/heist/${h.id}/open`, { target: "till1", method: "threat" })).status, 400);
    assert.equal((await call(me, "POST", `/api/panel/heist/${h.id}/finish`, { target: "till1", score: 90 })).status, 400);
    assert.equal((await call(me, "POST", `/api/panel/heist/${h.id}/drop`)).status, 200);
    assert.equal((await call(me, "POST", `/api/panel/heist/${h.id}/zzz`)).status, 404);
    assert.equal((await call(me, "POST", `/api/panel/heist/${h.id}/leave`)).body.heist, null);
});

test("staff : liste, arrêt, réouverture ; un joueur n'y a pas accès", async () => {
    const id = robber();
    const h = go(id, "shop");
    const staff = login("RESP");
    assert.equal((await call(login(id), "GET", "/api/panel/staff/heists")).status, 403);
    const list = await call(staff, "GET", "/api/panel/staff/heists");
    assert.ok(list.body.heists.find((x) => x.id === h.id).live);
    const stop = await call(staff, "POST", "/api/panel/staff/heists", { stop: h.id });
    assert.equal(stop.status, 200, JSON.stringify(stop.body));
    assert.equal(heist.currentOf(id), null);
    assert.ok(stop.body.closed.some((p) => p.id === h.place));
    const re = await call(staff, "POST", "/api/panel/staff/heists", { reopen: h.place });
    assert.ok(!re.body.closed.some((p) => p.id === h.place));
});
