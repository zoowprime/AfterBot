// Tests du gouvernement (trésor, postes, lois, licences d'entreprise, annonces, certificats) : node --test tests/government.test.js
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
const gov = require("../src/government/government");
const laws = require("../src/government/laws");
const money = require("../src/government/money");
const hospitalFunds = require("../src/hospital/finance");
const { createApiServer } = require("../src/api/server");

const client = {
    config: { discord: { clientId: "1" }, api: { port: 0, phoneUrl: "http://localhost:5173", clientSecret: "x" }, channels: {} },
    panelDirectory: {
        isWhitelisted: async () => true, staffGrade: async (id) => ({ ADMIN: "admin", MODO: "moderateur" })[id] || null,
        member: async (id) => ({ id, username: id, displayName: id, avatar: null, roles: new Set() }), search: async () => []
    }
};
let server, base, state, garage;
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
const PEOPLE = ["GOVE", "VICE", "JUST", "SANT", "AGEN", "GARA", "CIVI", "COPE", "NEXT", "DOCT", "ADMIN", "MODO"];
const text = "Tout vol commis avec une arme est puni par la loi.";

test.before(async () => {
    for (const p of PEOPLE) {
        inv.createCharacter({ discordId: p, firstName: p, lastName: "Test", nationality: "Américaine", sex: "Homme", birthplace: "Vice City", age: 30, photo: null });
        bank.createPlayer({ discordId: p, firstName: p, lastName: "Test" });
        db.prepare("UPDATE players SET buckme_unlocked = 1, current_balance = 5000000 WHERE discord_id = ?").run(p);
    }
    state = company.createCompany({ bossId: "GOVE", name: "Gouvernement", staffId: "S", sector: "government" });
    garage = company.createCompany({ bossId: "GARA", name: "Garage", staffId: "S", sector: "garage" });
    company.createCompany({ bossId: "COPE", name: "VDPD", staffId: "S", sector: "police" });
    for (const p of ["VICE", "JUST", "SANT", "AGEN"]) company.hire({ bossId: "GOVE", employeeId: p });
    server = createApiServer(client).listen(0);
    await new Promise((r) => server.once("listening", r));
    base = `http://127.0.0.1:${server.address().port}`;
    for (const p of PEOPLE) login(p);
});
test.after(() => server.close());

test("trésor : 100 millions une seule fois, jamais sur un compte personnel", async () => {
    const home = await ok(call("GOVE", "GET", "/government"));
    assert.strictEqual(home.treasury.balance, 100_000_000 * 100);
    await ok(call("GOVE", "GET", "/government"));
    assert.strictEqual(invoices.balanceOf(state.id), gov.GRANT);
    await refused(call("GOVE", "POST", `/trade/${state.id}/cash/out`, { amount: 100 }), /trésor public/);
    await refused(call("CIVI", "GET", "/government"), /membres du gouvernement/);
    assert.strictEqual((await ok(call("AGEN", "GET", "/government"))).treasury, null);
});

test("postes : un seul titulaire, le vice est choisi par le gouverneur", async () => {
    const post = (who, memberId, p) => call(who, "POST", "/government/posts", { memberId, post: p });
    await ok(post("GOVE", "VICE", "vice"));
    await ok(post("VICE", "JUST", "justice"));
    await refused(post("VICE", "SANT", "justice"), /déjà à/);
    await refused(post("VICE", "SANT", "vice"), /Seul le gouverneur/);
    await refused(post("GOVE", "SANT", "governor"), /staff/);
    await refused(post("AGEN", "SANT", "health"), /Ton poste/);
    await ok(post("GOVE", "SANT", "health"));
    const jobs = await ok(call("JUST", "GET", "/jobs"));
    assert.strictEqual(jobs.job.company.rank, "Secrétaire à la Justice");
    const tablet = await ok(call("JUST", "GET", `/trade/${state.id}`));
    assert.strictEqual(tablet.me.isLead, false);
    assert.strictEqual((await ok(call("VICE", "GET", `/trade/${state.id}`))).me.isLead, true);
});

