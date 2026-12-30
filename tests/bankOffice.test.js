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
    require("../src/session/presence").checkIn(discordId); // le joueur est pointé « en jeu »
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

test("accès staff : Resp. staff = tout, modérateur = consultation, jamais comme métier RP", () => {
    assert.equal(office.staffAccessOf("respStaff").role, "directeur");
    assert.equal(office.staffAccessOf("respStaff").can.bankers, true);
    assert.deepEqual(office.staffAccessOf("moderateur").can, { view: true, operate: false, plans: false, bankers: false });
    assert.equal(office.staffAccessOf(null), null);
    for (const id of ["RESP", "MOD", "C1"]) assert.equal(office.accessOf(id), null);
});

test("banquier ajouté par le staff, rang modifiable, droits selon le rang", () => {
    const { code } = office.addBanker(staff, { discordId: "BK", role: "conseiller" });
    assert.match(code, /^\d{6}$/);
    let access = office.accessOf("BK");
    assert.equal(access.role, "conseiller");
    assert.deepEqual([access.can.view, access.can.operate, access.can.plans, access.can.bankers], [true, false, false, false]);
    office.setBankerRole(staff, { discordId: "BK", role: "senior" });
    access = office.accessOf("BK");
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
    const bk = { id: "BK", name: "Ben", access: office.accessOf("BK") };
    assert.throws(() => office.openAccount(bk, { discordId: "BK" }), /propre dossier/);
});

