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
const supply = require("../src/illegal/supply");
const cash = (id, n) => inv.staffAdd({ discordId: id, itemId: "argent", quantity: n, staffId: "RESP" });

let fid;
test.before(async () => {
    server = createApiServer(client).listen(0);
    await new Promise((r) => server.once("listening", r));
    base = `http://127.0.0.1:${server.address().port}`;
    for (const [id, first] of [["MGR", "Max"], ["LEAD", "Leo"], ["MEM", "Mia"], ["RESP", "Rex"], ["OUT", "Oli"]]) {
        bank.createPlayer({ discordId: id, firstName: first, lastName: "Test" });
        inv.createCharacter({ discordId: id, firstName: first, lastName: "Test", nationality: "Américaine", sex: "Homme", birthplace: "Vice City", age: 30, photo: null });
    }
    illegal.setManager({ discordId: "MGR", on: true, staffId: "RESP" });
    for (const id of ["LEAD", "MEM", "OUT"]) inv.staffAdd({ discordId: id, itemId: illegal.TABLET, quantity: 1, staffId: "RESP" });
    const f = factions.create({ discordId: "LEAD", name: "Gang Sud" });
    fid = f.id;
    const i = factions.invite({ actorId: "LEAD", targetId: "MEM" });
    factions.answerInvite({ discordId: "MEM", inviteId: i.id, accept: true });
});
test.after(() => server.close());

test("sans business on ne commande pas ; ensuite seulement les objets de ses recettes", async () => {
    const lead = login("LEAD");
    const none = await call(lead, "POST", "/api/panel/illegal/supply", { items: [{ itemId: "engrais", quantity: 2 }] });
    assert.equal(none.status, 400);
    assert.match(none.body.error, /business/);
    factions.setBusiness({ managerId: "MGR", factionId: fid, business: "weed" });
    const view = await call(lead, "GET", "/api/panel/illegal");
    assert.deepEqual(view.body.faction.catalogue.map((i) => i.itemId).sort(), ["sachets_vides"]);
    assert.deepEqual(view.body.faction.fromFarm.map((i) => i.itemId).sort(), ["engrais", "graines_cannabis"]);
    // Graines et engrais : à acheter à une ferme
    const farmOnly = await call(lead, "POST", "/api/panel/illegal/supply", { items: [{ itemId: "engrais", quantity: 2 }] });
    assert.equal(farmOnly.status, 400);
    assert.match(farmOnly.body.error, /ferme/);
    const wrong = await call(lead, "POST", "/api/panel/illegal/supply", { items: [{ itemId: "canon_court", quantity: 1 }] });
    assert.equal(wrong.status, 400);
    const tooMuch = await call(lead, "POST", "/api/panel/illegal/supply", { items: [{ itemId: "sachets_vides", quantity: 201 }] });
    assert.equal(tooMuch.status, 400);
    // Un membre simple ne commande pas
    const mem = await call(login("MEM"), "POST", "/api/panel/illegal/supply", { items: [{ itemId: "sachets_vides", quantity: 1 }] });
    assert.equal(mem.status, 400);
});

