// Tests de /spoiler (sans Discord) : node --test tests/
process.env.DATABASE_PATH = ":memory:";
const test = require("node:test");
const assert = require("node:assert");
const http = require("node:http");
const { MessagePayload, PermissionsBitField } = require("discord.js");
const command = require("../src/commands/spoiler");

const MB = 1024 * 1024;

// status : réponse du serveur de fichiers. canPing : droit de mentionner @everyone.
async function run({ file, tier = 0, texte = null, canPing = true, status = 200 }) {
    const server = http.createServer((req, res) => { res.statusCode = status; res.end("contenu"); });
    await new Promise((done) => server.listen(0, "127.0.0.1", done));
    const sent = [], replies = [];
    const channel = {
        permissionsFor: () => new PermissionsBitField(canPing ? ["MentionEveryone"] : []),
        toString: () => "<#SPOILERS>",
        send: async (payload) => { sent.push(payload); return { url: "https://discord.test/message" }; }
    };
    const user = { id: "1", toString: () => "<@1>" };
    const interaction = {
        user, guild: { premiumTier: tier }, deferred: false, replied: false,
        client: { user, config: { channels: { spoilers: "SPOILERS" } }, channels: { fetch: async (id) => { assert.equal(id, "SPOILERS"); return channel; } } },
        options: {
            getString: (name) => (name === "titre" ? "Nouvelle zone" : texte),
            getAttachment: () => file && { size: MB, url: `http://127.0.0.1:${server.address().port}/`, ...file }
        },
        deferReply: async () => { interaction.deferred = true; interaction.ephemeral = true; },
        reply: async (p) => replies.push(p), editReply: async (p) => replies.push(p)
    };
    try { await command.execute(interaction); } finally { server.close(); }
    return { sent, reply: JSON.stringify(replies.at(-1).components.map((c) => c.toJSON())) };
}

test("image, GIF et vidéo partent dans le salon spoilers avec @everyone", async () => {
    for (const [contentType, name] of [["image/png", "apercu.png"], ["image/gif", "apercu.gif"], ["video/mp4", "apercu.mp4"], ["video/quicktime", "apercu.mov"]]) {
        const { sent, reply } = await run({ file: { contentType }, texte: "Ligne 1\\nLigne 2" });
        assert.equal(sent.length, 1);
        const json = JSON.stringify(sent[0].components.map((c) => c.toJSON()));
        assert.equal(sent[0].components[0].toJSON().content, "@everyone");
        assert.deepEqual(sent[0].allowedMentions, { parse: ["everyone"] });
        assert.ok(json.includes(`attachment://${name}`));
        assert.ok(json.includes("Ligne 1\\nLigne 2"));
        assert.equal(sent[0].files[1].name, name);
        assert.equal(sent[0].files[1].attachment.toString(), "contenu");
        assert.match(reply, /Spoiler publié/);
        // discord.js accepte le message tel quel
        const body = new MessagePayload({ client: { options: {} } }, sent[0]).resolveBody().body;
        assert.equal(body.enforce_nonce, true);
    }
});

test("le fichier est facultatif", async () => {
    const { sent } = await run({});
    assert.equal(sent[0].files.length, 1); // seulement le bandeau
});

test("fichier refusé, trop lourd ou illisible : rien n'est publié", async () => {
    assert.match((await run({ file: { contentType: "application/pdf" } })).reply, /ne peut pas être affiché/);
    const heavy = { contentType: "video/mp4", size: 30 * MB };
    const refused = await run({ file: heavy });
    assert.equal(refused.sent.length, 0);
    assert.match(refused.reply, /10 Mo au maximum/);
    assert.equal((await run({ file: heavy, tier: 2 })).sent.length, 1);
    const broken = await run({ file: { contentType: "image/png" }, status: 404 });
    assert.equal(broken.sent.length, 0);
    assert.match(broken.reply, /n'a pas pu partir/);
});

test("le bot prévient s'il n'a pas le droit de mentionner @everyone", async () => {
    assert.match((await run({ canPing: false })).reply, /sans notification/);
});
