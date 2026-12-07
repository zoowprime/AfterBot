// Tests de la catégorie Banque du panel : node --test tests/
process.env.DATABASE_PATH = ":memory:";
const test = require("node:test");
const assert = require("node:assert");
const crypto = require("crypto");
const { db } = require("../src/database/db");
const bank = require("../src/economy/bank");
const plans = require("../src/economy/bankPlans");
const office = require("../src/economy/bankOffice");
const { createApiServer } = require("../src/api/server");

// Grades staff simulés : RESP = Resp. staff ; tout le monde est whitelisté
const GRADES = { RESP: "respStaff", MOD: "moderateur" };
const fakeMember = (id) => ({ id, username: id.toLowerCase(), displayName: `Pseudo ${id}`, avatar: null, roles: new Set() });
const client = {
    config: { discord: { clientId: "1" }, api: { port: 0, phoneUrl: "http://localhost:5173", clientSecret: "x" } },
    panelDirectory: {
        isWhitelisted: async () => true,
        staffGrade: async (id) => GRADES[id] || null,
        member: async (id) => fakeMember(id),
        search: async () => []
    }
};
let server, base;

function login(discordId) {
    const token = crypto.randomBytes(8).toString("hex");
    db.prepare("INSERT INTO sessions (token_hash, discord_id, expires_at) VALUES (?, ?, ?)")
        .run(crypto.createHash("sha256").update(token).digest("hex"), discordId, Date.now() + 60000);
    return `ap_session=${token}`;
}
async function post(cookie, url, body = {}) {
    const res = await fetch(base + url, {
        method: "POST",
        headers: { cookie, "content-type": "application/json", origin: "http://localhost:5173" },
        body: JSON.stringify(body)
    });
    return { status: res.status, body: await res.json() };
}
async function get(cookie, url) {
    const res = await fetch(base + url, { headers: { cookie } });
    return { status: res.status, body: await res.json() };
}

const staff = { id: "RESP", name: "Resp", access: { role: "directeur", staff: true } };

test.before(async () => {
    server = createApiServer(client).listen(0);
    await new Promise((r) => server.once("listening", r));
    base = `http://127.0.0.1:${server.address().port}`;
    for (const [id, first] of [["C1", "Ana"], ["C2", "Bob"], ["BK", "Ben"], ["RESP", "Rex"], ["MOD", "Mo"]]) {
        bank.createPlayer({ discordId: id, firstName: first, lastName: "Test" });
    }
});
test.after(() => server.close());

test("accès : staff = Directeur, modo et joueur = rien", () => {
    assert.equal(office.accessOf("RESP", "respStaff").role, "directeur");
    assert.equal(office.accessOf("RESP", "respStaff").can.bankers, true);
    assert.equal(office.accessOf("MOD", "moderateur"), null);
    assert.equal(office.accessOf("C1", null), null);
});

test("banquier ajouté par le staff, rang modifiable, droits selon le rang", () => {
    const { code } = office.addBanker(staff, { discordId: "BK", role: "conseiller" });
    assert.match(code, /^\d{6}$/);
    let access = office.accessOf("BK", null);
    assert.equal(access.role, "conseiller");
    assert.deepEqual([access.can.view, access.can.operate, access.can.plans, access.can.bankers], [true, false, false, false]);
    office.setBankerRole(staff, { discordId: "BK", role: "senior" });
    access = office.accessOf("BK", null);
    assert.deepEqual([access.can.operate, access.can.plans], [true, false]);
});

