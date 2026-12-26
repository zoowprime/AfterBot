// Tests de la drogue : nom choisi à la fabrication, vente dans la rue par secteur : node --test tests/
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
const factions = require("../src/illegal/factions");
const craft = require("../src/illegal/craft");
const drugs = require("../src/illegal/drugs");
const street = require("../src/illegal/street");
const { getItem, ITEMS } = require("../src/inventory/catalogue");

const give = (id, item, n) => inv.staffAdd({ discordId: id, itemId: item, quantity: n, staffId: "RESP" });
const slotOf = (id, base) => inv.getSlots(id).find((s) => s.item_id.split(":")[0] === base);
const HOUR = 3_600_000;
const crosstown = street.SECTORS.find((s) => s.id === "crosstown");

let fid;
const SPOT = { x: 480.123, y: 505.5, name: "Coin de rue" };

test.before(async () => {
    server = createApiServer(client).listen(0);
    await new Promise((r) => server.once("listening", r));
    base = `http://127.0.0.1:${server.address().port}`;
    for (const [id, first] of [["MGR", "Max"], ["LEAD", "Leo"], ["BOB", "Bob"], ["RESP", "Rex"], ["MODO", "Mo"], ["SOLO", "Sol"]]) {
        bank.createPlayer({ discordId: id, firstName: first, lastName: "Test" });
        inv.createCharacter({ discordId: id, firstName: first, lastName: "Test", nationality: "Américaine", sex: "Homme", birthplace: "Vice City", age: 30, photo: null });
    }
    illegal.setManager({ discordId: "MGR", on: true, staffId: "RESP" });
    for (const id of ["LEAD", "BOB"]) give(id, illegal.TABLET, 1);
    fid = factions.create({ discordId: "LEAD", name: "Labo Nord" }).id;
    const other = factions.create({ discordId: "BOB", name: "Labo Sud" }).id;
    factions.setBusiness({ managerId: "MGR", factionId: fid, business: "cocaine" });
    factions.setBusiness({ managerId: "MGR", factionId: other, business: "cocaine" });
});
test.after(() => server.close());

const age = () => db.prepare("UPDATE illegal_crafts SET started_at = started_at - ?").run(craft.MIN_MS);

test("chaque drogue a une recette, un nom à donner et un prix dans chaque secteur", () => {
    const { BUSINESSES, businessOut } = require("../src/illegal/businesses");
    const named = new Set(BUSINESSES.flatMap((b) => businessOut(b).recipes.filter((r) => r.named).flatMap((r) => r.outputs.map((o) => o.itemId))));
    const list = ITEMS.filter((i) => i.drug).map((i) => i.id);
    assert.equal(list.length, 6);
    assert.deepEqual([...named].sort(), [...list].sort());
    assert.deepEqual([...street.COLUMNS].sort(), [...list].sort());
    assert.equal(street.SECTORS.length, 10);
    for (const s of street.SECTORS) assert.ok(s.price.length === 6 && s.demand.length === 6, s.id);
});

test("fabriquer du crack nommé avec de la cocaïne pure nommée", async () => {
    const lead = login("LEAD");
    login("BOB");
    give("LEAD", "cocaine_pure", 1);
    const brand = drugs.brandFor({ itemId: "cocaine_pure", name: "Neige", factionId: fid, discordId: "LEAD" });
    inv.addRaw("LEAD", `cocaine_pure:${brand}`, 2);
    give("LEAD", "produit_coupe", 1);
    give("LEAD", "sachets_vides", 1);
    const start = (name) => call(lead, "POST", "/api/panel/illegal/craft", { recipeId: "crack", name });

    for (const bad of [undefined, "  ", "x", "a".repeat(25), "<b>oups</b>", "---"]) assert.equal((await start(bad)).status, 400, String(bad));
    assert.equal(drugs.haveOf("LEAD", "cocaine_pure"), 3);

    // Annuler rend exactement ce qui a été pris, avec les noms
    const first = await start("Caillou  Rouge");
    assert.equal(first.status, 200, JSON.stringify(first.body));
    assert.equal(first.body.craft.kind, "crack");
    assert.equal(drugs.haveOf("LEAD", "cocaine_pure"), 1);
    await call(lead, "POST", `/api/panel/illegal/craft/${first.body.craft.id}/cancel`, {});
    assert.equal(inv.countOf("LEAD", "cocaine_pure"), 1);
    assert.equal(inv.countOf("LEAD", `cocaine_pure:${brand}`), 2);

    const again = await start("CAILLOU ROUGE");
    age();
    const end = await call(lead, "POST", `/api/panel/illegal/craft/${again.body.craft.id}/finish`, { score: 90 });
    assert.equal(end.status, 200, JSON.stringify(end.body));
    const slot = slotOf("LEAD", "crack");
    assert.equal(slot.quantity, 10);
    assert.equal(slot.item.name, "Caillou Rouge (crack)");
    assert.equal(end.body.craft.outputs[0].itemId, "crack");
    assert.deepEqual(end.body.faction.brands.crack, ["Caillou Rouge"]);

    // L'icône et le bouton de vente
    const shown = (await call(lead, "GET", "/api/panel/inventory")).body.items.find((i) => i.itemId === slot.item_id);
    assert.equal(shown.icon, "crack");
    assert.equal(shown.sellable, true);
    assert.equal((await call(lead, "GET", `/api/panel/icons/${slot.item_id}.png`)).status, 200);

    // Le nom appartient au groupe ; donné à un autre joueur, il reste
    assert.throws(() => drugs.brandFor({ itemId: "crack", name: "caillou rouge", factionId: factions.membershipOf("BOB").faction.id, discordId: "BOB" }), /déjà pris/);
    inv.give({ fromId: "LEAD", toId: "SOLO", slotId: slot.id, quantity: 3 });
    assert.equal(slotOf("SOLO", "crack").item.name, "Caillou Rouge (crack)");
    assert.equal(getItem("crack:9999").name, "Crack");
});

