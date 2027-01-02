// Tests des noms donnés aux objets par les joueurs : node --test tests/
process.env.DATABASE_PATH = ":memory:";
const test = require("node:test");
const assert = require("node:assert");
const { db } = require("../src/database/db");
const inv = require("../src/inventory/inventory");
const equipment = require("../src/inventory/equipment");
const company = require("../src/company/company");
const vehicles = require("../src/dealership/vehicles");

const A = "801", B = "802";
for (const [id, first] of [[A, "Tony"], [B, "Ana"]]) {
    inv.createCharacter({ discordId: id, firstName: first, lastName: "Test", nationality: "Américaine", sex: "Homme", birthplace: "Vice City", age: 30, photo: null });
}
const add = (id, itemId, quantity = 1) => inv.staffAdd({ discordId: id, itemId, quantity });
const all = (id, itemId) => inv.getSlots(id).filter((s) => s.item_id === itemId);
const named = (id, label) => inv.getSlots(id).find((s) => s.label === label);
const rename = (slot, name, id = A) => inv.rename({ discordId: id, id: slot.id, name });

test("renommer : le vrai nom reste à côté, un nom vide le remet", () => {
    add(A, "batte");
    const real = all(A, "batte")[0].item.name;
    assert.equal(rename(all(A, "batte")[0], "  Batte   de Tony ").item.name, `Batte de Tony (${real})`);
    assert.equal(all(A, "batte")[0].item.id, "batte", "l'objet reste le même");
    assert.equal(rename(all(A, "batte")[0], " ").item.name, real);
    assert.equal(rename(all(A, "carte_identite")[0], "Mes papiers").item.label, "Mes papiers");
});

test("noms refusés, et objet d'un autre joueur", () => {
    const slot = all(A, "batte")[0];
    for (const bad of ["a", "x".repeat(25), "**gras**", "<@123>", "Pain (Arme)", "...", "a\u202eb"]) assert.throws(() => rename(slot, bad), /nom/, bad);
    assert.throws(() => rename(slot, "Volée", B), /plus sur toi/);
});

test("le nom suit l'objet : donné, jeté, récupéré", () => {
    rename(all(A, "batte")[0], "Lucille");
    inv.give({ fromId: A, toId: B, slotId: named(A, "Lucille").id, quantity: 1 });
    inv.drop({ discordId: B, slotId: named(B, "Lucille").id, quantity: 1 });
    assert.equal(inv.getDrops(B)[0].item.label, "Lucille");
    inv.recover({ discordId: B, dropId: inv.getDrops(B)[0].id });
    inv.takeFrom({ fromId: B, toId: A, slotId: named(B, "Lucille").id, quantity: 1 });
    assert.ok(named(A, "Lucille"));
});

test("piles : deux noms ne se mélangent pas, le même nom les réunit", () => {
    add(A, "pain", 5);
    rename(all(A, "pain")[0], "Pain maison");
    add(A, "pain", 2);
    assert.deepEqual(all(A, "pain").map((s) => [s.label, s.quantity]), [["Pain maison", 5], ["", 2]]);
    inv.removeByItem(A, "pain", 1);
    assert.equal(named(A, "Pain maison").quantity, 5, "les objets sans nom partent d'abord");
    inv.give({ fromId: A, toId: B, slotId: named(A, "Pain maison").id, quantity: 3 });
    assert.equal(named(B, "Pain maison").quantity, 3);
    rename(all(A, "pain").find((s) => !s.label), "Pain maison");
    assert.deepEqual(all(A, "pain").map((s) => [s.label, s.quantity]), [["Pain maison", 3]]);
});

test("argent : renommé, il reste en une seule pile (sinon il ne pèserait rien)", () => {
    add(A, "argent", 2000);
    rename(all(A, "argent")[0], "Loyer");
    add(A, "argent", 2000);
    assert.deepEqual(all(A, "argent").map((s) => [s.label, s.quantity]), [["Loyer", 4000]]);
    inv.give({ fromId: A, toId: B, slotId: named(A, "Loyer").id, quantity: 4000 });
    assert.equal(inv.countOf(B, "argent"), 4000);
});

test("porté et dans le sac : renommer sur place, le nom revient avec l'objet", () => {
    add(A, "sac_sport");
    equipment.equip({ discordId: A, slotId: all(A, "sac_sport")[0].id });
    inv.rename({ discordId: A, from: "worn", id: "sac", name: "Sac noir" });
    assert.equal(equipment.bagOf(A).item.label, "Sac noir");
    equipment.putInBag({ discordId: A, slotId: named(A, "Lucille").id });
    inv.rename({ discordId: A, from: "bag", id: equipment.bagOf(A).slots[0].id, name: "Lucille 2" });
    equipment.takeFromBag({ discordId: A, bagSlotId: equipment.bagOf(A).slots[0].id });
    equipment.unequip({ discordId: A, slot: "sac" });
    assert.ok(named(A, "Lucille 2") && named(A, "Sac noir"));
});

test("coffre : le nom est gardé ; stockage d'entreprise : il s'y perd", () => {
    const id = Number(db.prepare("INSERT INTO rp_vehicles (plate, plate_key, model_id, model_name, owner_id, sold_at, trunk_open) VALUES ('T 1', 'T1', ?, 'Test', ?, 1, 1)")
        .run(require("../src/dealership/models").listModels?.()[0]?.id || db.prepare("SELECT model_id FROM rp_vehicles LIMIT 1").get()?.model_id || "x", A).lastInsertRowid);
    vehicles.move({ discordId: A, vehicleId: id, from: "me", to: "trunk", slotId: named(A, "Lucille 2").id, quantity: 1 });
    const row = vehicles.view({ discordId: A, vehicleId: id }).trunk.rows[0];
    assert.equal(row.label, "Lucille 2");
    vehicles.move({ discordId: A, vehicleId: id, from: "trunk", to: "me", slotId: row.id, quantity: 1 });
    company.createCompany({ name: "Test SARL", bossId: A, staffId: "1" });
    company.deposit({ discordId: A, slotId: named(A, "Lucille 2").id, quantity: 1 });
    company.withdraw({ discordId: A, stockId: company.getStock(company.membershipOf(A).company.id)[0].id, quantity: 1 });
    assert.equal(all(A, "batte")[0].label, "");
});
