// Tests de la silhouette de l'inventaire (objets portés) : node --test tests/
process.env.DATABASE_PATH = ":memory:";
const test = require("node:test");
const assert = require("node:assert");
const inv = require("../src/inventory/inventory");
const equipment = require("../src/inventory/equipment");

const A = "701", B = "702";
inv.createCharacter({ discordId: A, firstName: "Lena", lastName: "Diaz", nationality: "Américaine", sex: "Femme", birthplace: "Vice City", age: 25, photo: null });
inv.createCharacter({ discordId: B, firstName: "Marc", lastName: "Roy", nationality: "Américaine", sex: "Homme", birthplace: "Vice City", age: 30, photo: null });
const slotOf = (id, itemId) => inv.getSlots(id).find((s) => s.item_id === itemId);
const wornAt = (id, slot) => equipment.bodyOf(id).slots.find((s) => s.id === slot).item?.id || null;

test("silhouette : femme ou homme selon la carte d'identité, 4 emplacements vides", () => {
    assert.equal(equipment.bodyOf(A).sex, "Femme");
    assert.equal(equipment.bodyOf(B).sex, "Homme");
    assert.deepEqual(equipment.bodyOf(A).slots.map((s) => [s.id, s.item]), [["tete", null], ["visage", null], ["torse", null], ["dos", null]]);
});

test("gilet : porté, il quitte les cases et ne pèse plus", () => {
    inv.staffAdd({ discordId: A, itemId: "gilet_pare_balles", quantity: 1 });
    const before = inv.summary(A);
    equipment.equip({ discordId: A, slotId: slotOf(A, "gilet_pare_balles").id });
    const after = inv.summary(A);
    assert.equal(wornAt(A, "torse"), "gilet_pare_balles");
    assert.equal(after.slots.length, before.slots.length - 1);
    assert.equal(after.weight, before.weight - 3500);
    equipment.unequip({ discordId: A, slot: "torse" });
    assert.equal(wornAt(A, "torse"), null);
    assert.ok(slotOf(A, "gilet_pare_balles"));
});

test("un objet qui ne se porte pas est refusé", () => {
    inv.staffAdd({ discordId: A, itemId: "pain", quantity: 1 });
    assert.throws(() => equipment.equip({ discordId: A, slotId: slotOf(A, "pain").id }), /ne se porte pas/);
    assert.throws(() => equipment.unequip({ discordId: A, slot: "tete" }), /rien/);
});

test("sac de sport : +6 kg et +5 cases ; parachute à la place => le sac revient", () => {
    inv.staffAdd({ discordId: B, itemId: "sac_sport", quantity: 1 });
    equipment.equip({ discordId: B, slotId: slotOf(B, "sac_sport").id });
    assert.equal(inv.summary(B).maxWeight, inv.MAX_WEIGHT + 6000);
    assert.equal(inv.summary(B).maxSlots, inv.MAX_SLOTS + 5);

    inv.staffAdd({ discordId: B, itemId: "parachute", quantity: 1 });
    const r = equipment.equip({ discordId: B, slotId: slotOf(B, "parachute").id });
    assert.equal(r.replaced.id, "sac_sport");
    assert.equal(wornAt(B, "dos"), "parachute");
    assert.ok(slotOf(B, "sac_sport"));
    assert.equal(inv.summary(B).maxWeight, inv.MAX_WEIGHT);
});

test("sac de sport : impossible de l'enlever si l'inventaire déborderait", () => {
    const C = "703";
    inv.createCharacter({ discordId: C, firstName: "Tom", lastName: "Lee", nationality: "Américaine", sex: "Homme", birthplace: "Vice City", age: 40, photo: null });
    inv.staffAdd({ discordId: C, itemId: "sac_sport", quantity: 1 });
    equipment.equip({ discordId: C, slotId: slotOf(C, "sac_sport").id });
    inv.staffAdd({ discordId: C, itemId: "kit_reparation", quantity: 7 }); // 10,5 kg : rentre grâce au sac
    assert.throws(() => equipment.unequip({ discordId: C, slot: "dos" }), /déborderait/);
    assert.equal(wornAt(C, "dos"), "sac_sport", "rien n'a bougé");
    inv.staffRemove({ discordId: C, itemId: "kit_reparation", quantity: 4 });
    equipment.unequip({ discordId: C, slot: "dos" });
    assert.equal(wornAt(C, "dos"), null);
});

test("staff : vider l'inventaire retire aussi ce qui est porté", () => {
    inv.staffAdd({ discordId: A, itemId: "casquette", quantity: 1 });
    equipment.equip({ discordId: A, slotId: slotOf(A, "casquette").id });
    const { removed } = inv.staffClear({ discordId: A });
    assert.ok(removed.some((r) => r.item_id === "casquette"));
    assert.equal(wornAt(A, "tete"), null);
});