test("vendre par l'API : zone à confirmer, prix et demande jamais envoyés, une unité contre du liquide", async () => {
    const solo = login("SOLO");
    const slot = slotOf("SOLO", "crack");
    const info = await call(solo, "GET", "/api/panel/street");
    assert.deepEqual(Object.keys(info.body.sectors[0]).sort(), ["id", "name"]);
    assert.equal((await call(solo, "POST", "/api/panel/street", { slotId: slot.id, sector: "southside" })).status, 400);
    assert.equal((await call(solo, "POST", "/api/panel/street", { slotId: slot.id, sector: "paris", spot: SPOT, onSite: true })).status, 400);
    const tablet = slotOf("LEAD", "tablette_illegale");
    assert.equal((await call(login("LEAD"), "POST", "/api/panel/street", { slotId: tablet.id, sector: "southside", spot: SPOT, onSite: true })).status, 400);

    assert.match((await call(solo, "POST", "/api/panel/street", { slotId: slot.id, sector: "southside", onSite: true })).body.error, /sur la carte/);
    const started = await call(solo, "POST", "/api/panel/street", { slotId: slot.id, sector: "southside", spot: SPOT, onSite: true });
    assert.equal(started.status, 200, JSON.stringify(started.body));
    const { id } = started.body.sale;
    assert.deepEqual(started.body.sale, { id, status: "searching", sector: "southside", sectorName: "Southside", itemId: slot.item_id, name: "Caillou Rouge (crack)", price: null, searchLeft: started.body.sale.searchLeft, dealLeft: 0 });
    assert.equal((await call(solo, "POST", `/api/panel/street/${id}/finish`, {})).status, 400);

    // Un client arrive : 5 secondes d'échange, pas moins
    db.prepare("UPDATE street_sales SET found_at = ? WHERE id = ?").run(Date.now(), id);
    const deal = (await call(solo, "GET", `/api/panel/street/${id}`)).body.sale;
    assert.equal(deal.status, "deal");
    assert.equal(deal.price, null);
    assert.equal((await call(solo, "POST", `/api/panel/street/${id}/finish`, {})).status, 400);
    assert.equal((await call(login("LEAD"), "GET", `/api/panel/street/${id}`)).status, 400);
    db.prepare("UPDATE street_sales SET found_at = found_at - ? WHERE id = ?").run(street.DEAL_MS, id);
    const end = await call(solo, "POST", `/api/panel/street/${id}/finish`, {});
    assert.equal(end.status, 200, JSON.stringify(end.body));
    assert.ok(end.body.sale.price >= 57 && end.body.sale.price <= 63, String(end.body.sale.price));
    assert.equal(end.body.left, 2);
    assert.equal(inv.countOf("SOLO", "argent"), end.body.sale.price);
    assert.equal((await call(solo, "POST", `/api/panel/street/${id}/finish`, {})).status, 400, "pas deux fois");
    assert.equal(inv.countOf("SOLO", slot.item_id), 2);
});

