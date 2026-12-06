// Tests du menu staff « donner un objet » (sans Discord) : node --test tests/
process.env.DATABASE_PATH = ":memory:";
const test = require("node:test");
const assert = require("node:assert");
const inv = require("../src/inventory/inventory");
const { ITEMS, categoryOf } = require("../src/inventory/catalogue");
const give = require("../src/inventory/staffGive");
const handler = require("../src/events/staffGiveInteractions");

const STAFF = "900", P = "901";
const fakeUser = (id) => ({ id, username: "u" + id, tag: "u" + id, toString: () => `<@${id}>`, displayAvatarURL: () => "https://cdn.discordapp.com/embed/avatars/0.png" });
const logs = [];
const client = {
    config: { channels: { logs: "LOGS" } },
    channels: { fetch: async () => ({ send: async (m) => logs.push(m) }) },
    users: { fetch: async (id) => fakeUser(id) }
};

// Fausse interaction de composant : on garde la dernière réponse
function click(customId, { values, modalValue } = {}) {
    const out = {};
    const i = {
        customId, client, user: fakeUser(STAFF), values,
        isButton: () => !values && modalValue === undefined,
        isStringSelectMenu: () => Boolean(values),
        isModalSubmit: () => modalValue !== undefined,
        fields: { getTextInputValue: () => modalValue },
        update: async (p) => { out.update = p; },
        showModal: async (m) => { out.modal = m; }
    };
    return handler.execute(client, i).then(() => out);
}
const json = (screen) => screen.components.map((r) => r.toJSON());

inv.createCharacter({ discordId: P, firstName: "Ana", lastName: "Diaz", nationality: "Américaine", sex: "Femme", birthplace: "Vice City", age: 25, photo: null });

test("catalogue : chaque objet a une catégorie connue, pas de papiers dans le menu", () => {
    for (const item of ITEMS) assert.notEqual(categoryOf(item).id, "autres", `${item.id} sans catégorie`);
    const cats = give.categories();
    assert.ok(cats.length <= 25);
    assert.ok(!cats.some((c) => c.id === "papiers"));
});

test("chaque écran est valide pour Discord (25 options max, textes courts)", () => {
    const s = give.createSession({ staffId: STAFF, targetId: P, motif: "test" });
    json(give.categoryScreen(s, fakeUser(P)));
    for (const c of give.categories()) {
        s.category = c.id;
        const [menu] = json(give.itemScreen(s, fakeUser(P)));
        assert.ok(menu.components[0].options.length <= 25);
    }
});

test("parcours complet : catégorie > objet empilable > quantité > donner, avec log", async () => {
    const s = give.createSession({ staffId: STAFF, targetId: P, motif: "event" });
    let r = await click(`invstaff:${s.id}:cat`, { values: ["nourriture"] });
    assert.match(r.update.embeds[0].data.title, /Nourriture/);
    r = await click(`invstaff:${s.id}:item`, { values: ["pain"] });
    assert.ok(r.modal, "la quantité est demandée");
    r = await click(`invstaff:${s.id}:qty`, { modalValue: "4" });
    assert.match(r.update.embeds[0].data.title, /Vérifie/);
    r = await click(`invstaff:${s.id}:confirm`);
    assert.match(r.update.embeds[0].data.title, /Objet donné/);
    assert.equal(inv.countOf(P, "pain"), 4);
    assert.equal(logs.length, 1);
    // menu fermé ensuite
    r = await click(`invstaff:${s.id}:confirm`);
    assert.match(r.update.embeds[0].data.description, /expiré/);
    assert.equal(inv.countOf(P, "pain"), 4);
});

test("objet unique : pas de fenêtre de quantité ; trop lourd : bouton Donner désactivé", async () => {
    const s = give.createSession({ staffId: STAFF, targetId: P, motif: "test" });
    await click(`invstaff:${s.id}:cat`, { values: ["armes_epaule"] });
    let r = await click(`invstaff:${s.id}:item`, { values: ["duke_556"] });
    assert.ok(!r.modal);
    assert.equal(r.update.components[0].toJSON().components[0].disabled, false);

    const heavy = give.createSession({ staffId: STAFF, targetId: P, motif: "test", quantity: 3 });
    r = await click(`invstaff:${heavy.id}:item`, { values: ["fortune_son_laird_350"] }); // 13,5 kg
    assert.match(r.update.embeds[0].data.title, /Impossible/);
    assert.equal(r.update.components[0].toJSON().components[0].disabled, true);
    assert.equal(inv.countOf(P, "fortune_son_laird_350"), 0);
});

test("quantité invalide et autre staff refusés", async () => {
    const s = give.createSession({ staffId: STAFF, targetId: P, motif: "test" });
    await click(`invstaff:${s.id}:item`, { values: ["chips"] });
    const r = await click(`invstaff:${s.id}:qty`, { modalValue: "abc" });
    assert.match(r.update.embeds[0].data.description, /invalide/);
    const other = give.createSession({ staffId: "999", targetId: P, motif: "x" });
    const r2 = await click(`invstaff:${other.id}:cat`, { values: ["soins"] });
    assert.match(r2.update.embeds[0].data.description, /expiré/);
});
