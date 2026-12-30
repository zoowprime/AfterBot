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
// et un salon écrit pour le message qui renvoie vers le wiki
function world({ failDelete = false, forumGone = false, wiki = "W" } = {}) {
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
        id: "F", type: ChannelType.GuildForum, threads: {
            fetchActive: async () => pick(false), fetchArchived: async () => pick(true),
            create: async (o) => { created.push(o); add("9", "BOT", o.message.files[0].name); return threads.get("9"); }
        }
    };
    const sent = [];
    const text = {
        id: "W", type: ChannelType.GuildText,
        messages: { fetch: async () => new Map(sent.map((m, i) => [String(i), { author: { id: "BOT" }, components: m.components }])) },
        send: async (m) => { sent.push(m); }
    };
    const fetch = async (id) => {
        if (id === "F" && forumGone) throw Object.assign(new Error("Unknown Channel"), { code: 10003 });
        return id === "F" ? forum : text;
    };
    return {
        threads, created, sent,
        client: { user: { id: "BOT" }, config: { channels: { rules: "F", wiki }, api: { phoneUrl: "https://panel.test" } }, channels: { fetch } }
    };
}
const online = { notes: async () => [{ id: WIKI_NOTE }] };

test("règlement Discord : rien ne bouge tant que le wiki n'est pas en ligne", async () => {
    const w = world();
    assert.equal(await retireRules(w.client, { notes: async () => [{ id: "autre" }] }), false);
    assert.equal(w.threads.size, 4);
    assert.equal(w.sent.length, 0);
});

test("wiki en ligne : un seul message dans le salon prévu, et seuls les anciens posts partent", async () => {
    const w = world();
    assert.equal(await retireRules(w.client, online), true);
    assert.deepStrictEqual([...w.threads.keys()], ["3", "4"]);
    assert.match(JSON.stringify(w.sent[0].components[0].toJSON()), /https:\/\/panel\.test\/\?page=wiki/);
    await retireRules(w.client, online);
    assert.equal(w.sent.length, 1);
    assert.equal(w.created.length, 0);
});

test("wiki en ligne : le salon prévu peut aussi être un forum", async () => {
    const w = world({ wiki: "F" });
    await retireRules(w.client, online);
    await retireRules(w.client, online);
    assert.equal(w.created.length, 1);
    assert.ok(w.threads.get("9").locked);
});

test("ancien forum : retrait coupé en route sans doublon, ou forum déjà supprimé", async () => {
    const w = world({ failDelete: true });
    await assert.rejects(retireRules(w.client, online), /Missing Permissions/);
    await assert.rejects(retireRules(w.client, online), /Missing Permissions/);
    assert.equal(w.sent.length, 1);
    const gone = world({ forumGone: true });
    assert.equal(await retireRules(gone.client, online), true);
    assert.equal(gone.sent.length, 1);
});
