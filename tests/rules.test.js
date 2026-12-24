const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const { ChannelType, MessageFlags } = require("discord.js");
const { loadRules, parsePost, problems } = require("../src/rules/rules");
const { publishRules } = require("../src/rules/publisher");

// Faux serveur Discord : un forum, un ancien salon, et le compte de ce que fait le bot
function world({ failAfter = Infinity, type = ChannelType.GuildForum } = {}) {
    let seq = 100;
    const stats = { sent: 0, edited: [], failAfter };
    const plain = (p) => p.components.map((c) => c.toJSON());
    const addTo = (store, p, id = String(seq += 1)) => {
        const message = {
            id, author: { id: "BOT" }, createdTimestamp: Number(id), payload: p, components: plain(p),
            edit: async (next) => {
                stats.edited.push(id);
                Object.assign(message, { payload: next, components: plain(next) });
            },
            delete: async () => store.delete(id)
        };
        store.set(id, message);
        return message;
    };
    const send = (store, p, id) => {
        if (stats.sent >= stats.failAfter) throw new Error("Missing Access");
        stats.sent += 1;
        return addTo(store, p, id);
    };
    // Discord donne les messages du plus récent au plus ancien
    const messagesOf = (store) => ({ fetch: async (o) => (typeof o === "string" ? store.get(o) : new Map([...store].reverse())) });
    const threads = new Map();
    const pick = (archived) => ({ threads: new Map([...threads].filter(([, t]) => t.archived === archived)) });
    const forum = {
        id: "F1", guildId: "G1", type,
        threads: {
            fetchActive: async () => pick(false),
            fetchArchived: async () => pick(true),
            create: async ({ name, message }) => {
                const id = String(seq += 1);
                const store = new Map();
                send(store, message, id);
                const thread = {
                    id, name, parentId: "F1", ownerId: "BOT", archived: false, locked: false, store,
                    messages: messagesOf(store),
                    send: async (p) => send(store, p),
                    setArchived: async (v) => { thread.archived = v; },
                    setName: async (v) => { thread.name = v; },
                    setLocked: async (v) => { thread.locked = v; }
                };
                threads.set(id, thread);
                return thread;
            }
        }
    };
    const old = new Map();
    const channels = { F1: forum, OLD: { messages: messagesOf(old) } };
    return {
        stats, threads, old, addTo,
        client: { user: { id: "BOT" }, config: { channels: { rules: "F1", oldRules: "OLD", tickets: "T1" } }, channels: { fetch: async (id) => channels[id] } },
        post: (title) => [...threads.values()].find((t) => t.name === title),
        texts: (thread) => [...thread.store.values()].map((m) => JSON.stringify(m.components))
    };
}

const posts = loadRules();
const total = posts.reduce((sum, p) => sum + p.pages.length, 0);

// Modifie un fichier du règlement le temps d'un essai
async function withFile(name, change, run) {
    const { readFileSync } = fs;
    fs.readFileSync = (file, ...rest) => {
        const content = readFileSync(file, ...rest);
        return String(file).endsWith(name) ? change(content) : content;
    };
    try {
        await run();
    } finally {
        fs.readFileSync = readFileSync;
    }
}

test("règlement : les fichiers sont valides, les erreurs sont repérées", () => {
    assert.deepStrictEqual(problems(posts), []);
    assert.ok(problems([]).length);
    const page = posts[0].pages[0];
    assert.equal(problems([{ ...posts[0], color: "rouge", pages: [{ ...page, blocks: ["a".repeat(4000)] }, { ...page, title: "" }] }]).length, 3);
    assert.throws(() => parsePost("1-test.md", "Sans en-tête"));
});

test("règlement : « !! » met les phrases en rouge, regroupées", () => {
    const { pages } = parsePost("1-test.md", "---\npost: T\n---\nAvant.\n\n!! Un.\n!! Deux.\nAprès.");
    assert.deepStrictEqual(pages[0].blocks, ["Avant.\n\n```diff\n- Un.\n- Deux.\n```\nAprès."]);
    for (const post of posts) for (const p of post.pages) assert.ok(!/!! |^- - /m.test(p.blocks.join("\n")), `${post.name} : ${p.title}`);
});

