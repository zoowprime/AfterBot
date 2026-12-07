// Tests de la banque : node --test tests/
process.env.DATABASE_PATH = ":memory:";
const test = require("node:test");
const assert = require("node:assert");
const bank = require("../src/economy/bank");

const A = "111", B = "222", C = "333";

test("création joueurs : numéros uniques et définitifs", () => {
    const a = bank.createPlayer({ discordId: A, firstName: "Ana", lastName: "Diaz" });
    assert.ok(a.created);
    assert.match(a.player.phone_number, /^555-\d{4}$/);
    assert.match(a.player.account_number, /^\d{10}$/);
    const again = bank.createPlayer({ discordId: A, firstName: "X", lastName: "Y" });
    assert.equal(again.created, false);
    assert.equal(again.player.account_number, a.player.account_number);
    bank.createPlayer({ discordId: B, firstName: "Bob", lastName: "Lee" });
    bank.createPlayer({ discordId: C, firstName: "Cid", lastName: "Roy" });
});

test("Buckme verrouillé tant que le banquier n'ouvre pas", () => {
    const b = bank.getPlayer(B);
    assert.throws(() => bank.transfer({ discordId: A, toAccount: b.account_number, amountCents: 100 }), /verrouillé/);
    bank.setBuckmeUnlocked(A, true);
});

test("dépôt staff + plafond 500 000 $", () => {
    const a = bank.getPlayer(A);
    bank.staffMove({ accountNumber: a.account_number, amountCents: 400_000_00, credit: true, staffId: "s", staffName: "Staff" });
    assert.throws(() => bank.staffMove({ accountNumber: a.account_number, amountCents: 200_000_00, credit: true }), /plafond/i);
    assert.equal(bank.getPlayer(A).current_balance, 400_000_00);
});

