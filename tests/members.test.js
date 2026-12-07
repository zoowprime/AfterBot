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
