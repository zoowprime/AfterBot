// Tests du règlement (lecture des fichiers, retrait de l'ancien forum) : node --test tests/rules.test.js
const test = require("node:test");
const assert = require("node:assert");
const { ChannelType } = require("discord.js");
const { loadRules, parsePost, problems } = require("../src/rules/rules");
const { WIKI_NOTE, retireRules } = require("../src/rules/retire");

const posts = loadRules();

test("règlement : les fichiers sont valides, les erreurs sont repérées", () => {
    assert.deepStrictEqual(problems(posts), []);
    assert.ok(problems([]).length);
    const page = posts[0].pages[0];
    assert.equal(problems([{ ...posts[0], color: "rouge", pages: [{ ...page, blocks: [] }, { ...page, title: "" }] }]).length, 3);
    assert.throws(() => parsePost("1-test.md", "Sans en-tête"));
    const { pages } = parsePost("1-test.md", "---\npost: T\n---\nAvant.\n***\n!! Un.");
    assert.deepStrictEqual(pages[0].blocks, ["Avant.", "!! Un."]);
});

// Faux forum : trois posts de l'ancien règlement, un post du bot et un post d'un joueur
function world({ failDelete = false, type = ChannelType.GuildForum } = {}) {
    const threads = new Map();
    const add = (id, ownerId, image, archived = false) => threads.set(id, {
        id, ownerId, parentId: "F", archived, locked: false,
        messages: { fetch: async () => ({ components: [{ toJSON: () => ({ url: `attachment://${image}` }) }] }) },
        setLocked: async function lock(v) { this.locked = v; },
        delete: async () => { if (failDelete && id === "2") throw new Error("Missing Permissions"); threads.delete(id); }
    });
    add("1", "BOT", "reglement-mentalite_1-0123456789.webp");
    add("2", "BOT", "reglement-police_1-0123456789.jpg", true);
    add("3", "BOT", "autre.jpg");
    add("4", "JOUEUR", "reglement-police_1-0123456789.jpg");
    const pick = (archived) => ({ threads: new Map([...threads].filter(([, t]) => t.archived === archived)) });
    const created = [];
    const forum = {
        id: "F", type, threads: {
            fetchActive: async () => pick(false), fetchArchived: async () => pick(true),
            create: async (o) => { created.push(o); add("9", "BOT", o.message.files[0].name); return threads.get("9"); }
        }
    };
    return {
        threads, created,
        client: { user: { id: "BOT" }, config: { channels: { rules: "F" }, api: { phoneUrl: "https://panel.test" } }, channels: { fetch: async () => forum } }
    };
}
const online = { notes: async () => [{ id: WIKI_NOTE }] };

test("règlement Discord : rien ne bouge tant que le wiki n'est pas en ligne", async () => {
    const w = world();
    assert.equal(await retireRules(w.client, { notes: async () => [{ id: "autre" }] }), false);
    assert.equal(w.threads.size, 4);
    assert.equal(w.created.length, 0);
});

test("règlement Discord : wiki en ligne, un post y renvoie et seuls les anciens partent", async () => {
    const w = world();
    assert.equal(await retireRules(w.client, online), true);
    assert.deepStrictEqual([...w.threads.keys()], ["3", "4", "9"]);
    assert.match(JSON.stringify(w.created[0].message.components[0].toJSON()), /https:\/\/panel\.test\/\?page=wiki/);
    assert.ok(w.threads.get("9").locked);
    await retireRules(w.client, online);
    assert.equal(w.created.length, 1);
});

test("règlement Discord : retrait coupé en route, le suivant reprend sans doublon", async () => {
    const w = world({ failDelete: true });
    await assert.rejects(retireRules(w.client, online), /Missing Permissions/);
    await assert.rejects(retireRules(w.client, online), /Missing Permissions/);
    assert.equal(w.created.length, 1);
    await assert.rejects(retireRules(world({ type: ChannelType.GuildText }).client, online), /pas un forum/);
});
