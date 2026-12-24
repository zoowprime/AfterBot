const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const { MessageFlags } = require("discord.js");
const { loadRules, problems } = require("../src/rules/rules");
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

const count = loadRules().chapitres.length;

// Remplace le fichier du règlement le temps d'un essai
async function withRules(change, run) {
    const rules = loadRules();
    change(rules);
    const read = fs.readFileSync;
    fs.readFileSync = (file, ...rest) => (String(file).endsWith("reglement.json") ? JSON.stringify(rules) : read(file, ...rest));
    try {
        await run();
    } finally {
        fs.readFileSync = read;
    }
}

test("règlement : le fichier est valide, les erreurs sont repérées", () => {
    assert.deepStrictEqual(problems(loadRules()), []);
    assert.ok(problems({}).length);
    const bad = loadRules();
    bad.chapitres[1].id = bad.chapitres[0].id;
    bad.chapitres[2].regles[0].texte = "a".repeat(4000);
    assert.equal(problems(bad).length, 2);
});

test("règlement : sans salon configuré, rien n'est publié", async () => {
    const w = world({ rules: null });
    await event.execute(w.client);
    assert.equal(w.stats.sent, 0);
});

test("règlement : accueil avec sommaire puis chapitres, et rien au redémarrage", async () => {
    const w = world();
    await event.execute(w.client);
    const messages = [...w.store.values()];
    assert.equal(messages.length, count + 1);
    const [welcome] = w.texts();
    for (const m of messages.slice(1)) assert.ok(welcome.includes(`https://discord.com/channels/G1/R1/${m.id}"`));
    assert.match(w.texts()[1], /### 1\.1 /);
    assert.ok(w.texts().at(-1).includes(`https://discord.com/channels/G1/R1/${messages[0].id}"`));
    assert.ok(w.texts().at(-1).includes('https://discord.com/channels/G1/T1"'));
    for (const m of messages) {
        assert.ok(m.payload.flags & MessageFlags.IsComponentsV2);
        assert.deepStrictEqual(m.payload.allowedMentions, { parse: [] });
        assert.ok(JSON.stringify(m.components).includes(m.payload.files[0].name));
    }
    w.stats.edited.length = 0;
    await event.execute(w.client);
    assert.equal(w.stats.sent, count + 1);
    assert.deepStrictEqual(w.stats.edited, []);
});

test("règlement : une règle changée ne modifie que son chapitre", async () => {
    const w = world();
    await event.execute(w.client);
    w.stats.edited.length = 0;
    await withRules((r) => { r.chapitres[1].regles[0].texte = "Nouvelle version."; }, () => event.execute(w.client));
    assert.deepStrictEqual(w.stats.edited, [[...w.store.keys()][2]]);
    assert.match(w.texts()[2], /Nouvelle version/);
    assert.equal(w.stats.sent, count + 1);
});

test("règlement : un chapitre retiré republie tout, sans laisser l'ancien", async () => {
    const w = world();
    await event.execute(w.client);
    const old = [...w.store.keys()];
    await withRules((r) => { r.chapitres.splice(2, 1); }, () => event.execute(w.client));
    assert.equal(w.store.size, count);
    assert.ok(old.every((id) => !w.store.has(id)));
});

test("règlement : un envoi coupé en route ne laisse rien de cassé", async () => {
    const w = world({ failAfter: count + 3 });
    await event.execute(w.client);
    const old = [...w.store.keys()];
    await withRules((r) => { r.chapitres.reverse(); }, () => event.execute(w.client));
    assert.deepStrictEqual([...w.store.keys()], old);
});