test("lois : proposer, voter, signer, modifier, abroger", async () => {
    const propose = (who, more = {}) => call(who, "POST", "/government/laws", { code: "penal", title: "Vol à main armée", body: text, fine: 5000, jail: 20, ...more });
    const act = (who, id, op, body) => call(who, "POST", `/government/laws/${id}/${op}`, body);
    await refused(propose("CIVI"), /membres/);
    await refused(propose("AGEN", { fine: 60000 }), /Amende/);
    await refused(propose("AGEN", { code: "x" }), /code/);
    const id = (await ok(propose("AGEN"))).home.pending[0].id;
    await refused(act("GOVE", id, "sign"), /pas à signer/);
    assert.strictEqual((await ok(call("GOVE", "GET", `/trade/${state.id}`))).government.laws, 1);
    await ok(act("GOVE", id, "vote", { yes: true }));
    assert.strictEqual((await ok(call("CIVI", "GET", "/government/public"))).laws.length, 0);
    const passed = await ok(act("VICE", id, "vote", { yes: true })); // 3 voix sur 5
    assert.match(passed.message, /adoptée/);
    await refused(act("JUST", id, "vote", { yes: false }), /fini/);
    await refused(act("JUST", id, "sign"), /Ton poste/);
    await ok(act("GOVE", id, "sign"));
    const pub = await ok(call("CIVI", "GET", "/government/public"));
    assert.deepStrictEqual([pub.laws[0].number, pub.laws[0].fine, pub.laws[0].jail], ["P-1", 5000, 20]);
    assert.strictEqual(pub.news[0].kind, "law");

    // Le VDPD choisit l'article
    const cop = await ok(call("COPE", "GET", "/police"));
    assert.deepStrictEqual(cop.laws.map((l) => l.number), ["P-1"]);

    // Modifier : même numéro, l'ancienne version reste lisible
    const next = (await ok(propose("AGEN", { replaces: id, code: "route", jail: 30 }))).home.pending[0];
    await refused(propose("AGEN", { replaces: id }), /déjà en cours/);
    for (const p of ["GOVE", "VICE"]) await ok(act(p, next.id, "vote", { yes: true }));
    await ok(act("VICE", next.id, "sign"));
    const after = await ok(call("CIVI", "GET", "/government/public"));
    assert.deepStrictEqual(after.laws.map((l) => [l.number, l.jail, l.code]), [["P-1", 30, "penal"]]);
    assert.strictEqual(after.past[0].id, id);

    await refused(act("GOVE", next.id, "repeal", {}), /motif/);
    await ok(act("GOVE", next.id, "repeal", { reason: "Trop sévère" }));
    assert.strictEqual(laws.active().length, 0);
    // Le numéro d'une loi abrogée ne ressert pas
    const third = (await ok(propose("AGEN", { title: "Extorsion" }))).home.pending[0].id;
    for (const p of ["GOVE", "VICE"]) await ok(act(p, third, "vote", { yes: true }));
    await ok(act("GOVE", third, "sign"));
    assert.strictEqual(laws.active()[0].number, "P-2");
});

test("lois : vote perdu, délai dépassé, retrait, staff", async () => {
    const propose = (title) => laws.propose({ actorId: "AGEN", code: "civil", title, body: text });
    const lost = propose("Couvre-feu");
    for (const p of ["GOVE", "VICE", "JUST"]) laws.vote({ actorId: p, lawId: lost.id, yes: false });
    assert.ok(laws.rejected().some((l) => l.id === lost.id));
    const late = propose("Port du casque");
    db.prepare("UPDATE gov_laws SET created_at = ? WHERE id = ?").run(Date.now() - laws.VOTE_MS - 1, late.id);
    laws.settle(); // une seule voix, pour
    assert.strictEqual(laws.pending("GOVE").find((l) => l.id === late.id).status, "passed");
    await refused(call("GOVE", "POST", `/government/laws/${late.id}/refuse`, {}), /motif/);
    await ok(call("GOVE", "POST", `/government/laws/${late.id}/refuse`, { reason: "Inutile" }));
    const mine = propose("Stationnement");
    await refused(call("GOVE", "POST", `/government/laws/${mine.id}/drop`), /auteur/);
    await ok(call("AGEN", "POST", `/government/laws/${mine.id}/drop`));

    const law = laws.active()[0];
    await refused(call("CIVI", "POST", `/staff/government/laws/${law.id}/repeal`, { motif: "Contraire au règlement" }), /grade/, 403);
    await ok(call("MODO", "POST", `/staff/government/laws/${law.id}/repeal`, { motif: "Contraire au règlement" }));
    assert.strictEqual(laws.active().length, 0);
});

