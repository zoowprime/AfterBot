// Tests des tickets et des messages du bot (sans Discord) : node --test tests/
process.env.DATABASE_PATH = ":memory:";
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const { Collection, MessageFlags, MessageFlagsBitField, OverwriteType } = require("discord.js");
const view = require("../src/tickets/view");
const store = require("../src/tickets/store");
const ui = require("../src/utils/embeds");
const { TYPES, GROUPS } = require("../src/tickets/types");
const { THEMES } = require("../src/visuals/themes");
const tickets = require("../src/events/ticketInteractions");
const panel = require("../src/events/ticketPanel");

const json = (payload) => payload.components.map((c) => c.toJSON());

// Toutes les pièces d'un message, à plat
function parts(node, out = []) {
    for (const c of [].concat(node)) {
        out.push(c);
        if (c.components) parts(c.components, out);
        if (c.accessory) parts(c.accessory, out);
    }
    return out;
}
const words = (payload) => parts(json(payload)).filter((c) => c.type === 10).map((c) => c.content).join("\n");
const ids = (payload) => parts(json(payload)).map((c) => c.custom_id).filter(Boolean);

// Limites de Discord : 40 pièces, 4 000 caractères, chaque image jointe est affichée
function assertValid(payload) {
    const all = parts(json(payload));
    assert.ok(all.length <= 40, `${all.length} pièces`);
    assert.ok(words(payload).length <= 4000, `${words(payload).length} caractères`);
    assert.ok(payload.flags & MessageFlags.IsComponentsV2);
    const shown = JSON.stringify(json(payload));
    for (const file of payload.files || []) assert.ok(shown.includes(`attachment://${file.name}`));
}

const CONFIG = {
    roles: { moderateur: "R1", respStaff: "R2", admin: "R3", warn1: "W1", warn2: "W2", whitelist: "WL", arrivant: "AR", oralEnCours: "OR" },
    channels: { logs: "LOGS", tickets: "PANEL" },
    ticketCategories: { open: "OPEN", closed: "CLOSED" },
    api: { phoneUrl: "https://panel.example" }
};

function world() {
    const w = { dms: [], logs: [], calls: [], channels: new Collection() };
    w.user = (id, username = `Joueur_${id}`) => ({
        id, username, tag: username, bot: false, toString: () => `<@${id}>`, displayAvatarURL: () => null,
        send: async (p) => { assertValid(p); w.dms.push({ id, p }); }
    });
    w.client = {
        config: CONFIG, user: w.user("9"),
        users: { fetch: async (id) => w.user(String(id)) },
        channels: { fetch: async () => ({ send: async (p) => { p.embeds.forEach((e) => e.toJSON()); w.logs.push(p); } }) }
    };
    w.guild = {
        id: "G",
        channels: {
            cache: w.channels,
            create: async (options) => {
                const channel = {
                    ...options, id: String(100 + w.channels.size), parentId: options.parent, guild: w.guild, sent: [],
                    toString() { return `<#${this.id}>`; },
                    send: async (p) => { assertValid(p); channel.sent.push(p); return p; },
                    setParent: async (id) => { channel.parentId = id; },
                    permissionOverwrites: { edit: async (id, perms, extra) => w.calls.push({ id, perms, extra }) },
                    delete: async () => { w.channels.delete(channel.id); }
                };
                w.channels.set(channel.id, channel);
                return channel;
            }
        }
    };
    w.act = async (customId, { user = w.user("1"), staff = false, channel = null, fields = {}, modal = false, message } = {}) => {
        const i = {
            customId, user, guild: w.guild, channel, client: w.client, out: [], message,
            member: { roles: { cache: new Collection(staff ? [["R1", { id: "R1" }]] : []) } },
            fields: { getTextInputValue: (k) => fields[k] ?? "" },
            isStringSelectMenu: () => false, isButton: () => !modal, isModalSubmit: () => modal,
            deferReply: async () => { i.deferred = true; i.ephemeral = true; },
            deferUpdate: async () => { i.deferred = true; i.ephemeral = false; },
            showModal: async (m) => i.out.push(["modal", m.toJSON()])
        };
        for (const how of ["reply", "editReply", "followUp", "update"]) {
            i[how] = async (p) => { assertValid(p); i.replied = true; i.out.push([how, p]); };
        }
        await tickets.execute(w.client, i);
        return i;
    };
    return w;
}

