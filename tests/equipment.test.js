// Tests du personnage de l'inventaire (objets portés, sac de sport) : node --test tests/
process.env.DATABASE_PATH = ":memory:";
const test = require("node:test");
const assert = require("node:assert");
const inv = require("../src/inventory/inventory");
const equipment = require("../src/inventory/equipment");
const presence = require("../src/session/presence");
const company = require("../src/company/company");

const A = "701", B = "702", C = "703";
const make = (id, first, sex) => inv.createCharacter({ discordId: id, firstName: first, lastName: "Test", nationality: "Américaine", sex, birthplace: "Vice City", age: 25, photo: null });
make(A, "Lena", "Femme");
make(B, "Marc", "Homme");
make(C, "Tom", "Homme");
const slotOf = (id, itemId) => inv.getSlots(id).find((s) => s.item_id === itemId);
const bagSlotOf = (id, itemId) => equipment.bagOf(id).slots.find((s) => s.item_id === itemId);
const wornAt = (id, slot) => equipment.bodyOf(id).slots.find((s) => s.id === slot).item?.id || null;
const wear = (id, itemId) => {
    inv.staffAdd({ discordId: id, itemId, quantity: 1 });
    return equipment.equip({ discordId: id, slotId: slotOf(id, itemId).id });
};

test("personnage : femme ou homme selon la carte d'identité, 4 emplacements vides", () => {
    assert.equal(equipment.bodyOf(A).sex, "Femme");
    assert.equal(equipment.bodyOf(B).sex, "Homme");
    assert.deepEqual(equipment.bodyOf(A).slots.map((s) => [s.id, s.item]), [["sac", null], ["gilet", null], ["parachute", null], ["accessoire", null]]);
});

test("gilet : porté, il quitte les cases et ne pèse plus ; on le retire", () => {
    inv.staffAdd({ discordId: A, itemId: "gilet_pare_balles", quantity: 1 });
    const before = inv.summary(A);
    equipment.equip({ discordId: A, slotId: slotOf(A, "gilet_pare_balles").id });
    const after = inv.summary(A);
    assert.equal(wornAt(A, "gilet"), "gilet_pare_balles");
    assert.equal(after.slots.length, before.slots.length - 1);
    assert.equal(after.weight, before.weight - 3500);
    equipment.unequip({ discordId: A, slot: "gilet" });
    assert.equal(wornAt(A, "gilet"), null);
    assert.ok(slotOf(A, "gilet_pare_balles"));
});

test("accessoire : un seul à la fois, l'ancien revient dans l'inventaire", () => {
    wear(A, "casquette");
    const r = wear(A, "lunettes_soleil");
    assert.equal(r.replaced.id, "casquette");
    assert.equal(wornAt(A, "accessoire"), "lunettes_soleil");
    assert.ok(slotOf(A, "casquette"));
    inv.staffAdd({ discordId: A, itemId: "pain", quantity: 1 });
    assert.throws(() => equipment.equip({ discordId: A, slotId: slotOf(A, "pain").id }), /ne se porte pas/);
    assert.throws(() => equipment.unequip({ discordId: A, slot: "parachute" }), /rien/);
});

