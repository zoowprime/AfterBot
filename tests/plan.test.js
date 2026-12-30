// Tests de /plan-discord (sans Discord) : node --test tests/
const test = require("node:test");
const assert = require("node:assert");
const { ChannelType, Collection, OverwriteType, PermissionsBitField, SnowflakeUtil } = require("discord.js");
const { snapshot } = require("../src/plan/snapshot");
const command = require("../src/commands/plan-discord");

const NOW = Date.parse("2026-12-30T12:00:00Z");
const perms = (...names) => new PermissionsBitField(names);
const col = (items) => new Collection(items.map((i) => [i.id, i]));

function world({ readable = true } = {}) {
    const rights = (...list) => ({ cache: col(list) });
    const hidden = { id: "1", type: OverwriteType.Role, allow: perms(), deny: perms("ViewChannel") };
    const staff = { id: "20", type: OverwriteType.Role, allow: perms("ViewChannel"), deny: perms() };
    const lia = { id: "999888777", type: OverwriteType.Member, allow: perms("ViewChannel"), deny: perms() };
    const channel = (id, name, type, rawPosition, extra = {}) => ({ id, name, type, rawPosition, parentId: extra.parent?.id || null, permissionOverwrites: rights(), ...extra });
    const city = channel("10", "LA VILLE", ChannelType.GuildCategory, 1);
    const open = channel("11", "TICKETS", ChannelType.GuildCategory, 2, { permissionOverwrites: rights(hidden, staff) });
    const old = SnowflakeUtil.generate({ timestamp: NOW - 12 * 86_400_000 }).toString();
    const post = (id, name, ownerId) => ({ id, name, ownerId });
    const channels = [
        open, city,
        channel("30", "Vocal", ChannelType.GuildVoice, 0, { parent: city, userLimit: 5 }),
        channel("31", "discussion", ChannelType.GuildText, 5, { parent: city, topic: "Parle\nici <@999888777>", lastMessageId: old }),
        channel("32", "staff", ChannelType.GuildText, 6, { parent: city, permissionOverwrites: rights(hidden, staff, lia) }),
        channel("33", "ticket-lia", ChannelType.GuildText, 0, { parent: open, topic: "TicketUser:999888777" }),
        channel("34", "ouvrir-un-ticket", ChannelType.GuildText, 0, { parent: open }),
        channel("35", "forum", ChannelType.GuildForum, 9, { availableTags: [{ name: "Aide" }], threads: { cache: col([post("a", "Règle générale", "BOT"), post("b", "Problème de Lia", "999888777")]) } })
    ];
    const role = (id, name, rawPosition, permissions = perms()) => ({ id, name, rawPosition, permissions, members: new Collection(), hexColor: "#ff0000", color: 1 });
    const fail = async () => { throw new Error("Missing Access"); };
    return {
        id: "1", name: "After Story", client: { user: { id: "BOT" } }, memberCount: 2, premiumTier: 1, features: ["COMMUNITY"],
        channels: { cache: col(channels) },
        roles: { cache: col([role("1", "@everyone", 0), role("20", "Staff", 5, perms("Administrator"))]) },
        emojis: { cache: new Collection() },
        members: {
            fetch: readable ? async () => new Collection([["999888777", { user: { bot: false } }]]) : fail,
            fetchMe: async () => ({ roles: { highest: { name: "AfterBot" } }, permissions: perms("ManageChannels") })
        },
        fetchOnboarding: readable
            ? async () => ({ enabled: true, defaultChannels: col([channels[3]]), prompts: col([{ id: "p", title: "Tu viens pour ?", options: col([{ id: "o", title: "Jouer", roles: new Collection(), channels: col([channels[3]]) }]) }]) })
            : fail,
        fetchWelcomeScreen: fail
    };
}
const config = { channels: { tickets: "34" }, roles: { admin: "20" }, ticketCategories: { open: "11" }, voiceChannels: { entretien: [] } };

test("plan : salons dans l'ordre de Discord, droits, rôles et accueil", async () => {
    const plan = await snapshot(world(), config, NOW);
    const order = ["## LA VILLE", "- discussion", "- staff", "- Vocal", "## TICKETS"].map((t) => plan.indexOf(t));
    assert.ok(order.every((at) => at > 0));
    assert.deepEqual(order, [...order].sort((a, b) => a - b));
    assert.match(plan, /discussion \[texte, dernier message il y a 12 j\]/);
    assert.match(plan, /@everyone : - ViewChannel/);
    assert.match(plan, /ouvrir-un-ticket \[.*utilisé par le bot : tickets\]/);
    assert.match(plan, /- Staff \[.*utilisé par le bot : admin\] \(20\)\n {4}droits : Administrator$/m);
    assert.match(plan, /onboarding\) : activé/);
    assert.match(plan, /Jouer -> rôles : aucun ; salons : discussion/);
    assert.match(plan, /· Règle générale/);
});

test("plan : aucun joueur reconnaissable", async () => {
    const plan = await snapshot(world(), config, NOW);
    assert.doesNotMatch(plan, /999888777|lia/i);
    assert.match(plan, /1 salon\(s\) de ticket, noms masqués/);
});

test("plan : part même si Discord refuse une lecture", async () => {
    const plan = await snapshot(world({ readable: false }), config, NOW);
    assert.match(plan, /onboarding\) : illisible/);
    assert.doesNotMatch(plan, /0 membre/);
});

test("/plan-discord : réponse privée, avec le fichier", async () => {
    const out = [];
    await command.execute({
        guild: world(), client: { config },
        deferReply: async (o) => out.push(o), editReply: async (o) => out.push(o)
    });
    assert.equal(out[0].flags, 64);
    assert.equal(out[1].files[0].name, "plan-discord.txt");
    assert.equal(command.data.toJSON().default_member_permissions, "8");
});
