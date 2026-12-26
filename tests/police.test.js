// Tests du VDPD (grades, menottes, cellule, casiers, saisies, alertes, traçage, compte, radio, 911) : node --test tests/police.test.js
process.env.DATABASE_PATH = ":memory:";
const test = require("node:test");
const assert = require("node:assert");
const crypto = require("crypto");
const { db } = require("../src/database/db");
const bank = require("../src/economy/bank");
const inv = require("../src/inventory/inventory");
const company = require("../src/company/company");
const invoices = require("../src/farm/invoices");
const presence = require("../src/session/presence");
const police = require("../src/police/police");
const custody = require("../src/police/custody");
const dispatch = require("../src/police/dispatch");
const trace = require("../src/police/trace");
const radio = require("../src/police/radio");
const handsets = require("../src/phone/handsets");
const { createApiServer } = require("../src/api/server");

const client = {
    config: { discord: { clientId: "1" }, api: { port: 0, phoneUrl: "http://localhost:5173", clientSecret: "x" }, channels: {} },
    panelDirectory: {
        isWhitelisted: async () => true, staffGrade: async (id) => (id === "ADMIN" ? "admin" : null),
        member: async (id) => ({ id, username: id, displayName: id, avatar: null, roles: new Set() }), search: async () => []
    }
};
let server, base, vdpd;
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
const desk = (who, method, url = "", body = undefined) => call(who, method, `/panel/police${url}`, body);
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
const numberOf = (who) => bank.getPlayer(who).phone_number;
const PEOPLE = ["CHIEF", "CAP", "SGT", "ROOKIE", "THUG", "CIVIL", "DOC", "ADMIN"];

test.before(async () => {
    for (const p of PEOPLE) {
        inv.createCharacter({ discordId: p, firstName: p, lastName: "Test", nationality: "Américaine", sex: "Homme", birthplace: "Vice City", age: 30, photo: null });
        bank.createPlayer({ discordId: p, firstName: p, lastName: "Test" });
        handsets.ensureHandset(p);
        db.prepare("UPDATE players SET buckme_unlocked = 1, current_balance = 5000000 WHERE discord_id = ?").run(p);
    }
    vdpd = company.createCompany({ bossId: "CHIEF", name: "VDPD", staffId: "S", sector: "police" });
    company.createCompany({ bossId: "DOC", name: "Hôpital", staffId: "S", sector: "hospital" });
    for (const p of ["CAP", "SGT", "ROOKIE"]) company.hire({ bossId: "CHIEF", employeeId: p });
    server = createApiServer(client).listen(0);
    await new Promise((r) => server.once("listening", r));
    base = `http://127.0.0.1:${server.address().port}`;
    for (const p of PEOPLE) login(p);
});
test.after(() => server.close());

test("ancien nom VCPD corrigé au démarrage", () => {
    db.prepare("UPDATE rp_companies SET name = 'VCPD', activity = 'Police municipale de Vice City.' WHERE id = ?").run(vdpd.id);
    police.renameOld();
    const c = company.getCompany(vdpd.id);
    assert.deepEqual([c.name, c.activity], ["VDPD", "Police de Vice Dale."]);
});

test("grades : cadet à l'arrivée, chacun donne des grades sous le sien", async () => {
    assert.equal(police.agentOf("ROOKIE").rank, "cadet");
    assert.equal(police.agentOf("CHIEF").label, "Chief of Police");
    await refused(desk("CIVIL", "GET"), /agents du VDPD/);
    await ok(desk("CHIEF", "POST", "/ranks", { memberId: "CAP", rank: "captain" }));
    await ok(desk("CAP", "POST", "/ranks", { memberId: "SGT", rank: "sergeant" }));
    await refused(desk("CAP", "POST", "/ranks", { memberId: "SGT", rank: "captain" }), /en dessous/);
    await refused(desk("CAP", "POST", "/ranks", { memberId: "CAP", rank: "cadet" }), /en dessous/);
    await refused(desk("CHIEF", "POST", "/ranks", { memberId: "CAP", rank: "chief" }), /patron/);
    await refused(desk("SGT", "POST", "/ranks", { memberId: "ROOKIE", rank: "officer" }), /Captain/);
    await refused(desk("ROOKIE", "POST", "/people/THUG/jail", { minutes: 5, reason: "x" }), /Officer/);
    // Captain gère les commandes, pas un cadet
    assert.equal((await call("CAP", "GET", `/panel/trade/${vdpd.id}/cash`)).status, 200);
    assert.equal((await call("ROOKIE", "GET", `/panel/trade/${vdpd.id}/cash`)).status, 400);
});

