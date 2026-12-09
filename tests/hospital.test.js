// Tests de l'hôpital (étape 1 : secteur, postes, licences) : node --test tests/
process.env.DATABASE_PATH = ":memory:";
const test = require("node:test");
const assert = require("node:assert");
const crypto = require("crypto");
const { db } = require("../src/database/db");
const bank = require("../src/economy/bank");
const inv = require("../src/inventory/inventory");
const company = require("../src/company/company");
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
function login(id) {
    const token = crypto.randomBytes(8).toString("hex");
    db.prepare("INSERT INTO sessions (token_hash, discord_id, expires_at) VALUES (?, ?, ?)")
        .run(crypto.createHash("sha256").update(token).digest("hex"), id, Date.now() + 60000);
    return `ap_session=${token}`;
}
async function call(cookie, method, url, body) {
    const res = await fetch(base + url, { method, headers: { cookie, "content-type": "application/json", origin: "http://localhost:5173" }, body: body ? JSON.stringify(body) : undefined });
    const type = res.headers.get("content-type") || "";
    return { status: res.status, body: type.includes("json") ? await res.json() : null, type };
}

test.before(async () => {
    server = createApiServer(client).listen(0);
    await new Promise((r) => server.once("listening", r));
    base = `http://127.0.0.1:${server.address().port}`;
    for (const [id, first] of [["DIR", "Ana"], ["DOC", "Bob"], ["NUR", "Cid"], ["AMB", "Dan"], ["OUT", "Eve"], ["RESP", "Rex"], ["BOSS2", "Fay"]]) {
        bank.createPlayer({ discordId: id, firstName: first, lastName: "Test" });
        inv.createCharacter({ discordId: id, firstName: first, lastName: "Test", nationality: "Américaine", sex: "Homme", birthplace: "Vice City", age: 30, photo: null });
    }
});
test.after(() => server.close());