test("virement : destinataire inactif refusé, puis OK atomique", () => {
    const b = bank.getPlayer(B);
    assert.throws(() => bank.transfer({ discordId: A, toAccount: b.account_number, amountCents: 100 }), /pas encore actif/);
    bank.setBuckmeUnlocked(B, true);
    bank.transfer({ discordId: A, toAccount: b.account_number, amountCents: 1000_00, note: "loyer" });
    assert.equal(bank.getPlayer(A).current_balance, 399_000_00);
    assert.equal(bank.getPlayer(B).current_balance, 1000_00);
    assert.equal(bank.getTransactions(b.account_number, "current")[0].note, "loyer");
    assert.throws(() => bank.transfer({ discordId: A, toAccount: bank.getPlayer(A).account_number, amountCents: 1 }), /vous-même/);
    assert.throws(() => bank.transfer({ discordId: A, toAccount: "0000000000", amountCents: 1 }), /n'existe pas/);
    assert.throws(() => bank.transfer({ discordId: A, toAccount: b.account_number, amountCents: -5 }), /invalide/);
    assert.throws(() => bank.transfer({ discordId: A, toAccount: b.account_number, amountCents: 1.5 }), /invalide/);
});

test("plafond du destinataire : rien ne bouge si refusé", () => {
    const b = bank.getPlayer(B);
    bank.staffMove({ accountNumber: b.account_number, amountCents: 498_000_00, credit: true });
    assert.throws(() => bank.transfer({ discordId: A, toAccount: b.account_number, amountCents: 5000_00 }), /plafond/i);
    assert.equal(bank.getPlayer(A).current_balance, 399_000_00);
    assert.equal(bank.getPlayer(B).current_balance, 499_000_00);
});

test("épargne : verrouillée, puis dépôt seulement", () => {
    assert.throws(() => bank.depositToSavings({ discordId: A, amountCents: 100 }), /épargne est verrouillé/);
    bank.setSavingsUnlocked(A, true);
    bank.depositToSavings({ discordId: A, amountCents: 50_000_00 });
    const a = bank.getPlayer(A);
    assert.equal(a.savings_balance, 50_000_00);
    assert.equal(a.current_balance, 349_000_00);
});

test("Buckme Pro : code, membres, virements", () => {
    const { company, code } = bank.createCompany({ name: "Garage Ana", ownerId: A });
    assert.match(code, /^\d{6}$/);
    assert.match(company.account_number, /^\d{10}$/);
    assert.ok(bank.verifyAccessCode(company.id, code));
    assert.ok(!bank.verifyAccessCode(company.id, code === "000000" ? "111111" : "000000"));
    assert.throws(() => bank.createCompany({ name: "X", ownerId: A }), /déjà accès/);

    // B (pas patron) ne peut pas ajouter
    assert.throws(() => bank.addMember({ bossId: B, phone: "555-0000" }), /Seul le patron/);
    bank.addMember({ bossId: A, phone: bank.getPlayer(C).phone_number });
    assert.equal(bank.getMembers(company.id).length, 1);
    assert.equal(bank.getCompanyFor(C).role, "member");

    // Virement perso -> entreprise, puis membre -> joueur
    bank.transfer({ discordId: A, toAccount: company.account_number, amountCents: 10_000_00 });
    bank.setBuckmeUnlocked(C, true);
    bank.transfer({ discordId: C, fromCompany: true, toAccount: bank.getPlayer(C).account_number, amountCents: 2_000_00 });
    assert.equal(bank.getCompanyByAccount(company.account_number).balance, 8_000_00);
    assert.equal(bank.getPlayer(C).current_balance, 2_000_00);
    const tx = bank.getTransactions(company.account_number, "company")[0];
    assert.equal(tx.by_role, "member");

    bank.removeMember({ bossId: A, memberId: C });
    assert.throws(() => bank.transfer({ discordId: C, fromCompany: true, toAccount: bank.getPlayer(A).account_number, amountCents: 1 }), /aucun compte entreprise/);

    const regen = bank.regenerateCode(company.account_number);
    assert.ok(bank.verifyAccessCode(company.id, regen.code));
});

test("reset du téléphone : tout est effacé, comme un nouveau joueur", () => {
    const { db } = require("../src/database/db");
    // Le patron ne peut pas être réinitialisé
    assert.throws(() => bank.resetPlayer(A), /patron/);
    assert.throws(() => bank.resetPlayer("inconnu"), /rien à réinitialiser/);

    // C : membre d'une entreprise, avec de l'argent, une session et un historique
    const company = bank.getCompanyFor(A).company;
    bank.addMember({ bossId: A, phone: bank.getPlayer(C).phone_number });
    db.prepare("INSERT INTO sessions (token_hash, discord_id, expires_at, pro_unlocked, imperial_unlocked) VALUES ('h', ?, ?, 1, 1)").run(C, Date.now() + 60000);
    const old = bank.getPlayer(C);
    assert.ok(old.current_balance > 0);

    const { player, company: left } = bank.resetPlayer(C);
    assert.equal(player.account_number, old.account_number);
    assert.equal(left.id, company.id);
    assert.equal(bank.getPlayer(C), null);
    assert.equal(bank.getCompanyFor(C), null);
    assert.equal(bank.getTransactions(old.account_number, "current").length, 0);
    // La connexion Discord (panel) reste ; les espaces déverrouillés par code se referment
    const kept = db.prepare("SELECT * FROM sessions WHERE discord_id = ?").get(C);
    assert.ok(kept);
    assert.equal(kept.pro_unlocked, 0);
    assert.equal(kept.imperial_unlocked, 0);
    assert.equal(bank.findAccount(old.account_number), null);

    // Nouveau /telephone : nouveau compte, 0 $, Buckme verrouillé
    const again = bank.createPlayer({ discordId: C, firstName: "Neo", lastName: "Roy" });
    assert.ok(again.created);
    assert.notEqual(again.player.account_number, old.account_number);
    assert.equal(again.player.current_balance, 0);
    assert.equal(again.player.savings_balance, 0);
    assert.equal(again.player.buckme_unlocked, 0);
});
