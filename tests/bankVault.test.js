// Le coffre de la banque : 50 millions au départ, l'argent tourne. node --test tests/
process.env.DATABASE_PATH = ":memory:";
const test = require("node:test");
const assert = require("node:assert");
const { db } = require("../src/database/db");
const bank = require("../src/economy/bank");
const vault = require("../src/economy/bankVault");
const office = require("../src/economy/bankOffice");
const loans = require("../src/economy/bankLoans");
const ritual = require("../src/economy/bankRitual");
const business = require("../src/economy/bankBusiness");
const contracts = require("../src/economy/imperialContracts");
const imperial = require("../src/economy/imperial");
const inv = require("../src/inventory/inventory");

const banker = { id: "BK", name: "Ben", access: { role: "directeur", staff: false } };
const staff = { id: "RESP", name: "Rex", access: office.staffAccessOf("respStaff") };
const clients = () => loans.riskOf("X", 0).deposits
    + db.prepare("SELECT COALESCE(SUM(balance), 0) AS n FROM imperial_contracts WHERE kind != 'loan' AND status = 'active'").get().n
    + db.prepare("SELECT COALESCE(SUM(amount), 0) AS n FROM bank_escrows WHERE status = 'held'").get().n
    + inv.countOf("BK", "argent") * 100;
const total = () => vault.balance() + clients();
// L'argent a tourné : rien de créé, rien de perdu ; le coffre a bougé de « delta »
function circular(delta, fn) {
    const [t, v] = [total(), vault.balance()];
    const out = fn();
    assert.equal(total(), t, "argent créé ou perdu");
    assert.equal(vault.balance() - v, delta);
    return out;
}

test.before(() => {
    for (const id of ["BK", "A", "B"]) {
        bank.createPlayer({ discordId: id, firstName: id, lastName: "Test" });
        inv.createCharacter({ discordId: id, firstName: "Jo", lastName: "Test", nationality: "Américaine", sex: "Homme", birthplace: "Vice City", age: 30, photo: null });
    }
    db.prepare("UPDATE players SET buckme_unlocked = 1, savings_unlocked = 1, bank_plan = 'premium', current_balance = 10000000, savings_balance = 1000000").run();
});

test("départ : 50 millions, versés une seule fois", () => {
    assert.equal(vault.balance(), 50_000_000_00);
    assert.equal(vault.view().moves.length, 1);
});

test("crédit, remboursement, abonnement et intérêts tournent", () => {
    const loan = circular(-10_000_00, () => loans.create({ clientId: "A", accountKey: "player", product: "express", principal: 10000, rate: 5, fee: 2, weeks: 1, count: 1, every: 7, signed: true, byName: "Ben" }));
    circular(10_700_00, () => loans.repay(loan.id, { amountCents: 99_999_00, byName: "Ben" }));
    const line = (key) => ritual.preview().lines.find((l) => l.key === key);
    const fee = line("fee:player:A").amount;
    const interest = line("interest:savings:A").amount;
    circular(fee - interest, () => {
        const out = ritual.execute(banker, [{ key: "fee:player:A", amount: fee, include: true }, { key: "interest:savings:A", amount: interest, include: true }]);
        assert.equal(out.totals.failed, 0);
    });
});

