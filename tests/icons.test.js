const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { ITEMS, CATEGORIES, GROUPS } = require("../src/inventory/catalogue");
const { officialIds } = require("../scripts/icones/officielles");

const ICONS = path.join(__dirname, "..", "assets", "inventory", "icons");

test("chaque objet du catalogue a son icône et une vraie catégorie", () => {
    const categories = new Set(CATEGORIES.map((c) => c.id));
    const groups = new Set(GROUPS.map((g) => g.id));
    for (const item of ITEMS) {
        assert.ok(fs.existsSync(path.join(ICONS, `${item.id}.png`)), `icône de ${item.id}`);
        assert.ok(categories.has(item.category), `catégorie de ${item.id}`);
    }
    for (const c of CATEGORIES) assert.ok(groups.has(c.group), c.id);
    assert.equal(new Set(ITEMS.map((i) => i.id)).size, ITEMS.length);
});

test("chaque icône officielle correspond à un objet du catalogue", () => {
    const ids = new Set(ITEMS.map((i) => i.id));
    for (const id of officialIds()) assert.ok(ids.has(id), id);
});
