// Tests des cases de l'inventaire et du sac (place choisie par le joueur) : node --test tests/
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");
const test = require("node:test");
const assert = require("node:assert");

// Base d'avant la mise à jour : des objets sans numéro de case
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "afterbot-cells-"));
process.env.DATABASE_PATH = path.join(dir, "test.db");
const old = new DatabaseSync(process.env.DATABASE_PATH);
old.exec(`
    CREATE TABLE inventory_items (id INTEGER PRIMARY KEY AUTOINCREMENT, discord_id TEXT NOT NULL, item_id TEXT NOT NULL, quantity INTEGER NOT NULL, added_at INTEGER NOT NULL);
    INSERT INTO inventory_items (discord_id, item_id, quantity, added_at) VALUES ('800', 'pain', 2, 1), ('801', 'eau', 1, 1), ('800', 'eau', 1, 1);
`);
old.close();

const inv = require("../src/inventory/inventory");
const equipment = require("../src/inventory/equipment");
const { db } = require("../src/database/db");
test.after(() => {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
});

const A = "810";
inv.createCharacter({ discordId: A, firstName: "Lena", lastName: "Test", nationality: "Américaine", sex: "Femme", birthplace: "Vice City", age: 25, photo: null });
const add = (itemId, quantity = 1) => inv.staffAdd({ discordId: A, itemId, quantity });
const slotOf = (itemId) => inv.getSlots(A).find((s) => s.item_id === itemId);
const layout = (rows) => Object.fromEntries(rows.map((s) => [s.item_id, s.cell]));

test("mise à jour : les objets déjà là gardent leur ordre", () => {
    assert.deepEqual(layout(inv.getSlots("800")), { pain: 0, eau: 1 });
    assert.deepEqual(layout(inv.getSlots("801")), { eau: 0 });
});

test("déplacer vers une case vide, puis échanger avec une case occupée", () => {
    add("pain", 3);
    assert.deepEqual(layout(inv.getSlots(A)), { carte_identite: 0, permis: 1, pain: 2 });
    inv.move({ discordId: A, slotId: slotOf("pain").id, to: 9 });
    assert.equal(slotOf("pain").cell, 9);
    inv.move({ discordId: A, slotId: slotOf("pain").id, to: 0 });
    assert.deepEqual(layout(inv.getSlots(A)), { carte_identite: 9, permis: 1, pain: 0 });
    // Un nouvel objet prend la première case libre
    add("eau");
    assert.equal(slotOf("eau").cell, 2);
});

test("déplacer : case ou objet impossible", () => {
    for (const to of [-1, 15, 1.5, null]) assert.throws(() => inv.move({ discordId: A, slotId: slotOf("pain").id, to }), /n'existe pas/);
    assert.throws(() => inv.move({ discordId: "801", slotId: slotOf("pain").id, to: 3 }), /plus dans ton inventaire/);
});

test("porter et retirer : l'ancien accessoire prend la place du nouveau, la case choisie est respectée", () => {
    add("casquette");
    equipment.equip({ discordId: A, slotId: slotOf("casquette").id });
    add("lunettes_soleil");
    inv.move({ discordId: A, slotId: slotOf("lunettes_soleil").id, to: 12 });
    equipment.equip({ discordId: A, slotId: slotOf("lunettes_soleil").id });
    assert.equal(slotOf("casquette").cell, 12);
    equipment.unequip({ discordId: A, slot: "accessoire", to: 7 });
    assert.equal(slotOf("lunettes_soleil").cell, 7);
});

test("sac : case choisie en rangeant et en sortant, échange dans le sac", () => {
    add("sac_sport");
    equipment.equip({ discordId: A, slotId: slotOf("sac_sport").id });
    equipment.putInBag({ discordId: A, slotId: slotOf("pain").id, quantity: 3, to: 4 });
    equipment.putInBag({ discordId: A, slotId: slotOf("eau").id, quantity: 1, to: 4 }); // occupée : première libre
    const bag = () => equipment.bagOf(A).slots;
    assert.deepEqual(layout(bag()), { pain: 4, eau: 0 });
    const water = bag().find((s) => s.item_id === "eau").id;
    equipment.moveInBag({ discordId: A, bagSlotId: water, to: 4 });
    assert.deepEqual(layout(bag()), { pain: 0, eau: 4 });
    assert.throws(() => equipment.moveInBag({ discordId: A, bagSlotId: water, to: 6 }), /n'existe pas/);
    equipment.takeFromBag({ discordId: A, bagSlotId: water, quantity: 1, to: 14 });
    assert.equal(slotOf("eau").cell, 14);
});
