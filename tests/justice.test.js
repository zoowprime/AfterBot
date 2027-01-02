// Tests de la justice (plaintes, dossiers, audiences, jugements, appels, mandats, caution, barreau) : node --test tests/justice.test.js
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
const jail = require("../src/police/custody");
const { createApiServer } = require("../src/api/server");

const client = {
    config: { discord: { clientId: "1" }, api: { port: 0, phoneUrl: "http://localhost:5173", clientSecret: "x" }, channels: {} },
    panelDirectory: {
        isWhitelisted: async () => true, staffGrade: async (id) => ({ ADMIN: "admin", MODO: "moderateur" })[id] || null,
        member: async (id) => ({ id, username: id, displayName: id, avatar: null, roles: new Set() }), search: async () => []
    }
};
let server, base, cour;
const cookies = {};
function login(who) {
    if (cookies[who]) return cookies[who];
    const token = crypto.randomBytes(8).toString("hex");
    db.prepare("INSERT INTO sessions (token_hash, discord_id, expires_at) VALUES (?, ?, ?)").run(crypto.createHash("sha256").update(token).digest("hex"), who, Date.now() + 600000);
    presence.checkIn(who);
    return (cookies[who] = `ap_session=${token}`);
}
async function call(who, method, url, body) {
    const res = await fetch(`${base}/api/panel${url}`, { method, headers: { cookie: login(who), "content-type": "application/json", origin: "http://localhost:5173" }, body: body ? JSON.stringify(body) : undefined });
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
const PEOPLE = ["CHIEF", "JUDGE", "PROC", "CLERK", "AVOA", "AVOB", "COPE", "VICT", "ACCU", "CIVI", "ADMIN", "MODO"];
const facts = "Le suspect a pris la voiture de la victime devant chez elle, hier soir.";
const post = (who, url, body = {}) => call(who, "POST", `/justice${url}`, body);
const op = (who, id, name, body) => post(who, `/cases/${id}/${name}`, body);
const pub = (who) => ok(call(who, "GET", "/justice/public"));
const desk = (who) => ok(call(who, "GET", "/justice"));
const balance = (who) => bank.getPlayer(who).current_balance;
const hour = () => Date.now() + 3600_000;

test.before(async () => {
    for (const p of PEOPLE) {
        inv.createCharacter({ discordId: p, firstName: p, lastName: "Test", nationality: "Américaine", sex: "Homme", birthplace: "Vice City", age: 30, photo: null });
        bank.createPlayer({ discordId: p, firstName: p, lastName: "Test" });
        db.prepare("UPDATE players SET buckme_unlocked = 1, current_balance = 5000000 WHERE discord_id = ?").run(p);
    }
    company.createCompany({ bossId: "COPE", name: "VDPD", staffId: "S", sector: "police" });
    company.createCompany({ bossId: "AVOA", name: "Cabinet Test", staffId: "S", sector: "lawfirm" });
    company.hire({ bossId: "AVOA", employeeId: "AVOB" });
    server = createApiServer(client).listen(0);
    await new Promise((r) => server.once("listening", r));
    base = `http://127.0.0.1:${server.address().port}`;
    for (const p of PEOPLE) login(p);
});
test.after(() => server.close());

test("sans cour : rien ne se dépose", async () => {
    await refused(post("VICT", "/complaints", { kind: "penal", targetId: "ACCU", title: "Vol", facts }), /pas encore de cour/);
    assert.strictEqual((await pub("VICT")).name, null);
    cour = company.createCompany({ bossId: "CHIEF", name: "Cour de Leonida", staffId: "S", sector: "justice" });
    for (const p of ["JUDGE", "PROC", "CLERK"]) company.hire({ bossId: "CHIEF", employeeId: p });
});

test("postes : greffier par défaut, le juge en chef nomme, l'argent reste à la cour", async () => {
    await ok(post("CHIEF", "/desk/post", { memberId: "JUDGE", post: "judge" }));
    await ok(post("CHIEF", "/desk/post", { memberId: "PROC", post: "prosecutor" }));
    await refused(post("PROC", "/desk/post", { memberId: "CLERK", post: "judge" }), /Ton poste/);
    await refused(post("CHIEF", "/desk/post", { memberId: "CLERK", post: "chief" }), /staff/);
    await refused(call("CIVI", "GET", "/justice"), /membres de la cour/);
    assert.strictEqual((await desk("CLERK")).me.label, "Greffier");
    assert.strictEqual((await desk("PROC")).money, null);
    invoices.moveFunds(cour.id, 1_000_000, "grant", "test", "");
    await refused(call("CHIEF", "POST", `/trade/${cour.id}/cash/out`, { amount: 100 }), /compte personnel/);
    assert.strictEqual((await ok(call("JUDGE", "GET", "/jobs"))).job.company.rank, "Juge");
});

test("barreau : demande, accord, suspension", async () => {
    await refused(post("CIVI", "/lawyer/bar"), /cabinet/);
    for (const p of ["AVOA", "AVOB"]) await ok(post(p, "/lawyer/bar"));
    await refused(post("JUDGE", "/desk/bar", { lawyerId: "AVOA", move: "accept" }), /Ton poste/);
    assert.strictEqual((await ok(call("CHIEF", "GET", `/trade/${cour.id}`))).justice.bar, 2);
    for (const p of ["AVOA", "AVOB"]) await ok(post("CHIEF", "/desk/bar", { lawyerId: p, move: "accept" }));
    assert.deepStrictEqual((await pub("CIVI")).lawyers.map((l) => l.number), ["BL-001", "BL-002"]);
    await refused(post("CHIEF", "/desk/bar", { lawyerId: "AVOB", move: "suspend", reason: "" }), /Motif/);
    await ok(post("CHIEF", "/desk/bar", { lawyerId: "AVOB", move: "suspend", reason: "Absent" }));
    assert.strictEqual((await pub("CIVI")).lawyers.length, 1);
    await refused(post("AVOB", "/lawyer/bar"), /suspendu/);
    await ok(post("CHIEF", "/desk/bar", { lawyerId: "AVOB", move: "restore" }));
});

let penal;
test("pénal : de la plainte au jugement", async () => {
    await refused(post("VICT", "/complaints", { kind: "penal", targetId: "VICT", title: "Vol", facts }), /toi-même/);
    await refused(post("VICT", "/complaints", { kind: "civil", title: "Vol", facts }), /civil/);
    penal = (await ok(post("VICT", "/complaints", { kind: "penal", targetId: "ACCU", title: "Vol de voiture", facts, claim: 2000 }))).view.cases[0].id;
    // L'accusé ne sait rien avant l'ouverture
    assert.strictEqual((await pub("ACCU")).cases.length, 0);
    await refused(call("ACCU", "GET", `/justice/cases/${penal}`), /réservé/);
    await refused(call("CIVI", "GET", `/justice/cases/${penal}`), /réservé/);
    await refused(op("CLERK", penal, "triage", { accept: true }), /Ton poste/);
    await ok(op("PROC", penal, "triage", { accept: true }));
    assert.strictEqual((await pub("ACCU")).cases[0].role, "Accusé");

    await refused(op("CLERK", penal, "schedule", { at: hour(), judgeId: "JUDGE" }), /charges/);
    await refused(op("PROC", penal, "charge", { lawIds: [] }), /au moins une charge/);
    await ok(op("PROC", penal, "charge", { lawIds: [], other: "Vol de véhicule" }));

    // Avocats : un choisi, un commis d'office ; pas les deux côtés
    await ok(op("ACCU", penal, "counsel", { office: true }));
    await ok(op("VICT", penal, "counsel", { lawyerId: "AVOB" }));
    const requests = async (who) => (await ok(call(who, "GET", "/justice/lawyer"))).requests;
    const mine = await requests("AVOB");
    await ok(post("AVOB", "/lawyer/counsel", { id: mine.find((r) => r.side === "plaintiff").id, accept: true }));
    await refused(post("AVOB", "/lawyer/counsel", { id: mine.find((r) => r.office).id, accept: true }), /autre partie/);
    await ok(post("AVOA", "/lawyer/counsel", { id: (await requests("AVOA"))[0].id, accept: true }));
    await ok(op("AVOA", penal, "piece", { title: "Alibi", body: "Il était au fast-food, le ticket le prouve." }));
    await refused(op("CIVI", penal, "piece", { title: "Alibi", body: "Non" }), /accès/);

    await refused(op("CLERK", penal, "schedule", { at: hour(), judgeId: "PROC" }), /ne peut pas mener/);
    await refused(op("CLERK", penal, "schedule", { at: 5, judgeId: "JUDGE" }), /date/);
    await ok(op("CLERK", penal, "schedule", { at: hour(), judgeId: "JUDGE" }));
    assert.strictEqual((await pub("CIVI")).agenda[0].versus, "Leonida c. ACCU Test");
    await refused(op("CHIEF", penal, "begin"), /Seul le juge/);
    await ok(op("JUDGE", penal, "begin"));
    await ok(op("JUDGE", penal, "stage", { stage: "defense" }));
    await ok(op("AVOA", penal, "say", { body: "Mon client est innocent." }));
    await refused(op("CIVI", penal, "say", { body: "Coupable !" }), /public/);
    const seen = await ok(call("CIVI", "GET", `/justice/hearings/${penal}`));
    assert.strictEqual(seen.minutes.at(-1).role, "Avocat de la défense");
    assert.strictEqual(seen.mine, false);
    assert.strictEqual(seen.pieces, undefined);

    await refused(op("PROC", penal, "judge", { verdict: "guilty", reasons: "Les preuves sont là." }), /Ton poste/);
    await refused(op("JUDGE", penal, "judge", { verdict: "guilty", fine: 999_999, reasons: "Les preuves sont là." }), /Amende/);
    const before = balance("AVOA");
    await ok(op("JUDGE", penal, "judge", { verdict: "guilty", fine: 5000, jail: 30, damages: 2000, extra: "Excuses publiques", reasons: "Les preuves sont là." }));
    assert.strictEqual(balance("AVOA") - before, 1500 * 100); // commis d'office
    const j = jail.jailOf("ACCU");
    assert.ok(j.judgment > 0);
    assert.strictEqual(Math.round((j.ends_at - j.started_at) / 60000), 30);
    await refused(call("COPE", "POST", "/police/people/ACCU/release"), /seul un juge/);
    const record = (await ok(call("COPE", "GET", "/police/people/ACCU"))).records[0];
    assert.strictEqual(record.kind, "judgment");
    await refused(call("COPE", "POST", `/police/records/${record.id}/erase`), /seul un juge/);
    await refused(op("JUDGE", penal, "judge", { verdict: "acquitted", reasons: "Finalement non." }), /plus possible/);
});

test("appel : amende remboursée, prison levée, autre juge", async () => {
    // Il paie l'amende puis fait appel. En cellule, son panel est fermé : un juge le libère d'abord
    await refused(op("ACCU", penal, "appeal", { reason: "Mon alibi a été ignoré." }), /cellule/, 423);
    await refused(op("VICT", penal, "appeal", { reason: "La peine est trop faible." }), /ne peux pas faire appel/);
    await ok(post("JUDGE", "/desk/free", { targetId: "ACCU" }));
    const fine = (await ok(call("ACCU", "GET", "/invoices"))).invoices.find((i) => i.total === 500000);
    await ok(call("ACCU", "POST", `/invoices/${fine.id}/pay`, { method: "buckme" }));
    const before = balance("ACCU");
    await ok(op("ACCU", penal, "appeal", { reason: "Mon alibi a été ignoré." }));
    await refused(op("JUDGE", penal, "decideAppeal", { accept: true }), /autre juge/);
    await ok(op("CHIEF", penal, "decideAppeal", { accept: true }));
    assert.strictEqual(balance("ACCU") - before, 500000);
    const view = await ok(call("ACCU", "GET", `/justice/cases/${penal}`));
    assert.strictEqual(view.status, "open");
    assert.strictEqual(view.judgments[0].cancelled, true);
    assert.strictEqual((await pub("ACCU")).record.length, 0);
    await refused(op("CLERK", penal, "schedule", { at: hour(), judgeId: "JUDGE" }), /ne peut pas mener/);
    await ok(op("CLERK", penal, "schedule", { at: hour(), judgeId: "CHIEF" }));
    await ok(op("CHIEF", penal, "begin"));
    await ok(op("CHIEF", penal, "judge", { verdict: "acquitted", fine: 100, reasons: "Le doute profite à l'accusé." }));
    const last = (await pub("CIVI")).judgments[0];
    assert.deepStrictEqual([last.verdict, last.fine], ["acquitted", 0]);
    await refused(op("ACCU", penal, "appeal", { reason: "Encore une fois, merci." }), /ne se rejuge plus/);
});

test("civil : dommages reversés au plaignant", async () => {
    const id = (await ok(post("VICT", "/complaints", { kind: "civil", targetId: "CIVI", title: "Dette", facts, claim: 3000 }))).view.cases[0].id;
    await refused(op("PROC", id, "triage", { accept: true }), /Ton poste/);
    await ok(op("CLERK", id, "triage", { accept: true }));
    await ok(op("CLERK", id, "schedule", { at: hour(), judgeId: "JUDGE", place: "Mairie" }));
    await ok(op("JUDGE", id, "begin"));
    await ok(op("JUDGE", id, "postpone", { reason: "Témoin absent" }));
    await ok(op("CLERK", id, "schedule", { at: hour(), judgeId: "JUDGE" }));
    await ok(op("JUDGE", id, "begin"));
    await ok(op("JUDGE", id, "judge", { verdict: "granted", fine: 9000, jail: 60, damages: 3000, reasons: "La dette est prouvée par écrit." }));
    assert.strictEqual(jail.jailOf("CIVI"), null); // pas de prison au civil
    const bill = (await ok(call("CIVI", "GET", "/invoices"))).invoices[0];
    assert.strictEqual(bill.total, 300000);
    const before = [balance("VICT"), invoices.balanceOf(cour.id)];
    await ok(call("CIVI", "POST", `/invoices/${bill.id}/pay`, { method: "buckme" }));
    assert.deepStrictEqual([balance("VICT") - before[0], invoices.balanceOf(cour.id) - before[1]], [300000, 0]);
    await refused(op("CIVI", id, "appeal", { reason: "Je ne suis pas d'accord." }), /définitif/);
});

test("accord : le procureur propose, l'accusé accepte, un juge valide ; absent, la peine attend", async () => {
    await refused(post("CIVI", "/police/transmit", { targetId: "ACCU", title: "Recel", facts }), /VDPD/);
    await ok(post("COPE", "/police/transmit", { targetId: "ACCU", title: "Recel", facts }));
    const id = (await desk("PROC")).cases[0].id;
    await ok(op("PROC", id, "triage", { accept: true }));
    await refused(op("PROC", id, "offer", { fine: 1000, jail: 10 }), /charges/);
    await ok(op("PROC", id, "charge", { other: "Recel" }));
    await ok(op("PROC", id, "offer", { fine: 1000, jail: 10 }));
    await refused(op("VICT", id, "answerPlea", { accept: true }), /accord/);
    await ok(op("ACCU", id, "answerPlea", { accept: true }));
    await refused(op("PROC", id, "approvePlea", { accept: true }), /Ton poste/);
    presence.checkOut("ACCU");
    await ok(op("JUDGE", id, "approvePlea", { accept: true }));
    assert.strictEqual(jail.jailOf("ACCU"), null);
    const view = await ok(call("COPE", "GET", "/justice/police"));
    assert.strictEqual(view.pending[0].minutes, 10);
    assert.match((await ok(call("COPE", "GET", "/police"))).wanted[0].reason, /à purger/);
    await refused(post("COPE", "/police/serve", { id: view.pending[0].id }), /pas en jeu/);
    presence.checkIn("ACCU");
    await ok(post("COPE", "/police/serve", { id: view.pending[0].id }));
    assert.ok(jail.jailOf("ACCU"));
    assert.strictEqual((await ok(call("COPE", "GET", "/police"))).wanted.length, 0);
    await refused(post("JUDGE", "/desk/bail", { targetId: "ACCU", amount: 500 }), /pas de caution/);
    await ok(post("JUDGE", "/desk/free", { targetId: "ACCU" }));
});

test("garde à vue : avocat et caution depuis la cellule", async () => {
    await ok(call("COPE", "POST", "/police/people/CIVI/jail", { minutes: 20, reason: "Bagarre" }));
    await refused(call("CIVI", "GET", "/justice/public"), /cellule/, 423);
    assert.strictEqual((await ok(call("CIVI", "GET", "/justice/custody"))).custody.lawyers, 2);
    await ok(post("CIVI", "/custody/lawyer"));
    const calls = (await ok(call("AVOA", "GET", "/justice/lawyer"))).calls;
    await ok(post("AVOA", "/lawyer/call", { id: calls[0].id }));
    await refused(post("AVOB", "/lawyer/call", { id: calls[0].id }), /déjà/);
    await refused(post("CIVI", "/custody/bail", { method: "buckme" }), /pas de caution/);
    await refused(post("PROC", "/desk/bail", { targetId: "CIVI", amount: 800 }), /Ton poste/);
    await ok(post("JUDGE", "/desk/bail", { targetId: "CIVI", amount: 800 }));
    const state = (await ok(call("CIVI", "GET", "/justice/custody"))).custody;
    assert.deepStrictEqual([state.call.lawyer, state.bail.dollars], ["AVOA Test", 800]);
    const before = balance("CIVI");
    await ok(post("CIVI", "/custody/bail", { method: "buckme" }));
    assert.strictEqual(jail.jailOf("CIVI"), null);
    assert.strictEqual(before - balance("CIVI"), 80000);
    const bail = (await desk("JUDGE")).bails[0];
    await ok(post("JUDGE", "/desk/bailSettle", { id: bail.id, back: true }));
    assert.strictEqual(balance("CIVI"), before);
});

test("mandats : demande du VDPD, signature, exécution", async () => {
    await refused(post("CIVI", "/police/warrant", { kind: "arrest", targetId: "ACCU", reason: "Il a fui la scène." }), /VDPD/);
    await ok(post("COPE", "/police/warrant", { kind: "arrest", targetId: "ACCU", reason: "Il a fui la scène." }));
    await refused(post("COPE", "/police/warrant", { kind: "search", targetId: "ACCU", reason: "Armes cachées chez lui." }), /Lieu/);
    const id = (await desk("JUDGE")).warrants[0].id;
    await refused(post("PROC", "/desk/warrantDecide", { id, sign: true }), /Ton poste/);
    await ok(post("JUDGE", "/desk/warrantDecide", { id, sign: true }));
    assert.match((await ok(call("COPE", "GET", "/police"))).wanted[0].reason, /Mandat d'arrêt/);
    await ok(post("COPE", "/police/done", { id }));
    assert.strictEqual((await ok(call("COPE", "GET", "/police"))).wanted.length, 0);
});

test("casier : effacement demandé à un juge", async () => {
    const line = (await pub("CIVI")).record[0];
    await refused(post("ACCU", "/erasures", { recordId: line.id, reason: "Je me suis rangé depuis." }), /ton casier/);
    await ok(post("CIVI", "/erasures", { recordId: line.id, reason: "Je me suis rangé depuis." }));
    const e = (await desk("JUDGE")).erasures[0];
    await ok(post("JUDGE", "/desk/erasure", { id: e.id, accept: true }));
    assert.strictEqual((await pub("CIVI")).record.length, 0);
    // Amende de l'accord encore impayée
    const owed = (await pub("ACCU")).record.find((r) => r.kind === "judgment");
    await refused(post("ACCU", "/erasures", { recordId: owed.id, reason: "Je me suis rangé depuis." }), /amende/);
});

test("impartialité : personne ne s'occupe de sa propre affaire", async () => {
    await ok(post("VICT", "/complaints", { kind: "penal", targetId: "PROC", title: "Corruption", facts }));
    assert.ok(!(await desk("PROC")).cases.some((c) => c.title === "Corruption")); // il ne le voit pas
    const id = (await desk("CHIEF")).cases.find((c) => c.title === "Corruption").id;
    await refused(op("PROC", id, "triage", { accept: false, reason: "Ridicule" }), /mêlé/);
    await ok(op("CHIEF", id, "triage", { accept: true }));
    await ok(op("CHIEF", id, "charge", { other: "Corruption" }));
    await refused(op("CLERK", id, "schedule", { at: hour(), judgeId: "CHIEF" }), /ne peut pas mener/); // il est procureur ici
});

test("staff : annuler un jugement, et reset d'un personnage", async () => {
    const j = (await ok(call("MODO", "GET", "/staff/justice"))).judgments.find((x) => x.verdict === "plea");
    await refused(call("MODO", "POST", `/staff/justice/judgments/${j.id}/cancel`, { motif: "Hors règlement" }), /grade/, 403);
    await ok(call("ADMIN", "POST", `/staff/justice/judgments/${j.id}/cancel`, { motif: "Hors règlement" }));
    assert.strictEqual((await ok(call("ACCU", "GET", "/invoices"))).invoices.filter((i) => i.status === "unpaid" && i.company === "Cour de Leonida").length, 0);
    await refused(call("CIVI", "GET", "/staff/justice"), /./, 403);
    company.resetCharacter({ discordId: "VICT", staffId: "ADMIN" });
    assert.ok((await desk("CHIEF")).cases.filter((c) => c.title === "Corruption").every((c) => c.status === "dismissed"));
});