test("licences : suspendre bloque les factures, les institutions sont exemptées", async () => {
    const bill = () => call("GARA", "POST", `/trade/${garage.id}/invoices`, { buyerId: "CIVI", lines: [{ name: "Dépannage", quantity: 1, price: 100 }] });
    await ok(bill());
    const open = (await ok(call("CIVI", "GET", "/invoices"))).invoices[0].id;
    const permit = (who, id, body) => call(who, "POST", `/government/permits/${id}`, body);
    await refused(permit("AGEN", garage.id, { on: false, reason: "Fraude" }), /Ton poste/);
    await refused(permit("JUST", garage.id, { on: false }), /motif/);
    await refused(permit("JUST", company.membershipOf("COPE").company.id, { on: false, reason: "Fraude" }), /pas de licence/);
    const home = (await ok(permit("JUST", garage.id, { on: false, reason: "Fraude" }))).home;
    assert.deepStrictEqual(home.permits.map((p) => [p.company, p.valid]), [["Garage", false]]);
    await refused(bill(), /suspendue/);
    await ok(call("CIVI", "POST", `/invoices/${open}/pay`, { method: "buckme" })); // déjà donnée : elle se paie
    await ok(call("COPE", "POST", "/police/people/CIVI/fine", { amount: 100, reason: "Stationnement" }));
    await ok(call("ADMIN", "POST", `/staff/government/permits/${garage.id}`, { on: true }));
    await ok(bill());
});

test("licences : demande d'un joueur", async () => {
    const ask = (who, more = {}) => call(who, "POST", "/government/requests", { name: "Ocean Burger", sector: "fastfood", project: "Un comptoir de burgers sur la plage.", ...more });
    await refused(ask("GARA"), /déjà partie/);
    await refused(ask("CIVI", { sector: "police" }), /métier/);
    await refused(ask("CIVI", { name: "garage" }), /déjà/);
    const id = (await ok(ask("CIVI"))).view.requests[0].id;
    await refused(ask("CIVI"), /en attente/);
    await refused(call("AGEN", "POST", `/government/requests/${id}/decide`, { accept: true }), /Ton poste/);
    await refused(call("JUST", "POST", `/government/requests/${id}/decide`, { accept: false }), /motif/);
    await ok(call("JUST", "POST", `/government/requests/${id}/decide`, { accept: true }));
    assert.strictEqual((await ok(call("CIVI", "GET", "/government/public"))).requests[0].status, "accepted");
    assert.strictEqual((await ok(call("MODO", "GET", "/staff/government"))).requests.length, 1);
    assert.ok(!company.membershipOf("CIVI"));
});

test("annonces : gouverneur et vice, deux par jour, visibles en direct", async () => {
    const say = (who, title) => call(who, "POST", "/government/news", { kind: "urgent", title, body: "Restez chez vous." });
    await refused(say("JUST", "Couvre-feu"), /Ton poste/);
    await ok(say("GOVE", "Couvre-feu"));
    await ok(say("VICE", "Fin du couvre-feu"));
    await refused(say("GOVE", "Encore"), /2 annonces/);
    const live = await ok(call("CIVI", "GET", "/rp/live"));
    assert.strictEqual(live.news[0].title, "Fin du couvre-feu");
});

test("certificats : le secrétaire à la Santé les délivre", async () => {
    await refused(call("JUST", "GET", "/health"), /Santé/);
    await ok(call("SANT", "POST", "/health/players/CIVI/licences", { kind: "doctor", action: "issue" }));
    assert.strictEqual(inv.countOf("CIVI", "licence_medecin"), 1);
});

const billed = async (price) => {
    const before = invoices.balanceOf(garage.id);
    await ok(call("GARA", "POST", `/trade/${garage.id}/invoices`, { buyerId: "CIVI", lines: [{ name: "Révision", quantity: 1, price }] }));
    await ok(call("CIVI", "POST", `/invoices/${(await ok(call("CIVI", "GET", "/invoices"))).invoices[0].id}/pay`, { method: "buckme" }));
    return invoices.balanceOf(garage.id) - before;
};

