// Tests du rangement du Discord (sans Discord) : node --test tests/
process.env.DATABASE_PATH = ":memory:";
const test = require("node:test");
const assert = require("node:assert");
const { ChannelType, Collection, PermissionsBitField } = require("discord.js");
const { db } = require("../src/database/db");
const inv = require("../src/inventory/inventory");
const company = require("../src/company/company");
const police = require("../src/police/police");
const factions = require("../src/illegal/factions");
const planning = require("../src/planning/store");
const { LAYOUT, DOOMED, ROLES, POLES } = require("../src/organisation/layout");
const organizer = require("../src/organisation/organizer");
const roles = require("../src/organisation/roles");
const home = require("../src/organisation/home");
const view = require("../src/organisation/view");
const store = require("../src/organisation/store");
const { tick } = require("../src/organisation/start");
const event = require("../src/events/organisationInteractions");

const has = (rows, id, side, name) => Boolean(rows.get(id) && (BigInt(rows.get(id)[side].bitfield) & PermissionsBitField.Flags[name]));
const shown = (payload) => JSON.stringify(payload.components.map((c) => c.toJSON()));

// Un faux serveur : les salons d'aujourd'hui, avec les mêmes identifiants que le vrai
function world() {
    let next = 1;
    const calls = [];
    const channels = new Collection();
    const roleCache = new Collection();
    const guild = {
        id: "G", name: "After Story - Rolepay [PS5]",
        client: { config: { roles: { admin: "AD", respStaff: "RS", moderateur: "MO", recruteur: "RE", gerantSession: "GS", arrivant: "AR", oralEnCours: "OR", whitelist: "WL" }, channels: {}, api: { phoneUrl: "https://panel.test" }, discord: { guildId: "G" } } },
        edit: async (o) => { calls.push("guild.edit"); Object.assign(guild, o); }
    };
    const setRights = (c, rows) => { c.permissionOverwrites = { cache: new Collection((rows || []).map((r) => [r.id, { id: r.id, type: r.type, allow: new PermissionsBitField(r.allow), deny: new PermissionsBitField(r.deny) }])) }; };
    const add = (id, name, type, parentId = null, rows = [], extra = {}) => {
        const messages = new Map();
        const c = {
            id, name, type, parentId, rawPosition: next++, messages, ...extra,
            edit: async (o) => {
                calls.push(`edit ${id}`);
                if (c.broken) throw new Error("Missing Permissions");
                if (o.name) c.name = o.name;
                if (o.parent !== undefined) c.parentId = o.parent;
                if (o.permissionOverwrites) setRights(c, o.permissionOverwrites);
            },
            delete: async () => { calls.push(`delete ${id}`); channels.delete(id); },
            send: async (p) => { const m = { id: `M${next++}`, p }; messages.set(m.id, m); return m; }
        };
        c.messages.edit = async (mid, p) => {
            if (!messages.has(mid)) throw Object.assign(new Error("Unknown Message"), { code: 10008 });
            messages.get(mid).p = p;
        };
        setRights(c, rows);
        channels.set(id, c);
        return c;
    };
    const addRole = (id, name) => { const r = { id, name, position: next++, managed: false }; roleCache.set(id, r); return r; };
    addRole("G", "@everyone"); addRole("WL", "Whitelist"); addRole("AR", "Arrivant"); addRole("MO", "Modérateur");
    const old = { id: "WL", type: 0, allow: 1024n, deny: 0n };
    for (const g of DOOMED) add(g.id, g.label, ChannelType.GuildCategory);
    for (const cat of LAYOUT) if (cat.id) add(cat.id, `vieux ${cat.key}`, ChannelType.GuildCategory, null, [old]);
    for (const cat of LAYOUT) for (const c of cat.channels) if (c.id) add(c.id, `vieux-${c.key}`, c.type ?? ChannelType.GuildText, DOOMED[3].id, [old]);
    for (const g of DOOMED) for (const id of g.channels) add(id, `rp-${id}`, ChannelType.GuildText, g.id);
    guild.channels = {
        cache: channels,
        create: async (o) => { calls.push(`create ${o.name}`); return add(`N${next++}`, o.name, o.type, o.parent || null, o.permissionOverwrites); },
        setPositions: async (list) => { calls.push("positions"); for (const m of list) m.channel.rawPosition = m.position; }
    };
    guild.roles = { cache: roleCache, create: async (o) => { calls.push(`role ${o.name}`); assert.deepEqual(o.permissions, []); return addRole(`R${next++}`, o.name); } };
    const members = new Collection();
    guild.members = { cache: members, fetch: async (id) => { throw Object.assign(new Error("Unknown Member"), { code: 10007 }); } };
    const join = (id, ...given) => {
        const cache = new Collection(given.map((r) => [r, roleCache.get(r)]));
        const m = { id, guild, roles: { cache, add: async (r) => cache.set(r.id, r), remove: async (r) => cache.delete(r.id) } };
        members.set(id, m);
        return m;
    };
    guild.client.guilds = { cache: new Collection([["G", guild]]) };
    return { guild, calls, channels, join, add };
}
const reset = () => { for (const t of ["discord_items", "discord_backup", "discord_role_grants", "discord_copatrons"]) db.exec(`DELETE FROM ${t}`); };
const photo = (w) => JSON.stringify([...w.channels.values()].filter((c) => /^\d+$/.test(c.id)).map((c) => [c.id, c.name, c.parentId, c.rawPosition, [...c.permissionOverwrites.cache.values()].map((o) => `${o.id}${o.allow.bitfield}/${o.deny.bitfield}`)]));

