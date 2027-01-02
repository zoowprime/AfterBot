// Tests du pointage « En session », de la faim / soif et du verrou RP : node --test tests/
process.env.DATABASE_PATH = ":memory:";
const test = require("node:test");
const assert = require("node:assert");
const crypto = require("crypto");
const { db } = require("../src/database/db");
const bank = require("../src/economy/bank");
const inv = require("../src/inventory/inventory");
const presence = require("../src/session/presence");
const { runSweep } = require("../src/api/panelSessionRoutes");
const { createApiServer } = require("../src/api/server");

const client = {
    config: { discord: { clientId: "1" }, api: { port: 0, phoneUrl: "http://localhost:5173", clientSecret: "x" }, channels: {} },
    panelDirectory: {
        isWhitelisted: async () => true,
        staffGrade: async (id) => (id === "MODO" ? "moderateur" : null),
        member: async (id) => ({ id, username: id, displayName: id, avatar: null, roles: new Set() }),
        search: async () => []
    }
};
let server, base;
// Connexion SANS pointage (le joueur n'est pas encore « en jeu »)
function login(id) {
    const token = crypto.randomBytes(8).toString("hex");
    db.prepare("INSERT INTO sessions (token_hash, discord_id, expires_at) VALUES (?, ?, ?)")
        .run(crypto.createHash("sha256").update(token).digest("hex"), id, Date.now() + 60000);
    return `ap_session=${token}`;
}
async function call(cookie, method, url, body) {
    const res = await fetch(base + url, { method, headers: { cookie, "content-type": "application/json", origin: "http://localhost:5173" }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, body: await res.json() };
}

test.before(async () => {
    server = createApiServer(client).listen(0);
    await new Promise((r) => server.once("listening", r));
    base = `http://127.0.0.1:${server.address().port}`;
    for (const [id, first] of [["ANA", "Ana"], ["MODO", "Modo"], ["NEW", "Neo"]]) {
        bank.createPlayer({ discordId: id, firstName: first, lastName: "Test" });
        if (id !== "NEW") inv.createCharacter({ discordId: id, firstName: first, lastName: "Test", nationality: "Américaine", sex: "Homme", birthplace: "Vice City", age: 30, photo: null });
    }
    inv.addRaw("ANA", "burger", 2);
    inv.addRaw("ANA", "eau", 1);
});
test.after(() => server.close());

test("verrou RP : tout est fermé hors session, sauf l'accueil, le pointage et le Staff", async () => {
    const ana = login("ANA");
    // Ouvert
    assert.equal((await call(ana, "GET", "/api/panel/me")).body.session.active, false);
    assert.equal((await call(ana, "GET", "/api/panel/session")).status, 200);
    assert.equal((await call(ana, "GET", "/api/me")).status, 200);
    // Carte d'identité et permis : la page « Mes papiers » s'ouvre depuis l'accueil
    for (const kind of ["carte_identite", "permis"]) {
        const res = await fetch(`${base}/api/panel/documents/${kind}?v=1`, { headers: { cookie: ana } });
        assert.equal(res.status, 200, `${kind} devrait s'afficher hors session`);
        assert.equal(res.headers.get("content-type"), "image/webp");
        assert.ok((await res.arrayBuffer()).byteLength > 1000);
    }
    assert.equal((await call(ana, "GET", "/api/panel/documents/licence_medecin")).status, 423);
    // Fermé : inventaire, Métiers, Actions, hôpital, banque, téléphone
    for (const [method, url] of [
        ["GET", "/api/panel/inventory"], ["POST", "/api/panel/inventory/use"], ["GET", "/api/panel/jobs"],
        ["GET", "/api/panel/atm"], ["GET", "/api/panel/cards"], ["GET", "/api/panel/care"], ["GET", "/api/panel/players"],
        ["GET", "/api/buckme"], ["GET", "/api/messages"]
    ]) {
        const r = await call(ana, method, url, method === "POST" ? {} : undefined);
        assert.equal(r.status, 423, `${method} ${url} devrait être fermé`);
        assert.equal(r.body.code, "not_in_session");
    }
    // Une future adresse du panel est fermée par défaut
    const rpGate = require("../src/api/rpGate");
    assert.equal(rpGate.isOpen("/api/panel/police"), false);
    assert.equal(rpGate.isOpen("/api/panel/staffeur"), false);
    assert.equal(rpGate.isOpen("/api/panel/staff/bans"), true);
    // Le Staff reste utilisable hors session
    assert.equal((await call(login("MODO"), "GET", "/api/panel/staff/players/ANA")).status, 200);

    // Sans personnage : pas de pointage
    assert.match((await call(login("NEW"), "POST", "/api/panel/session/start", {})).body.error, /personnage/);

    // Pointé : tout s'ouvre
    const start = await call(ana, "POST", "/api/panel/session/start", {});
    assert.equal(start.body.session.active, true);
    assert.equal((await call(ana, "GET", "/api/panel/inventory")).status, 200);
    assert.equal((await call(ana, "GET", "/api/buckme")).status, 200);
    const fiche = await call(login("MODO"), "GET", "/api/panel/staff/players/ANA");
    assert.equal(fiche.body.session.active, true);

    // Je quitte : refermé
    assert.equal((await call(ana, "POST", "/api/panel/session/stop", {})).body.session.active, false);
    assert.equal((await call(ana, "GET", "/api/panel/inventory")).status, 423);
});

test("faim et soif : baissent seulement en session, remontent en mangeant", async () => {
    const t0 = 1_000_000_000_000;
    presence.forget("ANA");
    presence.checkIn("ANA", t0);
    // 30 min : -10 faim, -15 soif
    let s = presence.stateOf("ANA", t0 + 30 * 60_000);
    assert.deepEqual([s.needs.hunger, s.needs.thirst], [90, 85]);
    presence.checkOut("ANA", "manual", t0 + 30 * 60_000);
    // Hors session : rien ne bouge, même 10 h plus tard
    s = presence.stateOf("ANA", t0 + 10 * 3600_000);
    assert.deepEqual([s.needs.hunger, s.needs.thirst], [90, 85]);

    // Manger depuis le panel (en session)
    const ana = login("ANA");
    await call(ana, "POST", "/api/panel/session/start", {});
    const inventory = (await call(ana, "GET", "/api/panel/inventory")).body;
    assert.ok(inventory.needs.hunger <= 90);
    const burger = inventory.items.find((i) => i.itemId === "burger");
    assert.equal(burger.hunger, 45);
    const eat = await call(ana, "POST", "/api/panel/inventory/use", { slotId: burger.id });
    assert.match(eat.body.message, /Faim 100 %/);
    assert.equal(eat.body.inventory.needs.hunger, 100);
    presence.checkOut("ANA");
});

test("« Toujours en jeu ? » : rappel, confirmation, dépointage automatique à l'heure limite", () => {
    const t0 = 2_000_000_000_000;
    presence.forget("ANA");
    presence.checkIn("ANA", t0);
    const P = presence.PROMPT_MS, A = presence.ANSWER_MS;

    assert.equal(presence.stateOf("ANA", t0 + P - 1).asking, false);
    assert.equal(presence.stateOf("ANA", t0 + P).asking, true);
    // Rappel par MP une seule fois
    assert.deepEqual(runSweep({}, t0 + P + 1000).asks.map((a) => a.id), ["ANA"]);
    assert.equal(runSweep({}, t0 + P + 2000).asks.length, 0);
    // Oui : le compteur repart
    presence.confirm("ANA", t0 + P + 60_000);
    assert.equal(presence.stateOf("ANA", t0 + P + 120_000).asking, false);

    // Pas de réponse : dépointé à l'heure limite, la faim s'arrête à ce moment-là
    const t1 = t0 + P + 60_000;
    const out = runSweep({}, t1 + P + A + 3600_000);
    assert.deepEqual(out.ended.map((e) => [e.id, e.at]), [["ANA", t1 + P + A]]);
    assert.equal(presence.isActive("ANA", t1 + P + A + 3600_000), false);
    const minutes = (t1 + P + A - t0) / 60_000;
    assert.equal(presence.stateOf("ANA").needs.hunger, Math.round(100 - minutes / 3));
    assert.throws(() => presence.confirm("ANA"), /Je suis en jeu/);
});

test("alertes : moins de 20 %, puis affaibli à 0 % (visible par l'hôpital), jamais de mort", () => {
    const t0 = 3_000_000_000_000;
    presence.forget("ANA");
    presence.checkIn("ANA", t0);
    const keep = (t) => presence.confirm("ANA", t); // le joueur répond à chaque rappel
    // Soif < 20 % après ~ 2 h 40
    let t = t0;
    for (; t < t0 + 170 * 60_000; t += 30 * 60_000) keep(t);
    let out = runSweep({}, t0 + 170 * 60_000);
    assert.deepEqual(out.low.map((l) => l.id), ["ANA"]);
    assert.equal(runSweep({}, t0 + 171 * 60_000).low.length, 0); // une seule alerte
    // Soif à 0 % après 3 h 20 : affaibli
    keep(t0 + 180 * 60_000);
    out = runSweep({}, t0 + 201 * 60_000);
    assert.deepEqual(out.weakened.map((w) => w.id), ["ANA"]);
    const c = presence.conditionOf("ANA", t0 + 201 * 60_000);
    assert.equal(c.weakened, true);
    assert.equal(c.thirst, 0);
    assert.match(c.label, /Affaibli/);
    assert.equal(presence.isActive("ANA", t0 + 201 * 60_000), true); // toujours en jeu, pas mort

    // Boire : plus affaibli
    presence.nourish("ANA", { thirst: 40 }, t0 + 202 * 60_000);
    assert.equal(presence.conditionOf("ANA", t0 + 202 * 60_000).weakened, false);
    presence.checkOut("ANA", "manual", t0 + 202 * 60_000);
});
