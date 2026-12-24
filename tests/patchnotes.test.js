// Tests des patch notes automatiques (fiches, embed, publication unique)
process.env.DATABASE_PATH = ":memory:";
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const http = require("http");
const path = require("path");
const { db } = require("../src/database/db");
const { NOTES_DIR, parseNote } = require("../src/patchnotes/notes");
const { buildMessage, publishNew } = require("../src/patchnotes/publisher");

const NOW = Date.parse("2026-12-24T12:00:00Z");
const fiche = (id, extra = {}) => parseNote(id, { titre: "Test", ajouts: ["**Un** ajout"], ...extra });

// Faux salon Discord : garde les messages envoyés, comme le vrai
function fakeClient({ phoneUrl = "http://127.0.0.1:1", history = [], failSend = false } = {}) {
    const sent = [];
    const channel = {
        messages: { fetch: async () => new Map([...history, ...sent].map((m, i) => [i, m])) },
        send: async (payload) => {
            if (failSend) throw new Error("Missing Permissions");
            const embeds = payload.embeds.map((e) => e.toJSON());
            const url = embeds[0].image.url.replace("attachment://", "https://cdn.discordapp.com/attachments/1/2/");
            sent.push({ author: { id: "BOT" }, embeds: [{ image: { url: `${url}?ex=1` } }], attachments: new Map(), title: embeds[1].title });
        }
    };
    return { sent, user: { id: "BOT" }, channels: { fetch: async () => channel }, config: { api: { phoneUrl }, channels: { patchNotes: "1" } } };
}

test.beforeEach(() => db.exec("DELETE FROM patch_notes"));

test("toutes les fiches du dépôt sont valides", () => {
    for (const file of fs.readdirSync(NOTES_DIR).filter((f) => f.endsWith(".json"))) {
        parseNote(path.basename(file, ".json"), JSON.parse(fs.readFileSync(path.join(NOTES_DIR, file), "utf8")));
    }
});

test("une fiche mal écrite est refusée", () => {
    assert.throws(() => fiche("sans-date"), /nom du fichier/);
    assert.throws(() => fiche("2026-12-24-a", { titre: "" }), /titre/);
    assert.throws(() => fiche("2026-12-24-a", { ajouts: [] }), /au moins une ligne/);
    assert.throws(() => fiche("2026-12-24-a", { corrections: "texte" }), /corrections/);
    assert.throws(() => fiche("2026-12-24-a", { ajouts: Array(30).fill("x".repeat(240)) }), /trop long/);
});

test("l'embed a sa bannière et seulement les rubriques remplies", async () => {
    const message = await buildMessage(fiche("2026-12-24-a", { corrections: ["Un souci"] }), "https://panel.example");
    const [banner, text] = message.embeds.map((e) => e.toJSON());
    assert.equal(banner.image.url, "attachment://patchnote-2026-12-24-a.jpg");
    assert.match(text.description, /Nouveautés\n- \*\*Un\*\* ajout/);
    assert.match(text.description, /Corrections/);
    assert.doesNotMatch(text.description, /Améliorations|Retiré/);
    assert.equal(message.components.length, 1);
    assert.equal((await buildMessage(fiche("2026-12-24-a"), "http://localhost:5173")).components, undefined);
});

test("chaque fiche part une seule fois, dans l'ordre, sans les anciennes", async () => {
    const client = fakeClient();
    const localNotes = [fiche("2026-12-24-b", { titre: "B" }), fiche("2026-12-23-a", { titre: "A" }), fiche("2026-10-01-vieux")];
    assert.equal(await publishNew(client, { now: NOW, localNotes }), 2);
    assert.deepEqual(client.sent.map((m) => m.title), ["🌴 A", "🌴 B"]);
    assert.equal(await publishNew(client, { now: NOW, localNotes }), 0);
});

test("base remise à zéro : le salon évite un doublon", async () => {
    const client = fakeClient();
    const localNotes = [fiche("2026-12-24-a")];
    await publishNew(client, { now: NOW, localNotes });
    db.exec("DELETE FROM patch_notes");
    assert.equal(await publishNew(client, { now: NOW, localNotes }), 0);
    assert.equal(client.sent.length, 1);
});

test("envoi refusé par Discord : la fiche repart au passage suivant", async () => {
    const localNotes = [fiche("2026-12-24-a")];
    await assert.rejects(publishNew(fakeClient({ failSend: true }), { now: NOW, localNotes }), /Missing Permissions/);
    assert.equal(await publishNew(fakeClient(), { now: NOW, localNotes }), 1);
});

test("les fiches du panel sont lues sur le site ; sa page d'accueil est ignorée", async () => {
    let type = "text/html";
    const server = http.createServer((req, res) => {
        res.setHeader("content-type", type);
        res.end(type === "text/html" ? "<html></html>" : JSON.stringify([
            { id: "2026-12-24-panel", note: { titre: "Panel", ameliorations: ["Plus rapide"] } },
            { id: "cassee", note: {} }
        ]));
    });
    await new Promise((done) => server.listen(0, "127.0.0.1", done));
    try {
        const client = fakeClient({ phoneUrl: `http://127.0.0.1:${server.address().port}` });
        assert.equal(await publishNew(client, { now: NOW, localNotes: [] }), 0);
        type = "application/json";
        assert.equal(await publishNew(client, { now: NOW, localNotes: [] }), 1);
        assert.equal(client.sent[0].title, "🌴 Panel");
    } finally {
        server.closeAllConnections();
        server.close();
    }
});