test("API : routes protégées par le rang", async () => {
    const mod = login("MOD");
    // Modérateur : consulte depuis l'onglet Staff, rien depuis Métiers, aucune opération
    assert.equal((await get(mod, "/api/panel/staff/bank/overview")).status, 200);
    assert.equal((await get(mod, "/api/panel/bank/overview")).status, 403);
    assert.equal((await post(mod, "/api/panel/staff/bank/clients/C1/move", { credit: true, amount: 100, note: "Test" })).status, 403);
    const me = (await get(mod, "/api/panel/me")).body;
    assert.equal(me.bank, null);
    assert.equal(me.staff.bank.can.operate, false);

    // La porte Staff ne s'ouvre pas à un joueur ; hors jeu, le staff y entre quand même
    assert.equal((await get(login("C1"), "/api/panel/staff/bank/overview")).status, 403);
    require("../src/session/presence").checkOut?.("MOD");
    assert.equal((await get(mod, "/api/panel/staff/bank/clients")).status, 200);
    const bk = login("BK");
    assert.equal((await get(bk, "/api/panel/staff/bank/clients")).status, 403);
    assert.equal((await get(bk, "/api/panel/me")).body.bank.role, "senior");
    assert.equal((await get(bk, "/api/panel/bank/clients")).status, 200);
    // Senior : pas de modification des formules, pas de gestion des banquiers
    assert.equal((await post(bk, "/api/panel/bank/plans/buckme", { changes: { weeklyFee: 5 } })).status, 403);
    assert.equal((await post(bk, "/api/panel/bank/bankers", { id: "C2" })).status, 403);

    const resp = login("RESP");
    const file = (await get(resp, "/api/panel/staff/bank/clients/C1")).body.client;
    assert.equal(file.plan, "premium");
    assert.ok(file.audit.length > 0);
    const r = await post(resp, "/api/panel/staff/bank/clients/C2/imperial", { action: "activate" });
    assert.equal(r.status, 200);
    assert.match(r.body.code, /^\d{6}$/); // pas de vrai Discord : MP impossible, code montré
    assert.equal((await get(resp, "/api/panel/staff/bank/clients/C2")).body.client.plan, "imperial");
    const ov = (await get(resp, "/api/panel/staff/bank/overview")).body.overview;
    assert.equal(ov.byPlan.imperial, 1);
    const audit = (await get(resp, "/api/panel/staff/bank/audit")).body.entries;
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

test("crédits : simulation, brouillon du conseiller, versement, retards, saisie, liste noire", async () => {
    const loans = require("../src/economy/bankLoans");
    const officeLoans = require("../src/economy/bankOfficeLoans");
    staff.access = office.staffAccessOf("respStaff"); // Directeur complet (droits par rang)
    // Simulation : 10 000 $ à 5 %/sem sur 1 sem + 2 % de frais = 10 700 $
    const sim = loans.simulate({ principal: 10000, rate: 5, fee: 2, weeks: 1, count: 1, every: 7 });
    assert.equal(sim.total, 10_700_00);
    const split = loans.simulate({ principal: 1000, rate: 0, fee: 4, weeks: 3, count: 3 });
    assert.equal(split.installments.reduce((s, i) => s + i.amount, 0), split.total);

    // Conseiller : seulement un brouillon, rien n'est versé
    bank.createPlayer({ discordId: "C3", firstName: "Cid", lastName: "Test" });
    office.openAccount(staff, { discordId: "C3", plan: "buckme" });
    const conseiller = { id: "BK", name: "Ben", access: { role: "conseiller", staff: false, can: { view: true, operate: false, plans: false } } };
    const draft = officeLoans.create(conseiller, {
        clientId: "C3", accountKey: "player", product: "guarantee", principal: 20000, rate: 5, fee: 2, weeks: 1, count: 1, every: 7,
        collateral: "Sultan RS", collateralValue: 50000
    });
    assert.equal(draft.status, "draft");
    assert.equal(bank.getPlayer("C3").current_balance, 0);
    assert.throws(() => officeLoans.validate(conseiller, { loanId: draft.id, signed: true }), /rang/);
    // Senior : contrat signé obligatoire, puis versement
    assert.throws(() => officeLoans.validate(staff, { loanId: draft.id, signed: false }), /signé/);
    const loan = officeLoans.validate(staff, { loanId: draft.id, signed: true });
    assert.equal(loan.status, "active");
    assert.equal(bank.getPlayer("C3").current_balance, 20_000_00);
    assert.equal(loan.remaining, 21_400_00);

    // Échéance dépassée de 3 jours : 24 h de grâce puis 2 %/jour → 2 jours = 4 % de 21 400 $
    db.prepare("UPDATE bank_loan_installments SET due_at = ? WHERE loan_id = ?").run(Date.now() - 3 * 86_400_000 + 60_000, loan.id);
    let v = loans.detail(loan.id);
    assert.equal(v.health, "late");
    assert.equal(v.computedPenalty, Math.round(21_400_00 * 0.02 * 2));
    // Saisie impossible avant la mise en demeure
    assert.throws(() => officeLoans.seize(staff, { loanId: loan.id }), /mise en demeure/);
    const pen = officeLoans.penalty(staff, { loanId: loan.id });
    assert.equal(pen.amount, v.computedPenalty);
    assert.equal(pen.loan.computedPenalty, 0); // déjà appliquée
    // Remboursement partiel : les pénalités d'abord
    officeLoans.repay(staff, { loanId: loan.id, amount: 5000, note: "acompte" });
    v = loans.detail(loan.id);
    assert.equal(v.penaltiesDue, 0);
    assert.equal(v.remaining, 21_400_00 + pen.amount - 5_000_00);
    // Gel des pénalités : motif obligatoire
    assert.throws(() => officeLoans.freeze(staff, { loanId: loan.id, frozen: true }), /raison/);
    officeLoans.freeze(staff, { loanId: loan.id, frozen: true, note: "Absence IRL" });
    // 72 h pas écoulées : seul le Directeur force (motif obligatoire)
    assert.throws(() => officeLoans.seize(staff, { loanId: loan.id }), /72 h/);
    const seized = officeLoans.seize(staff, { loanId: loan.id, force: true, note: "Client parti avec le véhicule" });
    assert.equal(seized.loan.status, "seized");
    assert.match(seized.notice, /Sultan RS/);
    // Liste noire : plus de crédit, plus de carte
    assert.ok(loans.blacklistOf("C3"));
    assert.throws(() => officeLoans.create(staff, { clientId: "C3", accountKey: "player", product: "express", principal: 5000, rate: 5, fee: 2, weeks: 1, signed: true }), /liste noire/);
    const officeCards = require("../src/economy/bankOfficeCards");
    assert.throws(() => officeCards.issueCard(staff, { discordId: "C3", account: "player" }), /liste noire/);
    const senior = { id: "BK", name: "Ben", access: { role: "senior", staff: false, can: { view: true, operate: true, plans: false } } };
    assert.throws(() => officeLoans.blacklist(senior, { discordId: "C3", on: false, note: "dette réglée" }), /Directeur/);
    officeLoans.blacklist(staff, { discordId: "C3", on: false, note: "dette réglée en RP" });
    assert.equal(loans.blacklistOf("C3"), null);

    // Buck Pay : la banque paie le vendeur, le client rembourse en 2 fois ; modification puis solde
    const pay = officeLoans.create(staff, {
        clientId: "C3", accountKey: "player", product: "pay", principal: 1000, rate: 0, fee: 6, weeks: 2, count: 2, every: 7,
        payeeAccount: bank.getPlayer("C2").account_number, signed: true
    });
    assert.equal(pay.installments.length, 2);
    assert.equal(pay.payeeName, "Bob Test");
    const edited = officeLoans.edit(staff, { loanId: pay.id, remaining: 1000, shiftDays: 2, note: "geste commercial" });
    assert.equal(edited.loan.remaining, 1_000_00);
    officeLoans.repay(staff, { loanId: pay.id, amount: 1000 });
    assert.equal(loans.detail(pay.id).status, "paid");

    // API : un conseiller ne peut que préparer
    const resp = login("RESP");
    const list = (await get(resp, "/api/panel/staff/bank/loans?filter=all")).body;
    assert.ok(list.loans.length >= 2);
    const file = (await get(resp, "/api/panel/staff/bank/clients/C3")).body.client;
    assert.ok(file.loans.length >= 2);
    assert.ok(file.loanAccounts.some((a) => a.key === "player"));
    const simRes = await post(resp, "/api/panel/staff/bank/simulate", { clientId: "C3", principal: 10000, rate: 5, fee: 2, weeks: 1 });
    assert.equal(simRes.body.simulation.total, 10_700_00);
});

test("rituel du dimanche : abonnements, intérêts, échéances, exonération, relevé", () => {
    const ritual = require("../src/economy/bankRitual");
    const loans = require("../src/economy/bankLoans");
    // C1 : Premium (abonnement 20 000 $), C2 : Buck Me avec livret (0,5 %)
    const before = bank.getPlayer("C1").current_balance;
    const p = ritual.preview();
    const feeC1 = p.lines.find((l) => l.key === "fee:player:C1" || l.key === "fee:imperial:C1");
    assert.ok(feeC1);
    const savingsC2 = p.lines.find((l) => l.key === "interest:savings:C2");
    assert.equal(savingsC2.amount, Math.round(bank.getPlayer("C2").savings_balance * 0.005));
    // Une échéance de C3 arrivée à terme
    const l = loans.create({ clientId: "C3", accountKey: "player", product: "express", principal: 100, rate: 5, fee: 2, weeks: 1, count: 1, signed: true, byName: "x" });
    db.prepare("UPDATE bank_loan_installments SET due_at = ? WHERE loan_id = ?").run(Date.now() - 1000, l.id);
    const p2 = ritual.preview();
    assert.ok(p2.lines.some((x) => x.key === `loan:${l.id}`));
    const savingsBefore = bank.getPlayer("C2").savings_balance;
    const out = ritual.execute({ id: "RESP", name: "Resp" }, p2.lines.map((x) => ({
        key: x.key, amount: x.amount, include: x.key !== feeC1.key // C1 exonéré
    })));
    assert.equal(bank.getPlayer("C1").current_balance, before);
    assert.ok(bank.getPlayer("C2").savings_balance > savingsBefore);
    assert.equal(loans.detail(l.id).status, "paid");
    assert.ok(out.totals.skipped >= 1);
    assert.ok(ritual.status().doneThisWeek);
    const st = ritual.statementOf("C2");
    assert.ok(st.accounts.length >= 1);
});

test("rituel : un abonnement déjà passé cette semaine n'est pas reproposé", () => {
    const ritual = require("../src/economy/bankRitual");
    assert.ok(!ritual.preview().lines.some((l) => l.key === "interest:savings:C2"));
});

test("entreprises : paie groupée, factures, affacturage, séquestre, ligne de trésorerie, leasing", async () => {
    const biz = require("../src/economy/bankBusiness");
    const ob = require("../src/economy/bankOfficeBusiness");
    const ritual = require("../src/economy/bankRitual");
    staff.access = office.staffAccessOf("respStaff");
    // C1 a un compte Pro
    office.createPro(staff, { discordId: "C1", name: "Garage Ana" });
    const key = `company:${bank.getCompanyFor("C1").company.id}`;
    const proAcc = bank.getCompanyFor("C1").company.account_number;
    office.moveMoney(staff, { discordId: "C1", account: "pro", credit: true, amountCents: 100_000_00, note: "recettes" });
    // Paie : 2 employés, commission 2 % par défaut
    ob.payroll(staff, { key, op: "set", discordId: "C2", role: "Mécano", salary: 1000 });
    ob.payroll(staff, { key, op: "set", discordId: "C3", role: "Livreur", salary: 500 });
    const c2Before = bank.getPlayer("C2").current_balance;
    const run = ob.payroll(staff, { key, op: "run" });
    assert.equal(run.run.fee, 30_00);
    assert.equal(bank.getPlayer("C2").current_balance, c2Before + 1000_00);
    assert.equal(bank.getCompanyFor("C1").company.balance, 100_000_00 - 1500_00 - 30_00);
    // Facture au joueur C2, payée en un clic : l'entreprise reçoit 99 %
    const inv = ob.invoice(staff, { key, op: "create", payer: "C2", amount: 200, dueDays: 3, motif: "Vidange" }).invoice;
    assert.equal(biz.invoicesToPay("C2").length, 1);
    const proBefore = bank.getCompanyFor("C1").company.balance;
    biz.payInvoice(inv.id, { byName: "Bob", payerCheck: (i) => i.payer_id === "C2" });
    assert.equal(bank.getCompanyFor("C1").company.balance, proBefore + 198_00);
    // Affacturage : l'entreprise est payée tout de suite à 95 %
    const inv2 = ob.invoice(staff, { key, op: "create", payer: "C2", amount: 1000, motif: "Moteur" }).invoice;
    ob.invoice(staff, { key, op: "factor", id: inv2.id });
    assert.equal(bank.getCompanyFor("C1").company.balance, proBefore + 198_00 + 950_00);
    assert.throws(() => ob.invoice(staff, { key, op: "cancel", id: inv2.id }), /affacturée/);
    // Séquestre : fonds bloqués, libérés au vendeur moins 2 %
    const c3Before = bank.getPlayer("C3").current_balance;
    const e = ob.escrow(staff, { op: "create", buyerId: "C2", seller: "C3", object: "Bati Custom", amount: 500 }).escrow;
    assert.equal(bank.getPlayer("C2").current_balance, c2Before + 1000_00 - 200_00 - 500_00);
    assert.throws(() => ob.escrow(staff, { op: "cancel", id: e.id }), /pourquoi/);
    ob.escrow(staff, { op: "release", id: e.id });
    assert.equal(bank.getPlayer("C3").current_balance, c3Before + 490_00);
    // Ligne de trésorerie : tirage, intérêts au rituel du dimanche
    ob.creditLine(staff, { key, op: "set", limit: 10000, rate: 3 });
    ob.creditLine(staff, { key, op: "draw", amount: 4000 });
    assert.throws(() => ob.creditLine(staff, { key, op: "draw", amount: 7000 }), /Disponible/);
    const line = ritual.preview().lines.find((l) => l.kind === "credit");
    assert.equal(line.amount, 120_00);
    const before = bank.getCompanyFor("C1").company.balance;
    ritual.execute({ id: "RESP", name: "Resp" }, [{ key: line.key, amount: line.amount, include: true }]);
    assert.equal(bank.getCompanyFor("C1").company.balance, before - 120_00);
    // API
    const resp = login("RESP");
    const r = await get(resp, `/api/panel/staff/bank/business/${key}`);
    assert.equal(r.status, 200);
    assert.equal(r.body.payroll.employees.length, 2);
    assert.ok((await get(resp, "/api/panel/staff/bank/business")).body.services.lines.length >= 1);
});

test("pilotage : Score Buck, correction, capacité, mode crise, alertes", async () => {
    const pilot = require("../src/economy/bankPilot");
    const officeLoans = require("../src/economy/bankOfficeLoans");
    staff.access = office.staffAccessOf("respStaff");
    // Score calculé entre 0 et 1000, puis corrigé avec un motif
    const s = pilot.scoreOf("C2");
    assert.ok(s.value >= 0 && s.value <= 1000);
    assert.throws(() => pilot.setScoreOverride("C2", { value: 900, note: "" }), /pourquoi/);
    assert.equal(pilot.setScoreOverride("C2", { value: 900, note: "Client fidèle", byName: "Resp" }).value, 900);
    assert.equal(pilot.setScoreOverride("C2", { value: null }).value, s.value);
    assert.ok(pilot.capacityOf("C2").capacity >= 0);
    // Diagnostic et taux conseillé
    const d = pilot.diagnostic();
    assert.ok(d.checks.length >= 4);
    assert.ok(pilot.suggestRate("C2", "express", "buckme").rate > 0);
    // Mode crise : un senior ne verse plus de crédit, un Directeur oui
    pilot.setCrisis(true, { note: "Trop de retards", byName: "Resp" });
    const senior = { id: "BK", name: "Ben", access: { role: "senior", staff: false, can: { view: true, operate: true, plans: false } } };
    assert.throws(() => officeLoans.create(senior, { clientId: "C2", accountKey: "player", product: "express", principal: 5000, rate: 5, fee: 2, weeks: 1, count: 1, every: 7, signed: true }), /crise/);
    pilot.setCrisis(false, { note: "Retour au calme", byName: "Resp" });
    // Alerte : gros mouvement, puis classée
    office.moveMoney(staff, { discordId: "C2", credit: true, amountCents: 300_000_00, note: "Héritage" });
    const a = pilot.alerts().list.find((x) => x.rule === "big" && x.ownerId === "C2");
    assert.ok(a);
    pilot.dismissAlert(a.key, { note: "Héritage vérifié", byName: "Resp" });
    assert.ok(!pilot.alerts().list.some((x) => x.key === a.key));
    const r = await get(login("RESP"), "/api/panel/staff/bank/pilot");
    assert.equal(r.status, 200);
    assert.ok(Array.isArray(r.body.scores));
});

test("routes précises de la fiche client : relevé et score ne tombent pas dans « action inconnue »", async () => {
    const resp = login("RESP");
    const post = async (url, body) => {
        const res = await fetch(base + url, { method: "POST", headers: { cookie: resp, "content-type": "application/json" }, body: JSON.stringify(body) });
        return { status: res.status, body: await res.json() };
    };
    const st = await post("/api/panel/staff/bank/clients/C2/statement", {});
    assert.equal(st.status, 200);
    const sc = await post("/api/panel/staff/bank/clients/C2/score", { value: 700, note: "Test de route" });
    assert.equal(sc.status, 200);
    assert.equal(sc.body.score.value, 700);
});

test("téléphone : Buckme montre comptes, cartes, crédits, factures ; paiement d'une facture et d'une échéance", async () => {
    const loans = require("../src/economy/bankLoans");
    const biz = require("../src/economy/bankBusiness");
    staff.access = office.staffAccessOf("respStaff");
    bank.createPlayer({ discordId: "C9", firstName: "Zoe", lastName: "Test" });
    office.openAccount(staff, { discordId: "C9", plan: "buckme" });
    office.moveMoney(staff, { discordId: "C9", credit: true, amountCents: 50_000_00, note: "Paie" });
    const loan = loans.create({ clientId: "C9", accountKey: "player", product: "express", principal: 10000, rate: 5, fee: 2, weeks: 1, count: 1, every: 7, signed: true, byName: "Resp" });
    const key = biz.businessesOf("C1")[0].key;
    const inv = biz.createInvoice(key, { payer: "C9", amountCents: 1_000_00, dueDays: 3, motif: "Vidange", byName: "Resp" });
    const zoe = login("C9");
    const me = await get(zoe, "/api/bank/me");
    assert.equal(me.status, 200);
    assert.equal(me.body.loans.length, 1);
    assert.ok(me.body.invoices.some((i) => i.id === inv.id));
    assert.ok(me.body.score.value >= 0);
    // Facture : quelqu'un d'autre ne peut pas la payer
    assert.equal((await post(login("C2"), `/api/bank/invoices/${inv.id}/pay`)).status, 400);
    const paid = await post(zoe, `/api/bank/invoices/${inv.id}/pay`);
    assert.equal(paid.status, 200);
    assert.ok(!paid.body.invoices.some((i) => i.id === inv.id));
    // Échéance payée en avance : crédit soldé
    const rep = await post(zoe, `/api/bank/loans/${loan.id}/repay`);
    assert.equal(rep.status, 200);
    assert.equal(rep.body.loans[0].status, "paid");
    assert.equal(bank.getPlayer("C9").current_balance, 50_000_00 + 10_000_00 - 1_000_00 - 10_700_00);
    assert.equal((await post(login("C2"), `/api/bank/loans/${loan.id}/repay`)).status, 400);
});
