const test = require("node:test");
const assert = require("node:assert");
const event = require("../src/events/guildMemberAdd");

function fakeMember({ bot = false, guildId = "G1", fail = null } = {}) {
    const added = [];
    return {
        added,
        id: "U1",
        user: { bot, tag: "joueur#0001" },
        guild: { id: guildId },
        roles: {
            add: async (role) => {
                if (fail) throw fail;
                added.push(role);
            }
        }
    };
}

const client = { config: { discord: { guildId: "G1" }, roles: { arrivant: "ROLE_ARR" } } };

test("arrivée : le rôle arrivant est donné", async () => {
    const member = fakeMember();
    await event.execute(client, member);
    assert.deepStrictEqual(member.added, ["ROLE_ARR"]);
});

test("arrivée : rien pour un bot ni pour un autre serveur", async () => {
    const bot = fakeMember({ bot: true });
    const other = fakeMember({ guildId: "AUTRE" });
    await event.execute(client, bot);
    await event.execute(client, other);
    assert.deepStrictEqual(bot.added, []);
    assert.deepStrictEqual(other.added, []);
});

test("arrivée : rôle manquant ou refus de Discord ne plantent pas", async () => {
    const noRole = { config: { discord: { guildId: "G1" }, roles: {} } };
    await event.execute(noRole, fakeMember());
    const refused = fakeMember({ fail: Object.assign(new Error("Missing Permissions"), { code: 50013 }) });
    await event.execute(client, refused);
    assert.deepStrictEqual(refused.added, []);
});

// ---------- Cartes d'arrivée et de départ ----------

const { MessageFlags } = require("discord.js");
const leave = require("../src/events/guildMemberRemove");
const { readableName } = require("../src/visuals/banners");

function cardWorld({ refuse = false } = {}) {
    const sent = [];
    return {
        sent,
        config: { ...client.config, channels: { welcome: "W1", tickets: "T1" } },
        channels: {
            fetch: async (id) => ({
                send: async (p) => {
                    if (refuse) throw new Error("Missing Access");
                    sent.push({ id, text: JSON.stringify(p.components[0].toJSON()), p });
                }
            })
        }
    };
}

function namedMember(displayName, options) {
    const member = fakeMember(options);
    return Object.assign(member, {
        displayName,
        toString: () => "<@U1>",
        user: { ...member.user, username: "lenzo_99", displayAvatarURL: () => null },
        guild: { ...member.guild, memberCount: 1416 }
    });
}

test("arrivée et départ : une carte différente, dans le bon salon", async () => {
    const w = cardWorld();
    const member = namedMember("Lenzo");
    await event.execute(w, member);
    await leave.execute(w, member);
    assert.deepStrictEqual(member.added, ["ROLE_ARR"]);
    const [hello, bye] = w.sent;
    assert.deepStrictEqual(w.sent.map((s) => s.id), ["W1", "W1"]);
    assert.ok(hello.p.flags & MessageFlags.IsComponentsV2);
    assert.match(hello.text, /arrivee\.jpg.*Bienvenue <@U1>/);
    assert.deepStrictEqual(hello.p.allowedMentions, { users: ["U1"] });
    assert.match(bye.text, /depart\.jpg.*À bientôt \*\*Lenzo\*\*/);
    assert.deepStrictEqual(bye.p.allowedMentions, { users: [] });
    assert.notDeepStrictEqual(hello.p.files[0].attachment, bye.p.files[0].attachment);
});

test("cartes : rien pour un bot ; salon refusé, le rôle est quand même donné", async () => {
    const w = cardWorld();
    await event.execute(w, namedMember("Bot", { bot: true }));
    await leave.execute(w, namedMember("Bot", { bot: true }));
    assert.equal(w.sent.length, 0);
    const member = namedMember("Lenzo");
    await event.execute(cardWorld({ refuse: true }), member);
    assert.deepStrictEqual(member.added, ["ROLE_ARR"]);
});

test("cartes : les pseudos décorés restent lisibles", () => {
    assert.equal(readableName("𝓛𝓮𝓷𝔃𝓸 🌴"), "Lenzo");
    assert.equal(readableName("🔥🔥", "lenzo_99"), "lenzo_99");
    assert.equal(readableName("Zoé d'Azur"), "Zoé d'Azur");
});