test("recherche : 30 secondes au plus, personne si le hasard ou les clients manquent, annuler ne fait rien gagner", () => {
    const slot = slotOf("SOLO", "crack");
    const now = Date.now() + HOUR;
    const start = (random, at = now) => street.start({ discordId: "SOLO", slotId: slot.id, sector: "la_perle", now: at, random: () => random });
    const nobody = start(0.99).sale;
    assert.equal(street.state({ discordId: "SOLO", saleId: nobody.id, now: now + 29_000 }).status, "searching");
    assert.equal(street.state({ discordId: "SOLO", saleId: nobody.id, now: now + 30_000 }).status, "none");
    assert.throws(() => street.finish({ discordId: "SOLO", saleId: nobody.id, now: now + 36_000 }));

    const later = now + 60_000;
    const fast = start(0, later).sale;
    assert.equal(street.state({ discordId: "SOLO", saleId: fast.id, now: later + 3_000 }).status, "deal");
    assert.equal(street.state({ discordId: "SOLO", saleId: fast.id, now: later + 3_000 + street.DEAL_MS + 61_000 }).status, "none");

    const third = later + HOUR;
    const slow = start(0.99, third).sale;
    street.cancel({ discordId: "SOLO", saleId: slow.id });
    const retry = start(0, third + 1_000).sale;
    assert.equal(street.state({ discordId: "SOLO", saleId: retry.id, now: third + 10_000 }).status, "searching");
    assert.equal(street.state({ discordId: "SOLO", saleId: retry.id, now: third + 30_000 }).status, "deal");
});

test("économie : saturation, concurrence, pénurie, événements, et secteurs indépendants", () => {
    const now = Date.now();
    const item = "ecstasy";
    const at = (sector, t = now, group = "") => street.market(street.SECTORS.find((s) => s.id === sector), item, group, t);
    assert.equal(at("crosstown").price, 75);
    const full = at("crosstown").full;

    const insert = db.prepare("INSERT INTO street_sales (discord_id, grp, sector, item_id, status, started_at, ends_at, done_at) VALUES ('X', ?, 'crosstown', ?, 'done', ?, ?, ?)");
    insert.run("f:98", "ecstasy:4", now, now, now);
    insert.run("f:99", "ecstasy", now, now, now);
    insert.run("f:99", "crack", now, now, now);
    assert.equal(at("crosstown", now, "f:98").price, Math.round(75 * 0.92));
    assert.equal(at("crosstown", now, "f:1").price, Math.round(75 * 0.84));
    assert.equal(at("crosstown", now + 3 * HOUR, "f:1").price, 75);

    // Plus de clients : prix en baisse et plus personne, puis ils reviennent
    db.prepare("INSERT INTO street_cells (sector, item_id, clients, buzz, at, last_sale) VALUES ('crosstown', ?, 0, 1, ?, ?)").run(item, now, now);
    const empty = at("crosstown", now, "f:98");
    assert.ok(empty.demand > crosstown.demand[4], "les ventes font monter la demande");
    assert.ok(empty.price < 75 * 0.85);
    assert.equal(Math.round(at("crosstown", now + 2 * HOUR).clients), Math.round(full));
    assert.equal(at("crosstown", now + 60 * HOUR).price, Math.round(75 * 1.15));
    assert.equal(at("southside").price, 65, "les autres secteurs ne bougent pas");

    street.setEvent({ sector: "balsero", kind: "police", pricePct: 20, demand: -2, minutes: 30, staffId: "RESP", now });
    assert.equal(at("balsero").price, 72);
    assert.equal(at("balsero").demand, 0);
    assert.equal(at("balsero", now + 31 * 60_000).price, 60);
});

test("staff : ventes visibles par tous les grades, prix par les responsables seulement", async () => {
    const modo = await call(login("MODO"), "GET", "/api/panel/staff/street");
    assert.equal(modo.status, 200);
    assert.ok(modo.body.sales.some((s) => s.player === "Sol Test" && s.sector === "Southside"));
    assert.equal(modo.body.sectors, undefined);
    assert.equal((await call(login("SOLO"), "GET", "/api/panel/staff/street")).status, 403);
    assert.equal((await call(login("MODO"), "POST", "/api/panel/staff/street/cells", { sector: "downtown", cells: [] })).status, 403);

    const resp = login("RESP");
    const seen = (await call(resp, "GET", "/api/panel/staff/street")).body.sectors.find((s) => s.id === "downtown");
    assert.equal(seen.cells[1].price, 180);
    const saved = await call(resp, "POST", "/api/panel/staff/street/cells", { sector: "downtown", cells: [{ itemId: "cocaine_pure", price: 200, demand: 4 }] });
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    assert.equal(saved.body.sectors.find((s) => s.id === "downtown").cells[1].price, 200);
    assert.equal((await call(resp, "POST", "/api/panel/staff/street/cells", { sector: "downtown", cells: [{ itemId: "crack", price: 0, demand: 9 }] })).status, 400);
    const event = await call(resp, "POST", "/api/panel/staff/street/event", { sector: "downtown", kind: "event", label: "Carnaval", pricePct: 10, demand: 1, minutes: 60 });
    assert.equal(event.status, 200, JSON.stringify(event.body));
    assert.equal((await call(resp, "POST", "/api/panel/staff/street/event", { sector: "downtown", end: true })).status, 200);
});