test("règlement : un post par fichier, boutons complets, et rien au redémarrage", async () => {
    const w = world();
    const other = w.addTo(w.old, { components: [{ toJSON: () => ({ content: "Autre message du bot" }) }] });
    w.addTo(w.old, { components: [{ toJSON: () => ({ url: "https://cdn/reglement-vision-0123456789.webp" }) }] });
    await publishRules(w.client);

    // Le premier fichier est créé en dernier : le forum l'affiche en haut
    assert.deepStrictEqual([...w.threads.values()].map((t) => t.name).reverse(), posts.map((p) => p.title));
    assert.deepStrictEqual([...w.old.keys()], [other.id]);
    for (const post of posts) {
        const thread = w.post(post.title);
        const texts = w.texts(thread);
        const ids = [...thread.store.keys()];
        const summary = post.pages.findIndex((p) => p.summary);
        assert.ok(thread.locked);
        assert.equal(texts.length, post.pages.length);
        post.pages.forEach((p, i) => {
            const url = (id) => `https://discord.com/channels/G1/${thread.id}/${id}"`;
            if (p.button) assert.ok(texts[summary].includes(url(ids[i])));
            if (p.back) assert.ok(texts[i].includes(url(ids[summary])) && texts[i].includes('/G1/T1"'));
            if (p.others) for (const t of w.threads.values()) assert.equal(texts[i].includes(`/G1/${t.id}"`), t !== thread);
            const { payload } = thread.store.get(ids[i]);
            assert.ok(payload.flags & MessageFlags.IsComponentsV2);
            assert.deepStrictEqual(payload.allowedMentions, { parse: [] });
            assert.ok(texts[i].includes(payload.files[0].name));
            // Limites de Discord : 40 éléments par message, 4 000 caractères
            assert.ok((texts[i].match(/"type":/g) || []).length <= 40);
        });
    }

    w.stats.edited.length = 0;
    w.post(posts[1].title).archived = true;
    assert.equal(await publishRules(w.client), 0);
    assert.equal(w.stats.sent, total);
    assert.deepStrictEqual(w.stats.edited, []);
    assert.equal(w.post(posts[1].title).archived, false);
});

test("règlement : une règle changée, ajoutée ou retirée ne touche que son post", async () => {
    const w = world();
    await publishRules(w.client);
    const thread = w.post(posts[3].title);
    const ids = [...thread.store.keys()];
    w.stats.edited.length = 0;

    await withFile(posts[3].name, (t) => t.replace("trois sommations claires", "quatre sommations claires"), () => publishRules(w.client));
    assert.deepStrictEqual(w.stats.edited, [ids[2]]);
    assert.match(w.texts(thread)[2], /quatre sommations/);

    const more = "\n\n---\ntitre: Nouvelle règle\nbouton: ✨ 7 Nouvelle\n---\nTexte.";
    await withFile(posts[3].name, (t) => t + more, () => publishRules(w.client));
    assert.equal(thread.store.size, ids.length + 1);
    assert.match(w.texts(thread)[0], /7 Nouvelle/);
    await publishRules(w.client);
    assert.deepStrictEqual([...thread.store.keys()], ids);
    assert.equal(w.threads.size, posts.length);
});

test("règlement : un envoi coupé en route reprend sans doublon", async () => {
    const w = world({ failAfter: 7 });
    await assert.rejects(publishRules(w.client), /Missing Access/);
    w.stats.failAfter = Infinity;
    await publishRules(w.client);
    assert.equal(w.stats.sent, total);
    assert.equal(w.threads.size, posts.length);
    for (const post of posts) assert.equal(w.post(post.title).store.size, post.pages.length);
});

test("règlement : un salon qui n'est pas un forum est refusé", async () => {
    await assert.rejects(publishRules(world({ type: ChannelType.GuildText }).client), /pas un forum/);
});
