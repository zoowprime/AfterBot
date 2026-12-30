// Tests de l'onglet Métiers du panel : node --test tests/
process.env.DATABASE_PATH = ":memory:";
const test = require("node:test");
const assert = require("node:assert");
const crypto = require("crypto");
const { db } = require("../src/database/db");
const bank = require("../src/economy/bank");
const inv = require("../src/inventory/inventory");
const company = require("../src/company/company");
const jobs = require("../src/company/jobs");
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
    require("../src/session/presence").checkIn(id); // le joueur est pointé « en jeu »
    return `ap_session=${token}`;
}
async function call(cookie, method, url, body) {
    const res = await fetch(base + url, { method, headers: { cookie, "content-type": "application/json", origin: "http://localhost:5173" }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, body: await res.json() };
}
const MOTIVATION = "Je suis mécanicien depuis dix ans, sérieux et ponctuel.";

test.before(async () => {
    server = createApiServer(client).listen(0);
    await new Promise((r) => server.once("listening", r));
    base = `http://127.0.0.1:${server.address().port}`;
    for (const [id, first] of [["BOSS", "Ana"], ["EMP", "Bob"], ["JOB", "Cid"], ["RESP", "Rex"]]) {
        bank.createPlayer({ discordId: id, firstName: first, lastName: "Test" });
        inv.createCharacter({ discordId: id, firstName: first, lastName: "Test", nationality: "Américaine", sex: "Homme", birthplace: "Vice City", age: 30, photo: null });
    }
    company.createCompany({ bossId: "BOSS", name: "Garage Diaz", staffId: "RESP" });
});
test.after(() => server.close());

test("métiers : annuaire, service ouvert / fermé, candidature acceptée ou refusée", async () => {
    const boss = login("BOSS");
    const job = login("JOB");
    const list = await call(job, "GET", "/api/panel/jobs");
    assert.equal(list.status, 200);
    const garage = list.body.directory.find((d) => d.name === "Garage Diaz");
    assert.ok(garage && !garage.open);
    assert.deepEqual(list.body.directory.map((d) => d.name), ["Garage Diaz"]); // plus de banque automatique
    // Un non-employé voit seulement l'essentiel
    const pub = await call(job, "GET", `/api/panel/jobs/companies/${garage.id}`);
    assert.equal(pub.body.company.role, null);
    assert.equal(pub.body.company.stock, undefined);
    // Il ne peut pas ouvrir le service ; le patron oui
    assert.equal((await call(job, "POST", `/api/panel/jobs/companies/${garage.id}/open`, { open: true })).status, 400);
    assert.equal((await call(boss, "POST", `/api/panel/jobs/companies/${garage.id}/open`, { open: true })).body.company.open, true);
    // Candidature : motivation trop courte, puis envoyée, pas deux fois
    assert.equal((await call(job, "POST", "/api/panel/jobs/apply", { target: garage.key, motivation: "salut" })).status, 400);
    const sent = await call(job, "POST", "/api/panel/jobs/apply", { target: garage.key, motivation: MOTIVATION, availability: "Le soir" });
    assert.equal(sent.status, 200);
    assert.equal((await call(job, "POST", "/api/panel/jobs/apply", { target: garage.key, motivation: MOTIVATION })).status, 400);
    // Le patron voit le CV ; un autre joueur ne peut pas décider
    const full = await call(boss, "GET", `/api/panel/jobs/companies/${garage.id}`);
    assert.equal(full.body.company.applications.length, 1);
    const appId = full.body.company.applications[0].id;
    assert.equal((await call(job, "POST", `/api/panel/jobs/applications/${appId}/decide`, { accept: true })).status, 400);
    // Refus sans réponse impossible ; acceptation = embauche
    assert.equal((await call(boss, "POST", `/api/panel/jobs/applications/${appId}/decide`, { accept: false })).status, 400);
    const ok = await call(boss, "POST", `/api/panel/jobs/applications/${appId}/decide`, { accept: true, answer: "Bienvenue" });
    assert.equal(ok.status, 200);
    assert.equal(company.membershipOf("JOB").company.name, "Garage Diaz");
    // L'employé voit tout et peut quitter
    const mine = await call(job, "GET", `/api/panel/jobs/companies/${garage.id}`);
    assert.equal(mine.body.company.role, "employee");
    assert.ok(Array.isArray(mine.body.company.stock.slots));
    assert.equal((await call(job, "POST", `/api/panel/jobs/companies/${garage.id}/quit`)).status, 200);
    assert.equal(company.membershipOf("JOB"), null);
});

test("métiers : candidature refusée, puis retirée", async () => {
    const emp = login("EMP");
    const garage = jobs.directory().find((d) => d.name === "Garage Diaz");
    await call(emp, "POST", "/api/panel/jobs/apply", { target: garage.key, motivation: MOTIVATION });
    const pending = jobs.applicationsFor(garage.key)[0];
    const no = await call(login("BOSS"), "POST", `/api/panel/jobs/applications/${pending.id}/decide`, { accept: false, answer: "Pas de poste libre" });
    assert.equal(no.body.application.status, "rejected");
    // Retirer sa candidature
    const again = await call(login("JOB"), "POST", "/api/panel/jobs/apply", { target: garage.key, motivation: MOTIVATION });
    assert.equal((await call(login("JOB"), "POST", `/api/panel/jobs/applications/${again.body.application.id}/withdraw`)).body.application.status, "withdrawn");
});

test("staff (ex-/entreprise) : renommer et changer de patron depuis le panel", async () => {
    const resp = login("RESP");
    const garage = jobs.directory().find((d) => d.name === "Garage Diaz");
    const renamed = await call(resp, "POST", `/api/panel/staff/companies/${garage.id}/rename`, { name: "Garage Diaz & Fils", motif: "Demande RP" });
    assert.equal(renamed.status, 200, renamed.body.error);
    assert.match(renamed.body.message, /Garage Diaz & Fils/);
    assert.equal(company.getCompany(garage.id).name, "Garage Diaz & Fils");
    // Un joueur sans grade ne peut pas
    assert.equal((await call(login("JOB"), "POST", `/api/panel/staff/companies/${garage.id}/rename`, { name: "Nope" })).status, 403);
    const boss = await call(resp, "POST", `/api/panel/staff/companies/${garage.id}/boss`, { bossId: "JOB", keepOldBoss: true });
    assert.equal(boss.status, 200, boss.body.error);
    assert.equal(company.getCompany(garage.id).boss_id, "JOB");
    assert.equal(company.membershipOf("BOSS").role, "employee");
});
