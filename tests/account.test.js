// Tests du compte Buckme sur la tablette : node --test tests/account.test.js
process.env.DATABASE_PATH = ":memory:";
const test = require("node:test");
const assert = require("node:assert");
const crypto = require("crypto");
const { db } = require("../src/database/db");
const bank = require("../src/economy/bank");
const business = require("../src/economy/bankBusiness");
const corporate = require("../src/economy/imperialCompanies");
const inv = require("../src/inventory/inventory");
const company = require("../src/company/company");
const invoices = require("../src/farm/invoices");
const { createApiServer } = require("../src/api/server");

const client = {
    config: { discord: { clientId: "1" }, api: { port: 0, phoneUrl: "http://localhost:5173", clientSecret: "x" }, channels: {} },
    panelDirectory: {
        isWhitelisted: async () => true,
        staffGrade: async () => null,
        member: async (id) => ({ id, username: id, displayName: id, avatar: null, roles: new Set() }),
        search: async () => []
    }
};
let server, base, proCode, corpCode, pro, corp;
const ids = {};
const cookies = {};
function login(who) {
    if (cookies[who]) return cookies[who];
    const token = crypto.randomBytes(8).toString("hex");
    db.prepare("INSERT INTO sessions (token_hash, discord_id, expires_at) VALUES (?, ?, ?)")
        .run(crypto.createHash("sha256").update(token).digest("hex"), who, Date.now() + 600000);
    require("../src/session/presence").checkIn(who);
    return (cookies[who] = `ap_session=${token}`);
}
async function call(who, method, url, body) {
    const res = await fetch(`${base}/api${url}`, { method, headers: { cookie: login(who), "content-type": "application/json", origin: "http://localhost:5173" }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, body: await res.json() };
}
const api = (who, id, method = "GET", url = "", body = undefined) => call(who, method, `/panel/trade/${id}/account${url}`, body);
async function ok(promise) {
    const r = await promise;
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    return r.body;
}
async function refused(promise, pattern) {
    const r = await promise;
    assert.strictEqual(r.status, 400, JSON.stringify(r.body));
    assert.match(r.body.error, pattern);
}
const total = () => ["SELECT SUM(balance) n FROM companies", "SELECT SUM(balance) n FROM imperial_companies", "SELECT SUM(balance) n FROM farm_funds", "SELECT SUM(current_balance) n FROM players"]
    .reduce((s, sql) => s + (db.prepare(sql).get().n || 0), 0);

test.before(async () => {
    for (const p of ["PATRON", "MEMBRE", "EMPLOYE", "AGENT", "COMPTABLE", "VENDEUR", "CIV", "CHEF"]) {
        inv.createCharacter({ discordId: p, firstName: "Jo", lastName: p, nationality: "Américaine", sex: "Homme", birthplace: "Vice City", age: 30, photo: null });
        bank.createPlayer({ discordId: p, firstName: "Jo", lastName: p });
        bank.setBuckmeUnlocked(p, true);
    }
    const make = (key, bossId, sector) => { ids[key] = company.createCompany({ bossId, name: `Entreprise ${key}`, staffId: "S", sector }).id; };
    make("garage", "PATRON", "garage");
    make("agence", "AGENT", "realestate");
    make("auto", "VENDEUR", "dealership");
    make("police", "CHEF", "police");
    for (const employeeId of ["MEMBRE", "EMPLOYE"]) company.hire({ bossId: "PATRON", employeeId });
    company.hire({ bossId: "AGENT", employeeId: "COMPTABLE" });
    ({ company: pro, code: proCode } = bank.createCompany({ name: "Garage Pro", ownerId: "PATRON" }));
    bank.addMember({ bossId: "PATRON", phone: bank.getPlayer("MEMBRE").phone_number });
    bank.createCompany({ name: "Cagnotte du chef", ownerId: "CHEF" });
    const staff = { id: "S", name: "Banquier" };
    ({ company: corp, code: corpCode } = corporate.createCompany({ name: "Agence SA", adminId: "AGENT", staff }));
    corporate.addMember({ companyId: corp.id, phone: bank.getPlayer("COMPTABLE").phone_number, role: "Comptable", perms: ["balance"], by: { ...staff, banker: true } });
    db.prepare("UPDATE companies SET balance = 1000000 WHERE id = ?").run(pro.id);
    db.prepare("UPDATE imperial_companies SET balance = 500000 WHERE id = ?").run(corp.id);
    invoices.moveFunds(ids.garage, 200_000, "sale", "Ventes", "PATRON");
    server = createApiServer(client).listen(0);
    await new Promise((r) => server.once("listening", r));
    base = `http://127.0.0.1:${server.address().port}`;
});
test.after(() => server.close());

test("l'app n'apparaît que si un compte est ouvert et que la banque a donné l'accès", async () => {
    const shown = async (who, path) => (await ok(call(who, "GET", `/panel/${path}`))).buckme;
    assert.strictEqual((await shown("PATRON", `trade/${ids.garage}`)).plan, "pro");
    assert.strictEqual((await shown("MEMBRE", `trade/${ids.garage}`)).plan, "pro");
    assert.strictEqual(await shown("EMPLOYE", `trade/${ids.garage}`), null);
    assert.strictEqual((await shown("AGENT", `realestate/${ids.agence}`)).plan, "corporate");
    assert.strictEqual(await shown("VENDEUR", `dealership/${ids.auto}`), null);
    assert.strictEqual(await shown("CHEF", `trade/${ids.police}`), null);
    await refused(api("EMPLOYE", ids.garage), /pas accès/);
    await refused(api("CIV", ids.garage), /ne travailles pas/);
});

test("le patron tape son code, un membre entre directement, rien ne sort avant", async () => {
    const closed = await ok(api("PATRON", ids.garage));
    assert.strictEqual(closed.open, false);
    assert.ok(!("balance" in closed) && !("transactions" in closed) && !("number" in closed));
    await refused(api("PATRON", ids.garage, "POST", "/transfer", { playerId: "CIV", amountCents: 100 }), /code/);
    await refused(api("PATRON", ids.garage, "POST", "/till/out", { amount: 1 }), /code/);
    await refused(api("PATRON", ids.garage, "POST", "/unlock", { code: "abc" }), /incorrect/);
    assert.strictEqual((await ok(api("PATRON", ids.garage, "POST", "/unlock", { code: proCode }))).account.balance, 1_000_000);
    // Le téléphone du même navigateur est ouvert aussi
    assert.strictEqual((await ok(call("PATRON", "GET", "/pro"))).unlocked, true);
    const member = await ok(api("MEMBRE", ids.garage));
    assert.deepStrictEqual([member.open, member.balance, member.till, member.rights.owner], [true, 1_000_000, null, false]);
});

test("virement par nom ou par numéro, avec le nom de celui qui l'a fait", async () => {
    const before = total();
    const out = await ok(api("MEMBRE", ids.garage, "POST", "/transfer", { playerId: "EMPLOYE", amountCents: 25_000, note: "Salaire" }));
    assert.strictEqual(out.account.balance, 975_000);
    assert.deepStrictEqual([out.account.transactions[0].by.name, out.account.transactions[0].note, out.account.week.spent], ["Jo MEMBRE", "Salaire", 25_000]);
    assert.strictEqual(bank.getPlayer("EMPLOYE").current_balance, 25_000);
    const number = bank.getPlayer("CIV").account_number;
    assert.strictEqual((await ok(api("PATRON", ids.garage, "GET", `/holder/${number}`))).name, "Jo CIV");
    await ok(api("PATRON", ids.garage, "POST", "/transfer", { toAccount: number, amountCents: 5_000 }));
    await refused(api("PATRON", ids.garage, "POST", "/transfer", { toAccount: number, amountCents: 99_000_000 }), /insuffisant/);
    await refused(api("PATRON", ids.garage, "POST", "/transfer", { toAccount: number, amountCents: -5 }), /./);
    assert.strictEqual(total(), before);
});

test("la caisse et le compte échangent sans créer d'argent, pour le patron seulement", async () => {
    const before = total();
    const a = (await ok(api("PATRON", ids.garage, "POST", "/till/in", { amount: 1500 }))).account;
    assert.deepStrictEqual([a.till, a.balance], [50_000, 1_120_000]);
    const b = (await ok(api("PATRON", ids.garage, "POST", "/till/out", { amount: 500 }))).account;
    assert.deepStrictEqual([b.till, b.balance], [100_000, 1_070_000]);
    await refused(api("PATRON", ids.garage, "POST", "/till/in", { amount: 5000 }), /caisse n'a que/);
    await refused(api("PATRON", ids.garage, "POST", "/till/out", { amount: 999_999 }), /compte n'a que/);
    await refused(api("PATRON", ids.garage, "POST", "/till/in", { amount: 1.5 }), /invalide/);
    await refused(api("MEMBRE", ids.garage, "POST", "/till/out", { amount: 1 }), /droit/);
    assert.strictEqual(total(), before);
});

test("un compte gelé ne laisse rien sortir", async () => {
    db.prepare("UPDATE companies SET frozen_at = 1 WHERE id = ?").run(pro.id);
    assert.strictEqual((await ok(api("PATRON", ids.garage))).frozen, true);
    await refused(api("PATRON", ids.garage, "POST", "/till/out", { amount: 1 }), /gelé/);
    await refused(api("PATRON", ids.garage, "POST", "/transfer", { playerId: "CIV", amountCents: 100 }), /gelé/);
    db.prepare("UPDATE companies SET frozen_at = 0 WHERE id = ?").run(pro.id);
});

test("le titulaire paie les factures de la banque adressées à l'entreprise", async () => {
    const bill = business.createInvoice(`sovereign:${corp.id}`, { payer: pro.account_number, amountCents: 10_000, motif: "Loyer", byName: "B" });
    assert.strictEqual((await ok(api("PATRON", ids.garage))).bills[0].id, bill.id);
    assert.deepStrictEqual((await ok(api("MEMBRE", ids.garage))).bills, []);
    await refused(api("MEMBRE", ids.garage, "POST", `/bills/${bill.id}`), /droit/);
    assert.deepStrictEqual((await ok(api("PATRON", ids.garage, "POST", `/bills/${bill.id}`))).account.bills, []);
    const personal = business.createInvoice(`sovereign:${corp.id}`, { payer: "PATRON", amountCents: 100, motif: "Perso", byName: "B" });
    await refused(api("PATRON", ids.garage, "POST", `/bills/${personal.id}`), /pas adressée/);
});

test("Imperial Entreprises : code pour tous, et les permissions de la banque", async () => {
    assert.strictEqual((await ok(api("COMPTABLE", ids.agence))).open, false);
    const c = (await ok(api("COMPTABLE", ids.agence, "POST", "/unlock", { code: corpCode }))).account;
    assert.strictEqual(typeof c.balance, "number");
    assert.deepStrictEqual([c.transactions, c.week, c.till, c.rights.transfers], [[], null, null, false]);
    await refused(api("COMPTABLE", ids.agence, "POST", "/transfer", { playerId: "CIV", amountCents: 100 }), /droit/);
    const boss = (await ok(api("AGENT", ids.agence, "POST", "/unlock", { code: corpCode }))).account;
    assert.deepStrictEqual([boss.plan, boss.till, boss.members.length, boss.members[1].perms], ["corporate", 0, 2, ["Consulter le solde"]]);
    await ok(api("AGENT", ids.agence, "POST", "/transfer", { playerId: "COMPTABLE", amountCents: 100 }));
    corporate.changeStatus({ companyId: corp.id, action: "suspend", staff: { id: "S", name: "B" } });
    await refused(api("AGENT", ids.agence), /pas accès/);
    corporate.changeStatus({ companyId: corp.id, action: "reactivate", staff: { id: "S", name: "B" } });
});

test("avec deux comptes, le patron choisit celui de la tablette", async () => {
    bank.createCompany({ name: "Agence Pro", ownerId: "AGENT" });
    const v = await ok(api("AGENT", ids.agence));
    assert.deepStrictEqual([v.plan, v.accounts.length], ["corporate", 2]);
    const key = v.accounts.find((a) => a.label === "Buckme Pro").key;
    assert.strictEqual((await ok(api("AGENT", ids.agence, "POST", "/choose", { key }))).account.plan, "pro");
    await refused(api("AGENT", ids.agence, "POST", "/choose", { key: `company:${pro.id}` }), /pas à toi/);
    assert.strictEqual((await ok(api("PATRON", ids.garage, "POST", "/lock"))).account.open, false);
});

test("cinq mauvais codes bloquent les essais", async () => {
    let last;
    for (let i = 0; i < 6; i += 1) last = await api("AGENT", ids.agence, "POST", "/unlock", { code: "000000" });
    assert.match(last.body.error, /Trop d'essais/);
});
