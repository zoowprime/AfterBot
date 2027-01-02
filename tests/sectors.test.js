// Tests des secteurs d'activité (création, secteur unique, changer de secteur, patron de la banque) : node --test tests/
process.env.DATABASE_PATH = ":memory:";
const test = require("node:test");
const assert = require("node:assert");
const crypto = require("crypto");
const { db } = require("../src/database/db");
const bank = require("../src/economy/bank");
const inv = require("../src/inventory/inventory");
const company = require("../src/company/company");
const { SECTORS } = require("../src/company/sectors");
const { createApiServer } = require("../src/api/server");

const GRADES = { RESP: "respStaff" };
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
function login(id) {
    const token = crypto.randomBytes(8).toString("hex");
    db.prepare("INSERT INTO sessions (token_hash, discord_id, expires_at) VALUES (?, ?, ?)")
        .run(crypto.createHash("sha256").update(token).digest("hex"), id, Date.now() + 60000);
    require("../src/session/presence").checkIn(id);
    return `ap_session=${token}`;
}
async function call(cookie, method, url, body) {
    const res = await fetch(base + url, { method, headers: { cookie, "content-type": "application/json", origin: "http://localhost:5173" }, body: body ? JSON.stringify(body) : undefined });
    const type = res.headers.get("content-type") || "";
    return { status: res.status, body: type.includes("json") ? await res.json() : null };
}

test.before(async () => {
    server = createApiServer(client).listen(0);
    await new Promise((r) => server.once("listening", r));
    base = `http://127.0.0.1:${server.address().port}`;
    for (const [id, first] of [["FOUNDER", "Leo"], ["COFOUNDER", "Max"], ["GARA", "Gus"], ["OTHER", "Oli"], ["RESP", "Rex"]]) {
        bank.createPlayer({ discordId: id, firstName: first, lastName: "Test" });
        inv.createCharacter({ discordId: id, firstName: first, lastName: "Test", nationality: "Américaine", sex: "Homme", birthplace: "Vice City", age: 30, photo: null });
    }
});
test.after(() => server.close());

test("secteurs : les 14 sont proposés, les institutions sont uniques", async () => {
    const resp = login("RESP");
    const { body } = await call(resp, "GET", "/api/panel/staff/sectors");
    const ids = body.sectors.map((s) => s.id);
    for (const id of ["hospital", "government", "police", "bank", "liquor", "store247", "fastfood", "gunshop", "garage", "dealership", "realestate", "taxi", "justice", "lawfirm"]) {
        assert.ok(ids.includes(id), id);
    }
    assert.ok(body.sectors.every((s) => s.icon && s.name && s.description));
    const unique = SECTORS.filter((s) => s.unique).map((s) => s.id).sort();
    assert.deepEqual(unique, ["bank", "government", "hospital", "justice", "police", "taxi"]);

    // Un secteur simple se crée comme une entreprise classique
    const garage = await call(resp, "POST", "/api/panel/staff/players/GARA/company/create", { name: "Garage Ocean", sector: "garage" });
    assert.equal(garage.status, 200, JSON.stringify(garage.body));
    assert.equal(company.membershipOf("GARA").company.sector, "garage");
});

test("banque : créée avec le secteur, unique, puis changer de patron vers le co-fondateur", async () => {
    const resp = login("RESP");
    const created = await call(resp, "POST", "/api/panel/staff/players/FOUNDER/company/create", { name: "Banque Winchester", sector: "bank" });
    assert.equal(created.status, 200, JSON.stringify(created.body));
    const bk = company.membershipOf("FOUNDER").company;
    // Une seule banque en ville
    const second = await call(resp, "POST", "/api/panel/staff/players/OTHER/company/create", { name: "Autre Banque", sector: "bank" });
    assert.equal(second.status, 400);
    assert.match(second.body.error, /unique/);

    // Changer de patron : le co-fondateur devient patron, l'ancien ne reste pas
    const boss = await call(resp, "POST", `/api/panel/staff/companies/${bk.id}/boss`, { bossId: "COFOUNDER", keepOldBoss: false });
    assert.equal(boss.status, 200, JSON.stringify(boss.body));
    const now = company.getCompany(bk.id);
    assert.equal(now.boss_id, "COFOUNDER");
    assert.equal(now.sector, "bank");
    assert.equal(company.membershipOf("FOUNDER"), null);
    const fiche = await call(resp, "GET", `/api/panel/staff/companies/${bk.id}`);
    assert.equal(fiche.body.sectorLabel, "Banque Winchester");
});

test("changer de secteur : entreprise classique → secteur, unique respecté", async () => {
    const resp = login("RESP");
    // Entreprise créée en classique (comme avant l'ajout des secteurs)
    const created = await call(resp, "POST", "/api/panel/staff/players/OTHER/company/create", { name: "Old Bank" });
    assert.equal(created.status, 200);
    const old = company.membershipOf("OTHER").company;
    assert.equal(old.sector, "");
    // La banque existe déjà : refusé
    assert.equal((await call(resp, "POST", `/api/panel/staff/companies/${old.id}/sector`, { sector: "bank" })).status, 400);
    assert.equal((await call(resp, "POST", `/api/panel/staff/companies/${old.id}/sector`, { sector: "nimporte" })).status, 400);
    const ok = await call(resp, "POST", `/api/panel/staff/companies/${old.id}/sector`, { sector: "realestate" });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    const after = company.getCompany(old.id);
    assert.equal(after.sector, "realestate");
    assert.ok(after.activity.length > 0);
    // Même secteur : refusé ; retour en classique : accepté
    assert.equal((await call(resp, "POST", `/api/panel/staff/companies/${old.id}/sector`, { sector: "realestate" })).status, 400);
    assert.equal((await call(resp, "POST", `/api/panel/staff/companies/${old.id}/sector`, { sector: "" })).status, 200);
    assert.ok(company.getLogs(old.id).some((l) => l.action === "sector"));
});
