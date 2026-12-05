// Tests de l'inventaire (sans Discord) : node --test tests/
process.env.DATABASE_PATH = ":memory:";
const test = require("node:test");
const assert = require("node:assert");
const bank = require("../src/economy/bank");
const inv = require("../src/inventory/inventory");
const { db } = require("../src/database/db");

const A = "501", B = "502";
const makeCharacter = (id, first, last) => inv.createCharacter({
    discordId: id, firstName: first, lastName: last, nationality: "Américaine",
    sex: "Homme", birthplace: "Vice City", age: 30, photo: null
});
const slotOf = (id, itemId) => inv.getSlots(id).find((s) => s.item_id === itemId);

test("/personnage : une seule fois, avec carte d'identité et permis", () => {
    makeCharacter(A, "Lenzo", "Martinez");
    makeCharacter(B, "Ana", "Diaz");
    assert.throws(() => makeCharacter(A, "X", "Y"), /déjà créé/);
    assert.deepEqual(inv.getSlots(A).map((s) => s.item_id), ["carte_identite", "permis"]);
});

test("empilable : une seule case ; unique : une case par objet", () => {
    inv.staffAdd({ discordId: A, itemId: "pain", quantity: 3 });
    inv.staffAdd({ discordId: A, itemId: "pain", quantity: 2 });
    inv.staffAdd({ discordId: A, itemId: "lampe_torche", quantity: 2 });
    const slots = inv.getSlots(A);
    assert.equal(slots.filter((s) => s.item_id === "pain").length, 1);
    assert.equal(slotOf(A, "pain").quantity, 5);
    assert.equal(slots.filter((s) => s.item_id === "lampe_torche").length, 2);
    assert.throws(() => inv.staffAdd({ discordId: A, itemId: "carte_identite", quantity: 1 }), /personnage/);
});

test("limites : 8 kg et 15 cases", () => {
    // 5 pains (1,25 kg) + 2 lampes (0,6 kg) + papiers = 1,86 kg
    assert.equal(inv.summary(A).weight, 1860);
    assert.throws(() => inv.staffAdd({ discordId: A, itemId: "kit_reparation", quantity: 5 }), /trop lourd/);
    assert.equal(inv.summary(A).weight, 1860, "rien n'a bougé");
    // 2 papiers + pain + 2 lampes = 5 cases : 10 lampes de plus ne rentrent pas (16 cases)
    assert.throws(() => inv.staffAdd({ discordId: A, itemId: "lampe_torche", quantity: 11 }), /plein/);
});

test("argent liquide : ne pèse rien jusqu'à 2 500 $, puis 0,1 kg par 1 000 $", () => {
    assert.equal(inv.rowWeight("argent", 2500), 0);
    assert.equal(inv.rowWeight("argent", 3500), 100);
    assert.equal(inv.rowWeight("argent", 10_000), 750);
});

test("/atm : retirer et déposer passent par Buckme", () => {
    bank.createPlayer({ discordId: A, firstName: "Lenzo", lastName: "Martinez" });
    assert.throws(() => inv.withdrawCash({ discordId: A, dollars: 100 }), /verrouillé/);
    bank.setBuckmeUnlocked(A, true);
    const acc = bank.getPlayer(A).account_number;
    bank.staffMove({ accountNumber: acc, amountCents: 5000_00, credit: true });

    inv.withdrawCash({ discordId: A, dollars: 3000 });
    assert.equal(inv.countOf(A, "argent"), 3000);
    assert.equal(bank.getPlayer(A).current_balance, 2000_00);
    assert.equal(bank.getTransactions(acc, "current")[0].label, "Retrait ATM");
    assert.equal(bank.getTransactions(acc, "current")[0].type, "atm_withdrawal");

    assert.throws(() => inv.withdrawCash({ discordId: A, dollars: 9999 }), /insuffisant/);
    assert.throws(() => inv.depositCash({ discordId: A, dollars: 5000 }), /que 3 000 \$/);
    inv.depositCash({ discordId: A, dollars: 1000 });
    assert.equal(inv.countOf(A, "argent"), 2000);
    assert.equal(bank.getPlayer(A).current_balance, 3000_00);
});

