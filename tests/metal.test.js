// Tests de la métallurgie (étapes, attente, caisses, direction, prix, ventes) : node --test tests/*.test.js
process.env.DATABASE_PATH = ":memory:";
const test = require("node:test");
const assert = require("node:assert");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { db } = require("../src/database/db");
const bank = require("../src/economy/bank");
const inv = require("../src/inventory/inventory");
const { getItem } = require("../src/inventory/catalogue");
const company = require("../src/company/company");
const metal = require("../src/metal/metal");
const work = require("../src/metal/work");
const rules = require("../src/metal/metalRules");
const { RECIPES, PACKS, PRICES, VEINS, REFINE, MATERIALS } = require("../src/metal/recipes");
const { CLASSES, AMMO } = require("../src/weapons/parts");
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
const REST = 7 * 60_000;
let server, base, id;
const cookies = {};
function login(who) {
    if (cookies[who]) return cookies[who];
    const token = crypto.randomBytes(8).toString("hex");
    db.prepare("INSERT INTO sessions (token_hash, discord_id, expires_at) VALUES (?, ?, ?)")
        .run(crypto.createHash("sha256").update(token).digest("hex"), who, Date.now() + 600000);
    require("../src/session/presence").checkIn(who);
    return (cookies[who] = `ap_session=${token}`);
}
async function call(who, method, url, body) {
    const res = await fetch(base + url, { method, headers: { cookie: login(who), "content-type": "application/json", origin: "http://localhost:5173" }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, body: await res.json() };
}
const api = (who, method, url, body) => call(who, method, `/api/panel/metal/${id}${url}`, body);
async function ok(promise) {
    const r = await promise;
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    return r.body;
}
async function refused(promise, pattern) {
    const r = await promise;
    assert.strictEqual(r.status, 400, JSON.stringify(r.body));
    if (pattern) assert.match(r.body.error, pattern);
}

// Joueur parfait
const allSparks = (p) => p.sparks.map((s) => [s.at + 200, s.id]);
function perfectSmelt(p) {
    const heat = [];
    let value = p.heat.start;
    let from = null;
    for (let t = 0; t < p.heat.duration; t += p.heat.step) {
        const hold = value < rules.heatZone(p.heat, t);
        if (hold && from === null) from = t;
        if (!hold && from !== null) { heat.push([from, t]); from = null; }
        value = rules.heatNext(p.heat, value, hold);
    }
    if (from !== null) heat.push([from, p.heat.duration]);
    let at = 500;
    const pour = p.pour.rates.map((r) => { const g = [at, at + 1000 / r]; at = g[1] + 400; return g; });
    return { heat, pour, strike: Array.from({ length: p.strike.beats }, (_, i) => rules.beatAt(p.strike, i) + 20) };
}
// Recule les heures : l'étape a duré assez longtemps / l'attente est passée
const played = (jobId) => db.prepare("UPDATE metal_jobs SET started_at = started_at - 120000 WHERE id = ?").run(jobId);
const skipRest = () => db.prepare("UPDATE metal_jobs SET finished_at = finished_at - ? WHERE status = 'done'").run(REST + 1000);
async function doJob(who, body, gesturesOf) {
    const job = await ok(api(who, "POST", "/jobs", body));
    played(job.id);
    return ok(api(who, "POST", `/jobs/${job.id}/finish`, { gestures: gesturesOf(job.params) }));
}
const stock = (item) => metal.stockCount(id, item);

test.before(async () => {
    server = createApiServer(client).listen(0);
    await new Promise((r) => server.once("listening", r));
    base = `http://127.0.0.1:${server.address().port}`;
    for (const [who, first] of [["BOSS", "Bob"], ["EMP", "Eve"], ["CO", "Carl"], ["OUT", "Oscar"], ["RESP", "Rex"], ["MODO", "Max"]]) {
        bank.createPlayer({ discordId: who, firstName: first, lastName: "Test" });
        inv.createCharacter({ discordId: who, firstName: first, lastName: "Test", nationality: "Américaine", sex: "Homme", birthplace: "Vice City", age: 30, photo: null });
    }
    id = company.createCompany({ bossId: "BOSS", name: "Fonderie du Port", staffId: "RESP", sector: "metallurgy" }).id;
    company.staffHire({ companyId: id, employeeId: "EMP", staffId: "RESP" });
    company.staffHire({ companyId: id, employeeId: "CO", staffId: "RESP" });
});
test.after(() => server.close());

test("règles : parfait très haut, absent presque rien, cliquer partout ne sert à rien", () => {
    for (let i = 0; i < 40; i++) {
        const load = rules.makeLoad(25);
        assert.ok(load.sparks.every((s) => s.at > 0 && s.at + s.life <= load.duration), JSON.stringify(load));
        assert.strictEqual(rules.scoreLoad(load, allSparks(load)), 100);
        assert.strictEqual(rules.scoreLoad(load, []), 0);
        assert.strictEqual(rules.scoreLoad(load, load.sparks.map((s) => [s.at + s.life + 300, s.id])), 0);
        const p = rules.makeSmelt();
        const good = rules.scoreSmelt(p, perfectSmelt(p));
        assert.ok(good.score >= 95, JSON.stringify(good));
        assert.ok(rules.scoreSmelt(p, {}).score <= 15, JSON.stringify(rules.scoreSmelt(p, {})));
        // Appui permanent et martelage
        const spam = { heat: [[0, 99999]], pour: [[0, 14000]], strike: Array.from({ length: 60 }, (_, k) => k * 130) };
        assert.ok(rules.scoreSmelt(p, spam).score < 40, JSON.stringify(rules.scoreSmelt(p, spam)));
    }
    for (const bad of [null, "x", 3, [["a", "b"]], { heat: [[NaN, 1]], pour: {}, strike: [null, "z"] }]) {
        const p = rules.makeSmelt();
        assert.ok(Number.isInteger(rules.scoreSmelt(p, bad).score));
    }
});

test("données : objets et icônes présents, caisses cohérentes avec les armes", () => {
    const ids = new Set([...Object.keys(PRICES), ...MATERIALS, ...VEINS.map((v) => v.item), ...REFINE.map((r) => r.to), ...RECIPES.map((r) => r.id), ...PACKS.map((p) => p.id), ...[...RECIPES, ...PACKS].flatMap((r) => r.cost.map(([i]) => i))]);
    for (const i of ids) {
        assert.ok(getItem(i), `objet absent : ${i}`);
        assert.ok(fs.existsSync(path.join(__dirname, "../assets/inventory/icons", `${i}.png`)), `icône absente : ${i}`);
        assert.ok(PRICES[i], `prix absent : ${i}`);
    }
    for (const p of PACKS.filter((x) => getItem(x.id).use?.kind === "pack")) {
        assert.strictEqual(getItem(p.id).weight, p.cost.reduce((s, [i, n]) => s + getItem(i).weight * n, 0), `poids de ${p.id}`);
    }
    // Tout ce qu'il faut pour assembler les armes et les munitions se fabrique ici
    const made = new Set([...[...RECIPES, ...PACKS].map((r) => r.id), ...REFINE.map((r) => r.to)]);
    for (const [part] of [...Object.values(CLASSES).flatMap((c) => c.parts), ...AMMO.inputs]) assert.ok(made.has(part), `pièce non fabriquée : ${part}`);
    for (const [pack, cls, n] of [["caisse_pistolet", "pistol", 3], ["caisse_smg", "smg", 2], ["caisse_pompe", "shotgun", 2], ["caisse_fusil", "rifle", 2], ["caisse_precision", "sniper", 1]]) {
        assert.deepStrictEqual(PACKS.find((p) => p.id === pack).cost, CLASSES[cls].parts.map(([i, q]) => [i, q * n]), pack);
    }
});

test("chaîne complète : récolte, attente, traitement, attente, fonte au choix", async () => {
    const job = await ok(api("EMP", "POST", "/jobs", { kind: "harvest", target: "fer" }));
    await refused(api("EMP", "POST", `/jobs/${job.id}/finish`, { gestures: allSparks(job.params) }), /Trop rapide/);
    // Fenêtre refermée puis rouverte : la même étape reprend
    const again = await ok(api("EMP", "POST", "/jobs", { kind: "harvest", target: "cuivre" }));
    assert.strictEqual(again.id, job.id);
    assert.strictEqual(again.resumed, true);
    await refused(api("BOSS", "POST", `/jobs/${job.id}/finish`, {}), /pas la tienne/);
    played(job.id);
    const got = await ok(api("EMP", "POST", `/jobs/${job.id}/finish`, { gestures: allSparks(job.params) }));
    assert.strictEqual(got.amount, 14);
    assert.strictEqual(got.score, 100);
    assert.strictEqual(stock("minerai_fer"), 14);
    assert.strictEqual(stock("charbon"), 3);
    await refused(api("EMP", "POST", `/jobs/${job.id}/finish`, {}), /déjà terminée/);

    // Le joueur attend, et le lot aussi (même pour un collègue)
    await refused(api("EMP", "POST", "/jobs", { kind: "harvest", target: "fer" }), /Souffle un peu/);
    await refused(api("BOSS", "POST", "/jobs", { kind: "refine", target: "fer" }), /au repos/);
    let view = await ok(api("EMP", "GET", ""));
    assert.ok(view.wait > REST - 10_000 && view.wait <= REST);
    assert.strictEqual(view.materials.find((m) => m.itemId === "minerai_fer").resting, 14);

    skipRest();
    const refined = await doJob("EMP", { kind: "refine", target: "fer" }, allSparks);
    assert.strictEqual(refined.amount, 11); // 80 % de 14
    assert.strictEqual(stock("minerai_fer"), 0);
    await refused(api("BOSS", "POST", "/jobs", { kind: "smelt", target: "canon_court", quantity: 1 }), /au repos/);

    skipRest();
    await refused(api("EMP", "POST", "/jobs", { kind: "smelt", target: "canon_court", quantity: 9 }), /entre 1 et 4/);
    await refused(api("EMP", "POST", "/jobs", { kind: "smelt", target: "klose_k17", quantity: 1 }), /Choisis/);
    const cast = await doJob("EMP", { kind: "smelt", target: "canon_court", quantity: 3 }, perfectSmelt);
    assert.strictEqual(cast.amount, 3);
    assert.strictEqual(cast.item, "canon_court");
    assert.ok(cast.detail.heat >= 90);
    assert.strictEqual(stock("canon_court"), 3);
    assert.strictEqual(stock("fer_traite"), 5);
    assert.strictEqual(stock("charbon"), 0);
    view = await ok(api("EMP", "GET", ""));
    assert.strictEqual(view.recent[0].itemId, "canon_court");
});

test("AFK et abandon : coulée ratée, matières rendues", async () => {
    skipRest();
    company.addToStock(id, "charbon", 5);
    const before = stock("fer_traite");
    const job = await ok(api("BOSS", "POST", "/jobs", { kind: "smelt", target: "jeu_cles", quantity: 1 }));
    assert.strictEqual(stock("fer_traite"), before - 3);
    await ok(api("BOSS", "POST", `/jobs/${job.id}/abandon`));
    assert.strictEqual(stock("fer_traite"), before);
    assert.strictEqual(stock("charbon"), 5);
    // Abandonner ne fait pas attendre ; oublier l'étape rend aussi les matières
    const left = await ok(api("BOSS", "POST", "/jobs", { kind: "smelt", target: "jeu_cles", quantity: 1 }));
    db.prepare("UPDATE metal_jobs SET started_at = started_at - ? WHERE id = ?").run(16 * 60_000, left.id);
    await ok(api("BOSS", "GET", ""));
    assert.strictEqual(stock("fer_traite"), before);
    const failed = await doJob("BOSS", { kind: "smelt", target: "jeu_cles", quantity: 1 }, () => ({}));
    assert.strictEqual(failed.amount, 0);
    assert.strictEqual(stock("jeu_cles"), 0);
    assert.strictEqual(stock("fer_traite"), before - 3);
});

test("assemblage puis ouverture d'une caisse", async () => {
    await refused(api("EMP", "POST", "/packs/caisse_pistolet", { quantity: 1 }), /Il manque/);
    for (const [i, n] of getItem("caisse_pistolet").use.content) company.addToStock(id, i, n);
    const canons = stock("canon_court");
    await ok(api("EMP", "POST", "/packs/caisse_pistolet", { quantity: 1 }));
    assert.strictEqual(stock("caisse_pistolet"), 1);
    assert.strictEqual(stock("canon_court"), canons - 3);
    await refused(api("EMP", "POST", "/packs/caisse_pistolet", { quantity: 0 }));

    inv.addRaw("OUT", "caisse_pistolet", 1);
    const slot = inv.getSlots("OUT").find((s) => s.item_id === "caisse_pistolet");
    const out = await ok(call("OUT", "POST", "/api/panel/inventory/use", { slotId: slot.id }));
    assert.match(out.message, /ouverte/);
    const have = inv.getSlots("OUT");
    assert.ok(!have.some((s) => s.item_id === "caisse_pistolet"));
    const count = (i) => have.filter((s) => s.item_id === i).reduce((n, s) => n + s.quantity, 0);
    for (const [i, n] of getItem("caisse_pistolet").use.content) assert.strictEqual(count(i), n, i);
});

test("direction : coffre, co-patrons, licencié puis repris", async () => {
    await refused(api("CO", "GET", "/lead"), /Réservé/);
    await refused(api("EMP", "POST", "/deputies", { memberId: "EMP", on: true }), /Seul le patron/);
    await refused(api("BOSS", "POST", "/deputies", { memberId: "OUT", on: true }), /ne travaille pas/);
    await ok(api("BOSS", "POST", "/deputies", { memberId: "CO", on: true }));
    await ok(api("CO", "POST", "/vault/store", { itemId: "caisse_pistolet", quantity: 1 }));
    assert.strictEqual(stock("caisse_pistolet"), 0);
    const lead = await ok(api("CO", "GET", "/lead"));
    assert.strictEqual(lead.isBoss, false);
    assert.deepStrictEqual(lead.vault.slots.map((s) => [s.itemId, s.quantity]), [["caisse_pistolet", 1]]);
    await refused(api("EMP", "POST", "/vault/take", { itemId: "caisse_pistolet", quantity: 1 }), /Réservé/);
    await refused(api("CO", "POST", "/vault/take", { itemId: "caisse_pistolet", quantity: 2 }), /que 1/);
    await ok(api("CO", "POST", "/vault/take", { itemId: "caisse_pistolet", quantity: 1 }));
    assert.ok(inv.getSlots("CO").some((s) => s.item_id === "caisse_pistolet"));

    company.fire({ bossId: "BOSS", employeeId: "CO" });
    await refused(api("CO", "GET", ""));
    db.prepare("UPDATE metal_deputies SET named_at = named_at - 1000").run();
    company.staffHire({ companyId: id, employeeId: "CO", staffId: "RESP" });
    await refused(api("CO", "GET", "/lead"), /Réservé/);
});

test("classement : le meilleur en premier, toute l'équipe, par période", async () => {
    let r = (await ok(api("BOSS", "GET", "/lead?period=all"))).ranking;
    assert.deepStrictEqual(r.map((x) => x.id), ["EMP", "BOSS", "CO"]);
    assert.deepStrictEqual([r[0].harvest, r[0].refine, r[0].smelt, r[0].total], [1, 1, 1, 3]);
    assert.strictEqual(r[2].total, 0);
    db.prepare("UPDATE metal_jobs SET finished_at = finished_at - ? WHERE actor_id = 'EMP'").run(8 * 86_400_000);
    r = (await ok(api("BOSS", "GET", "/lead?period=week"))).ranking;
    assert.strictEqual(r[0].id, "BOSS");
    assert.strictEqual((await ok(api("BOSS", "GET", "/lead?period=month"))).ranking[0].id, "EMP");
});

test("prix de l'entreprise, facture en liquide, caisse et versement", async () => {
    await refused(api("EMP", "POST", "/prices", { values: { cric: 1 } }), /Réservé/);
    await refused(api("BOSS", "POST", "/prices", { values: { cric: 0 } }), /Prix de/);
    await ok(api("BOSS", "POST", "/prices", { values: { cric: 333, caisse_garage: 1500 } }));
    let sales = await ok(api("EMP", "GET", "/sales"));
    const price = (s, i) => s.prices.find((p) => p.itemId === i);
    assert.strictEqual(price(sales, "cric").price, 333);
    assert.strictEqual(price(sales, "cric").advised, PRICES.cric);
    assert.strictEqual(price(sales, "caisse_garage").price, 1500);
    // Le staff change le prix conseillé : celui de l'entreprise reste ; vide = conseillé
    await ok(call("RESP", "POST", "/api/panel/staff/metal/prices", { values: { cric: 260, tournevis: 65 } }));
    await ok(api("BOSS", "POST", "/prices", { values: { caisse_garage: null } }));
    sales = await ok(api("EMP", "GET", "/sales"));
    assert.strictEqual(price(sales, "cric").price, 333);
    assert.strictEqual(price(sales, "tournevis").price, 65);
    assert.strictEqual(price(sales, "caisse_garage").price, PRICES.caisse_garage);

    await refused(api("EMP", "POST", "/invoices", { buyerId: "OUT", lines: [{ itemId: "tomate", quantity: 1, price: 5 }] }));
    const bill = await ok(api("EMP", "POST", "/invoices", { buyerId: "OUT", lines: [{ itemId: "cric", quantity: 2, price: 333 }] }));
    inv.staffAdd({ discordId: "OUT", itemId: "argent", quantity: 1000, staffId: "RESP" });
    const mine = await ok(call("OUT", "GET", "/api/panel/invoices"));
    const seen = Object.values(mine).filter(Array.isArray).flat().find((x) => x.number === bill.number);
    assert.strictEqual(seen.trade, "Métallurgie");
    await ok(call("OUT", "POST", `/api/panel/invoices/${seen.id}/pay`, { method: "cash" }));
    assert.strictEqual(inv.countOf("OUT", "argent"), 1000 - 666);
    await refused(api("EMP", "POST", "/payout", { amount: 1 }));
});

test("staff : modérateur refusé, resp. staff règle l'attente", async () => {
    assert.strictEqual((await call("MODO", "POST", "/api/panel/staff/metal/settings", { values: { rest_minutes: 1 } })).status, 403);
    assert.strictEqual((await call("RESP", "POST", "/api/panel/staff/metal/settings", { values: { harvest_min: 100 } })).status, 400);
    await ok(call("RESP", "POST", "/api/panel/staff/metal/settings", { values: { rest_minutes: 0 } }));
    await doJob("EMP", { kind: "harvest", target: "charbon" }, () => []);
    assert.strictEqual(work.waitLeft("EMP"), 0);
    const got = await doJob("EMP", { kind: "harvest", target: "charbon" }, () => []);
    assert.strictEqual(got.amount, 8);
    assert.deepStrictEqual(got.extra, []);
});
