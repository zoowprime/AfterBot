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
const give = (id) => inv.staffAdd({ discordId: id, itemId: illegal.TABLET, quantity: 1, staffId: "RESP" });

test.before(async () => {
    server = createApiServer(client).listen(0);
    await new Promise((r) => server.once("listening", r));
    base = `http://127.0.0.1:${server.address().port}`;
    for (const [id, first] of [["MGR", "Max"], ["LEAD", "Leo"], ["CO", "Cora"], ["MEM", "Mia"], ["NOTAB", "Ned"], ["RESP", "Rex"], ["LONE", "Lou"]]) {
        bank.createPlayer({ discordId: id, firstName: first, lastName: "Test" });
        inv.createCharacter({ discordId: id, firstName: first, lastName: "Test", nationality: "Américaine", sex: "Homme", birthplace: "Vice City", age: 30, photo: null });
    }
    illegal.setManager({ discordId: "MGR", on: true, staffId: "RESP" });
    for (const id of ["LEAD", "CO", "MEM", "LONE"]) give(id);
});
test.after(() => server.close());

test("créer une faction demande une tablette, le nom est unique", async () => {
    const no = await call(login("NOTAB"), "POST", "/api/panel/illegal/faction", { name: "Les Sans Tablette" });
    assert.equal(no.status, 400);
    assert.match(no.body.error, /tablette/);
    const ok = await call(login("LEAD"), "POST", "/api/panel/illegal/faction", { name: "Bikers du Nord" });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.equal(ok.body.faction.myRole, "lead");
    const dup = await call(login("LONE"), "POST", "/api/panel/illegal/faction", { name: "bikers du nord" });
    assert.equal(dup.status, 400);
});

test("recruter : seulement des joueurs avec tablette, invitation acceptée, co-chef", async () => {
    const lead = login("LEAD");
    const noTab = await call(lead, "POST", "/api/panel/illegal/faction/invites", { playerId: "NOTAB" });
    assert.equal(noTab.status, 400);
    for (const id of ["CO", "MEM"]) {
        const r = await call(lead, "POST", "/api/panel/illegal/faction/invites", { playerId: id });
        assert.equal(r.status, 200, JSON.stringify(r.body));
        const me = login(id);
        const seen = await call(me, "GET", "/api/panel/illegal");
        assert.equal(seen.body.invites.length, 1);
        const acc = await call(me, "POST", `/api/panel/illegal/faction/invites/${seen.body.invites[0].id}/accept`, {});
        assert.equal(acc.status, 200, JSON.stringify(acc.body));
    }
    // Un membre simple ne recrute pas
    const mem = login("MEM");
    const nope = await call(mem, "POST", "/api/panel/illegal/faction/invites", { playerId: "LONE" });
    assert.equal(nope.status, 400);
    // Le chef nomme un co-chef, qui peut recruter
    const role = await call(lead, "POST", "/api/panel/illegal/faction/members/CO/role", { role: "colead" });
    assert.equal(role.status, 200, JSON.stringify(role.body));
    const co = login("CO");
    const inv2 = await call(co, "POST", "/api/panel/illegal/faction/invites", { playerId: "LONE" });
    assert.equal(inv2.status, 200, JSON.stringify(inv2.body));
    const lone = login("LONE");
    const seen = await call(lone, "GET", "/api/panel/illegal");
    const dec = await call(lone, "POST", `/api/panel/illegal/faction/invites/${seen.body.invites[0].id}/decline`, {});
    assert.equal(dec.status, 200);
    // Le co-chef ne nomme pas de co-chef et n'exclut pas un autre co-chef
    const coRole = await call(co, "POST", "/api/panel/illegal/faction/members/MEM/role", { role: "colead" });
    assert.equal(coRole.status, 400);
    const view = await call(mem, "GET", "/api/panel/illegal");
    assert.equal(view.body.faction.members.length, 3);
    assert.equal(view.body.faction.can.manage, false);
    assert.deepEqual(view.body.faction.invites, []);
});