test("donner : quantité choisie, papiers interdits, receveur sans personnage refusé", () => {
    const pain = slotOf(A, "pain");
    inv.give({ fromId: A, toId: B, slotId: pain.id, quantity: 2 });
    assert.equal(slotOf(A, "pain").quantity, 3);
    assert.equal(slotOf(B, "pain").quantity, 2);

    const cash = slotOf(A, "argent");
    inv.give({ fromId: A, toId: B, slotId: cash.id, quantity: 500 });
    assert.equal(inv.countOf(B, "argent"), 500);

    assert.throws(() => inv.give({ fromId: A, toId: B, slotId: slotOf(A, "permis").id, quantity: 1 }), /papiers/);
    assert.throws(() => inv.give({ fromId: A, toId: "999", slotId: pain.id, quantity: 1 }), /personnage/);
    assert.throws(() => inv.give({ fromId: A, toId: A, slotId: pain.id, quantity: 1 }), /toi-même/);
    assert.throws(() => inv.give({ fromId: B, toId: A, slotId: pain.id, quantity: 1 }), /plus dans ton inventaire/);
});

test("jeter : récupérable 10 minutes, puis disparaît", () => {
    const lamp = slotOf(A, "lampe_torche");
    const result = inv.drop({ discordId: A, slotId: lamp.id, quantity: 1 });
    assert.ok(result.expiresAt - Date.now() > 9 * 60_000);
    const drops = inv.getDrops(A);
    assert.equal(drops.length, 1);
    assert.equal(inv.getDrops(B).length, 0, "seul celui qui a jeté le voit");
    assert.throws(() => inv.recover({ discordId: B, dropId: drops[0].id }), /Trop tard/);
    inv.recover({ discordId: A, dropId: drops[0].id });
    assert.equal(inv.getSlots(A).filter((s) => s.item_id === "lampe_torche").length, 2);

    inv.drop({ discordId: A, slotId: slotOf(A, "pain").id, quantity: 1 });
    db.prepare("UPDATE dropped_items SET expires_at = ?").run(Date.now() - 1);
    assert.equal(inv.getDrops(A).length, 0);
    assert.equal(slotOf(A, "pain").quantity, 2);
});

test("utiliser : 1 unité en moins ; la case disparaît à 0", () => {
    inv.staffAdd({ discordId: B, itemId: "eau", quantity: 1 });
    const result = inv.consume({ discordId: B, slotId: slotOf(B, "eau").id });
    assert.equal(result.left, 0);
    assert.equal(slotOf(B, "eau"), undefined);
    assert.throws(() => inv.consume({ discordId: A, slotId: slotOf(A, "lampe_torche").id }), /ne s'utilise pas/);
});

test("staff : vider garde les papiers ; reset personnage les retire", () => {
    inv.staffClear({ discordId: B });
    assert.deepEqual(inv.getSlots(B).map((s) => s.item_id), ["carte_identite", "permis"]);
    inv.resetCharacter({ discordId: B });
    assert.equal(inv.getCharacter(B), null);
    assert.equal(inv.getSlots(B).length, 0);
    makeCharacter(B, "Bob", "Lee");
    assert.equal(inv.getSlots(B).length, 2);
});

test("/personnage après un reset : le téléphone prend le nouveau nom", () => {
    inv.resetCharacter({ discordId: A });
    makeCharacter(A, "Leo", "Santos");
    assert.equal(bank.fullName(bank.getPlayer(A)), "Leo Santos");
});

test("images : inventaire et papiers se dessinent", async () => {
    const { renderInventory, renderDocument } = require("../src/inventory/render");
    const png = await renderInventory(inv.summary(A));
    assert.ok(png.length > 10_000);
    const doc = await renderDocument("carte_identite", inv.getCharacter(A));
    assert.ok(doc.length > 10_000);
});