test("menottes : la paire quitte l'agent, le joueur est bloqué, la fouille s'ouvre sans demander", async () => {
    await refused(desk("SGT", "POST", "/people/THUG/cuff"), /pas de menottes/);
    inv.addRaw("SGT", "menottes", 1);
    await ok(desk("SGT", "POST", "/people/THUG/cuff"));
    assert.equal(inv.countOf("SGT", "menottes"), 0);
    const slot = inv.getSlots("THUG").find((s) => s.item.document);
    const blocked = await call("THUG", "POST", "/panel/inventory/use", { slotId: slot?.id });
    assert.deepEqual([blocked.status, blocked.body.code], [423, "cuffed"]);
    assert.equal((await call("THUG", "GET", "/messages")).status, 423, "téléphone fermé");
    assert.equal((await call("THUG", "GET", "/panel/inventory")).status, 200, "le panel reste lisible");
    assert.equal((await call("THUG", "GET", "/panel/session")).body.custody.cuffed, true);

    inv.addRaw("THUG", "crack", 3);
    await ok(desk("SGT", "POST", "/people/THUG/frisk"));
    const frisk = (await ok(call("SGT", "GET", "/panel/rp/live"))).frisk;
    assert.deepEqual([frisk.status, frisk.forced], ["open", true]);
    await refused(call("THUG", "POST", `/panel/frisk/${frisk.id}/close`, {}), /menotté/, 423);
    const seen = await ok(call("SGT", "GET", `/panel/frisk/${frisk.id}`));
    const crack = seen.pockets.find((i) => i.itemId.startsWith("crack"));
    await ok(call("SGT", "POST", `/panel/frisk/${frisk.id}/take`, { from: "pockets", slotId: crack.id, quantity: 3, seize: true }));
    assert.equal(inv.countOf("SGT", "crack"), 0, "directement au dépôt");
    const depot = await ok(desk("SGT", "GET", "/evidence"));
    assert.deepEqual([depot.items[0].quantity, depot.items[0].suspectId], [3, "THUG"]);
    await ok(call("SGT", "POST", `/panel/frisk/${frisk.id}/close`, {}));

    await ok(desk("SGT", "POST", "/people/THUG/uncuff"));
    assert.equal(inv.countOf("SGT", "menottes"), 1);
    assert.equal((await call("THUG", "GET", "/messages")).status, 200);
});

test("cellule : panel et téléphone bloqués pendant la durée choisie, puis libres", async () => {
    await refused(desk("SGT", "POST", "/people/THUG/jail", { minutes: 500, reason: "Trafic" }), /180 minutes/);
    await refused(desk("SGT", "POST", "/people/THUG/jail", { minutes: 20 }), /motif/);
    const out = await ok(desk("SGT", "POST", "/people/THUG/jail", { minutes: 20, reason: "Trafic" }));
    assert.equal(out.profile.records[0].minutes, 20);
    for (const url of ["/panel/inventory", "/panel/map", "/panel/rp/live", "/messages"]) {
        const r = await call("THUG", "GET", url);
        assert.deepEqual([r.status, r.body.code], [423, "in_jail"], url);
    }
    const state = (await ok(call("THUG", "GET", "/panel/session"))).custody.jail;
    assert.deepEqual([state.reason, state.endsAt - state.startedAt], ["Trafic", 20 * 60_000]);
    // Quitter puis revenir en jeu n'y change rien
    presence.checkOut("THUG", "manual");
    presence.checkIn("THUG");
    assert.equal((await call("THUG", "GET", "/panel/inventory")).status, 423);
    assert.equal(custody.jailOf("THUG", Date.now() + 21 * 60_000), null, "le temps écoulé libère tout seul");
    await ok(desk("SGT", "POST", "/people/THUG/release"));
    assert.equal((await call("THUG", "GET", "/panel/inventory")).status, 200);
});

