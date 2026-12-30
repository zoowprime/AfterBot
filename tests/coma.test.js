// Tests du coma, des urgences des médecins et des indices au réveil : node --test tests/coma.test.js
process.env.DATABASE_PATH = ":memory:";
const test = require("node:test");
const assert = require("node:assert");
const crypto = require("crypto");
const { db } = require("../src/database/db");
const bank = require("../src/economy/bank");
const inv = require("../src/inventory/inventory");
const company = require("../src/company/company");
const hospital = require("../src/hospital/hospital");
const presence = require("../src/session/presence");
const coma = require("../src/hospital/coma");
const clues = require("../src/hospital/clues");
const roleplay = require("../src/actions/roleplay");
const { createApiServer } = require("../src/api/server");

const client = {
    config: { discord: { clientId: "1" }, api: { port: 0, phoneUrl: "http://localhost:5173", clientSecret: "x" }, channels: {} },
    panelDirectory: {
        isWhitelisted: async () => true, staffGrade: async (id) => (id === "ADMIN" ? "admin" : null),
        member: async (id) => ({ id, username: id, displayName: id, avatar: null, roles: new Set() }), search: async () => []
    }
};
let server, base;
const cookies = {};
function login(who) {
    if (cookies[who]) return cookies[who];
    const token = crypto.randomBytes(8).toString("hex");
    db.prepare("INSERT INTO sessions (token_hash, discord_id, expires_at) VALUES (?, ?, ?)")
        .run(crypto.createHash("sha256").update(token).digest("hex"), who, Date.now() + 600000);
    presence.checkIn(who);
    return (cookies[who] = `ap_session=${token}`);
}
async function call(who, method, url, body) {
    const res = await fetch(`${base}/api${url}`, { method, headers: { cookie: login(who), "content-type": "application/json", origin: "http://localhost:5173" }, body: body ? JSON.stringify(body) : undefined });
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
const live = (who) => ok(call(who, "GET", "/panel/rp/live?after="));
const SPOT = { x: 400, y: 500, name: "Port de Vice City" };
const hit = (who, targetId, more = {}) => call(who, "POST", "/panel/coma", { targetId, spot: SPOT, cause: "gun", zone: "leg", detail: "Deux balles de pistolet pendant une fuite", ...more });
const PEOPLE = ["BOSS", "DOC", "MEDIC", "CLERK", "THUG", "VICTIM", "CIVIL", "ADMIN"];

test.before(async () => {
    for (const p of PEOPLE) {
        inv.createCharacter({ discordId: p, firstName: p, lastName: "Test", nationality: "Américaine", sex: "Homme", birthplace: "Vice City", age: 30, photo: null });
        bank.createPlayer({ discordId: p, firstName: p, lastName: "Test" });
    }
    const c = company.createCompany({ bossId: "BOSS", name: "VCMC", staffId: "S", sector: "hospital" });
    for (const [id, role] of [["DOC", "doctor"], ["MEDIC", "paramedic"], ["CLERK", "secretary"]]) {
        company.hire({ bossId: "BOSS", employeeId: id });
        hospital.setRole({ actorId: "BOSS", companyId: c.id, memberId: id, role });
    }
    server = createApiServer(client).listen(0);
    await new Promise((r) => server.once("listening", r));
    base = `http://127.0.0.1:${server.address().port}`;
    for (const p of PEOPLE) login(p);
});
test.after(() => server.close());

test("mettre dans le coma : lieu et raison obligatoires, pas soi-même", async () => {
    const form = await ok(call("THUG", "GET", "/panel/coma"));
    assert.ok(form.people.some((p) => p.id === "VICTIM") && !form.people.some((p) => p.id === "THUG"));
    assert.ok(form.causes.every((c) => !("words" in c) && !("body" in c)));
    await refused(hit("THUG", "VICTIM", { spot: null }), /l'endroit sur la carte/);
    await refused(hit("THUG", "VICTIM", { spot: { x: 5000, y: 1 } }), /l'endroit sur la carte/);
    await refused(hit("THUG", "VICTIM", { cause: "" }), /raison/);
    await refused(hit("THUG", "VICTIM", { cause: "other", detail: "" }), /Explique/);
    await refused(hit("THUG", "THUG"), /toi-même/);
    await refused(hit("THUG", "NOBODY"), /Choisis le joueur/);
    assert.equal((await live("VICTIM")).coma, null);
});

let id;
test("l'alerte arrive aux médecins sans la raison, le joueur est bloqué", async () => {
    assert.equal((await ok(hit("THUG", "VICTIM"))).medics, 4);
    await refused(hit("CIVIL", "VICTIM"), /déjà dans le coma/);
    const seen = (await live("DOC")).emergencies;
    assert.equal(seen.list.length, 1);
    id = seen.list[0].id;
    assert.deepEqual([seen.list[0].place, seen.list[0].x, seen.list[0].takenBy, seen.list[0].name], [SPOT.name, SPOT.x, "", ""]);
    // Ni la raison ni l'auteur nulle part
    assert.doesNotMatch(JSON.stringify(seen), /gun|balle|pistolet|THUG/i);
    assert.equal((await live("THUG")).emergencies, null);
    const mine = await live("VICTIM");
    assert.equal(mine.emergencies, null);
    assert.equal(mine.coma.expiresAt - mine.coma.startedAt, coma.COMA_MS);
    assert.doesNotMatch(JSON.stringify(mine.coma), /gun|THUG/);
    await refused(call("VICTIM", "POST", "/panel/coma", { targetId: "THUG", spot: SPOT, cause: "gun" }), /coma/, 423);
    await refused(call("VICTIM", "POST", "/panel/frisk", { targetId: "THUG" }), /coma/, 423);
    await refused(call("VICTIM", "GET", "/messages"), /coma/, 423);
    await ok(call("VICTIM", "GET", "/panel/actions"));
    // Répondre à une fouille ou parler dans le chat RP reste possible
    await refused(call("VICTIM", "POST", "/panel/frisk/1/accept", {}), /terminée/);
    await ok(call("VICTIM", "POST", "/panel/rp/messages", { kind: "do", text: "respire à peine" }));
});

test("prendre en charge, puis réveiller : mention du joueur et indices", async () => {
    await refused(call("CIVIL", "POST", `/panel/emergencies/${id}/take`), /hôpital/);
    await ok(call("MEDIC", "POST", `/panel/emergencies/${id}/take`));
    await ok(call("DOC", "POST", `/panel/emergencies/${id}/take`)); // trop tard : le premier reste
    const [e] = (await live("DOC")).emergencies.list;
    assert.deepEqual([e.takenBy, e.name], ["MEDIC Test", "VICTIM Test"]);
    await refused(call("CIVIL", "POST", `/panel/emergencies/${id}/wake`, {}), /hôpital/);
    await refused(call("CLERK", "POST", `/panel/emergencies/${id}/wake`, {}), /médecins, infirmiers et ambulanciers/);
    await refused(call("MEDIC", "POST", `/panel/emergencies/${id}/wake`, { text: "ok" }), /10 caractères/);
    const out = await ok(call("MEDIC", "POST", `/panel/emergencies/${id}/wake`, { text: "vérifie le pouls et lui parle doucement." }));
    assert.ok(out.woken.clues.length >= 4);
    assert.ok(out.woken.clues.some((c) => c.text.includes("à la jambe")));
    assert.doesNotMatch(JSON.stringify(out.woken), /Deux balles|THUG|Arme à feu/);
    const said = roleplay.active().find((m) => m.authorId === "MEDIC");
    assert.deepEqual([said.kind, said.target.id], ["do", "VICTIM"]);
    const after = await live("VICTIM");
    assert.equal(after.coma, null);
    assert.equal(after.awake.by, "MEDIC Test");
    const tab = (await live("DOC")).emergencies;
    assert.equal(tab.list.length, 0);
    assert.deepEqual(tab.woken[0].clues, out.woken.clues);
    await refused(call("DOC", "POST", `/panel/emergencies/${id}/wake`, {}), /déjà réveillée/);
    await ok(call("VICTIM", "GET", "/panel/coma"));
});

test("après 15 minutes l'alerte disparaît et le joueur est débloqué", () => {
    const start = Date.now() + 1000;
    const c = coma.put({ actorId: "THUG", targetId: "CIVIL", spot: SPOT, cause: "fall", now: start });
    const late = start + coma.COMA_MS;
    assert.equal(coma.listFor("DOC", late - 1).list.length, 1);
    assert.equal(coma.listFor("DOC", late).list.length, 0);
    assert.equal(coma.stateOf("CIVIL", late), null);
    assert.equal(coma.noteOf("CIVIL", late).by, "");
    assert.equal(coma.noteOf("CIVIL", late + coma.NOTE_MS), null);
    assert.throws(() => coma.wake({ actorId: "DOC", id: c.id, now: late }), /terminée/);
    coma.releaseByStaff("CIVIL", "S");
});

test("le staff peut mettre fin à un coma ; limite de comas par joueur", async () => {
    await ok(hit("THUG", "VICTIM", { cause: "blade" }));
    await ok(call("ADMIN", "POST", "/panel/staff/players/VICTIM/custody/release", { motif: "Erreur de joueur" }));
    const s = await live("VICTIM");
    assert.deepEqual([s.coma, s.awake], [null, null]);
    for (const p of ["VICTIM", "CIVIL"]) await ok(hit("THUG", p));
    await refused(hit("THUG", "ADMIN"), /5 comas/);
    // Un soignant dans le coma ne voit pas sa propre urgence et ne se soigne pas
    await ok(hit("CIVIL", "DOC").then(async (r) => (r.status === 423 ? hit("ADMIN", "DOC") : r)));
    const own = coma.activeOf("DOC");
    assert.ok(!(await live("DOC")).emergencies.list.some((e) => e.id === own.id));
    await refused(call("DOC", "POST", `/panel/emergencies/${own.id}/wake`, {}), /coma/, 423);
});

test("indices : jamais de trou dans le texte, précisions reconnues", () => {
    for (const c of clues.CAUSES) {
        for (const z of ["", ...clues.ZONES.map((x) => x.id)]) {
            for (const r of [0, 0.5, 0.99]) {
                const list = clues.make({ cause: c.id, zone: z, random: () => r });
                assert.equal(list.length, 4, c.id);
                assert.equal(new Set(list.map((x) => x.text)).size, 4);
                for (const x of list) assert.doesNotMatch(x.text, /[{}]| {2}|undefined/);
                if (z && c.zone) assert.ok(list.some((x) => x.text.includes(clues.zoneOf(z).at)), `${c.id} ${z}`);
            }
        }
    }
    const texts = (o) => clues.make(o).map((x) => x.text).join(" ");
    assert.match(texts({ cause: "gun", detail: "tiré au fusil à pompe dans le dos" }), /dans le dos/);
    assert.match(texts({ cause: "gun", detail: "tiré au fusil à pompe" }), /impacts groupés/);
    // « Autre » : la vraie cause est retrouvée dans le texte
    assert.match(texts({ cause: "other", detail: "Noyé dans la piscine" }), /bleues|fripé|bouche/);
    // « à côté » n'est pas une côte
    assert.doesNotMatch(texts({ cause: "fall", detail: "tombé à côté du toit" }), /au torse/);
});