test("sac de sport : 6 cases et 20 kg à part, en plus des 8 kg de l'inventaire", () => {
    assert.equal(equipment.bagOf(B), null);
    assert.throws(() => equipment.putInBag({ discordId: B, slotId: 1 }), /.+/);
    wear(B, "sac_sport");
    const bag = equipment.bagOf(B);
    assert.equal(bag.maxSlots, 6);
    assert.equal(bag.maxWeight, 20000);
    assert.equal(inv.summary(B).maxWeight, inv.MAX_WEIGHT, "l'inventaire garde ses 8 kg");

    // 4 kits (6 kg) dans l'inventaire, puis dans le sac ; encore 4 kits dans l'inventaire
    inv.staffAdd({ discordId: B, itemId: "kit_reparation", quantity: 4 });
    for (let i = 0; i < 4; i++) equipment.putInBag({ discordId: B, slotId: slotOf(B, "kit_reparation").id });
    inv.staffAdd({ discordId: B, itemId: "kit_reparation", quantity: 4 });
    assert.equal(equipment.bagOf(B).weight, 6000);
    assert.equal(inv.summary(B).weight, 6000 + 10); // + papiers

    // Empilable : une case ; 6 cases max dans le sac
    inv.staffAdd({ discordId: B, itemId: "pain", quantity: 4 });
    equipment.putInBag({ discordId: B, slotId: slotOf(B, "pain").id, quantity: 4 });
    inv.staffAdd({ discordId: B, itemId: "lampe_torche", quantity: 2 });
    equipment.putInBag({ discordId: B, slotId: slotOf(B, "lampe_torche").id });
    assert.equal(equipment.bagOf(B).slots.length, 6);
    assert.throws(() => equipment.putInBag({ discordId: B, slotId: slotOf(B, "lampe_torche").id }), /plein/);

    // Pas de papiers ni de sac dans le sac
    assert.throws(() => equipment.putInBag({ discordId: B, slotId: slotOf(B, "carte_identite").id }), /papiers/);

    // Ressortir : limites de l'inventaire (8 kg) — 7,81 kg + 1,5 kg ne rentre pas
    inv.staffAdd({ discordId: B, itemId: "kit_reparation", quantity: 1 });
    assert.throws(() => equipment.takeFromBag({ discordId: B, bagSlotId: bagSlotOf(B, "kit_reparation").id }), /trop lourd/);
    inv.staffRemove({ discordId: B, itemId: "kit_reparation", quantity: 2 });
    equipment.takeFromBag({ discordId: B, bagSlotId: bagSlotOf(B, "pain").id, quantity: 2 });
    assert.equal(bagSlotOf(B, "pain").quantity, 2);
});

test("sac de sport : ne s'enlève que vide", () => {
    assert.throws(() => equipment.unequip({ discordId: B, slot: "sac" }), /Vide d'abord/);
    assert.equal(wornAt(B, "sac"), "sac_sport");
});

test("sac de sport : tout vider dans le stockage de son entreprise", () => {
    assert.throws(() => equipment.emptyBagToCompany({ discordId: B }), /pas d'entreprise/);
    const { company: co } = { company: company.createCompany({ bossId: B, name: "Marc Transport", staffId: "1" }) };
    equipment.emptyBagToCompany({ discordId: B });
    assert.equal(equipment.bagOf(B).slots.length, 0);
    const stock = company.getStock(co.id);
    assert.equal(stock.find((s) => s.item_id === "kit_reparation").quantity, 4);
    inv.staffRemove({ discordId: B, itemId: "kit_reparation", quantity: 3 });
    equipment.unequip({ discordId: B, slot: "sac" });
    assert.equal(wornAt(B, "sac"), null);
});

test("sac de sport : faim et soif baissent plus vite (x1,25 vide, x2 plein)", () => {
    assert.equal(equipment.needsRate(C), 1);
    wear(C, "sac_sport");
    assert.equal(equipment.needsRate(C), 1.25);
    inv.staffAdd({ discordId: C, itemId: "kit_reparation", quantity: 5 });
    for (let i = 0; i < 5; i++) equipment.putInBag({ discordId: C, slotId: slotOf(C, "kit_reparation").id });
    inv.staffAdd({ discordId: C, itemId: "kit_reparation", quantity: 1 });
    equipment.putInBag({ discordId: C, slotId: slotOf(C, "kit_reparation").id }); // 9 kg
    assert.equal(equipment.needsRate(C), 1.25 + 0.75 * 9000 / 20000);

    // 30 min en session : 10 points de faim normalement, 10 × le taux avec le sac
    const { db } = require("../src/database/db");
    const t0 = Date.now() - 30 * 60_000;
    db.prepare("INSERT INTO rp_presence (discord_id, since, confirmed_at) VALUES (?, ?, ?)").run(C, t0, t0);
    db.prepare("INSERT OR REPLACE INTO rp_needs (discord_id, hunger, thirst, updated_at) VALUES (?, 100, 100, ?)").run(C, t0);
    const hunger = presence.stateOf(C).needs.hunger;
    assert.ok(hunger <= 100 - 10 * 1.5 && hunger >= 100 - 10 * 1.6, `faim ${hunger}`);
});

test("staff : vider l'inventaire retire aussi ce qui est porté et le contenu du sac", () => {
    const { removed } = inv.staffClear({ discordId: C });
    assert.ok(removed.some((r) => r.item_id === "sac_sport"));
    assert.ok(removed.some((r) => r.item_id === "kit_reparation"));
    assert.equal(wornAt(C, "sac"), null);
    assert.equal(equipment.bagOf(C), null);
});
