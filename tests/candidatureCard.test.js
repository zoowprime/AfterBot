// Tests de la carte « Accéder à la whitelist » : node --test tests/candidatureCard.test.js
const test = require("node:test");
const assert = require("node:assert");
const { publishCandidature } = require("../src/members/candidatureCard");

test("carte whitelist : une seule fois, rôle affiché sans prévenir, corrigée en place", async () => {
    const messages = new Map();
    const asMessage = (p) => ({ author: { id: "BOT" }, components: p.components, payload: p, async edit(next) { this.components = next.components; } });
    messages.set("0", { author: { id: "JOUEUR" }, components: [] });
    const channel = { isTextBased: () => true, messages: { fetch: async () => messages }, send: async (p) => messages.set(String(messages.size), asMessage(p)) };
    const client = {
        user: { id: "BOT" }, channels: { fetch: async () => channel },
        config: { channels: { candidature: "C" }, roles: { candidatureValidee: "1587878816402120815" }, api: { phoneUrl: "https://panel.test" } }
    };
    assert.equal(await publishCandidature(client), "envoyée");
    const sent = messages.get("1");
    const text = JSON.stringify(sent.components[0].toJSON());
    assert.match(text, /<@&1587878816402120815>/);
    assert.match(text, /https:\/\/afterphone\.onrender\.com/);
    assert.match(text, /panel\.test\/\?page=wiki/);
    assert.deepEqual(sent.payload.allowedMentions, { parse: [] });

    assert.equal(await publishCandidature(client), "à jour");
    client.config.roles.candidatureValidee = "42";
    assert.equal(await publishCandidature(client), "corrigée");
    assert.equal(messages.size, 2);
    assert.match(JSON.stringify(messages.get("1").components[0].toJSON()), /<@&42>/);
});