test("VDPD : alerte à chaque vente au-delà de 8, pendant 10 minutes, puis le compte repart", async () => {
    for (const [id, first] of [["COP", "Cole"], ["OFF", "Olga"]]) bank.createPlayer({ discordId: id, firstName: first, lastName: "Test" });
    for (const [id, first] of [["COP", "Cole"], ["OFF", "Olga"]]) inv.createCharacter({ discordId: id, firstName: first, lastName: "Test", nationality: "Américaine", sex: "Homme", birthplace: "Vice City", age: 30, photo: null });
    const vdpd = company.createCompany({ bossId: "COP", name: "VDPD", staffId: "RESP", sector: "police" });
    company.staffHire({ companyId: vdpd.id, employeeId: "OFF", staffId: "RESP" });
    const cop = login("COP");
    assert.deepEqual(street.policeOnDuty(), ["COP"], "seulement les policiers en jeu");

    give("LEAD", "ecstasy", 40);
    const slot = slotOf("LEAD", "ecstasy");
    const t0 = Date.now() - 5 * 60_000;
    const sell = (now) => {
        const { sale } = street.start({ discordId: "LEAD", slotId: slot.id, sector: "stockyard", now: now - 20_000, random: () => 0.5 });
        db.prepare("UPDATE street_sales SET found_at = ? WHERE id = ?").run(now - street.DEAL_MS, sale.id);
        return street.finish({ discordId: "LEAD", saleId: sale.id, now }).alert;
    };
    for (let i = 0; i < 8; i++) assert.equal(sell(t0 + i * 1000), null, `vente ${i + 1}`);
    assert.deepEqual(sell(t0 + 10_000), { sectorName: "Stockyard", at: t0 + 10_000, count: 9, dm: true });
    assert.deepEqual(sell(t0 + 20_000), { sectorName: "Stockyard", at: t0 + 20_000, count: 10, dm: false });
    assert.equal(sell(t0 + 75_000).dm, true);

    const seen = (await call(cop, "GET", "/api/panel/rp/live")).body.alerts;
    assert.deepEqual(seen, [{ sector: "stockyard", sectorName: "Stockyard", count: 11, at: t0 + 75_000, expiresAt: t0 + 10_000 + street.ALERT_MS }]);
    assert.deepEqual((await call(login("SOLO"), "GET", "/api/panel/rp/live")).body.alerts, []);

    const end = t0 + 10_000 + street.ALERT_MS;
    assert.equal(sell(end - 1).count, 12);
    for (let i = 0; i < 8; i++) assert.equal(sell(end + i * 1000), null, `nouvelle série, vente ${i + 1}`);
    assert.equal(sell(end + 9_000).count, 9);
    assert.equal(street.alertsFor("COP", end + 9_000 + street.ALERT_MS).length, 0);

    // Par le panel : le policier est prévenu tout de suite, le vendeur n'en sait rien
    for (let i = 0; i < 8; i++) db.prepare("INSERT INTO street_sales (discord_id, grp, sector, item_id, status, started_at, ends_at, done_at) VALUES ('X', 'p:X', 'balsero', 'crack', 'done', 1, 1, ?)").run(Date.now() - 1000);
    const waiting = call(cop, "GET", `/api/panel/rp/live?after=${(await call(cop, "GET", "/api/panel/rp/live")).body.cursor}`);
    const lead = login("LEAD");
    const { id } = (await call(lead, "POST", "/api/panel/street", { slotId: slot.id, sector: "balsero", spot: SPOT, onSite: true })).body.sale;
    db.prepare("UPDATE street_sales SET found_at = ? WHERE id = ?").run(Date.now() - street.DEAL_MS, id);
    const sold = await call(lead, "POST", `/api/panel/street/${id}/finish`, {});
    assert.equal(sold.status, 200, JSON.stringify(sold.body));
    assert.equal(sold.body.alert, undefined);
    const told = (await waiting).body;
    assert.ok(told.alerts.some((a) => a.sectorName === "Balsero" && a.count === 9));
    // Le cercle est au point placé par le vendeur, sans son nom ni le produit
    const circle = told.dispatch.find((a) => a.kind === "sale");
    assert.deepEqual([circle.x, circle.y, circle.place, circle.done], [480.12, 505.5, "Coin de rue", false]);
    assert.doesNotMatch(JSON.stringify(circle), /LEAD|ecstasy/i);
    assert.equal((await call(lead, "GET", "/api/panel/rp/live")).body.dispatch, null);
});

test("inventaire plein : prévenu avant de chercher un client", () => {
    inv.removeByItem("SOLO", "argent", inv.countOf("SOLO", "argent"));
    while (inv.getSlots("SOLO").length < inv.MAX_SLOTS) give("SOLO", "tournevis", 1);
    assert.throws(() => street.start({ discordId: "SOLO", slotId: slotOf("SOLO", "crack").id, sector: "southside" }), /plein/);
});