test("taxe : 5 % des factures payées aux entreprises, taux réglé sous le maximum du staff", async () => {
    const start = invoices.balanceOf(state.id);
    assert.strictEqual(await billed(200), 190_00);
    assert.strictEqual(invoices.balanceOf(state.id), start + 10_00);
    // Une amende va en entier au VDPD
    const cop = company.membershipOf("COPE").company.id;
    const till = invoices.balanceOf(cop);
    await ok(call("COPE", "POST", "/police/people/CIVI/fine", { amount: 100, reason: "Stationnement" }));
    const fine = (await ok(call("CIVI", "GET", "/invoices"))).invoices[0].id;
    await ok(call("CIVI", "POST", `/invoices/${fine}/pay`, { method: "buckme" }));
    assert.strictEqual(invoices.balanceOf(cop), till + 100_00);

    const tax = (who, rate) => call(who, "POST", "/government/tax", { rate });
    await refused(tax("AGEN", 10), /Ton poste/);
    await refused(tax("GOVE", 16), /entre 0 et 15/);
    await refused(tax("GOVE", ""), /nombre entier/);
    assert.strictEqual((await ok(tax("GOVE", 10))).home.treasury.tax.rate, 10);
    await refused(tax("GOVE", 12), /24 heures/);
    assert.strictEqual(await billed(200), 180_00);
    const max = (who, taxMax) => call(who, "POST", "/staff/government/settings", { values: { taxMax } });
    await refused(max("MODO", 0), /grade/, 403);
    await ok(max("ADMIN", 0));
    assert.strictEqual(await billed(200), 200_00);
    await ok(max("ADMIN", 15));
    assert.strictEqual(money.taxRate(), 0); // elle ne remonte pas toute seule
});

