// Tests de l'illégal, étape 1 (gérant, commande de tablettes, livraison, vente) : node --test tests/
process.env.DATABASE_PATH = ":memory:";
const test = require("node:test");
const assert = require("node:assert");
const crypto = require("crypto");
const { db } = require("../src/database/db");
const bank = require("../src/economy/bank");
const inv = require("../src/inventory/inventory");
const company = require("../src/company/company");
const illegal = require("../src/illegal/illegal");
const { createApiServer } = require("../src/api/server");

const GRADES = { RESP: "respStaff", MODO: "moderateur" };
const client = {
    config: { discord: { clientId: "1" }, api: { port: 0, phoneUrl: "http://localhost:5173", clientSecret: "x" }, channels: {} },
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
    const type = res.headers.get("content-type") || "";
    return { status: res.status, body: type.includes("json") ? await res.json() : null };
}
// Fait arriver toutes les livraisons tout de suite
const factions = require("../src/illegal/factions");
const craft = require("../src/illegal/craft");
const presence = require("../src/session/presence");
const give = (id, item, n) => inv.staffAdd({ discordId: id, itemId: item, quantity: n, staffId: "RESP" });

let fid;
test.before(async () => {
    server = createApiServer(client).listen(0);
    await new Promise((r) => server.once("listening", r));
    base = `http://127.0.0.1:${server.address().port}`;
    for (const [id, first] of [["MGR", "Max"], ["LEAD", "Leo"], ["MEM", "Mia"], ["RESP", "Rex"]]) {
        bank.createPlayer({ discordId: id, firstName: first, lastName: "Test" });
        inv.createCharacter({ discordId: id, firstName: first, lastName: "Test", nationality: "Américaine", sex: "Homme", birthplace: "Vice City", age: 30, photo: null });
    }
    illegal.setManager({ discordId: "MGR", on: true, staffId: "RESP" });
    for (const id of ["LEAD", "MEM"]) give(id, illegal.TABLET, 1);
    fid = factions.create({ discordId: "LEAD", name: "Atelier Nord" }).id;
    const i = factions.invite({ actorId: "LEAD", targetId: "MEM" });
    factions.answerInvite({ discordId: "MEM", inviteId: i.id, accept: true });
    factions.setBusiness({ managerId: "MGR", factionId: fid, business: "weapons_light" });
});
test.after(() => server.close());

test("assembler un pistolet : matières retirées au début, arme donnée à la fin, qualité", async () => {
    const mem = login("MEM");
    const none = await call(mem, "POST", "/api/panel/illegal/craft", { recipeId: "klose_k17" });
    assert.equal(none.status, 400);
    assert.match(none.body.error, /manque/);
    const wrong = await call(mem, "POST", "/api/panel/illegal/craft", { recipeId: "duke_556" });
    assert.equal(wrong.status, 400);
    for (const p of ["carcasse_pistolet", "canon_court", "mecanisme_arme"]) give("MEM", p, 1);
    const start = await call(mem, "POST", "/api/panel/illegal/craft", { recipeId: "klose_k17" });
    assert.equal(start.status, 200, JSON.stringify(start.body));
    assert.equal(start.body.craft.kind, "pistol");
    assert.equal(inv.countOf("MEM", "carcasse_pistolet"), 0);
    assert.equal(start.body.faction.craft.id, start.body.craft.id);
    // Un seul établi, et pas de fin instantanée
    assert.equal((await call(mem, "POST", "/api/panel/illegal/craft", { recipeId: "ammo" })).status, 400);
    const fast = await call(mem, "POST", `/api/panel/illegal/craft/${start.body.craft.id}/finish`, { score: 100 });
    assert.equal(fast.status, 400);
    db.prepare("UPDATE illegal_crafts SET started_at = started_at - ?").run(craft.MIN_MS);
    const end = await call(mem, "POST", `/api/panel/illegal/craft/${start.body.craft.id}/finish`, { score: 93 });
    assert.equal(end.status, 200, JSON.stringify(end.body));
    assert.equal(inv.countOf("MEM", "klose_k17"), 1);
    assert.equal(end.body.craft.quality, "Excellente");
    assert.equal(end.body.faction.crafts[0].by, "Mia Test");
});

test("annuler rend les matières ; minimum de membres en jeu pour les armes lourdes", async () => {
    const mem = login("MEM");
    give("MEM", "douilles", 1);
    give("MEM", "poudre", 1);
    const s = await call(mem, "POST", "/api/panel/illegal/craft", { recipeId: "ammo" });
    assert.equal(s.status, 200, JSON.stringify(s.body));
    assert.equal(inv.countOf("MEM", "poudre"), 0);
    const c = await call(mem, "POST", `/api/panel/illegal/craft/${s.body.craft.id}/cancel`, {});
    assert.equal(c.status, 200);
    assert.equal(inv.countOf("MEM", "poudre"), 1);

    factions.setBusiness({ managerId: "MGR", factionId: fid, business: "weapons_heavy" });
    for (const p of ["carcasse_pompe", "canon_lisse", "mecanisme_arme"]) give("LEAD", p, 1);
    presence.checkOut?.("MEM");
    const lead = login("LEAD");
    presence.checkOut?.("MEM");
    const few = await call(lead, "POST", "/api/panel/illegal/craft", { recipeId: "goodwin_comshot_12" });
    assert.equal(few.status, 400);
    assert.match(few.body.error, /membre/);
    login("MEM");
    const ok = await call(lead, "POST", "/api/panel/illegal/craft", { recipeId: "goodwin_comshot_12" });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.equal(ok.body.craft.kind, "shotgun");
});
