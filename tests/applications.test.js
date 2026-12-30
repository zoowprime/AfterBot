// Tests des candidatures (accès, formulaire, réponses du staff, rôles, vocal) : node --test tests/applications.test.js
process.env.DATABASE_PATH = ":memory:";
const test = require("node:test");
const assert = require("node:assert");
const crypto = require("crypto");
const { db } = require("../src/database/db");
const { createApiServer } = require("../src/api/server");
const { FORMS, fieldsOf } = require("../src/applications/forms");
const voice = require("../src/events/voiceStateUpdate");

const ROLES = { arrivant: "AR", oralEnCours: "OR", candidatureValidee: "CV", whitelist: "WL", recruteur: "RE", moderateur: "MO", respStaff: "RS", admin: "AD" };
const people = { NEW: ["AR"], NEW2: ["AR"], ORAL: ["OR"], WLIST: ["WL"], RECRUE: ["RE"], MODO: ["MO"], RIEN: [] };
const roles = Object.fromEntries(Object.entries(people).map(([id, list]) => [id, new Set(list)]));
const dms = [];
let dmsClosed = false;
let refuseRole = false;

const guildMember = (id) => ({
    id, user: { id, username: id, tag: id, bot: false, displayAvatarURL: () => null }, nickname: null,
    roles: {
        cache: { has: (r) => roles[id].has(r), keys: () => roles[id].keys() },
        add: async (r) => { if (refuseRole) throw new Error("Missing Permissions"); roles[id].add(r); },
        remove: async (r) => { roles[id].delete(r); }
    }
});
const guild = { members: { fetch: async ({ user }) => { if (!roles[user]) throw Object.assign(new Error("Unknown Member"), { code: 10007 }); return guildMember(user); } } };
const client = {
    config: { roles: ROLES, discord: { clientId: "1", guildId: "G" }, api: { port: 0, phoneUrl: "http://localhost:5173", clientSecret: "x" }, channels: {}, voiceChannels: { entretien: ["V1"] } },
    guilds: { fetch: async () => guild },
    users: { fetch: async (id) => ({ id, tag: id, send: async (p) => { if (dmsClosed) throw new Error("fermés"); dms.push({ id, text: JSON.stringify(p.components[0].toJSON()) }); } }) }
};

