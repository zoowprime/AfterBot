// Une seule banque : l'entreprise « bank » et son équipe. node --test tests/
process.env.DATABASE_PATH = ":memory:";
const test = require("node:test");
const assert = require("node:assert");
const crypto = require("crypto");
const { db } = require("../src/database/db");
const bank = require("../src/economy/bank");
const office = require("../src/economy/bankOffice");
const team = require("../src/economy/bankTeam");
const { isBanker, verifyBankerCode } = require("../src/economy/imperialBankers");
const company = require("../src/company/company");
const jobs = require("../src/company/jobs");
const inv = require("../src/inventory/inventory");
require("../src/citymap/citymap");
const { createApiServer } = require("../src/api/server");

const GRADES = { RESP: "respStaff", MOD: "moderateur" };
const client = {
    config: { discord: { clientId: "1" }, api: { port: 0, phoneUrl: "http://localhost:5173", clientSecret: "x" } },
    panelDirectory: { isWhitelisted: async () => true, staffGrade: async (id) => GRADES[id] || null, member: async (id) => ({ id, username: id, displayName: id, avatar: null, roles: new Set() }), search: async () => [] }
};
let server, base, winchester;

function login(discordId) {
    const token = crypto.randomBytes(8).toString("hex");
    db.prepare("INSERT INTO sessions (token_hash, discord_id, expires_at) VALUES (?, ?, ?)").run(crypto.createHash("sha256").update(token).digest("hex"), discordId, Date.now() + 60000);
    require("../src/session/presence").checkIn(discordId);
    return `ap_session=${token}`;
}
async function call(id, method, url, body) {
    const res = await fetch(`${base}/api/panel${url}`, { method, headers: { cookie: login(id), "content-type": "application/json", origin: "http://localhost:5173" }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, body: await res.json() };
}
const oldBanker = (id, role) => db.prepare("INSERT INTO imperial_bankers (discord_id, active, access_code_hash, added_at, added_by_name, updated_at, bank_role) VALUES (?, 1, 'secret', 1, 'S', 1, ?)").run(id, role);
const staff = { id: "RESP", name: "Rex", access: office.staffAccessOf("respStaff") };
const money = () => db.prepare("SELECT discord_id, account_number, current_balance, savings_balance, buckme_unlocked FROM players ORDER BY discord_id").all();

test.before(async () => {
    for (const id of ["RESP", "MOD", "BOSS", "OLD", "BUSY", "CV", "NEW", "GARAGE", "CLI"]) {
        bank.createPlayer({ discordId: id, firstName: id, lastName: "Test" });
        inv.createCharacter({ discordId: id, firstName: "Jo", lastName: "Test", nationality: "Américaine", sex: "Homme", birthplace: "Vice City", age: 30, photo: null });
    }
    db.prepare("UPDATE players SET buckme_unlocked = 1, current_balance = 123400, savings_balance = 500 WHERE discord_id = 'CLI'").run();
    company.createCompany({ bossId: "GARAGE", name: "Garage", staffId: "RESP", sector: "garage" });
    company.hire({ bossId: "GARAGE", employeeId: "BUSY" });
    server = createApiServer(client).listen(0);
    await new Promise((r) => server.once("listening", r));
    base = `http://127.0.0.1:${server.address().port}`;
});
test.after(() => server.close());

test("l'ancienne banque automatique rejoint l'entreprise, sans toucher à l'argent", () => {
    oldBanker("OLD", "senior");
    oldBanker("BUSY", "senior");
    db.prepare("INSERT INTO rp_job_applications (target, target_name, discord_id, name, created_at) VALUES ('bank', 'Banque Winchester', 'CV', 'Jo Test', 1)").run();
    db.prepare("INSERT INTO map_points (link, category, x, y, created_at) VALUES ('bank', 'bank', 10, 20, 1)").run();
    db.prepare("INSERT INTO bank_settings (key, value, updated_at) VALUES ('bank_open', ?, 1)").run(JSON.stringify({ open: true, at: 42, by: "Rex" }));
    const before = money();

    // Sans entreprise, rien ne bouge
    team.sync();
    assert.ok(isBanker("OLD") && company.membershipOf("OLD") === null);

    winchester = company.createCompany({ bossId: "BOSS", name: "Winchester Bank", staffId: "RESP", sector: "bank" });
    assert.deepEqual(money(), before);
    assert.deepEqual([company.membershipOf("OLD").company.id, office.accessOf("OLD").role], [winchester.id, "senior"]);
    assert.equal(db.prepare("SELECT access_code_hash AS h FROM imperial_bankers WHERE discord_id = 'OLD'").get().h, "secret"); // son code marche toujours
    // Il travaille ailleurs : il reste à son poste et garde l'accès
    assert.deepEqual([company.membershipOf("BUSY").company.name, office.accessOf("BUSY").role], ["Garage", "senior"]);
    assert.deepEqual([office.accessOf("BOSS").role, office.accessOf("BOSS").can.bankers, office.accessOf("BOSS").staff], ["directeur", true, false]);
    assert.equal(jobs.applicationsFor(`company:${winchester.id}`).length, 1);
    assert.equal(db.prepare("SELECT link FROM map_points").get().link, `company:${winchester.id}`);
    assert.deepEqual([company.getCompany(winchester.id).is_open, company.getCompany(winchester.id).open_changed_at], [1, 42]);
    assert.equal(jobs.directory().filter((d) => /bank|banque/i.test(d.name)).length, 1);

    // Relancer (redémarrage) ne change rien, et ne rouvre pas la banque
    jobs.setOpen("BOSS", winchester.id, false);
    const snapshot = () => JSON.stringify([db.prepare("SELECT * FROM imperial_bankers").all(), db.prepare("SELECT * FROM rp_company_members").all(), company.getCompany(winchester.id)]);
    const first = snapshot();
    team.sync();
    assert.equal(snapshot(), first);
});

test("équipe : embauche, code, rang et départ depuis l'entreprise", async () => {
    // Le patron accepte le CV : banquier, avec un code (MP fermés dans ce test)
    const cv = (await call("BOSS", "GET", `/jobs/companies/${winchester.id}`)).body.company.applications[0];
    const hired = await call("BOSS", "POST", `/jobs/applications/${cv.id}/decide`, { accept: true });
    assert.equal(hired.status, 200);
    assert.ok(verifyBankerCode("CV", hired.body.code));
    const sheet = (await call("CV", "GET", `/jobs/companies/${winchester.id}`)).body.company;
    assert.deepEqual([sheet.bank.role, sheet.bank.can.operate, sheet.rank], ["conseiller", false, "Conseiller bancaire"]);
    assert.equal((await call("CV", "GET", "/bank/clients")).status, 200);
    assert.equal((await call("CV", "GET", "/jobs")).body.job.bank, null); // une seule carte : l'entreprise

    // Rang : le patron oui, un employé non ; jamais sur le patron
    assert.equal((await call("CV", "POST", "/bank/bankers/CV/role", { role: "directeur" })).status, 403);
    assert.equal((await call("BOSS", "POST", "/bank/bankers/CV/role", { role: "directeur" })).status, 200);
    assert.deepEqual([office.accessOf("CV").can.plans, office.accessOf("CV").can.bankers], [true, false]);
    assert.equal((await call("RESP", "POST", "/staff/bank/bankers/BOSS/role", { role: "conseiller" })).status, 400);
    assert.equal((await call("RESP", "POST", "/staff/bank/bankers/BOSS/remove", {})).status, 400);

    // Code à soi, puis licencié : plus aucun accès
    const mine = await call("CV", "POST", "/bank/my-code", {});
    assert.ok(verifyBankerCode("CV", mine.body.code));
    company.fire({ bossId: "BOSS", employeeId: "CV", reason: "Test" });
    assert.equal(isBanker("CV"), false);
    assert.equal((await call("CV", "GET", "/bank/clients")).status, 403);
    // Repris plus tard : il repart Conseiller
    company.hire({ bossId: "BOSS", employeeId: "CV" });
    assert.equal(office.accessOf("CV").role, "conseiller");
});

test("staff : ajoute et retire un banquier depuis l'onglet Staff ; le patron passe par les candidatures", async () => {
    assert.equal((await call("BOSS", "POST", "/bank/bankers", { id: "NEW" })).status, 400);
    const added = await call("RESP", "POST", "/staff/bank/bankers", { id: "NEW", role: "senior" });
    assert.equal(added.status, 200);
    assert.ok(verifyBankerCode("NEW", added.body.code));
    assert.deepEqual([company.membershipOf("NEW").company.id, office.accessOf("NEW").role], [winchester.id, "senior"]);
    assert.match((await call("RESP", "POST", "/staff/bank/bankers", { id: "GARAGE" })).body.error, /fait déjà partie de Garage/);
    assert.equal((await call("RESP", "POST", "/staff/bank/bankers/NEW/remove", {})).status, 200);
    assert.deepEqual([company.membershipOf("NEW"), isBanker("NEW")], [null, false]);
    // Le grade ne donne aucun poste RP
    assert.equal((await call("RESP", "GET", "/bank/overview")).status, 403);
    assert.equal((await call("RESP", "GET", "/jobs")).body.job.bank, null);
    assert.equal((await call("MOD", "GET", "/staff/bank/overview")).status, 200);
});

test("changement de patron, puis fermeture : les accès suivent, les comptes restent", () => {
    const before = money();
    company.changeBoss({ companyId: winchester.id, newBossId: "OLD", staffId: "RESP" });
    assert.deepEqual([office.accessOf("OLD").can.bankers, office.accessOf("BOSS").can.bankers], [true, false]);
    company.deleteCompany({ companyId: winchester.id, staffId: "RESP", reason: "Test" });
    for (const id of ["OLD", "BOSS", "CV"]) assert.equal(office.accessOf(id), null);
    assert.equal(office.accessOf("BUSY").role, "senior");
    assert.deepEqual(money(), before);
});
