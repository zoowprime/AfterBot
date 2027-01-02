// Tests de l'onglet Actions (/me, /do, droits, opération en direct) : node --test tests/
process.env.DATABASE_PATH = ":memory:";
const test = require("node:test");
const assert = require("node:assert");
const crypto = require("crypto");
const { db } = require("../src/database/db");
const inv = require("../src/inventory/inventory");
const company = require("../src/company/company");
const presence = require("../src/session/presence");
const licences = require("../src/hospital/licences");
const hospital = require("../src/hospital/hospital");
const patients = require("../src/hospital/patients");
const factions = require("../src/illegal/factions");
const illegal = require("../src/illegal/illegal");
const roleplay = require("../src/actions/roleplay");
const theatre = require("../src/actions/theatre");
const { createApiServer } = require("../src/api/server");

const client = {
    config: { discord: { clientId: "1" }, api: { port: 0, phoneUrl: "http://localhost:5173", clientSecret: "x" }, channels: {} },
    panelDirectory: {
        isWhitelisted: async () => true, staffGrade: async () => null,
        member: async (id) => ({ id, username: id, displayName: id, avatar: null, roles: new Set() }), search: async () => []
    }
};
let server, base;
function login(id, inGame = true) {
    const token = crypto.randomBytes(8).toString("hex");
    db.prepare("INSERT INTO sessions (token_hash, discord_id, expires_at) VALUES (?, ?, ?)")
        .run(crypto.createHash("sha256").update(token).digest("hex"), id, Date.now() + 60000);
    if (inGame) presence.checkIn(id);
    return `ap_session=${token}`;
}
async function call(cookie, method, url, body) {
    const res = await fetch(base + url, { method, headers: { cookie, "content-type": "application/json", origin: "http://localhost:5173" }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, body: await res.json() };
}

test.before(async () => {
    server = createApiServer(client).listen(0);
    await new Promise((r) => server.once("listening", r));
    base = `http://127.0.0.1:${server.address().port}`;
    for (const [id, first] of [["DOC", "Bob"], ["NUR", "Cid"], ["PAT", "Eve"], ["FAR", "Gil"], ["ILL", "Ida"], ["OFF", "Zoe"]]) {
        inv.createCharacter({ discordId: id, firstName: first, lastName: "Test", nationality: "Américaine", sex: "Homme", birthplace: "Vice City", age: 30, photo: null });
    }
});
test.after(() => server.close());

test("actions RP : /me et /do visibles de tous, mention, 45 secondes", async () => {
    const pat = login("PAT");
    const doc = login("DOC");
    login("OFF", false);
    const people = (await call(pat, "GET", "/api/panel/rp/people")).body.people;
    assert.deepEqual(people.map((p) => p.id), ["DOC"]); // en jeu seulement, sans moi

    assert.equal((await call(pat, "POST", "/api/panel/rp/messages", { kind: "it", text: "bonjour" })).status, 400);
    assert.equal((await call(pat, "POST", "/api/panel/rp/messages", { kind: "me", text: " " })).status, 400);
    assert.equal((await call(pat, "POST", "/api/panel/rp/messages", { kind: "do", text: "salue", targetId: "OFF" })).status, 400);
    assert.equal((await call(pat, "POST", "/api/panel/rp/messages", { kind: "do", text: "salue", targetId: "PAT" })).status, 400);

    // Le panel de DOC attend : il reçoit le message dès qu'il part
    const first = (await call(doc, "GET", "/api/panel/rp/live")).body;
    const waiting = call(doc, "GET", `/api/panel/rp/live?after=${first.cursor}`);
    await new Promise((r) => setTimeout(r, 50));
    assert.equal((await call(pat, "POST", "/api/panel/rp/messages", { kind: "do", text: "tend la main", targetId: "DOC" })).status, 200);
    const got = (await waiting).body;
    assert.equal(got.messages.length, 1);
    assert.equal(got.messages[0].kind, "do");
    assert.equal(got.messages[0].author, "Eve Test");
    assert.equal(got.messages[0].target.id, got.me);
    assert.equal(got.messages[0].expiresAt - got.messages[0].at, 45_000);
    // Pas deux coup sur coup
    assert.equal((await call(pat, "POST", "/api/panel/rp/messages", { kind: "me", text: "se demande" })).status, 400);
    const at = got.messages[0].at;
    roleplay.say({ discordId: "PAT", kind: "me", text: "se demande", now: at + 2000 });
    assert.equal(roleplay.active(at + 44_000).length, 2);
    assert.deepEqual(roleplay.active(at + 46_000).map((m) => m.kind), ["me"]);
    // Hors session : fermé
    presence.checkOut("PAT");
    assert.equal((await call(pat, "GET", "/api/panel/rp/live")).status, 423);
});

test("actions : chacun ne voit que ce qu'il a le droit de faire", async () => {
    const hosp = company.createCompany({ staffId: "S", bossId: "DOC", name: "Hôpital Central", sector: "hospital" });
    company.staffHire({ companyId: hosp.id, employeeId: "NUR", staffId: "S" });
    const doc = login("DOC");
    const nur = login("NUR");
    const see = async (c) => (await call(c, "GET", "/api/panel/actions")).body;
    assert.equal((await see(login("PAT"))).work, null);
    assert.equal((await see(doc)).work, null); // directeur sans licence : aucun geste médical
    licences.apply({ discordId: "DOC", kind: "doctor", action: "issue", actorId: "S" });
    assert.deepEqual((await see(doc)).work.actions, ["surgery", "lab"]);
    hospital.setRole({ actorId: "DOC", companyId: hosp.id, memberId: "NUR", role: "nurse" });
    licences.apply({ discordId: "NUR", kind: "nurse", action: "issue", actorId: "S" });
    assert.deepEqual((await see(nur)).work.actions, ["lab"]);

    company.createCompany({ staffId: "S", bossId: "FAR", name: "Ferme du Sud", sector: "farm" });
    assert.deepEqual((await see(login("FAR"))).work.actions, ["fields", "livestock", "compost"]);

    // Illégal : tablette sur soi + faction + business
    const ill = login("ILL");
    inv.addRaw("ILL", illegal.TABLET, 1);
    assert.equal((await see(ill)).illegal, null);
    const f = factions.create({ discordId: "ILL", name: "Les Ombres" });
    assert.equal((await see(ill)).illegal, null);
    db.prepare("UPDATE illegal_factions SET business = ? WHERE id = ?").run(require("../src/illegal/businesses").BUSINESSES[0].id, f.id);
    assert.equal((await see(ill)).illegal.faction, "Les Ombres");
    inv.removeByItem("ILL", illegal.TABLET, 1);
    assert.equal((await see(ill)).illegal, null);
});

test("opération en direct : invitation, refus sans accord, gestes et résultat", async () => {
    const hosp = company.membershipOf("DOC").company;
    const doc = login("DOC");
    const pat = login("PAT");
    const far = login("FAR");
    const url = `/api/panel/hospital/${hosp.id}`;
    const file = patients.openFile({ actorId: "DOC", companyId: hosp.id, patientId: "PAT", arrival: "walk", circumstance: "road", random: () => 0.6 });
    db.prepare("UPDATE hospital_patients SET given = ? WHERE id = ?").run(JSON.stringify({ anesthesiant: 1 }), file.id);

    assert.equal((await call(login("NUR"), "GET", `${url}/theatre`)).status, 400);
    const view = (await call(doc, "GET", `${url}/theatre`)).body;
    assert.equal(view.patients[0].anesthetized, true);
    assert.equal(view.patients[0].inGame, true);

    const op = (await call(doc, "POST", `${url}/patients/${file.id}/surgery/start`, { operation: "fracture" })).body;
    const send = (body) => call(doc, "POST", `${url}/surgery/${op.id}/live`, body);
    // Sans spectateur : rien n'est gardé, mais pas d'erreur
    assert.deepEqual((await send({ step: 0, stage: "intro", t: 0, events: [] })).body.guests, []);
    // Personne d'autre que le chirurgien n'invite
    assert.equal((await call(login("NUR"), "POST", `${url}/surgery/${op.id}/invite`, { playerIds: ["FAR"] })).status, 400);
    const inv1 = (await call(doc, "POST", `${url}/surgery/${op.id}/invite`, { playerIds: ["PAT", "OFF", "DOC"] })).body;
    assert.deepEqual(inv1.guests.map((g) => [g.id, g.status, g.patient]), [["PAT", "pending", true]]);
    assert.deepEqual(inv1.skipped, ["Zoe Test"]);

    const live = (await call(pat, "GET", "/api/panel/rp/live")).body;
    assert.equal(live.invites[0].id, op.id);
    assert.equal(live.invites[0].forMe, true);
    // Pas encore accepté, ou pas invité : on ne voit rien
    assert.equal((await call(pat, "GET", `/api/panel/theatre/${op.id}`)).status, 400);
    assert.equal((await call(far, "POST", `/api/panel/theatre/${op.id}/accept`)).status, 400);
    assert.equal((await call(pat, "POST", `/api/panel/theatre/${op.id}/accept`)).status, 200);

    await send({ step: 0, stage: "play", t: 200, events: [[10, "m", 170, 200], [40, "d", 170, 200], ["x"], [50, "k", "Enter"], [60, "u"]] });
    let w = (await call(pat, "GET", `/api/panel/theatre/${op.id}`)).body;
    assert.equal(w.stage, "play");
    assert.equal(w.events.length, 3); // les gestes illisibles sont ignorés
    // Attend la suite, et ne reçoit que les nouveaux gestes
    const next = call(pat, "GET", `/api/panel/theatre/${op.id}?after=${w.version}&step=0&from=3`);
    await new Promise((r) => setTimeout(r, 50));
    const back = await send({ step: 0, stage: "between", t: 400, done: true, events: [[300, "m", 200, 200]] });
    assert.equal(back.body.guests[0].status, "watching");
    w = (await next).body;
    assert.equal(w.events.length, 1);
    assert.equal(w.done, true);
    // Phase suivante alors que le spectateur est en retard d'un geste
    await send({ step: 1, stage: "intro", t: 0, events: [] });
    w = (await call(pat, "GET", `/api/panel/theatre/${op.id}?step=0&from=3`)).body;
    assert.equal(w.step, 1);
    assert.equal(w.previous.events.length, 1);

    // Fin : le spectateur voit le résultat, plus d'invitation
    theatre.end(op.id, { status: "success", statusLabel: "Opération réussie", score: 80, detail: {}, died: false });
    w = (await call(pat, "GET", `/api/panel/theatre/${op.id}`)).body;
    assert.equal(w.ended.score, 80);
    assert.equal((await call(pat, "GET", "/api/panel/rp/live")).body.invites.length, 0);

    // Interrompre ferme le direct, et on peut refuser
    await call(doc, "POST", `${url}/surgery/${op.id}/abandon`);
    const op2 = (await call(doc, "POST", `${url}/patients/${file.id}/surgery/start`, { operation: "fracture" })).body;
    await call(doc, "POST", `${url}/surgery/${op2.id}/invite`, { playerIds: ["PAT"] });
    assert.equal((await call(pat, "POST", `/api/panel/theatre/${op2.id}/decline`)).body.status, "declined");
    assert.equal((await call(pat, "GET", `/api/panel/theatre/${op2.id}`)).status, 400);
    await call(doc, "POST", `${url}/surgery/${op2.id}/abandon`);
    assert.equal((await call(pat, "POST", `/api/panel/theatre/${op2.id}/accept`)).status, 400);
});

test("fouille : accord obligatoire, objets pris, papiers regardés, fin", async () => {
    const far = login("FAR");
    const pat = login("PAT");
    const ill = login("ILL");
    inv.addRaw("PAT", "argent", 500);
    inv.addRaw("PAT", "klose_k17", 1);
    inv.addRaw("PAT", "sac_sport", 1);
    require("../src/inventory/equipment").equip({ discordId: "PAT", slotId: inv.getSlots("PAT").find((s) => s.item_id === "sac_sport").id });
    inv.addRaw("PAT", "pain", 3);
    require("../src/inventory/equipment").putInBag({ discordId: "PAT", slotId: inv.getSlots("PAT").find((s) => s.item_id === "pain").id, quantity: 3 });
    const live = async (c) => (await call(c, "GET", "/api/panel/rp/live")).body.frisk;

    // Refus : rien ne s'ouvre, et pas de nouvelle demande tout de suite
    let id = (await call(far, "POST", "/api/panel/frisk", { targetId: "PAT" })).body.id;
    assert.deepEqual([(await live(pat)).role, (await live(pat)).status, (await live(pat)).other], ["target", "asked", "Gil Test"]);
    assert.equal((await call(far, "GET", `/api/panel/frisk/${id}`)).status, 400); // pas encore accepté
    assert.equal((await call(far, "POST", `/api/panel/frisk/${id}/accept`)).status, 400); // pas à lui de répondre
    assert.equal((await call(ill, "POST", "/api/panel/frisk", { targetId: "PAT" })).status, 400); // déjà une demande
    await call(pat, "POST", `/api/panel/frisk/${id}/decline`);
    assert.equal(await live(far), null);
    assert.match((await call(far, "POST", "/api/panel/frisk", { targetId: "PAT" })).body.error, /vient de refuser/);

    // Accord
    id = (await call(ill, "POST", "/api/panel/frisk", { targetId: "PAT" })).body.id;
    assert.equal((await call(pat, "POST", `/api/panel/frisk/${id}/accept`)).status, 200);
    assert.equal((await call(far, "GET", `/api/panel/frisk/${id}`)).status, 400);
    const v = (await call(ill, "GET", `/api/panel/frisk/${id}`)).body;
    const slot = (itemId) => v.pockets.find((s) => s.itemId === itemId);
    assert.equal(v.worn[0].itemId, "sac_sport");
    assert.equal(v.bag.items[0].quantity, 3);
    const take = (body) => call(ill, "POST", `/api/panel/frisk/${id}/take`, body);
    assert.equal((await take({ slotId: slot("carte_identite").id, quantity: 1 })).status, 400);
    assert.equal((await call(ill, "POST", `/api/panel/frisk/${id}/look`, { slotId: slot("carte_identite").id })).status, 200);
    assert.equal((await call(ill, "GET", "/api/panel/shown")).body.shown.length, 1);
    assert.equal((await take({ slotId: slot("argent").id, quantity: 900 })).status, 400);
    assert.equal((await take({ slotId: slot("argent").id, quantity: -5 })).status, 400);
    assert.equal((await take({ slotId: slot("argent").id, quantity: 200 })).status, 200);
    assert.equal((await take({ slotId: slot("klose_k17").id, quantity: 1 })).status, 200);
    assert.equal((await take({ from: "bag", slotId: v.bag.items[0].id, quantity: 2 })).status, 200);
    assert.deepEqual(["argent", "klose_k17", "pain"].map((i) => inv.countOf("ILL", i)), [200, 1, 2]);
    assert.deepEqual(["argent", "klose_k17"].map((i) => inv.countOf("PAT", i)), [300, 0]);
    assert.equal((await live(pat)).taken.length, 3); // la cible voit ce qu'on lui prend

    // La cible met fin : plus rien à prendre
    await call(pat, "POST", `/api/panel/frisk/${id}/close`);
    assert.equal((await take({ slotId: slot("argent").id, quantity: 1 })).status, 400);
});

test("objet reçu : annoncé en direct, gardé jusqu'à la croix, même après un rechargement", async () => {
    const pat = login("PAT");
    const far = login("FAR");
    inv.addRaw("FAR", "argent", 500);
    inv.addRaw("FAR", "pain", 3);
    const slot = (item) => inv.getSlots("FAR").find((s) => s.item_id === item).id;
    const give = (item, quantity) => call(far, "POST", "/api/panel/inventory/give", { slotId: slot(item), quantity, toId: "PAT" });

    // Le panel de PAT attend : il l'apprend dès que le don part
    const first = (await call(pat, "GET", "/api/panel/rp/live")).body;
    assert.deepEqual(first.received, []);
    const started = Date.now();
    const waiting = call(pat, "GET", `/api/panel/rp/live?after=${first.cursor}`);
    await new Promise((r) => setTimeout(r, 50));
    assert.equal((await give("argent", 150)).status, 200);
    const got = (await waiting).body;
    assert.ok(Date.now() - started < 5000);
    assert.equal(got.received.length, 1);
    assert.deepEqual([got.received[0].from, got.received[0].cash, got.received[0].quantity], ["Gil Test", true, 150]);

    // Un don refusé n'annonce rien ; un deuxième s'ajoute derrière
    assert.equal((await give("pain", 99)).status, 400);
    assert.equal((await give("pain", 2)).status, 200);
    const list = async (c) => (await call(c, "GET", "/api/panel/rp/live")).body.received;
    assert.deepEqual((await list(pat)).map((r) => [r.itemId, r.quantity, r.icon]), [["argent", 150, "argent"], ["pain", 2, "pain"]]);
    assert.deepEqual(await list(far), []);

    // La croix d'un autre joueur ne ferme rien ; la sienne ferme, même menotté
    const [cash, bread] = await list(pat);
    await call(far, "POST", `/api/panel/received/${cash.id}/close`, {});
    assert.equal((await list(pat)).length, 2);
    await call(pat, "POST", `/api/panel/received/${cash.id}/close`, {});
    assert.deepEqual((await list(pat)).map((r) => r.id), [bread.id]);
    db.prepare("INSERT INTO police_cuffs (discord_id, agent_id, at) VALUES ('PAT', 'FAR', ?)").run(Date.now());
    assert.equal((await call(pat, "POST", `/api/panel/received/${bread.id}/close`, {})).status, 200);
    assert.deepEqual(await list(pat), []);
});