test("ouverture, formule Premium et plafonds selon la formule", () => {
    office.openAccount(staff, { discordId: "C1", plan: "buckme" });
    const acc = bank.getPlayer("C1").account_number;
    office.moveMoney(staff, { discordId: "C1", credit: true, amountCents: 500_000_00, note: "dépôt" });
    // Plafond Buck Me : 500 000 $
    assert.throws(() => office.moveMoney(staff, { discordId: "C1", credit: true, amountCents: 1_00, note: "dépôt" }), /plafond/i);
    office.setPlan(staff, { discordId: "C1", plan: "premium" });
    office.moveMoney(staff, { discordId: "C1", credit: true, amountCents: 1_000_000_00, note: "dépôt" });
    assert.equal(bank.getPlayer("C1").current_balance, 1_500_000_00);
    // Motif obligatoire
    assert.throws(() => office.moveMoney(staff, { discordId: "C1", credit: true, amountCents: 1_00, note: "" }), /motif/);
    // Le Directeur change le plafond Premium : pris en compte tout de suite
    office.updatePlan(staff, { plan: "premium", changes: { currentCeiling: 1_500_000 } });
    assert.throws(() => bank.staffMove({ accountNumber: acc, amountCents: 1_00, credit: true }), /plafond/i);
    office.resetPlan(staff, { plan: "premium" });
    assert.equal(plans.getPlan("premium").currentCeiling, 2_000_000);
});

test("livret plafonné selon la formule", () => {
    office.openAccount(staff, { discordId: "C2", plan: "buckme" });
    office.setSavings(staff, { discordId: "C2", open: true });
    office.moveMoney(staff, { discordId: "C2", credit: true, amountCents: 200_000_00, note: "paie" });
    bank.depositToSavings({ discordId: "C2", amountCents: 100_000_00 });
    assert.throws(() => bank.depositToSavings({ discordId: "C2", amountCents: 1_00 }), /plafond/i);
});

test("gel : plus rien ne sort, l'argent arrive encore ; dégel", () => {
    const c2 = bank.getPlayer("C2");
    assert.throws(() => office.setFrozen(staff, { discordId: "C1", frozen: true, note: "" }), /motif/);
    office.setFrozen(staff, { discordId: "C1", frozen: true, note: "Mandat du juge" });
    assert.throws(() => bank.transfer({ discordId: "C1", toAccount: c2.account_number, amountCents: 100 }), /gelé/);
    bank.transfer({ discordId: "C2", toAccount: bank.getPlayer("C1").account_number, amountCents: 100 });
    office.setFrozen(staff, { discordId: "C1", frozen: false });
    bank.transfer({ discordId: "C1", toAccount: c2.account_number, amountCents: 100 });
});

test("clôture refusée tant qu'il reste de l'argent", () => {
    assert.throws(() => office.closeAccount(staff, { discordId: "C1", note: "départ" }), /impossible/);
});

test("un banquier n'agit pas sur son propre dossier", () => {
    const bk = { id: "BK", name: "Ben", access: office.accessOf("BK", null) };
    assert.throws(() => office.openAccount(bk, { discordId: "BK" }), /propre dossier/);
});

test("API : routes protégées par le rang", async () => {
    const mod = login("MOD");
    assert.equal((await get(mod, "/api/panel/bank/overview")).status, 403);
    const me = (await get(mod, "/api/panel/me")).body;
    assert.equal(me.bank, null);

    const bk = login("BK");
    assert.equal((await get(bk, "/api/panel/me")).body.bank.role, "senior");
    assert.equal((await get(bk, "/api/panel/bank/clients")).status, 200);
    // Senior : pas de modification des formules, pas de gestion des banquiers
    assert.equal((await post(bk, "/api/panel/bank/plans/buckme", { changes: { weeklyFee: 5 } })).status, 403);
    assert.equal((await post(bk, "/api/panel/bank/bankers", { id: "C2" })).status, 403);

    const resp = login("RESP");
    const file = (await get(resp, "/api/panel/bank/clients/C1")).body.client;
    assert.equal(file.plan, "premium");
    assert.ok(file.audit.length > 0);
    const r = await post(resp, "/api/panel/bank/clients/C2/imperial", { action: "activate" });
    assert.equal(r.status, 200);
    assert.match(r.body.code, /^\d{6}$/); // pas de vrai Discord : MP impossible, code montré
    assert.equal((await get(resp, "/api/panel/bank/clients/C2")).body.client.plan, "imperial");
    const ov = (await get(resp, "/api/panel/bank/overview")).body.overview;
    assert.equal(ov.byPlan.imperial, 1);
    const audit = (await get(resp, "/api/panel/bank/audit")).body.entries;
    assert.ok(audit.some((a) => a.action === "imperial_activate"));
});

