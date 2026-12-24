// Tests des sessions annoncées avec /session (sans Discord) : node --test tests/
process.env.DATABASE_PATH = ":memory:";
const test = require("node:test");
const assert = require("node:assert");
const { Collection, PermissionsBitField } = require("discord.js");
const dates = require("../src/planning/dates");
const store = require("../src/planning/store");
const planning = require("../src/planning/planning");
const command = require("../src/commands/session");
const event = require("../src/events/planningInteractions");
const { sessionMessage } = require("../src/planning/view");

const NOW = Date.parse("2026-12-24T23:30:00Z"); // 25 décembre, 0 h 30 à Paris
const HOUR = 3600_000;
const shown = (payload) => JSON.stringify(payload.components.map((c) => c.toJSON()));

test("dates : comprises à l'heure de Paris", () => {
    const d = (text) => { const x = dates.parseDate(text, NOW); return x && `${x.year}-${x.month}-${x.day}`; };
    assert.equal(d("aujourd'hui"), "2026-12-25");
    assert.equal(d("Demain"), "2026-12-26");
    assert.equal(d("samedi"), "2026-12-26");
    assert.equal(d("31/12"), "2026-12-31");
    assert.equal(d("02/01"), "2027-1-2");
    assert.equal(d("24/12/2026"), "2026-12-24");
    assert.equal(d("vendredi 1er janvier"), "2027-1-1");
    assert.equal(d("14 février"), "2027-2-14");
    for (const bad of ["31/02", "12/13", "bientôt", "", "5 brumaire"]) assert.equal(d(bad), null, bad);
    for (const c of dates.suggestDates("", NOW)) assert.ok(dates.parseDate(c.value, NOW));
});

test("heures : formats courants, été et hiver", () => {
    assert.deepEqual(dates.parseTime("21h"), { hour: 21, minute: 0 });
    assert.deepEqual(dates.parseTime("21:30"), { hour: 21, minute: 30 });
    assert.deepEqual(dates.parseTime("9 h 05"), { hour: 9, minute: 5 });
    for (const bad of ["25h", "21h75", "soir"]) assert.equal(dates.parseTime(bad), null);
    const at = (month) => new Date(dates.fromParis({ year: 2026, month, day: 10 }, { hour: 21, minute: 0 })).toISOString();
    assert.equal(at(12), "2026-12-10T20:00:00.000Z");
    assert.equal(at(7), "2026-07-10T19:00:00.000Z");
    assert.ok(dates.suggestTimes("").length <= 25);
});

function world() {
    const w = { sent: [], edits: [], logs: [], failSend: false };
    const channel = {
        send: async (p) => {
            if (w.failSend) throw new Error("Missing Access");
            if (p.embeds) return w.logs.push(p);
            w.sent.push(p);
            return { id: `M${w.sent.length}` };
        },
        messages: { edit: async (id, p) => { await new Promise((r) => setTimeout(r, 5)); w.edits.push({ id, p }); } }
    };
    w.client = {
        config: { roles: { gerantSession: "GS", moderateur: "MO", respStaff: "RS", admin: "AD" }, channels: { logs: "LOGS" }, api: {} },
        channels: { fetch: async () => channel }
    };
    w.interaction = (userId, { role, administrator = false, options = {}, customId, mention = null } = {}) => {
        const i = {
            client: w.client, channelId: "C", customId, out: [],
            user: { id: userId, tag: userId, toString: () => `<@${userId}>`, displayAvatarURL: () => null },
            guild: { id: "G", ownerId: "OWNER" },
            memberPermissions: new PermissionsBitField(administrator ? "Administrator" : []),
            member: { roles: { cache: new Collection(role ? [[role, { id: role }]] : []) } },
            options: { getString: (k) => options[k] ?? null, getRole: () => mention },
            isAutocomplete: () => false, isButton: () => Boolean(customId),
            deferReply: async () => { i.deferred = true; i.ephemeral = true; },
            deferUpdate: async () => { i.deferred = true; i.ephemeral = false; }
        };
        for (const how of ["reply", "editReply", "followUp", "update"]) i[how] = async (p) => { i.replied = true; i.out.push(shown(p)); };
        return i;
    };
    w.click = async (userId, customId, who = {}) => {
        const i = w.interaction(userId, { ...who, customId });
        await event.execute(w.client, i);
        return i;
    };
    w.announce = async (who = { role: "GS" }, options = { date: "31/12/2099", heure: "21h" }) => {
        const i = w.interaction("BOSS", { ...who, options });
        await command.execute(i);
        return i;
    };
    w.lastId = () => /planning_present:(\d+)/.exec(shown(w.sent.at(-1)))[1];
    return w;
}