test("le staff peut libérer un joueur", async () => {
    await ok(desk("SGT", "POST", "/people/CIVIL/jail", { minutes: 5, reason: "Test" }));
    await ok(call("ADMIN", "POST", "/panel/staff/players/CIVIL/custody/release", { motif: "Erreur" }));
    assert.equal(custody.jailOf("CIVIL"), null);
});

test("identités, casier, amende payée sur le compte du VDPD, virement", async () => {
    const found = await ok(desk("ROOKIE", "GET", "/search?q=thug"));
    assert.equal(found.people[0].id, "THUG");
    assert.equal((await ok(desk("ROOKIE", "GET", `/search?q=${numberOf("THUG")}`))).people[0].id, "THUG");
    await ok(desk("SGT", "POST", "/people/THUG/record", { kind: "arrest", title: "Vente de stupéfiants" }));
    await refused(desk("ROOKIE", "POST", "/people/THUG/record", { kind: "arrest", title: "x" }), /Officer/);

    const { number } = (await ok(desk("ROOKIE", "GET"))).account;
    assert.match(number, /^\d{10}$/);
    assert.equal((await ok(call("CIVIL", "GET", `/accounts/${number}`))).name, "VDPD");
    await ok(desk("SGT", "POST", "/people/THUG/fine", { amount: 500, reason: "Excès de vitesse" }));
    const bill = invoices.mine("THUG").invoices[0];
    invoices.pay({ discordId: "THUG", invoiceId: bill.id, method: "buckme" });
    assert.equal(invoices.balanceOf(vdpd.id), 50_000);
    assert.equal((await ok(desk("SGT", "GET", "/people/THUG"))).records[0].paid, "paid");

    await ok(call("CIVIL", "POST", "/buckme/transfer", { toAccount: number, amountCents: 12_345, note: "Don" }));
    assert.equal(invoices.balanceOf(vdpd.id), 62_345);
    const before = bank.getPlayer("ROOKIE").current_balance;
    await refused(desk("CAP", "POST", "/transfer", { targetId: "ROOKIE", amount: 100 }), /Deputy Chief/);
    await ok(desk("CHIEF", "POST", "/transfer", { targetId: "ROOKIE", amount: 600, note: "Salaire" }));
    assert.equal(bank.getPlayer("ROOKIE").current_balance, before + 60_000);
    assert.equal(invoices.balanceOf(vdpd.id), 2_345);
    await refused(desk("CHIEF", "POST", "/transfer", { targetId: "ROOKIE", amount: 600 }), /caisse/);

    const id = (await ok(desk("SGT", "GET", "/people/THUG"))).records.find((r) => r.kind === "arrest").id;
    await refused(desk("SGT", "POST", `/records/${id}/erase`), /Lieutenant/);
    await ok(desk("CAP", "POST", `/records/${id}/erase`));
    assert.ok(!(await ok(desk("SGT", "GET", "/people/THUG"))).records.some((r) => r.id === id));
});

test("dépôt des saisies : rendre, détruire, verser ; casier d'agent", async () => {
    inv.addRaw("ROOKIE", "argent", 200);
    const cash = () => inv.getSlots("ROOKIE").find((s) => s.item_id === "argent");
    const { depot } = await ok(desk("ROOKIE", "POST", "/evidence", { slotId: cash().id, quantity: 150, suspectId: "THUG" }));
    await refused(desk("ROOKIE", "POST", `/evidence/${depot.items[0].id}/take`), /Sergeant/);
    const balance = invoices.balanceOf(vdpd.id);
    await ok(desk("CAP", "POST", `/evidence/${depot.items[0].id}/bank`));
    assert.equal(invoices.balanceOf(vdpd.id), balance + 15_000);
    const crack = (await ok(desk("SGT", "GET", "/evidence"))).items[0];
    await ok(desk("SGT", "POST", `/evidence/${crack.id}/return`));
    assert.equal(inv.countOf("THUG", "crack"), 3);
    await refused(desk("SGT", "POST", `/evidence/${crack.id}/take`), /plus au dépôt/);

    const inside = await ok(desk("ROOKIE", "POST", "/locker/in", { id: cash().id, quantity: 50 }));
    assert.equal(inside.depot.locker.items[0].quantity, 50);
    assert.equal((await ok(desk("SGT", "GET", "/evidence"))).locker.items.length, 0, "chacun voit le sien");
    await ok(desk("ROOKIE", "POST", "/locker/out", { id: inside.depot.locker.items[0].id, quantity: 50 }));
    assert.equal(cash().quantity, 50);
});