test("le gérant attribue un business, les membres voient les recettes", async () => {
    const f = factions.membershipOf("LEAD").faction;
    const notMgr = await call(login("LEAD"), "POST", `/api/panel/illegal/factions/${f.id}/business`, { business: "weapons_light" });
    assert.equal(notMgr.status, 400);
    const mgr = login("MGR");
    const list = await call(mgr, "GET", "/api/panel/illegal");
    assert.ok(list.body.factions.some((x) => x.name === "Bikers du Nord"));
    assert.ok(list.body.businesses.length >= 2);
    const set = await call(mgr, "POST", `/api/panel/illegal/factions/${f.id}/business`, { business: "weapons_light" });
    assert.equal(set.status, 200, JSON.stringify(set.body));
    const mem = await call(login("MEM"), "GET", "/api/panel/illegal");
    assert.equal(mem.body.faction.business.id, "weapons_light");
    assert.ok(mem.body.faction.business.recipes[0].inputs.length > 0);
    assert.equal(mem.body.faction.business.recipes[0].inputs[0].name, "Carcasse pistolet");
    // Sans tablette sur lui, le membre ne peut plus rien faire dans la faction
    inv.staffRemove({ discordId: "MEM", itemId: illegal.TABLET, quantity: 1, staffId: "RESP" });
    const leaveNo = await call(login("MEM"), "POST", "/api/panel/illegal/faction/invites", { playerId: "LONE" });
    assert.equal(leaveNo.status, 400);
    give("MEM");
});

test("exclure, quitter, passer la main, dissoudre ; staff et reset du personnage", async () => {
    const lead = login("LEAD");
    const leadLeave = await call(lead, "POST", "/api/panel/illegal/faction/leave", {});
    assert.equal(leadLeave.status, 400);
    const kick = await call(login("CO"), "POST", "/api/panel/illegal/faction/members/MEM/kick", {});
    assert.equal(kick.status, 200, JSON.stringify(kick.body));
    assert.equal(factions.membershipOf("MEM"), null);
    const pass = await call(lead, "POST", "/api/panel/illegal/faction/members/CO/lead", {});
    assert.equal(pass.status, 200, JSON.stringify(pass.body));
    assert.equal(factions.membershipOf("CO").role, "lead");
    const left = await call(lead, "POST", "/api/panel/illegal/faction/leave", {});
    assert.equal(left.status, 200);

    // Reset du personnage du chef seul : la faction disparaît
    const fid = factions.membershipOf("CO").faction.id;
    company.resetCharacter({ discordId: "CO", staffId: "RESP" });
    assert.equal(factions.getFaction(fid), null);

    // Le chef dissout en retapant le nom ; le staff dissout avec un motif
    const lone = login("LONE");
    await call(lone, "POST", "/api/panel/illegal/faction", { name: "Cartel Sud" });
    const bad = await call(lone, "POST", "/api/panel/illegal/faction/dissolve", { confirmName: "Cartel" });
    assert.equal(bad.status, 400);
    const okD = await call(lone, "POST", "/api/panel/illegal/faction/dissolve", { confirmName: "cartel sud" });
    assert.equal(okD.status, 200);
    await call(lone, "POST", "/api/panel/illegal/faction", { name: "Cartel Ouest" });
    const staffView = await call(login("RESP"), "GET", "/api/panel/staff/illegal");
    const target = staffView.body.factions.find((x) => x.name === "Cartel Ouest");
    assert.ok(target.list.length === 1);
    const st = await call(login("RESP"), "POST", `/api/panel/staff/illegal/factions/${target.id}/dissolve`, { motif: "Test staff" });
    assert.equal(st.status, 200, JSON.stringify(st.body));
    assert.equal(factions.membershipOf("LONE"), null);
});

test("toutes les armes à feu du catalogue sont fabricables, réparties entre armes légères et lourdes", () => {
    const parts = require("../src/weapons/parts");
    const { getBusiness } = require("../src/illegal/businesses");
    const light = getBusiness("weapons_light").recipes.map((r) => r.id);
    const heavy = getBusiness("weapons_heavy").recipes.map((r) => r.id);
    for (const w of parts.firearms()) {
        assert.ok(parts.classOf(w.id), w.id);
        assert.ok(light.includes(w.id) !== heavy.includes(w.id), `${w.id} doit être dans un seul business`);
    }
    assert.ok(getBusiness("cocaine").recipes.some((r) => r.id === "coke_pure"));
    assert.ok(getBusiness("cocaine").recipes.some((r) => r.id === "coke_cut"));
});