test("droits : gérant session, modérateur à admin, administrateur et propriétaire ; personne d'autre", async () => {
    const w = world();
    for (const who of [{ role: "GS" }, { role: "MO" }, { role: "RS" }, { role: "AD" }, { administrator: true }]) await w.announce(who);
    assert.equal(w.sent.length, 5);
    assert.ok(planning.canManage(w.interaction("OWNER")));
    const refused = await w.announce({ role: "AUTRE" });
    assert.match(refused.out[0], /réservée/);
    assert.equal(w.sent.length, 5);
    assert.equal(w.logs.length, 5);
});

test("annonce : saisie refusée, notification seulement si demandée, rien en base si l'envoi échoue", async () => {
    const w = world();
    assert.match((await w.announce(undefined, { date: "bof", heure: "21h" })).out[0], /cette date/);
    assert.match((await w.announce(undefined, { date: "demain", heure: "tard" })).out[0], /cette heure/);
    assert.match((await w.announce(undefined, { date: "01/01/2020", heure: "21h" })).out[0], /déjà passée/);
    assert.equal(w.sent.length, 0);

    const options = { date: "demain", heure: "21h", message: "@everyone <@&99>" };
    await w.announce({ role: "GS" }, options);
    assert.deepEqual(w.sent[0].allowedMentions, { roles: [] });
    await w.announce({ role: "GS", mention: { id: "55" } }, options);
    assert.deepEqual(w.sent[1].allowedMentions, { roles: ["55"] });
    await w.announce({ role: "GS", mention: { id: "G" } }, options);
    assert.deepEqual(w.sent[2].allowedMentions, { parse: ["everyone"] });

    const id = Number(w.lastId());
    w.failSend = true;
    assert.match((await w.announce()).out[0], /pas pu partir/);
    assert.equal(store.find(id + 1), null);
});

test("votes : listes à jour, changement d'avis, votes simultanés regroupés", async () => {
    const w = world();
    await w.announce();
    const id = w.lastId();
    await Promise.all(Array.from({ length: 20 }, (_, n) => w.click(`10${n}`, `planning_present:${id}`)));
    assert.ok(w.edits.length <= 3, `${w.edits.length} modifications`);
    assert.match(shown(w.edits.at(-1).p), /Présents : 20/);
    assert.deepEqual(w.edits.at(-1).p.allowedMentions, { parse: [] });

    await w.click("100", `planning_absent:${id}`);
    const card = shown(w.edits.at(-1).p);
    assert.match(card, /Présents : 19/);
    assert.match(card, /Absents : 1\\n<@100>/);

    const before = w.edits.length;
    assert.match((await w.click("100", `planning_absent:${id}`)).out[0], /déjà noté/);
    assert.equal(w.edits.length, before);
});

test("annulation : réservée, confirmée, puis votes clos", async () => {
    const w = world();
    await w.announce();
    const id = w.lastId();
    assert.match((await w.click("1", `planning_cancel:${id}`)).out[0], /Seuls les gérants/);
    await w.click("1", `planning_cancel_yes:${id}`);
    assert.equal(store.find(id).status, "open");
    assert.match((await w.click("2", `planning_cancel:${id}`, { role: "MO" })).out[0], /planning_cancel_yes/);
    assert.equal(store.find(id).status, "open");
    await w.click("2", `planning_cancel_yes:${id}`, { role: "MO" });
    const card = shown(w.edits.at(-1).p);
    assert.match(card, /annulée/);
    assert.doesNotMatch(card, /planning_/);
    assert.match((await w.click("1", `planning_present:${id}`)).out[0], /votes sont clos/);
});

test("début : la carte change toute seule et les boutons partent", async () => {
    const w = world();
    await w.announce();
    const id = Number(w.lastId());
    const { starts_at: startsAt } = store.find(id);
    await planning.startDue(w.client, startsAt - HOUR);
    assert.equal(store.find(id).status, "open");
    await planning.startDue(w.client, startsAt);
    assert.equal(store.find(id).status, "started");
    const card = w.edits.map((e) => shown(e.p)).at(-1);
    assert.match(card, /a commencé/);
    assert.doesNotMatch(card, /planning_/);
});

test("carte : reste dans les limites de Discord avec 600 votes et des textes au maximum", async () => {
    const s = store.create({ channelId: "C", title: "*".repeat(80), note: "n".repeat(600), startsAt: Date.now() + HOUR, createdBy: "123456789012345678901" });
    for (let n = 0; n < 600; n += 1) store.vote(s.id, String(1234567890123456000n + BigInt(n)), n % 2 ? "present" : "absent");
    const box = (await sessionMessage(s)).components[0].toJSON();
    const total = box.components.filter((c) => c.type === 10).reduce((sum, c) => sum + c.content.length, 0);
    assert.ok(total <= 4000, `${total} caractères`);
    assert.match(JSON.stringify(box), /de plus/);
});