let server, base;
const cookies = {};
function login(who) {
    if (!cookies[who]) {
        const token = crypto.randomBytes(8).toString("hex");
        db.prepare("INSERT INTO sessions (token_hash, discord_id, expires_at) VALUES (?, ?, ?)").run(crypto.createHash("sha256").update(token).digest("hex"), who, Date.now() + 600000);
        cookies[who] = `ap_session=${token}`;
    }
    return cookies[who];
}
async function call(who, method, url, body) {
    const res = await fetch(`${base}/api${url}`, { method, headers: { ...(who ? { cookie: login(who) } : {}), "content-type": "application/json", origin: "http://localhost:5173" }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, body: await res.json() };
}
const ok = async (p) => { const r = await p; assert.strictEqual(r.status, 200, JSON.stringify(r.body)); return r.body; };
const refused = async (p, pattern, status = 400) => { const r = await p; assert.strictEqual(r.status, status, JSON.stringify(r.body)); assert.match(r.body.error, pattern); return r.body; };

const sample = (form, extra = {}) => ({ ...Object.fromEntries(fieldsOf(FORMS[form]).map((f) => [f.id,
    f.type === "number" ? Math.max(f.min, 4) : f.type === "choice" ? f.choices[0] : f.type === "agree" ? true : "x".repeat(f.type === "text" ? 10 : Math.max(f.min, 30))])), ...extra });
const candidature = (extra) => sample("candidature", { age: 19, nom: "Vega", prenom: "Tony", ...extra });
const send = (who, answers = candidature(), kind = "candidature") => call(who, "POST", `/portal/applications/${kind}`, { answers });

test.before(async () => {
    server = createApiServer(client).listen(0);
    await new Promise((r) => server.once("listening", r));
    base = `http://127.0.0.1:${server.address().port}`;
});
test.after(() => server.close());

test("règlement : lisible sans connexion, dans l'ordre et mot pour mot", async () => {
    const { rules, minAge } = await ok(call(null, "GET", "/rules"));
    assert.strictEqual(minAge, 17);
    assert.deepStrictEqual(rules.map((r) => r.id), ["mentalite", "general", "civil", "police", "illegal", "groupes", "entreprise", "lexique"]);
    assert.ok(rules.every((r) => r.title && r.emoji && r.pages.every((p) => p.title && p.blocks.length)));
    assert.ok(rules[0].pages[0].blocks[0].includes("culture américaine"));
});

test("accès : l'arrivant n'a que cet espace, un inconnu n'a rien", async () => {
    const me = await ok(call("NEW", "GET", "/portal/me"));
    assert.deepStrictEqual([me.applicant, me.panel, me.review, me.user.label], [true, false, [], "Arrivant"]);
    assert.strictEqual((await ok(call("ORAL", "GET", "/portal/me"))).applicant, true);
    assert.deepStrictEqual((await ok(call("RECRUE", "GET", "/portal/me"))).review, ["candidature"]);
    assert.deepStrictEqual((await ok(call("MODO", "GET", "/portal/me"))).review, ["candidature", "entreprise", "groupe"]);
    await refused(call("RIEN", "GET", "/portal/me"), /serveur Discord/, 403);
    await refused(call(null, "GET", "/portal/me"), /Non connecté/, 401);
    await refused(call("NEW", "GET", "/panel/me"), /whitelisté/, 403);
    await refused(call("NEW", "GET", "/portal/staff"), /staff/, 403);
    await refused(call("WLIST", "GET", "/portal/staff"), /staff/, 403);
    await refused(send("WLIST"), /arrivants/);
});

test("formulaire : 17 ans minimum, background en texte ou lien Google Docs", async () => {
    assert.match((await refused(send("NEW", candidature({ age: 16 })), /réponses/)).fields.age, /17 ans/);
    assert.match((await refused(send("NEW", candidature({ background: "https://exemple.com/x" })), /réponses/)).fields.background, /Google Docs/);
    assert.match((await refused(send("NEW", candidature({ background: "Trop court" })), /réponses/)).fields.background, /200/);
    assert.deepStrictEqual(Object.keys((await refused(send("NEW", {}), /réponses/)).fields).length, fieldsOf(FORMS.candidature).length);
    await refused(send("NEW", candidature(), "constructor"), /inconnu/);
    const me = await ok(send("NEW", candidature({ age: "17", background: "https://docs.google.com/document/d/abc/edit" })));
    assert.deepStrictEqual([me.applications[0].title, me.applications[0].status, me.applications[0].answers.age], ["Tony Vega", "pending", 17]);
    await refused(send("NEW"), /déjà une demande/);
});

test("staff : refus commenté, nouvelle candidature, puis accord avec rôle et message", async () => {
    let { list } = await ok(call("RECRUE", "GET", "/portal/staff"));
    const first = list[0];
    assert.strictEqual(first.username, "NEW");
    await refused(call("RECRUE", "POST", `/portal/staff/${first.id}/decide`, { accept: false }), /Explique/);
    await ok(call("RECRUE", "POST", `/portal/staff/${first.id}/decide`, { accept: false, comment: "Background à développer" }));
    assert.match(dms.at(-1).text, /refusée.*Background à développer/);
    assert.ok(!roles.NEW.has("CV"));

    const again = (await ok(send("NEW"))).applications[0];
    await refused(call("MODO", "POST", `/portal/staff/${first.id}/decide`, { accept: true }), /plus récente/);
    const done = await ok(call("RECRUE", "POST", `/portal/staff/${again.id}/decide`, { accept: true, comment: "Bienvenue" }));
    assert.deepStrictEqual([done.waiting, done.warning], [0, false]);
    assert.ok(roles.NEW.has("CV") && roles.NEW.has("AR"));
    assert.match(dms.at(-1).text, /acceptée.*Bienvenue/);
    await refused(call("MODO", "POST", `/portal/staff/${again.id}/decide`, { accept: true }), /déjà acceptée/);
    await refused(send("NEW"), /déjà acceptée/);
    ({ list } = await ok(call("MODO", "GET", "/portal/staff?status=done")));
    assert.strictEqual(list.length, 2);
    assert.ok(db.prepare("SELECT COUNT(*) AS n FROM staff_actions").get().n >= 2);
});

test("rôle ou message impossible : la réponse est gardée et le staff est prévenu", async () => {
    const id = (await ok(send("NEW2"))).applications[0].id;
    refuseRole = dmsClosed = true;
    const out = await ok(call("MODO", "POST", `/portal/staff/${id}/decide`, { accept: true }));
    refuseRole = dmsClosed = false;
    assert.ok(out.warning);
    assert.match(out.message, /rôle n'a pas pu être donné.*messages privés/s);
    await ok(call("MODO", "POST", `/portal/staff/${id}/role`));
    assert.ok(roles.NEW2.has("CV"));
    // Accord repris : le rôle part aussi
    await ok(call("MODO", "POST", `/portal/staff/${id}/decide`, { accept: false, comment: "Erreur" }));
    assert.ok(!roles.NEW2.has("CV"));
});

test("vocal d'entretien : arrivant et candidature validée partent, arrivant seul revient", async () => {
    const member = guildMember("NEW");
    const state = (channelId) => ({ member, channelId, channel: channelId && { id: channelId } });
    await voice.execute(client, state(null), state("V1"));
    assert.deepStrictEqual([...roles.NEW], ["OR"]);
    const { list } = await ok(call("MODO", "GET", "/portal/staff?status=done"));
    const a = list.find((x) => x.username === "NEW" && x.status === "accepted");
    assert.ok(a.interviewedAt);
    await voice.execute(client, state("V1"), state(null));
    assert.deepStrictEqual([...roles.NEW], ["AR"]);
    await ok(call("RECRUE", "POST", `/portal/staff/${a.id}/role`));
    assert.ok(roles.NEW.has("CV"));
});

test("dossiers : limites des groupes, entreprise après la whitelist, recruteur sans accès", async () => {
    const groupe = (extra) => sample("groupe", { structure: "Motorcycle Club", effectif: 6, ...extra });
    assert.match((await refused(send("WLIST", groupe({ effectif: 7 }), "groupe"), /réponses/)).fields.effectif, /6 membres/);
    assert.match((await refused(send("WLIST", groupe({ structure: "Set", cliques: "" }), "groupe"), /réponses/)).fields.cliques, /Cliques/);
    const id = (await ok(send("WLIST", groupe(), "groupe"))).applications[0].id;
    await refused(send("NEW", sample("entreprise"), "entreprise"), /whitelisté/);
    assert.strictEqual((await ok(call("RECRUE", "GET", "/portal/staff"))).list.length, 0);
    await refused(call("RECRUE", "POST", `/portal/staff/${id}/decide`, { accept: true }), /introuvable/);
    const mine = await ok(call("WLIST", "POST", `/portal/applications/${id}/withdraw`));
    assert.strictEqual(mine.applications[0].status, "withdrawn");
    await refused(call("MODO", "POST", `/portal/staff/${id}/decide`, { accept: true }), /retiré/);
    await ok(send("WLIST", sample("entreprise"), "entreprise"));
});
