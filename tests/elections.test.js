// Tests des élections du gouverneur : node --test tests/elections.test.js
process.env.DATABASE_PATH = ":memory:";
const test = require("node:test");
const assert = require("node:assert");
const crypto = require("crypto");
const { db } = require("../src/database/db");
const bank = require("../src/economy/bank");
const inv = require("../src/inventory/inventory");
const company = require("../src/company/company");
const presence = require("../src/session/presence");
const gov = require("../src/government/government");
const elections = require("../src/government/elections");
const { createApiServer } = require("../src/api/server");

const client = {
    config: { discord: { clientId: "1" }, api: { port: 0, phoneUrl: "http://localhost:5173", clientSecret: "x" }, channels: {} },
    panelDirectory: {
        isWhitelisted: async () => true, staffGrade: async (id) => ({ ADMIN: "admin", MODO: "moderateur" })[id] || null,
        member: async (id) => ({ id, username: id, displayName: id, avatar: null, roles: new Set() }), search: async () => []
    }
};
const program = "Baisser la taxe et ouvrir un nouveau poste de police.";
let server, base, state;
const person = (p) => {
    inv.createCharacter({ discordId: p, firstName: p, lastName: "Test", nationality: "Américaine", sex: "Homme", birthplace: "Vice City", age: 30, photo: null });
    bank.createPlayer({ discordId: p, firstName: p, lastName: "Test" });
};
async function call(who, method, url, body) {
    const token = `tok${who}`;
    db.prepare("INSERT OR IGNORE INTO sessions (token_hash, discord_id, expires_at) VALUES (?, ?, ?)").run(crypto.createHash("sha256").update(token).digest("hex"), who, Date.now() + 600000);
    presence.checkIn(who);
    const res = await fetch(`${base}/api/panel${url}`, { method, headers: { cookie: `ap_session=${token}`, "content-type": "application/json", origin: "http://localhost:5173" }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, body: await res.json() };
}
async function ok(promise) {
    const r = await promise;
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    return r.body;
}
async function refused(promise, pattern, status = 400) {
    const r = await promise;
    assert.strictEqual(r.status, status, JSON.stringify(r.body));
    assert.match(r.body.error, pattern);
}
const act = (who, op, body = {}) => call(who, "POST", `/government/election/${op}`, body);
const staff = (who, op, body = {}) => call(who, "POST", `/staff/government/election/${op}`, body);
const run = (who) => act(who, "run", { slogan: `Votez ${who}`, program });
// Fait passer l'étape en cours, sans attendre
const skip = () => {
    db.exec("UPDATE gov_elections SET candidacy_end = 1 WHERE status = 'candidacy'");
    db.exec("UPDATE gov_elections SET vote_end = 1 WHERE status = 'voting'");
    elections.settle();
};
const idOf = (view, who) => view.election.candidates.find((c) => c.name.startsWith(who)).id;
const boss = () => gov.theCompany().boss_id;

test.before(async () => {
    for (const p of ["GOVE", "AGEN", "GARA", "MECA", "ANNA", "BOBB", "CARL", "ADMIN"]) person(p);
    state = company.createCompany({ bossId: "GOVE", name: "Gouvernement", staffId: "S", sector: "government" });
    company.createCompany({ bossId: "GARA", name: "Garage", staffId: "S", sector: "garage" });
    company.hire({ bossId: "GOVE", employeeId: "AGEN" });
    company.hire({ bossId: "GARA", employeeId: "MECA" });
    db.exec("UPDATE characters SET created_at = 1000");
    server = createApiServer(client).listen(0);
    await new Promise((r) => server.once("listening", r));
    base = `http://127.0.0.1:${server.address().port}`;
});
test.after(() => server.close());

test("ouverture : Resp. staff seulement, une à la fois", async () => {
    await refused(run("ANNA"), /pas ouvertes/);
    await refused(staff("MODO", "open"), /grade/, 403);
    await refused(staff("ANNA", "open"), /grade/, 403);
    assert.strictEqual((await ok(staff("ADMIN", "open"))).election.status, "candidacy");
    await refused(staff("ADMIN", "open"), /déjà en cours/);
});

test("candidatures : un patron ne peut pas, un employé oui, correction et retrait", async () => {
    await refused(run("GARA"), /Tu diriges Garage/);
    await refused(run("PERSONNE"), /personnage/);
    await refused(act("ANNA", "run", { slogan: "A", program }), /Slogan/);
    await refused(act("ANNA", "run", { slogan: "Avec Anna", program: "court" }), /Programme/);
    await ok(run("ANNA"));
    const { view } = await ok(act("ANNA", "run", { slogan: "Tous avec Anna", program }));
    assert.strictEqual(view.election.candidates.length, 1);
    assert.strictEqual(view.election.candidates[0].slogan, "Tous avec Anna");
    assert.strictEqual((await ok(run("MECA"))).view.election.leavesJob, "Garage");
    await ok(run("BOBB"));
    await ok(run("CARL"));
    await ok(act("CARL", "leave"));
    await refused(act("CARL", "leave"), /pas candidat/);
    await refused(act("GOVE", "vote", { candidateId: 1 }), /pas de vote/);
    const list = (await ok(call("ADMIN", "GET", "/staff/government"))).election.candidates;
    await refused(staff("ADMIN", "remove", { candidateId: list.find((c) => c.name.startsWith("BOBB")).id }), /motif/);
    await ok(staff("ADMIN", "remove", { candidateId: list.find((c) => c.name.startsWith("BOBB")).id, motif: "Programme injurieux" }));
    await refused(run("BOBB"), /retiré ta candidature/);
});

test("vote : une voix, secret, personnages déjà créés ; l'élu quitte son métier et dirige", async () => {
    skip();
    person("NEUF");
    const { election } = await ok(call("CARL", "GET", "/government/public"));
    assert.strictEqual(election.status, "voting");
    assert.ok(election.candidates.every((c) => !("votes" in c)));
    const meca = idOf({ election }, "MECA"), anna = idOf({ election }, "ANNA");
    await refused(act("NEUF", "vote", { candidateId: meca }), /prochaine élection/);
    await refused(act("CARL", "vote", { candidateId: 9999 }), /plus dans l'élection/);
    const voted = (await ok(act("CARL", "vote", { candidateId: meca }))).view.election;
    assert.ok(voted.voted && voted.voters === 1);
    assert.ok(!JSON.stringify(voted.candidates).includes("votes"));
    await refused(act("CARL", "vote", { candidateId: anna }), /déjà voté/);
    await ok(act("MECA", "vote", { candidateId: meca }));
    await ok(act("ANNA", "vote", { candidateId: anna }));
    await refused(act("ANNA", "leave"), /ne peux plus/);
    assert.ok(!JSON.stringify((await ok(call("ADMIN", "GET", "/staff/government"))).election.candidates).includes("votes"));
    skip();
    const after = await ok(call("CIVI", "GET", "/government/public"));
    assert.strictEqual(boss(), "MECA");
    assert.strictEqual(gov.memberOf("GOVE").post, "agent");
    assert.strictEqual(gov.memberOf("AGEN").post, "agent");
    assert.strictEqual(after.election.status, "none");
    assert.deepStrictEqual(after.election.last.candidates.map((c) => [c.votes, c.won]), [[2, true], [1, false]]);
    assert.ok(after.election.last.handed);
    assert.match(after.news[0].title, /MECA Test remporte/);
});

test("ouverture automatique après 3 semaines, que le staff peut arrêter", async () => {
    const at = Date.now() + elections.NEXT_MS + 1000;
    await ok(staff("ADMIN", "auto", { on: false }));
    elections.settle(at);
    assert.strictEqual(elections.view("ANNA").status, "none");
    await ok(staff("ADMIN", "auto", { on: true }));
    elections.settle(at - 60_000);
    assert.strictEqual(elections.view("ANNA").status, "none");
    elections.settle(at);
    assert.strictEqual(elections.view("ANNA").status, "candidacy");
});

test("aucun candidat : le gouverneur reste ; un seul : élu sans vote ; annulation", async () => {
    skip();
    assert.strictEqual(boss(), "MECA");
    assert.match(elections.staffView().cancelled, /Aucun candidat/);
    await ok(staff("ADMIN", "open"));
    await ok(run("ANNA"));
    await refused(staff("ADMIN", "cancel"), /motif/);
    await ok(staff("ADMIN", "cancel", { motif: "Erreur de date" }));
    await ok(staff("ADMIN", "open"));
    await ok(run("ANNA"));
    skip();
    assert.strictEqual(boss(), "ANNA");
    assert.strictEqual(company.membershipOf("MECA").company.id, state.id);
});

test("égalité au sort ; personne ne vote : sans résultat ; candidat devenu patron écarté", async () => {
    await ok(staff("ADMIN", "open"));
    await ok(run("BOBB"));
    await ok(run("CARL"));
    skip();
    skip();
    assert.strictEqual(boss(), "ANNA");
    assert.match(elections.staffView().cancelled, /Personne n'a voté/);

    await ok(staff("ADMIN", "open"));
    await ok(run("BOBB"));
    const { view } = await ok(run("CARL"));
    skip();
    await ok(act("BOBB", "vote", { candidateId: idOf(view, "BOBB") }));
    await ok(act("CARL", "vote", { candidateId: idOf(view, "CARL") }));
    skip();
    assert.ok(["BOBB", "CARL"].includes(boss()));
    assert.ok(elections.view("ANNA").last.drawn);

    const loser = boss() === "BOBB" ? "CARL" : "BOBB";
    await ok(staff("ADMIN", "open"));
    await ok(run(loser));
    await ok(run("ANNA"));
    company.createCompany({ bossId: loser, name: "Magasin", staffId: "S" });
    skip();
    assert.strictEqual(boss(), "ANNA");
});

test("personnage effacé : sa candidature aussi ; plus de gouvernement : élection arrêtée", async () => {
    await ok(staff("ADMIN", "open"));
    await ok(run("NEUF"));
    company.resetCharacter({ discordId: "NEUF", staffId: "S" });
    assert.strictEqual(elections.view("ANNA").candidates.length, 0);
    company.deleteCompany({ companyId: state.id, staffId: "S", reason: "test" });
    assert.strictEqual(elections.view("ANNA").status, "none");
});