test("budgets : chaque semaine, sans cumul, et versements à la main", async () => {
    const cop = company.membershipOf("COPE").company.id;
    const at = () => invoices.balanceOf(cop);
    const budget = (who, sector, weekly) => call(who, "POST", "/government/budgets", { sector, weekly });
    await refused(budget("AGEN", "police", 1000), /Ton poste/);
    await refused(budget("GOVE", "garage", 1000), /la police, l'hôpital, la justice ou les habitants/);
    await refused(budget("GOVE", "hospital", 1000), /n'existe pas encore/);
    const start = at();
    await ok(budget("GOVE", "police", 1000));
    assert.strictEqual(at(), start + 1000_00);
    await ok(budget("GOVE", "police", 0));
    await ok(budget("GOVE", "police", 2000)); // pas de second versement la même semaine
    assert.strictEqual(at(), start + 1000_00);
    const now = Date.now();
    money.sweep(now + 3 * money.WEEK);
    money.sweep(now + 3 * money.WEEK);
    assert.strictEqual(at(), start + 3000_00);
    const hosp = company.createCompany({ bossId: "DOCT", name: "Hôpital", staffId: "S", sector: "hospital" });
    await refused(call("GOVE", "POST", "/government/grants", { sector: "hospital", amount: 500 }), /motif/);
    await ok(call("GOVE", "POST", "/government/grants", { sector: "hospital", amount: 500, reason: "Ambulance" }));
    assert.strictEqual(hospitalFunds.balanceOf(hosp.id), 500_00);
});

test("salaires : une paie par semaine, attend si le trésor est trop bas ; bilan public", async () => {
    const salary = (who, post, weekly) => call(who, "POST", "/government/salaries", { post, weekly });
    await refused(salary("JUST", "justice", 100), /Ton poste/);
    await refused(salary("GOVE", "justice", 25_001), /entre 0/);
    const home = (await ok(salary("GOVE", "justice", 1500))).home;
    assert.ok(home.treasury.payday > Date.now());
    const mine = () => bank.getPlayer("JUST").current_balance;
    const start = mine();
    const later = home.treasury.payday + 1;
    money.sweep();
    assert.strictEqual(mine(), start);
    const all = invoices.balanceOf(state.id);
    invoices.moveFunds(state.id, -all, "test", "Vide", "");
    money.sweep(later);
    assert.strictEqual(mine(), start);
    invoices.moveFunds(state.id, all, "test", "Remis", "");
    money.sweep(later);
    money.sweep(later);
    assert.strictEqual(mine(), start + 1500_00);
    const { accounts } = await ok(call("CIVI", "GET", "/government/public"));
    const line = (id) => accounts.lines.find((l) => l.id === id)?.amount;
    assert.strictEqual(line("salary"), -1500_00);
    assert.strictEqual(line("budget"), -3500_00);
    assert.strictEqual(accounts.balance, invoices.balanceOf(state.id));
});

test("staff : ajoute, corrige et remplace une loi, à partir de modérateur, sans montrer qui", async () => {
    const save = (who, body) => call(who, "POST", "/staff/government/laws", { code: "route", title: "Ceinture", body: text, fine: 200, jail: 0, ...body });
    const law = (view, title) => view.laws.find((l) => l.title === title);
    await refused(save("GOVE", {}), /grade/, 403);
    await refused(save("MODO", { code: "rien" }), /Choisis le code/);
    await refused(save("MODO", { fine: 999_999 }), /Amende/);
    const before = (await ok(call("CIVI", "GET", "/government/public"))).news.length;
    const added = law(await ok(save("MODO", { tell: true })), "Ceinture");
    const view = await ok(call("CIVI", "GET", "/government/public"));
    const seen = law(view, "Ceinture");
    assert.ok(seen.official && seen.signedBy === "État de Leonida" && seen.author === "État de Leonida" && seen.signedAt);
    assert.ok(!JSON.stringify(seen).includes("MODO"));
    assert.strictEqual(view.news.length, before + 1);
    assert.ok(laws.articles().some((l) => l.id === added.id));

    // Correction : même loi, rien dans les anciennes
    const fixed = law(await ok(save("MODO", { lawId: added.id, title: "Ceinture obligatoire" })), "Ceinture obligatoire");
    assert.deepStrictEqual([fixed.id, fixed.number], [added.id, added.number]);
    assert.ok(!laws.past().some((l) => l.number === added.number));

    // Nouvelle version pendant un vote du gouvernement : un seul texte en vigueur à la fin
    const change = laws.propose({ actorId: "GOVE", title: "Ceinture et casque", body: text, replaces: fixed.id });
    const kept = law(await ok(save("MODO", { lawId: fixed.id, title: "Ceinture v2", keep: true })), "Ceinture v2");
    assert.strictEqual(kept.number, added.number);
    assert.ok(laws.past().some((l) => l.id === fixed.id));
    for (const p of gov.members()) if (laws.pending("GOVE").find((l) => l.id === change.id).status === "voting") laws.vote({ actorId: p, lawId: change.id, yes: true });
    laws.sign({ actorId: "GOVE", lawId: change.id });
    assert.deepStrictEqual(laws.active().filter((l) => l.number === added.number).map((l) => l.title), ["Ceinture et casque"]);
    await refused(save("MODO", { lawId: kept.id }), /plus en vigueur/);
    await ok(call("MODO", "POST", `/staff/government/laws/${change.id}/repeal`, { motif: "Test" }));
});

test("gouvernement recréé : il retrouve le trésor, sans nouveau versement", () => {
    const held = invoices.balanceOf(state.id);
    invoices.moveFunds(state.id, -1000, "test", "Dépense", "");
    company.deleteCompany({ companyId: state.id, staffId: "S", reason: "test" });
    assert.strictEqual(gov.theCompany(), null);
    const again = company.createCompany({ bossId: "NEXT", name: "Nouvel État", staffId: "S", sector: "government" });
    assert.ok(gov.memberOf("NEXT").can.sign);
    assert.strictEqual(invoices.balanceOf(again.id), held - 1000);
    assert.strictEqual(invoices.balanceOf(state.id), 0);
});

test("sans gouvernement : le staff écrit quand même les lois", async () => {
    company.deleteCompany({ companyId: gov.theCompany().id, staffId: "S", reason: "test" });
    await ok(call("MODO", "POST", "/staff/government/laws", { code: "civil", title: "Voisinage", body: text, fine: 0, jail: 0 }));
    const view = await ok(call("CIVI", "GET", "/government/public"));
    assert.ok(view.laws.some((l) => l.title === "Voisinage"));
});