test("alertes : le cercle reste jusqu'à ce qu'un agent valide", async () => {
    const id = dispatch.raise({ kind: "heist", ref: "heist:1", title: "Braquage en cours", spot: { x: 490, y: 510, name: "Fleeca" }, now: Date.now() - 5 * 3600_000 });
    assert.equal(dispatch.raise({ kind: "heist", ref: "heist:1", title: "Salle des coffres forcée", spot: { x: 490, y: 510 } }), id, "même braquage, même cercle");
    dispatch.raise({ kind: "sale", ref: "sale:downtown", title: "Vente", spot: { x: 480, y: 500 } });
    dispatch.raise({ kind: "sale", ref: "sale:downtown", title: "Vente", spot: { x: 485, y: 500 } });
    assert.equal(dispatch.listFor("ROOKIE").filter((a) => !a.done).length, 3, "deux endroits, deux cercles");
    assert.deepEqual(dispatch.listFor("THUG"), []);
    await refused(desk("THUG", "POST", `/alerts/${id}/validate`), /agents du VDPD/);
    const out = await ok(desk("ROOKIE", "POST", `/alerts/${id}/validate`));
    assert.deepEqual([out.alert.done, out.alert.doneBy], [true, "ROOKIE Test"]);
    assert.ok(!dispatch.listFor("SGT", Date.now() + dispatch.DONE_MS + 1000).some((a) => a.id === id));
});

test("traçage : celui qui porte le téléphone confirme, l'agent sait qui suivre", async () => {
    await ok(desk("CHIEF", "POST", "/ranks", { memberId: "ROOKIE", rank: "officer" }));
    await refused(desk("ROOKIE", "POST", "/trace", { number: numberOf("THUG") }), /Detective/);
    const asked = (await ok(desk("SGT", "POST", "/trace", { number: numberOf("THUG") }))).home.traces[0];
    assert.deepEqual([asked.status, asked.follow], ["asked", ""]);
    const seen = (await ok(call("THUG", "GET", "/panel/rp/live"))).traced;
    assert.equal(seen.status, "asked");
    await ok(desk("THUG", "POST", `/trace/${seen.id}/answer`));
    const active = (await ok(desk("SGT", "GET"))).traces[0];
    assert.deepEqual([active.status, active.follow], ["active", "THUG Test"]);
    await ok(desk("SGT", "POST", `/trace/${seen.id}/stop`));
    assert.equal(trace.targeting("THUG"), null);
    await refused(desk("SGT", "POST", "/trace", { number: numberOf("THUG") }), /5 minutes/);
});

test("radio : canaux, qui parle, codes, urgence partout, messages techniques", async () => {
    await refused(desk("THUG", "GET", "/radio"), /agents du VDPD/);
    await ok(desk("SGT", "POST", "/radio/join", { channel: "tac1", session: "a" }));
    await ok(desk("CAP", "POST", "/radio/join", { channel: "tac1", session: "b" }));
    await ok(desk("SGT", "POST", "/radio/talk", { on: true }));
    const view = await ok(desk("CAP", "GET", "/radio?session=b"));
    const sgt = view.channels.find((c) => c.id === "tac1").members.find((m) => m.id === "SGT");
    assert.deepEqual([view.channel, sgt.talking, sgt.rank], ["tac1", true, "Sergeant"]);
    const waiting = desk("CAP", "GET", `/radio?session=b&known=${view.version}&after=${view.last}`);
    await ok(desk("SGT", "POST", "/radio/signal", { to: "CAP", data: { type: "offer" } }));
    const got = await ok(waiting);
    assert.deepEqual([got.signals[0].from, got.signals[0].data.type], ["SGT", "offer"]);
    await ok(desk("SGT", "POST", "/radio/say", { code: "10-4" }));
    await ok(desk("SGT", "POST", "/radio/say", { code: "10-99" }));
    assert.deepEqual((await ok(desk("ROOKIE", "GET", "/radio?session=c"))).log.map((l) => l.code), ["10-99"], "hors du canal, seulement l'urgence");
    radio.sweep(Date.now() + radio.ALIVE_MS + 1000);
    assert.equal(radio.view({ actorId: "CAP" }).channels.every((c) => c.members.length === 0), true, "panel fermé : hors de la radio");
});