const answersOf = (type, long = false) => Object.fromEntries(type.form.map((q) => [q.id, long ? "x".repeat(q.max) : `rep ${q.id}`]));

test("panneau : les 8 motifs, dans les limites de Discord, image animée", () => {
    const image = fs.readFileSync(view.PANEL_IMAGE);
    assert.ok(image.includes("ANIM") && image.length < 10_000_000);
    const message = view.panelMessage(image);
    assertValid(message);
    assert.deepEqual(ids(message).sort(), TYPES.map((t) => `ticket_open:${t.id}`).sort());
    assert.ok(TYPES.every((t) => GROUPS.some((g) => g.id === t.group)));
});

test("motifs : fenêtre valide et accueil qui tient même avec des réponses au maximum", async () => {
    for (const type of TYPES) {
        const modal = view.formModal(type).toJSON();
        assert.ok(modal.components.length >= 1 && modal.components.length <= 5);
        const full = answersOf(type, true);
        assertValid(await view.welcomeMessage({ type, userId: "123456789012345678901", answers: type.form.map((q) => ({ label: q.label, value: full[q.id] })) }));
    }
});

test("panneau : envoyé s'il manque, gardé s'il est à jour, remplacé s'il a changé", async () => {
    const w = world();
    const list = [];
    const channel = {
        isTextBased: () => true,
        messages: { fetch: async () => new Collection(list.map((m) => [m.id, m])) },
        send: async (p) => { list.push(message(json(p))); }
    };
    let n = 0;
    function message(components) {
        const m = { id: String(n += 1), author: { id: "9" }, components: components.map((c) => ({ toJSON: () => c })), delete: async () => { list.splice(list.indexOf(m), 1); } };
        return m;
    }
    w.client.channels.fetch = async () => channel;
    list.push(message([{ type: 1, components: [{ type: 3, custom_id: "tickets_create" }] }]));
    await panel.execute(w.client);
    assert.equal(list.length, 1);
    assert.ok(JSON.stringify(list[0].components[0].toJSON()).includes("ticket_open:question"));
    await panel.execute(w.client);
    assert.deepEqual(list.map((m) => m.id), ["2"]);
    // Envoi refusé : l'ancien panneau reste
    list.splice(0, 1, message([{ type: 1, components: [{ type: 3, custom_id: "tickets_create" }] }]));
    channel.send = async () => { throw new Error("Missing Permissions"); };
    await panel.execute(w.client);
    assert.equal(list.length, 1);
});

