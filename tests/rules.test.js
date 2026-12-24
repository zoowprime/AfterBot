const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const { MessageFlags } = require("discord.js");
const { loadRules, parsePage, problems } = require("../src/rules/rules");
const { chaptersOf } = require("../src/rules/view");
const event = require("../src/events/rulesChannel");

// Faux salon Discord : garde les messages, compte les modifications
function world({ rules = "R1", failAfter = Infinity } = {}) {
    const store = new Map();
    const stats = { sent: 0, edited: [] };
    const plain = (p) => p.components.map((c) => c.toJSON());
    const add = (p, author = "BOT") => {
        const id = String(100 + store.size + stats.sent);
        const message = {
            id, author: { id: author }, createdTimestamp: Number(id), payload: p, components: plain(p),
            edit: async (next) => {
                stats.edited.push(id);
                Object.assign(message, { payload: next, components: plain(next) });
            },
            delete: async () => store.delete(id)
        };
        store.set(id, message);
        return message;
    };
    const channel = {
        id: "R1", guildId: "G1",
        // Discord donne les messages du plus récent au plus ancien
        messages: { fetch: async () => new Map([...store].reverse()) },
        send: async (p) => {
            if (stats.sent >= failAfter) throw new Error("Missing Access");
            stats.sent += 1;
            return add(p);
        }
    };
    return {
        store, stats, channel,
        client: { user: { id: "BOT" }, config: { channels: { rules, tickets: "T1" } }, channels: { fetch: async () => channel } },
        texts: () => [...store.values()].map((m) => JSON.stringify(m.components))
    };
}

const count = loadRules().length;


// Modifie un fichier du règlement (ou l'enlève si change renvoie null) le temps d'un essai
async function withFile(name, change, run) {
    const { readFileSync, readdirSync } = fs;
    fs.readFileSync = (file, ...rest) => {
        const content = readFileSync(file, ...rest);
        return change && String(file).endsWith(name) ? change(content) : content;
    };
    if (!change) fs.readdirSync = (...args) => readdirSync(...args).filter((f) => f !== name);
    try {
        await run();
    } finally {
        Object.assign(fs, { readFileSync, readdirSync });
    }
}

test("règlement : les fichiers sont valides, les erreurs sont repérées", () => {
    const pages = loadRules();
    assert.deepStrictEqual(problems(pages), []);
    assert.ok(problems([]).length);
    const bad = [{ ...pages[0], color: "rouge" }, { ...pages[0], blocks: ["a".repeat(4000)] }];
    assert.equal(problems(bad).length, 3);
    assert.throws(() => parsePage("01-test.md", "Sans en-tête"));
});

test("règlement : sans salon configuré, rien n'est publié", async () => {
    const w = world({ rules: null });
    await event.execute(w.client);
    assert.equal(w.stats.sent, 0);
});

test("règlement : messages dans l'ordre, sommaire complet, et rien au redémarrage", async () => {
    const w = world();
    await event.execute(w.client);
    const pages = loadRules();
    const messages = [...w.store.values()];
    assert.equal(messages.length, count);
    pages.forEach((p, i) => {
        const text = w.texts()[i];
        assert.ok(text.includes(`reglement-${p.id}-`));
        const summaryAt = pages.slice(0, i).findLastIndex((s) => s.summary);
        if (p.button) assert.ok(w.texts()[summaryAt].includes(`https://discord.com/channels/G1/R1/${messages[i].id}"`));
        if (p.summary) assert.equal(text.split("https://discord.com/").length - 1, chaptersOf(p, pages).length);
        if (p.back) assert.ok(text.includes(`/R1/${messages[summaryAt].id}"`) && text.includes('/G1/T1"'));
        assert.ok(messages[i].payload.flags & MessageFlags.IsComponentsV2);
        assert.deepStrictEqual(messages[i].payload.allowedMentions, { parse: [] });
        assert.ok(text.includes(messages[i].payload.files[0].name));
    });
    w.stats.edited.length = 0;
    await event.execute(w.client);
    assert.equal(w.stats.sent, count);
    assert.deepStrictEqual(w.stats.edited, []);
});

test("règlement : une règle changée ne modifie que son message", async () => {
    const w = world();
    await event.execute(w.client);
    w.stats.edited.length = 0;
    await withFile("01-vision.md", (t) => `${t}\nNouvelle phrase.`, () => event.execute(w.client));
    assert.deepStrictEqual(w.stats.edited, [[...w.store.keys()][0]]);
    assert.match(w.texts()[0], /Nouvelle phrase/);
    assert.equal(w.stats.sent, count);
});

test("règlement : un fichier retiré republie tout, sans laisser l'ancien", async () => {
    const w = world();
    await event.execute(w.client);
    const old = [...w.store.keys()];
    await withFile("01-vision.md", null, () => event.execute(w.client));
    assert.equal(w.store.size, count - 1);
    assert.ok(old.every((id) => !w.store.has(id)));
});

test("règlement : un envoi coupé en route ne laisse rien de cassé", async () => {
    const w = world({ failAfter: count + 3 });
    await event.execute(w.client);
    const old = [...w.store.keys()];
    await withFile("01-vision.md", null, () => event.execute(w.client));
    assert.deepStrictEqual([...w.store.keys()], old);
});