test("plan : identifiants uniques, permissions et noms valides", () => {
    const ids = [...LAYOUT.flatMap((c) => [c.id, ...c.channels.map((x) => x.id)]), ...DOOMED.flatMap((g) => [g.id, ...g.channels])].filter(Boolean);
    assert.equal(new Set(ids).size, ids.length); // un salon gardé n'est jamais dans la liste à supprimer
    const keys = LAYOUT.flatMap((c) => [c.key, ...c.channels.map((x) => x.key)]);
    assert.equal(new Set(keys).size, keys.length);
    assert.deepEqual(DOOMED.map((g) => g.channels.length), [16, 11, 4, 0, 0]);
    // /wl cherche un seul salon nommé « whitelist »
    const plain = (n) => n.normalize("NFKD").toLowerCase().replace(/[^a-z0-9]/g, "");
    assert.equal(LAYOUT.flatMap((c) => c.channels).filter((c) => plain(c.name || "") === "whitelist").length, 1);
});

test("aperçu : ne touche à rien", async () => {
    reset();
    const w = world();
    const { message, file } = await view.panel(w.guild);
    assert.deepEqual(w.calls, []);
    assert.match(shown(message), /organise_apply/);
    assert.doesNotMatch(shown(message), /organise_purge|organise_undo/);
    assert.match(file.attachment.toString(), /Lead illégal/);
    assert.equal(store.backup(), null);
});

test("rangement : tout est en place, et le relancer ne change rien", async () => {
    reset();
    const w = world();
    const done = await organizer.apply(w.guild);
    assert.deepEqual(done.failed, []);
    assert.equal(w.guild.name, "After Story - Roleplay [PS5]");
    assert.ok(!w.calls.some((c) => c.startsWith("delete")));
    for (const cat of LAYOUT) for (const c of cat.channels) assert.equal(organizer.channelOf(w.guild, c).parentId, organizer.channelOf(w.guild, cat).id, c.key);

    const at = (key) => organizer.channelOf(w.guild, LAYOUT.flatMap((c) => c.channels).find((c) => c.key === key)).permissionOverwrites.cache;
    const role = (key) => store.get(`role:${key}`);
    // Pôle : fermé à tous, ouvert à ses deux rôles et au staff ; les infos ne s'écrivent que par le staff
    assert.ok(has(at("illegalRetours"), "G", "deny", "ViewChannel"));
    assert.ok(has(at("illegalRetours"), role("leadIllegal"), "allow", "SendMessages"));
    assert.ok(has(at("illegalInfos"), role("coleadIllegal"), "deny", "SendMessages"));
    assert.ok(!at("illegalRetours").has(role("owner")) && !at("policeVocal").has(role("leadIllegal")));
    assert.ok(has(at("vocalStaff"), "G", "deny", "ViewChannel") && !at("vocalStaff").has("WL"));
    assert.ok(has(at("sessions"), "GS", "allow", "SendMessages") && has(at("annonces"), "G", "deny", "SendMessages"));
    assert.ok(has(at("attenteEntretien"), "AR", "allow", "Connect") && has(at("entretien1"), "RE", "allow", "MoveMembers"));
    assert.ok(at("reglement").has("WL")); // droits laissés tels quels

    w.calls.length = 0;
    await organizer.apply(w.guild);
    assert.deepEqual(w.calls, []);
});