test("parcours complet : ouvrir, suivre, attendre, fermer, rouvrir, supprimer", async () => {
    const w = world();
    const type = TYPES.find((t) => t.id === "entreprise");
    const first = await w.act("ticket_open:entreprise");
    assert.equal(first.out[0][0], "modal");
    assert.equal(first.out[0][1].custom_id, "ticket_form:entreprise");

    const opened = await w.act("ticket_form:entreprise", { modal: true, fields: answersOf(type) });
    assert.equal(opened.out[0][0], "editReply");
    const channel = w.channels.first();
    assert.equal(channel.name, "🏢・joueur-1");
    assert.equal(channel.sent.length, 2);
    assert.match(words(channel.sent[0]), /rep banquier/);
    assert.deepEqual(ids(channel.sent[1]), ["ticket_claim", "ticket_wait", "ticket_close"]);
    assert.equal(w.logs.length, 1);

    // Un seul ticket à la fois
    assert.match(words((await w.act("ticket_open:question")).out[0][1]), /déjà un ticket/);
    assert.equal(w.channels.size, 1);

    // Un joueur ne touche pas aux boutons du staff
    assert.match(words((await w.act("ticket_claim", { channel })).out[0][1]), /réservés au staff/);

    const staff = { user: w.user("5"), staff: true, channel };
    let removed = 0;
    const message = { flags: new MessageFlagsBitField(MessageFlags.IsComponentsV2), delete: async () => { removed += 1; } };
    await w.act("ticket_claim", { ...staff, message });
    assert.equal(removed, 1);
    assert.match(words(channel.sent.at(-1)), /<@5> s'occupe de ta demande/);
    assert.deepEqual(channel.sent.at(-1).allowedMentions.users, ["1"]);

    // Même staff une 2e fois : rien ne bouge
    const count = channel.sent.length;
    await w.act("ticket_claim", staff);
    assert.equal(channel.sent.length, count);

    await w.act("ticket_wait", staff);
    assert.ok(ids(channel.sent.at(-1)).includes("ticket_resume"));
    assert.match(words((await w.act("ticket_wait", staff)).out[0][1]), /déjà changé/);
    await w.act("ticket_resume", staff);
    assert.equal(store.find(channel).claimed_by, "5");

    assert.equal((await w.act("ticket_close", staff)).out[0][0], "modal");
    await w.act("ticket_close_form", { ...staff, modal: true, fields: { reason: "Dossier validé" } });
    assert.equal(channel.parentId, "CLOSED");
    assert.deepEqual(w.calls.at(-1), { id: "1", perms: { ViewChannel: false, SendMessages: false }, extra: { type: OverwriteType.Member } });
    assert.match(words(w.dms.at(-1).p), /Dossier validé/);

    // Fermé : le joueur peut rouvrir un autre ticket
    assert.equal((await w.act("ticket_open:question")).out[0][0], "modal");

    await w.act("ticket_reopen", staff);
    assert.equal(channel.parentId, "OPEN");
    assert.equal(store.find(channel).status, "open");
    // Une vieille demande de suppression ne supprime pas un ticket rouvert
    assert.match(words((await w.act("ticket_delete_yes", staff)).out[0][1]), /déjà changé/);

    await w.act("ticket_close_form", { ...staff, modal: true });
    assert.deepEqual(ids((await w.act("ticket_delete", staff)).out[0][1]), ["ticket_delete_yes"]);
    assert.equal((await w.act("ticket_delete_yes", staff)).out[0][0], "update");
    await new Promise((r) => { setTimeout(r, 3100); });
    assert.equal(w.channels.size, 0);
});

test("ticket ouvert avant cette version : les anciens boutons marchent encore", async () => {
    const w = world();
    const channel = await w.guild.channels.create({ name: "ticket-ancien", parent: "OPEN", topic: "TicketUser:42 | Motif:plainte | Statut:Attente" });
    let edited = null;
    const message = { flags: new MessageFlagsBitField(0), edit: async (p) => { edited = p; }, delete: async () => assert.fail("message à garder") };
    await w.act("ticket_resume", { user: w.user("5"), staff: true, channel, message });
    assert.deepEqual(edited, { components: [] });
    assert.equal(store.find(channel).user_id, "42");
    assert.equal(store.find(channel).status, "open");
});

test("erreur après un clic : la carte du ticket n'est pas écrasée", async () => {
    const w = world();
    const channel = await w.guild.channels.create({ name: "t", parent: "OPEN", topic: "TicketUser:43 | Motif:question" });
    channel.setParent = async () => { throw new Error("catégorie pleine"); };
    const i = await w.act("ticket_close_form", { user: w.user("5"), staff: true, channel, modal: true });
    assert.equal(i.out[0][0], "followUp");
    assert.equal(store.find(channel).status, "open");
});

test("messages privés : un bandeau par thème, texte trop long raccourci", async () => {
    for (const name of Object.keys(THEMES)) {
        const t = ui.themed(name);
        const message = await ui.toMessage(t.card({
            title: "Titre", description: "a".repeat(4000), fields: [{ name: "Champ", value: "b".repeat(1000) }]
        }), { banner: true, panel: "https://panel.example" });
        assertValid(message);
        assert.equal(message.files.length, 1);
        assert.equal(JSON.stringify(json(message)).includes("https://panel.example"), name !== "sanction");
    }
    // En local, pas de bouton : Discord refuse les adresses locales
    const local = await ui.toMessage(ui.info("Titre", "Texte"), { panel: "http://localhost:5173" });
    assert.ok(!JSON.stringify(json(local)).includes("localhost"));
});

// ---------- Commandes de modération ----------

function command(w, { member, options }) {
    const i = { client: w.client, user: w.user("5", "Staff"), out: [], guild: { members: { fetch: async () => member, ban: async () => w.calls.push("ban") } } };
    i.options = { getUser: (k) => (k === "membre" ? member.user : null), getMember: () => member, getString: (k) => options[k] ?? null };
    i.deferReply = async () => { i.deferred = true; i.ephemeral = true; };
    for (const how of ["reply", "editReply", "followUp"]) i[how] = async (p) => { assertValid(p); i.replied = true; i.out.push([how, p]); };
    return i;
}

function memberOf(w, id, roles = []) {
    const cache = new Set(roles);
    return {
        id, user: w.user(id), displayName: "Alex", toString: () => `<@${id}>`, manageable: true, bannable: true, kickable: true, moderatable: true,
        roles: { cache, add: async (r) => cache.add(r), remove: async (r) => cache.delete(r) },
        kick: async () => w.calls.push("kick"), timeout: async () => w.calls.push("timeout")
    };
}

test("/warn, /mute, /kick, /ban : action faite, membre prévenu, log et réponse", async () => {
    const w = world();
    const member = memberOf(w, "77");
    const run = (name, options = {}) => {
        const i = command(w, { member, options: { motif: "m".repeat(400), ...options } });
        return require(`../src/commands/${name}`).execute(i).then(() => i);
    };
    await run("warn");
    assert.deepEqual([...member.roles.cache], ["W1"]);
    await run("warn");
    assert.deepEqual([...member.roles.cache], ["W2"]);
    // 3e avertissement impossible : le membre n'est pas prévenu pour rien
    member.kickable = false;
    const refused = await run("warn");
    assert.match(words(refused.out[0][1]), /ne peut pas expulser/);
    assert.equal(w.dms.length, 2);
    member.kickable = true;
    await run("warn");
    await run("mute", { "durée": "1 heure" });
    await run("kick");
    const last = await run("ban");
    assert.deepEqual(w.calls, ["kick", "timeout", "kick", "ban"]);
    assert.equal(w.dms.length, 6);
    assert.equal(w.logs.length, 6);
    assert.equal(last.out[0][0], "editReply");
});

// Salons du serveur vus par /wl ; chacun garde ce qu'il reçoit
function guildChannels(...names) {
    const list = new Collection();
    names.forEach((name, n) => {
        const channel = { id: `C${n}`, name, type: 0, sent: [], toString: () => `<#C${n}>`, send: async (p) => { assertValid(p); channel.sent.push(p); } };
        list.set(channel.id, channel);
    });
    return list;
}
async function whitelist(channels, configured) {
    const w = world();
    const member = memberOf(w, "88", ["AR"]);
    const i = command(w, { member, options: { type: "Whitelist légale" } });
    i.guild = { ...i.guild, channels: { fetch: async () => channels } };
    if (configured) {
        const logs = i.client.channels.fetch;
        i.client = {
            ...i.client,
            config: { ...CONFIG, channels: { ...CONFIG.channels, whitelist: configured } },
            channels: { fetch: async (id) => channels.get(id) || logs(id) }
        };
    }
    await require("../src/commands/wl").execute(i);
    assert.deepEqual([...member.roles.cache], ["WL"]);
    assert.equal(w.dms.length, 1);
    assert.equal(w.logs.length, 1);
    // Rien de public dans le salon où la commande est tapée
    assert.deepEqual(i.out.map((o) => o[0]), ["editReply"]);
    return words(i.out[0][1]);
}

test("/wl : l'annonce part dans le salon whitelist et mentionne le joueur", async () => {
    const channels = guildChannels("général", "📜・whitelist", "logs-whitelist");
    const reply = await whitelist(channels);
    assert.deepEqual(channels.map((c) => c.sent.length), [0, 1, 0]);
    assert.deepEqual(channels.get("C1").sent[0].allowedMentions, { users: ["88"] });
    assert.match(reply, /Envoyée dans <#C1>/);
});

test("/wl : CHANNEL_WHITELIST_ID passe avant le nom du salon", async () => {
    const channels = guildChannels("whitelist", "annonces");
    await whitelist(channels, "C1");
    assert.deepEqual(channels.map((c) => c.sent.length), [0, 1]);
});

test("/wl : sans salon whitelist, rien n'est publié ailleurs et le staff est prévenu", async () => {
    const channels = guildChannels("général");
    assert.match(await whitelist(channels), /Non envoyée/);
    assert.equal(channels.get("C0").sent.length, 0);
});