test("boucle complète : demande, devis, paiement, import, récupération", async () => {
    const lead = login("LEAD");
    const mgr = login("MGR");
    const req = await call(lead, "POST", "/api/panel/illegal/supply", { items: [{ itemId: "sachets_vides", quantity: 170 }] });
    assert.equal(req.status, 200, JSON.stringify(req.body));
    const id = req.body.faction.orders[0].id;
    assert.equal(req.body.faction.orders[0].cost, undefined); // la faction ne voit pas le prix étranger

    // Payer avant le devis : impossible
    const early = await call(lead, "POST", `/api/panel/illegal/supply/${id}/pay`, {});
    assert.equal(early.status, 400);

    const seen = await call(mgr, "GET", "/api/panel/illegal");
    const order = seen.body.supply.find((o) => o.id === id);
    assert.equal(order.cost, 170 * 5);
    const q = await call(mgr, "POST", `/api/panel/illegal/supply/${id}/quote`, { price: 2000 });
    assert.equal(q.status, 200, JSON.stringify(q.body));

    const broke = await call(lead, "POST", `/api/panel/illegal/supply/${id}/pay`, {});
    assert.equal(broke.status, 400);
    cash("LEAD", 2500);
    const paid = await call(lead, "POST", `/api/panel/illegal/supply/${id}/pay`, {});
    assert.equal(paid.status, 200, JSON.stringify(paid.body));
    assert.equal(inv.countOf("LEAD", "argent"), 500);
    assert.equal(supply.balanceOf("MGR"), 2000);
    // Payée : plus d'annulation
    const late = await call(lead, "POST", `/api/panel/illegal/supply/${id}/cancel`, {});
    assert.equal(late.status, 400);

    const shipped = await call(mgr, "POST", `/api/panel/illegal/supply/${id}/ship`, {});
    assert.equal(shipped.status, 200, JSON.stringify(shipped.body));
    assert.equal(supply.balanceOf("MGR"), 2000 - 850);
    const notYet = await call(lead, "POST", `/api/panel/illegal/supply/${id}/collect`, {});
    assert.equal(notYet.status, 400);
    db.prepare("UPDATE illegal_supply SET eta = 0").run();
    // Les membres simples voient la commande mais ne la récupèrent pas
    const memView = await call(login("MEM"), "GET", "/api/panel/illegal");
    assert.equal(memView.body.faction.orders[0].status, "arrived");
    const memCollect = await call(login("MEM"), "POST", `/api/panel/illegal/supply/${id}/collect`, {});
    assert.equal(memCollect.status, 400);
    const got = await call(lead, "POST", `/api/panel/illegal/supply/${id}/collect`, {});
    assert.equal(got.status, 200, JSON.stringify(got.body));
    assert.equal(inv.countOf("LEAD", "sachets_vides"), 170);
});

test("refus, annulation, plafond de commandes, caisse et prix staff", async () => {
    const lead = login("LEAD");
    const mgr = login("MGR");
    const ids = [];
    for (let i = 0; i < 3; i++) {
        const r = await call(lead, "POST", "/api/panel/illegal/supply", { items: [{ itemId: "sachets_vides", quantity: 1 }] });
        assert.equal(r.status, 200, JSON.stringify(r.body));
        ids.push(r.body.faction.orders[0].id);
    }
    const fourth = await call(lead, "POST", "/api/panel/illegal/supply", { items: [{ itemId: "sachets_vides", quantity: 1 }] });
    assert.equal(fourth.status, 400);
    assert.equal((await call(mgr, "POST", `/api/panel/illegal/supply/${ids[0]}/refuse`, { reason: "Pas de stock" })).status, 200);
    assert.equal((await call(lead, "POST", `/api/panel/illegal/supply/${ids[1]}/cancel`, {})).status, 200);
    // Un autre joueur ne touche pas aux commandes
    assert.equal((await call(login("OUT"), "POST", `/api/panel/illegal/supply/${ids[2]}/quote`, { price: 1 })).status, 400);

    // Caisse : dépôt et retrait en liquide
    cash("MGR", 1000);
    const dep = await call(mgr, "POST", "/api/panel/illegal/wallet/deposit", { amount: 1000 });
    assert.equal(dep.status, 200, JSON.stringify(dep.body));
    assert.equal(dep.body.wallet, 2150);
    const out = await call(mgr, "POST", "/api/panel/illegal/wallet/withdraw", { amount: 5000 });
    assert.equal(out.status, 400);
    const ok = await call(mgr, "POST", "/api/panel/illegal/wallet/withdraw", { amount: 150 });
    assert.equal(ok.status, 200);
    assert.equal(inv.countOf("MGR", "argent"), 150);

    // Prix d'import : Resp. staff+
    const modo = await call(login("MODO"), "POST", "/api/panel/staff/illegal/prices", { values: { sachets_vides: 10 } });
    assert.equal(modo.status, 403);
    const set = await call(login("RESP"), "POST", "/api/panel/staff/illegal/prices", { values: { sachets_vides: 10 } });
    assert.equal(set.status, 200, JSON.stringify(set.body));
    assert.equal(supply.priceOf("sachets_vides"), 10);
    const staff = await call(login("RESP"), "GET", "/api/panel/staff/illegal");
    assert.ok(staff.body.prices.some((p) => p.itemId === "lunette"));
    assert.ok(!staff.body.prices.some((p) => p.itemId === "engrais")); // acheté à une ferme, pas importé
});