test("contrats Impérial et services aux entreprises", () => {
    imperial.activate({ discordId: "A", staff: banker });
    {
        db.prepare("UPDATE imperial_clients SET balance = 5000000 WHERE discord_id = 'A'").run();
        const by = { ...banker, banker: true };
        const c = circular(0, () => contracts.open({ clientId: "A", kind: "investment", title: "Villa", conditions: "Six mois", amountCents: 1_000_00, staff: banker }));
        circular(-200_00, () => contracts.operate({ contractId: c.id, type: "value_up", amountCents: 200_00, by, note: "Hausse" }));
        circular(50_00, () => contracts.operate({ contractId: c.id, type: "value_down", amountCents: 50_00, by, note: "Baisse" }));
        circular(0, () => contracts.closeContract({ contractId: c.id, staff: banker, note: "Fin" }));
        const l = circular(-5_000_00, () => contracts.open({ clientId: "A", kind: "loan", title: "Yacht", conditions: "Un mois", amountCents: 5_000_00, totalDueCents: 5_500_00, staff: banker }));
        circular(5_500_00, () => contracts.operate({ contractId: l.id, type: "repay", amountCents: 5_500_00, by, note: "Solde" }));
    }
    bank.createCompany({ name: "Diaz", ownerId: "A" });
    db.prepare("UPDATE companies SET balance = 1000000").run();
    const key = business.businessesOf("A")[0].key;
    business.setCreditLine(key, { limitCents: 5_000_00, rate: 5, byName: "Ben" });
    circular(-2_000_00, () => business.moveCreditLine(key, { draw: true, amountCents: 2_000_00, byName: "Ben" }));
    circular(2_000_00, () => business.moveCreditLine(key, { draw: false, amountCents: 2_000_00, byName: "Ben" }));
    // Factures : 1 % de commission ; affacturée, la banque avance puis encaisse tout
    const open = business.createInvoice(key, { payer: "B", amountCents: 1_000_00, motif: "Vente", byName: "Ben" });
    circular(10_00, () => business.payInvoice(open.id, { byName: "B" }));
    const factored = business.createInvoice(key, { payer: "B", amountCents: 1_000_00, motif: "Vente", byName: "Ben" });
    const { paid } = circular(-(1_000_00 - Math.round(1_000_00 * business.DEFAULTS.factoringPct / 100)), () => business.factorInvoice(factored.id, { byName: "Ben" }));
    assert.ok(paid > 0);
    circular(1_000_00, () => business.payInvoice(factored.id, { byName: "B" }));
    // Séquestre : l'argent attend, la commission va au coffre
    const sale = () => circular(0, () => business.createEscrow({ buyerId: "B", seller: "A", object: "Voiture", amountCents: 1_000_00, feePct: 2, byName: "Ben" }));
    const [s1, s2, s3] = [sale(), sale(), sale()];
    circular(20_00, () => business.closeEscrow(s1.id, { release: true, byName: "Ben" }));
    circular(0, () => business.closeEscrow(s2.id, { release: false, byName: "Ben" }));
    circular(20_00, () => business.closeEscrow(s3.id, { release: false, keepFee: true, byName: "Ben" }));
});

test("dépôt fait par un banquier : du coffre ; correction du staff : hors du coffre", () => {
    circular(-500_00, () => office.moveMoney(banker, { discordId: "B", credit: true, amountCents: 500_00, note: "Dépôt au guichet" }));
    circular(300_00, () => office.moveMoney(banker, { discordId: "B", credit: false, amountCents: 300_00, note: "Retrait au guichet" }));
    const before = vault.balance();
    office.moveMoney(staff, { discordId: "B", credit: true, amountCents: 100_00, note: "Remboursement bug" });
    assert.equal(vault.balance(), before);
});

test("liquide : du coffre à l'inventaire et retour ; coffre vide = refus, rien ne bouge", () => {
    circular(-1_000_00, () => vault.cash({ discordId: "BK", dollars: 1000, deposit: false, note: "Guichet", byName: "Ben" }));
    circular(400_00, () => vault.cash({ discordId: "BK", dollars: 400, deposit: true, byName: "Ben" }));
    assert.throws(() => vault.cash({ discordId: "BK", dollars: 5000, deposit: true, byName: "Ben" }), /liquide/);
    db.prepare("UPDATE bank_vault SET balance = 100").run();
    const t = total();
    assert.throws(() => office.moveMoney(banker, { discordId: "B", credit: true, amountCents: 500_00, note: "Dépôt" }), /coffre de la banque/);
    assert.throws(() => loans.create({ clientId: "B", accountKey: "player", product: "express", principal: 10000, rate: 5, fee: 2, weeks: 1, count: 1, every: 7, signed: true, byName: "Ben" }), /coffre de la banque/);
    assert.equal(total(), t);
});
