// Le téléphone comme objet : vol, verrouillage, remplacement. node --test tests/
process.env.DATABASE_PATH = ":memory:";
const test = require("node:test");
const assert = require("node:assert");
const crypto = require("crypto");
const { db } = require("../src/database/db");
const bank = require("../src/economy/bank");
const inv = require("../src/inventory/inventory");
const equipment = require("../src/inventory/equipment");
const handsets = require("../src/phone/handsets");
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
function player(id, firstName) {
    inv.createCharacter({ discordId: id, firstName, lastName: "Test", nationality: "Américaine", sex: "Femme", birthplace: "Vice City", age: 30, photo: null });
    return bank.createPlayer({ discordId: id, firstName, lastName: "Test" }).player;
}
const phoneSlot = (id, itemId) => inv.getSlots(id).find((s) => (itemId ? s.item_id === itemId : s.item_id.startsWith("afterphone:")));

test.before(async () => {
    server = createApiServer(client).listen(0);
    await new Promise((r) => server.once("listening", r));
    base = `http://127.0.0.1:${server.address().port}`;
});
test.after(() => { server.closeAllConnections(); server.close(); });

test("joueur existant : reçoit l'objet une seule fois, même inventaire plein", async () => {
    player("FULL", "Flo");
    for (let i = 0; i < 13; i++) inv.staffAdd({ discordId: "FULL", itemId: "tournevis", quantity: 1 });
    const c = login("FULL");
    assert.equal((await call(c, "GET", "/api/panel/me")).status, 200);
    await call(c, "GET", "/api/panel/me");
    assert.equal(inv.getSlots("FULL").filter((s) => s.item_id.startsWith("afterphone:")).length, 1);
    assert.equal((await call(c, "GET", "/api/me")).status, 200);
});

test("vol : le voleur ouvre le téléphone, la victime est verrouillée, puis tout revient sur un nouveau", async () => {
    const victim = player("VIC", "Vic");
    const thief = player("THI", "Tim");
    bank.setBuckmeUnlocked("VIC", true);
    bank.setBuckmeUnlocked("THI", true);
    bank.staffMove({ accountNumber: victim.account_number, amountCents: 1000_00, credit: true });
    const cv = login("VIC"), ct = login("THI");

    // La victime utilise son téléphone : contacts et code gardés sur le serveur
    assert.equal((await call(cv, "GET", "/api/me")).body.player.phone, victim.phone_number);
    await call(cv, "POST", "/api/phone/state", { key: "afterphone.phone.contacts", value: "[1]" });
    await call(cv, "POST", "/api/phone/state", { key: "afterphone.system.passcode", value: "\"1234\"" });
    assert.equal((await call(cv, "POST", "/api/phone/state", { key: "autre", value: "x" })).status, 400);

    const stolen = phoneSlot("VIC");
    const url = `/api/p/${handsets.idOf(stolen.item_id)}`;
    assert.equal((await call(ct, "GET", `${url}/me`)).status, 423, "pas encore volé");
    assert.equal((await call(ct, "GET", `${url}/me`)).body.code, "handset_gone");

    await call(ct, "GET", "/api/me"); // le voleur a son propre téléphone
    inv.give({ fromId: "VIC", toId: "THI", slotId: stolen.id, quantity: 1 });

    // Victime : verrouillée ; ses autres pages marchent
    const lost = await call(cv, "GET", "/api/buckme");
    assert.deepEqual([lost.status, lost.body.code], [423, "phone_lost"]);
    assert.equal((await call(cv, "GET", "/api/panel/me")).body.session.phone, "lost");

    // Voleur : son téléphone et celui de la victime, séparément
    assert.equal((await call(ct, "GET", "/api/me")).body.player.phone, thief.phone_number);
    assert.equal((await call(ct, "GET", `${url}/me`)).body.player.phone, victim.phone_number);
    const item = (await call(ct, "GET", "/api/panel/inventory")).body.items.find((i) => i.itemId === stolen.item_id);
    assert.deepEqual([item.name, item.icon, item.phone.own, item.phone.blocked], ["AfterPhone", "afterphone", false, false]);
    const state = (await call(ct, "GET", `${url}/phone/state`)).body.state;
    assert.deepEqual(state, { "afterphone.phone.contacts": "[1]" }, "contacts, mais pas le code");
    await call(ct, "POST", `${url}/phone/state`, { key: "afterphone.system.passcode", value: "\"0000\"" });
    const r = await call(ct, "POST", `${url}/buckme/transfer`, { toAccount: thief.account_number, amountCents: 100_00 });
    assert.equal(r.body.currentBalance, 900_00);
    const chat = await call(ct, "GET", `${url}/messages`);
    assert.equal(chat.status, 200);

    // Codes tapés sur le téléphone volé : session à part
    const rows = db.prepare("SELECT discord_id FROM sessions WHERE token_hash LIKE '%:p%'").all();
    assert.deepEqual(rows.map((x) => x.discord_id), ["VIC"]);

    // Nouveau téléphone : payé, l'ancien bloqué, rien de perdu
    assert.equal((await call(cv, "POST", "/api/panel/phone/replace", { pay: "cash" })).status, 400);
    const offer = (await call(cv, "GET", "/api/panel/phone")).body;
    assert.deepEqual([offer.status, offer.price, offer.cash, offer.buckme], ["lost", handsets.PRICE, 0, 900_00]);
    const bought = await call(cv, "POST", "/api/panel/phone/replace", { pay: "buckme" });
    assert.equal(bought.status, 200, JSON.stringify(bought.body));
    assert.equal(bought.body.session.phone, "held");
    assert.equal(bank.getPlayer("VIC").current_balance, 900_00 - handsets.PRICE * 100);
    assert.equal((await call(cv, "GET", "/api/me")).body.player.phone, victim.phone_number);
    assert.equal((await call(cv, "GET", "/api/phone/state")).body.state["afterphone.system.passcode"], "\"1234\"");
    assert.equal((await call(cv, "POST", "/api/panel/phone/replace", { pay: "buckme" })).status, 400, "il l'a déjà");

    const blocked = await call(ct, "GET", `${url}/me`);
    assert.deepEqual([blocked.status, blocked.body.code], [423, "handset_gone"]);
    assert.equal(phoneSlot("THI", stolen.item_id).item.name, "AfterPhone bloqué");
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM sessions WHERE token_hash LIKE '%:p%'").get().n, 0);
});