test("retour en arrière : noms, places et droits d'avant, puis on peut ranger de nouveau", async () => {
    reset();
    const w = world();
    const before = photo(w);
    await organizer.apply(w.guild);
    assert.notEqual(photo(w), before);
    const back = await organizer.undo(w.guild);
    assert.deepEqual(back.failed, []);
    assert.equal(photo(w), before);
    assert.equal(w.guild.name, "After Story - Rolepay [PS5]");
    assert.equal(store.isActive(), false);
    const accueil = w.channels.get(store.get("accueil"));
    assert.ok(has(accueil.permissionOverwrites.cache, "G", "deny", "ViewChannel")); // caché, pas supprimé
    await assert.rejects(organizer.undo(w.guild), /sauvegarde/);
    assert.deepEqual((await organizer.apply(w.guild)).failed, []);
    assert.equal(w.channels.get(store.get("accueil")), accueil);
});

test("une étape ratée est rapportée sans arrêter les autres", async () => {
    reset();
    const w = world();
    w.channels.get("1574858517024874526").broken = true;
    const done = await organizer.apply(w.guild);
    assert.equal(done.failed.length, 1);
    assert.equal(w.channels.get("1577883775315222632").name, "💬・discussion");
    assert.match(shown(await require("../src/utils/embeds").toMessage(view.result("x", done))), /1 étape en échec/);
});