test("cartes : ORIGIN puis ÉCLIPSE selon la formule, plafonds, gel, /carte", () => {
    const bankCards = require("../src/economy/bankCards");
    const officeCards = require("../src/economy/bankOfficeCards");
    const inv = require("../src/inventory/inventory");
    // C2 : Buck Me (ORIGIN), compte gelé puis dégelé plus haut ; C1 : Premium (ÉCLIPSE)
    const c2 = officeCards.issueCard(staff, { discordId: "C2", account: "player" });
    assert.equal(c2.typeName, "ORIGIN");
    assert.equal(c2.payLimit, 10_000_00); // plafond par défaut de la formule
    assert.throws(() => officeCards.issueCard(staff, { discordId: "C2", account: "player" }), /carte principale/);
    const c1 = officeCards.issueCard(staff, { discordId: "C1", account: "player", payLimit: "300" });
    assert.equal(c1.typeName, "ÉCLIPSE");
    assert.equal(c1.payLimit, 300_00);
    // Carte secondaire : C2 paie avec l'argent de C1
    const sec = officeCards.issueCard(staff, { discordId: "C1", account: "player", holderId: "C2", relation: "Conjoint", payLimit: 1000 });
    assert.ok(sec.secondary);
    const before = bank.getPlayer("C1").current_balance;
    bankCards.pay({ cardId: sec.id, holderId: "C2", toAccount: bank.getPlayer("C2").account_number, amountCents: 400_00 });
    assert.equal(bank.getPlayer("C1").current_balance, before - 400_00);
    assert.throws(() => bankCards.pay({ cardId: sec.id, holderId: "C2", toAccount: bank.getPlayer("C2").account_number, amountCents: 700_00 }), /Plafond/);
    // Plafond relevé par le banquier
    officeCards.setCardLimits(staff, { family: "buckme", cardId: sec.id, payLimit: "5000" });
    bankCards.pay({ cardId: sec.id, holderId: "C2", toAccount: bank.getPlayer("C2").account_number, amountCents: 700_00 });
    // Retrait d'espèces avec la carte ORIGIN
    inv.withdrawCashImperialCard({ discordId: "C2", cardId: c2.id, dollars: 100, family: "buckme" });
    // Compte gelé : la carte ne passe plus
    office.setFrozen(staff, { discordId: "C1", frozen: true, note: "Enquête" });
    assert.throws(() => bankCards.pay({ cardId: c1.id, holderId: "C1", toAccount: bank.getPlayer("C2").account_number, amountCents: 100 }), /gelé/);
    office.setFrozen(staff, { discordId: "C1", frozen: false });
    // Suspendue puis désactivée par la banque
    officeCards.setCardStatus(staff, { family: "buckme", cardId: c1.id, action: "suspend", note: "Fraude" });
    assert.throws(() => bankCards.pay({ cardId: c1.id, holderId: "C1", toAccount: bank.getPlayer("C2").account_number, amountCents: 100 }), /suspendue/);
    officeCards.setCardStatus(staff, { family: "buckme", cardId: c1.id, action: "disable" });
    // Carte IMPERIAL NOIR depuis le même outil (C2 est client Impérial)
    const noir = officeCards.issueCard(staff, { discordId: "C2", account: "noir" });
    assert.equal(noir.typeName, "IMPERIAL NOIR");
    const list = officeCards.cardsOf("C2").map((c) => c.typeName);
    assert.ok(list.includes("ORIGIN") && list.includes("IMPERIAL NOIR") && list.includes("ÉCLIPSE"));
});