test("hôpital : secteur à la création, un seul hôpital, postes, effectif et licences", async () => {
    const resp = login("RESP");
    const modo = login("MODO");
    // Le secteur est proposé et doit exister
    const sectors = await call(resp, "GET", "/api/panel/staff/sectors");
    assert.ok(sectors.body.sectors.some((s) => s.id === "hospital"));
    assert.equal((await call(resp, "POST", "/api/panel/staff/players/DIR/company/create", { name: "Clinique", sector: "boulangerie" })).status, 400);
    const created = await call(resp, "POST", "/api/panel/staff/players/DIR/company/create", { name: "Hôpital Central", sector: "hospital" });
    assert.equal(created.status, 200, JSON.stringify(created.body));
    // Un seul hôpital en ville
    assert.equal((await call(resp, "POST", "/api/panel/staff/players/BOSS2/company/create", { name: "Clinique Nord", sector: "hospital" })).status, 400);
    const hosp = company.membershipOf("DIR").company;
    assert.equal(hosp.sector, "hospital");
    assert.ok(hosp.activity.length > 0);
    for (const id of ["DOC", "NUR", "AMB"]) company.staffHire({ companyId: hosp.id, employeeId: id, staffId: "RESP" });

    // Le patron est directeur par défaut ; les employés sont à affecter
    const dir = login("DIR");
    let o = await call(dir, "GET", `/api/panel/hospital/${hosp.id}`);
    assert.equal(o.status, 200, JSON.stringify(o.body));
    assert.equal(o.body.me.role, "director");
    assert.equal(o.body.team.find((p) => p.id === "DOC").role, null);
    assert.equal(o.body.staffing.level, "incomplete");
    // Un non-membre n'y a pas accès ; un employé ne donne pas de poste
    assert.equal((await call(login("OUT"), "GET", `/api/panel/hospital/${hosp.id}`)).status, 400);
    assert.equal((await call(login("DOC"), "POST", `/api/panel/hospital/${hosp.id}/role`, { memberId: "DOC", role: "director" })).status, 400);

    // Postes : un médecin sans licence est signalé
    const setDoc = await call(dir, "POST", `/api/panel/hospital/${hosp.id}/role`, { memberId: "DOC", role: "doctor" });
    assert.equal(setDoc.status, 200);
    assert.match(setDoc.body.message, /exercice illégal/);
    await call(dir, "POST", `/api/panel/hospital/${hosp.id}/role`, { memberId: "NUR", role: "nurse" });
    await call(dir, "POST", `/api/panel/hospital/${hosp.id}/role`, { memberId: "AMB", role: "paramedic" });
    o = await call(dir, "GET", `/api/panel/hospital/${hosp.id}`);
    assert.equal(o.body.staffing.level, "incomplete"); // licences manquantes

    // Licences : seul le Resp. staff délivre ; le papier arrive dans l'inventaire
    assert.equal((await call(modo, "POST", "/api/panel/staff/players/DOC/licences", { kind: "doctor", action: "issue" })).status, 403);
    const issued = await call(resp, "POST", "/api/panel/staff/players/DOC/licences", { kind: "doctor", action: "issue" });
    assert.equal(issued.status, 200, JSON.stringify(issued.body));
    assert.match(issued.body.licences.doctor.number, /^LM-\d{4}-\d{4}$/);
    assert.equal(inv.countOf("DOC", "licence_medecin"), 1);
    assert.equal((await call(resp, "POST", "/api/panel/staff/players/DOC/licences", { kind: "doctor", action: "issue" })).status, 400);
    await call(resp, "POST", "/api/panel/staff/players/NUR/licences", { kind: "nurse", action: "issue" });
    o = await call(dir, "GET", `/api/panel/hospital/${hosp.id}`);
    assert.equal(o.body.staffing.level, "minimum");
    const docView = await call(login("DOC"), "GET", `/api/panel/hospital/${hosp.id}`);
    assert.equal(docView.body.me.can.medical, true);
    assert.equal(docView.body.me.can.manage, false); // un directeur est en poste

    // Le papier se dessine (image webp) depuis l'inventaire
    const docCookie = login("DOC");
    const slot = (await call(docCookie, "GET", "/api/panel/inventory")).body.items.find((i) => i.itemId === "licence_medecin");
    assert.ok(slot?.image);
    const img = await call(docCookie, "GET", slot.image);
    assert.equal(img.status, 200);
    assert.match(img.type, /webp/);
    // Il ne se donne pas
    assert.equal((await call(docCookie, "POST", "/api/panel/inventory/give", { slotId: slot.id, toId: "NUR", quantity: 1 })).status, 400);

    // Suspendue (motif obligatoire) : plus le droit de soigner ; rétablie ; retirée = papier confisqué
    assert.equal((await call(resp, "POST", "/api/panel/staff/players/DOC/licences", { kind: "doctor", action: "suspend" })).status, 400);
    assert.equal((await call(resp, "POST", "/api/panel/staff/players/DOC/licences", { kind: "doctor", action: "suspend", motif: "Faute grave" })).status, 200);
    assert.equal((await call(docCookie, "GET", `/api/panel/hospital/${hosp.id}`)).body.me.can.medical, false);
    const newVersion = (await call(docCookie, "GET", "/api/panel/inventory")).body.items.find((i) => i.itemId === "licence_medecin").image;
    assert.notEqual(newVersion, slot.image);
    await call(resp, "POST", "/api/panel/staff/players/DOC/licences", { kind: "doctor", action: "restore" });
    assert.equal((await call(docCookie, "GET", `/api/panel/hospital/${hosp.id}`)).body.me.can.medical, true);
    await call(resp, "POST", "/api/panel/staff/players/DOC/licences", { kind: "doctor", action: "revoke", motif: "Mort par négligence" });
    assert.equal(inv.countOf("DOC", "licence_medecin"), 0);
    // Fiche staff : les licences sont visibles
    const fiche = await call(resp, "GET", "/api/panel/staff/players/DOC");
    assert.equal(fiche.body.licences.doctor.status, "revoked");
    assert.equal(fiche.body.company.sector, "hospital");

    // Sans directeur : un médecin licencié reprend la gestion
    await call(resp, "POST", "/api/panel/staff/players/DOC/licences", { kind: "doctor", action: "issue" });
    await call(dir, "POST", `/api/panel/hospital/${hosp.id}/role`, { memberId: "DIR", role: "secretary" });
    assert.equal((await call(docCookie, "GET", `/api/panel/hospital/${hosp.id}`)).body.me.can.manage, true);

    // Le reset du personnage annule la licence
    company.resetCharacter({ discordId: "NUR", staffId: "RESP" });
    inv.createCharacter({ discordId: "NUR", firstName: "Cid", lastName: "Neuf", nationality: "Américaine", sex: "Homme", birthplace: "Vice City", age: 30, photo: null });
    assert.equal(require("../src/hospital/licences").isLicensed("NUR", "nurse"), false);

    // Gouvernement : un agent de la Santé nommé par le staff délivre aussi les licences (pas sur lui-même)
    const gov = login("OUT");
    assert.equal((await call(gov, "GET", "/api/panel/health")).status, 400);
    assert.equal((await call(resp, "POST", "/api/panel/staff/players/OUT/health-official", { on: true })).body.healthOfficial, true);
    assert.equal((await call(gov, "GET", "/api/panel/jobs")).body.job.health, true);
    const found = await call(gov, "GET", "/api/panel/health?q=Cid");
    assert.ok(found.body.players.some((p) => p.id === "NUR"));
    const govIssue = await call(gov, "POST", "/api/panel/health/players/NUR/licences", { kind: "nurse", action: "issue" });
    assert.equal(govIssue.status, 200, JSON.stringify(govIssue.body));
    assert.equal(govIssue.body.player.licences.nurse.status, "active");
    assert.equal((await call(gov, "POST", "/api/panel/health/players/OUT/licences", { kind: "doctor", action: "issue" })).status, 400);
    await call(resp, "POST", "/api/panel/staff/players/OUT/health-official", { on: false });
    assert.equal((await call(gov, "POST", "/api/panel/health/players/NUR/licences", { kind: "nurse", action: "suspend", motif: "Test" })).status, 400);
});