test("911 : ça sonne chez tous, le premier qui décroche a l'appel", async () => {
    // Chaque téléphone ouvert attend ses évènements, comme dans le navigateur
    const wait = async (who) => {
        const { boot, cursor } = await ok(call(who, "GET", "/live"));
        const next = call(who, "GET", `/live?boot=${boot}&after=${cursor}`);
        return async () => (await ok(next)).events.filter((e) => e.type === "call").map((e) => e.data);
    };
    const rings = {};
    for (const p of ["CHIEF", "CAP", "SGT"]) rings[p] = await wait(p);
    await wait("CIVIL");
    await new Promise((r) => setTimeout(r, 50));
    assert.deepEqual((await ok(call("CIVIL", "GET", "/services"))).services.map((s) => [s.number, s.name]), [["911", "VDPD"], ["912", "Hôpital"]]);
    const { callId, status, service } = await ok(call("CIVIL", "POST", "/calls", { number: "911" }));
    assert.deepEqual([status, service.name], ["ringing", "VDPD"]);
    for (const p of ["CHIEF", "CAP", "SGT"]) assert.equal((await rings[p]())[0].service.name, "VDPD", p);
    const chief = await wait("CHIEF");
    const civil = await wait("CIVIL");
    await new Promise((r) => setTimeout(r, 50));
    await ok(call("CAP", "POST", `/calls/${callId}/end`));
    await ok(call("SGT", "POST", `/calls/${callId}/answer`));
    assert.equal((await civil()).at(-1).kind, "answered");
    assert.equal((await chief()).at(-1).reason, "taken");
    assert.equal((await call("CHIEF", "POST", `/calls/${callId}/answer`)).status, 404, "trop tard");
    await ok(call("CIVIL", "POST", `/calls/${callId}/end`));
    assert.equal((await ok(call("CIVIL", "GET", "/calls/recents"))).recents[0].number, "911");
    assert.equal((await ok(call("SGT", "GET", "/calls/recents"))).recents[0].number, numberOf("CIVIL"));
});

test("messages au 911 : toute l'équipe répond, l'habitant ne voit que le service, la position va sur la carte", async () => {
    const { conversation } = await ok(call("CIVIL", "POST", "/messages/direct", { number: "911" }));
    assert.deepEqual([conversation.type, conversation.side, conversation.number], ["service", "citizen", "911"]);
    await ok(call("CIVIL", "POST", `/messages/${conversation.id}/send`, { spot: { x: 500, y: 505, name: "Parking" } }));
    const circle = dispatch.listFor("SGT").find((a) => a.kind === "call");
    assert.deepEqual([circle.x, circle.y, circle.place], [500, 505, "Parking"]);
    const inbox = (await ok(call("SGT", "GET", "/messages"))).conversations.find((c) => c.type === "service");
    assert.deepEqual([inbox.side, inbox.number], ["team", numberOf("CIVIL")]);
    await ok(call("SGT", "POST", `/messages/${inbox.id}/send`, { text: "On arrive." }));
    const seen = (await ok(call("CIVIL", "GET", `/messages/${inbox.id}`))).conversation;
    assert.equal(seen.messages.at(-1).from, "911");
    assert.ok(!JSON.stringify(seen).includes(numberOf("SGT")), "jamais le numéro de l'agent");
    assert.equal((await call("THUG", "GET", `/messages/${inbox.id}`)).status, 404);
    // Renvoyé : il perd la discussion
    company.fire({ bossId: "CHIEF", employeeId: "ROOKIE" });
    assert.equal((await call("ROOKIE", "GET", `/messages/${inbox.id}`)).status, 404);
    assert.equal(police.agentOf("ROOKIE"), null);
});