test("suppression : seulement la liste, et jamais un salon ajouté depuis", async () => {
    reset();
    const w = world();
    await assert.rejects(organizer.purge(w.guild), /Range d'abord/);
    await organizer.apply(w.guild);
    w.channels.get("1578934140600852611").lastMessageId = "1";
    const confirm = shown(await view.confirmPurge(w.guild));
    assert.match(confirm, /<#1578934140600852611>/);
    w.add("999", "nouveau", ChannelType.GuildText, DOOMED[0].id);
    const kept = w.channels.size - DOOMED.reduce((n, g) => n + g.channels.length, 0) - 4; // la catégorie police reste
    const out = await organizer.purge(w.guild);
    assert.equal(w.channels.size, kept);
    assert.ok(w.channels.has("999") && w.channels.has(DOOMED[0].id));
    assert.match(out.kept[0], /nouveau/);
});

const person = (id, firstName) => inv.createCharacter({ discordId: id, firstName, lastName: "Moss", nationality: "Américaine", sex: "Femme", birthplace: "Vice City", age: 25, photo: null });

test("rôles : le bot suit le panel et garde les rôles donnés à la main", async () => {
    reset();
    const w = world();
    await organizer.apply(w.guild);
    for (const [id, n] of [["1", "Ana"], ["2", "Bea"], ["3", "Cleo"], ["4", "Dina"], ["5", "Eva"], ["6", "Fay"]]) person(id, n);
    const shop = company.createCompany({ bossId: "1", name: "Garage Moss", staffId: "S" });
    company.staffHire?.({ companyId: shop.id, employeeId: "2", staffId: "S" }) ?? company.hire({ bossId: "1", employeeId: "2" });
    company.createCompany({ bossId: "3", name: "VDPD", staffId: "S", sector: "police" });
    company.hire({ bossId: "3", employeeId: "4" });
    police.setRank({ actorId: "3", memberId: "4", rank: "deputy" });
    db.prepare("INSERT INTO illegal_factions (id, name, created_by, created_at) VALUES (1, 'Set', '5', 1)").run();
    db.prepare("INSERT INTO illegal_faction_members VALUES ('5', 1, 'lead', 1), ('6', 1, 'colead', 1)").run();
    const m = Object.fromEntries(["1", "2", "3", "4", "5", "6"].map((id) => [id, w.join(id, "WL")]));
    const names = (id) => m[id].roles.cache.map((r) => r.name).filter((n) => n !== "Whitelist");

    assert.throws(() => roles.setCopatron("2", "1"), company.CompanyError);
    assert.throws(() => roles.setCopatron("1", "5"), /ne fait plus partie/);
    assert.throws(() => roles.setCopatron("3", "4"), company.CompanyError); // la police a ses grades
    roles.setCopatron("1", "2");
    await roles.syncRoles(w.guild);
    assert.deepEqual(["1", "2", "3", "4", "5", "6"].map(names), [["Propriétaire entreprise"], ["Copatron"], ["Lead VDPD"], ["Co-lead VDPD"], ["Lead illégal"], ["Co-lead illégal"]]);

    const guide = JSON.stringify(home.guideCard(m["5"]).toJSON());
    assert.match(guide, /PÔLE ILLÉGAL/);
    assert.doesNotMatch(guide, /PÔLE POLICE|undefined/);

    // Eva reçoit aussi un rôle à la main : il reste
    const manual = w.guild.roles.cache.get(store.get("role:owner"));
    m["5"].roles.cache.set(manual.id, manual);
    db.prepare("DELETE FROM illegal_faction_members").run();
    company.fire({ bossId: "1", employeeId: "2" });
    await roles.syncRoles(w.guild);
    assert.deepEqual(["2", "5", "6"].map(names), [[], ["Propriétaire entreprise"], []]);
});

test("cartes : envoyées une fois, corrigées seulement si elles changent, renvoyées si supprimées", async () => {
    reset();
    const w = world();
    await tick(w.guild.client);
    assert.equal(store.get("message:accueil"), null); // Discord pas encore rangé : rien
    await organizer.apply(w.guild);
    await tick(w.guild.client);
    const accueil = w.channels.get(store.get("accueil"));
    const [first] = [...accueil.messages.values()];
    assert.match(shown(first.p), /pas encore annoncée/);
    assert.match(shown(first.p), /home_start/);
    const payload = first.p;
    await tick(w.guild.client);
    assert.equal(first.p, payload);

    const s = planning.create({ channelId: "C", title: "RP", note: "", startsAt: Date.now() + 3600_000, createdBy: "1" });
    planning.setMessage(s.id, "MM");
    await tick(w.guild.client);
    assert.match(shown(first.p), /<t:\d+:F>/);
    assert.equal(accueil.messages.size, 1);
    accueil.messages.delete(first.id);
    planning.close(s.id, "cancelled");
    await tick(w.guild.client);
    assert.equal(accueil.messages.size, 1);

    const card = (key) => shown([...w.channels.get(store.get(`${key}Retours`)).messages.values()][0].p);
    for (const p of POLES) assert.match(card(p.key), /ticket_open:plainte/);
    assert.match(card("companies"), /pole_copatron/);
    assert.doesNotMatch(card("illegal"), /pole_copatron/);
});

test("« Par où je commence ? » : un nouveau reçoit les étapes", async () => {
    reset();
    const w = world();
    await organizer.apply(w.guild);
    const text = JSON.stringify(home.guideCard(w.join("77", "AR")).toJSON());
    assert.match(text, /premiers pas/);
    assert.match(text, /<#1575645168378445844>/);
});

test("boutons : rangement depuis la commande, choix du copatron", async () => {
    reset();
    const w = world();
    const out = [];
    const i = (customId, extra = {}) => ({
        customId, guild: w.guild, user: { id: "1", toString: () => "<@1>" }, isButton: () => true, isStringSelectMenu: () => false,
        update: async (p) => out.push(p), editReply: async (p) => out.push(p), reply: async (p) => out.push(p), followUp: async (p) => out.push(p), ...extra
    });
    await event.execute(w.guild.client, i("organise_apply"));
    assert.match(shown(out.at(-1)), /Le Discord est rangé/);
    assert.ok(store.isActive());
    await event.execute(w.guild.client, i("organise_purge"));
    assert.match(shown(out.at(-1)), /organise_purge_yes/);
    await event.execute(w.guild.client, i("pole_copatron", { user: { id: "404" } }));
    assert.match(shown(out.at(-1)), /réservé aux patrons/);
    assert.equal(out.at(-1).flags & 64, 64);
    company.hire({ bossId: "1", employeeId: "2" });
    await event.execute(w.guild.client, i("pole_copatron"));
    assert.match(shown(out.at(-1)), /Bea Moss/);
    await event.execute(w.guild.client, i("pole_copatron_pick", { values: ["2"] }));
    assert.equal(roles.copatronOf(roles.businessOf("1").id), "2");
    await event.execute(w.guild.client, i("pole_copatron_pick", { values: ["aucun"] }));
    assert.equal(roles.copatronOf(roles.businessOf("1").id), null);
});