test("sac, objet jeté, téléphone rendu", async () => {
    player("BAG", "Bea");
    const c = login("BAG");
    await call(c, "GET", "/api/me");
    inv.staffAdd({ discordId: "BAG", itemId: "sac_sport", quantity: 1 });
    equipment.equip({ discordId: "BAG", slotId: inv.getSlots("BAG").find((s) => s.item_id === "sac_sport").id });
    equipment.putInBag({ discordId: "BAG", slotId: phoneSlot("BAG").id });
    assert.equal(handsets.statusOf("BAG"), "held", "dans son sac : toujours sur lui");
    equipment.takeFromBag({ discordId: "BAG", bagSlotId: equipment.bagOf("BAG").slots[0].id });
    inv.drop({ discordId: "BAG", slotId: phoneSlot("BAG").id, quantity: 1 });
    assert.equal(handsets.statusOf("BAG"), "lost");
    inv.recover({ discordId: "BAG", dropId: inv.getDrops("BAG")[0].id });
    assert.equal(handsets.statusOf("BAG"), "held");
});

test("temps réel : le téléphone de la victime est prévenu dès le vol", async () => {
    player("LV", "Lea"); player("LT", "Lou");
    const c = login("LV"); login("LT");
    const first = (await call(c, "GET", "/api/live")).body;
    const waiting = call(c, "GET", `/api/live?boot=${first.boot}&after=${first.cursor}`);
    await new Promise((r) => setTimeout(r, 100));
    inv.give({ fromId: "LV", toId: "LT", slotId: phoneSlot("LV").id, quantity: 1 });
    assert.deepEqual((await waiting).body.events.map((e) => e.type), ["phoneMoved"]);
});

test("staff : donne un nouveau téléphone, vide l'inventaire sans prendre le sien, reset", async () => {
    player("ST", "Sol"); player("SU", "Sue");
    const c = login("ST");
    await call(c, "GET", "/api/me");
    assert.throws(() => inv.staffAdd({ discordId: "ST", itemId: "afterphone", quantity: 1 }), /déjà son téléphone/);
    const old = phoneSlot("ST").item_id;
    inv.give({ fromId: "ST", toId: "SU", slotId: phoneSlot("ST").id, quantity: 1 });
    assert.throws(() => inv.staffAdd({ discordId: "ST", itemId: old, quantity: 1 }), /existe déjà/, "pas de copie");
    inv.staffAdd({ discordId: "ST", itemId: "afterphone", quantity: 1 });
    assert.equal(handsets.statusOf("ST"), "held");
    inv.staffClear({ discordId: "ST", staffId: "S" });
    assert.equal(handsets.statusOf("ST"), "held");
    inv.staffClear({ discordId: "SU", staffId: "S" });
    assert.equal(phoneSlot("SU"), undefined);

    await call(c, "POST", "/api/phone/state", { key: "afterphone.phone.contacts", value: "[1]" });
    bank.resetPlayer("ST");
    assert.equal(phoneSlot("ST"), undefined);
    assert.equal(handsets.statusOf("ST"), null);
    assert.deepEqual(handsets.readState("ST"), {});
});
