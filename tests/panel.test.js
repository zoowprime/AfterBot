// Tests du panel After Story (/api/panel) : node --test tests/
process.env.DATABASE_PATH = ":memory:";
const test = require("node:test");
const assert = require("node:assert");
const crypto = require("crypto");
const { db } = require("../src/database/db");
const bank = require("../src/economy/bank");
const inv = require("../src/inventory/inventory");
const company = require("../src/company/company");
const { createApiServer } = require("../src/api/server");

// Annuaire Discord simulé : tout le monde est whitelisté sauf "NOWL" et les "STAFF_…" ;
// grades staff : MOD (modérateur), RESP (resp. staff), ADM (admin)
const GRADES = { MOD: "moderateur", RESP: "respStaff", ADM: "admin", STAFF_MOD: "moderateur" };
const fakeMember = (id) => ({ id, username: id.toLowerCase(), displayName: `Pseudo ${id}`, avatar: null, roles: new Set() });
const client = {
    config: { discord: { clientId: "1" }, api: { port: 0, phoneUrl: "http://localhost:5173", clientSecret: "x" } },
    panelDirectory: {
        isWhitelisted: async (id) => id !== "NOWL" && !id.startsWith("STAFF_"),
        staffGrade: async (id) => GRADES[id] || null,
        member: async (id) => fakeMember(id),
        search: async (q) => (q === "pseudo-r1" ? [fakeMember("R1")] : [])
    }
};
// Ban Discord simulé
const moderationFake = {
    allowed: true,
    bans: new Map(),
    async banOf(id) { return this.bans.has(id) ? { reason: this.bans.get(id).reason } : null; },
    async check() {
        if (!this.allowed) throw new (require("../src/staff/panelStaff").StaffError)("AfterBot n'a pas la permission « Bannir des membres ».");
    },
    async ban(id, options) {
        await this.check();
        if (this.bans.has(id)) throw new (require("../src/staff/panelStaff").StaffError)("Ce joueur est déjà banni du serveur.");
        this.bans.set(id, options);
    },
    async unban(id) {
        const old = await this.banOf(id);
        if (!old) throw new (require("../src/staff/panelStaff").StaffError)("Pas banni.");
        this.bans.delete(id);
        return old;
    },
    async list() { return [...this.bans.keys()].map((id) => ({ id, username: id, avatar: null, reason: this.bans.get(id).reason })); }
};
client.panelModeration = moderationFake;
let server, base;

function login(discordId) {
    const token = crypto.randomBytes(8).toString("hex");
    db.prepare("INSERT INTO sessions (token_hash, discord_id, expires_at) VALUES (?, ?, ?)")
        .run(crypto.createHash("sha256").update(token).digest("hex"), discordId, Date.now() + 60000);
    require("../src/session/presence").checkIn(discordId); // le joueur est pointé « en jeu »
    return `ap_session=${token}`;
}

async function post(cookie, url, body) {
    const res = await fetch(base + url, {
        method: "POST",
        headers: { cookie, "content-type": "application/json", origin: "http://localhost:5173" },
        body: JSON.stringify(body)
    });
    return { status: res.status, body: await res.json() };
}

async function get(cookie, url) {
    const res = await fetch(base + url, { headers: { cookie } });
    const type = res.headers.get("content-type") || "";
    return { status: res.status, type, body: type.includes("json") ? await res.json() : null };
}

test.before(async () => {
    server = createApiServer(client).listen(0);
    await new Promise((r) => server.once("listening", r));
    base = `http://127.0.0.1:${server.address().port}`;
});
test.after(() => server.close());

test("panel : sans connexion => 401", async () => {
    assert.equal((await get("", "/api/panel/me")).status, 401);
    assert.equal((await get("", "/api/panel/inventory")).status, 401);
});

test("panel : sans le rôle whitelist => 403, même connecté", async () => {
    const c = login("NOWL");
    const r = await get(c, "/api/panel/me");
    assert.equal(r.status, 403);
    assert.equal(r.body.code, "not_whitelisted");
    assert.equal((await post(c, "/api/panel/character", {})).status, 403);
});

test("panel : whitelisté sans téléphone ni personnage", async () => {
    const c = login("NEW");
    const me = (await get(c, "/api/panel/me")).body;
    assert.deepEqual([me.character, me.phone, me.account], [null, null, null]);
    // Le téléphone reste fermé sans /telephone
    assert.equal((await get(c, "/api/me")).status, 401);
});

test("panel : joueur sans personnage", async () => {
    const p = bank.createPlayer({ discordId: "P1", firstName: "Sam", lastName: "Cole" }).player;
    const c = login("P1");
    const me = (await get(c, "/api/panel/me")).body;
    assert.equal(me.character, null);
    assert.equal(me.phone, p.phone_number);
    assert.equal(me.company, null);
    assert.equal(me.account.unlocked, false);
    assert.equal(me.account.currentBalance, null);
    const bag = (await get(c, "/api/panel/inventory")).body;
    // Seulement son téléphone
    assert.deepEqual([bag.items.map((i) => i.icon), bag.weight, bag.cash], [["afterphone"], 200, 0]);
});

test("panel : personnage, inventaire, entreprise, icônes", async () => {
    bank.createPlayer({ discordId: "P2", firstName: "Ana", lastName: "Diaz" });
    inv.createCharacter({ discordId: "P2", firstName: "Ana", lastName: "Diaz", nationality: "Américaine",
        sex: "Femme", birthplace: "Vice City", age: 28, photo: null });
    inv.staffAdd({ discordId: "P2", itemId: "pain", quantity: 3 });
    inv.staffAdd({ discordId: "P2", itemId: "argent", quantity: 500 });
    company.createCompany({ bossId: "P2", name: "Garage Diaz", staffId: "S" });
    bank.setBuckmeUnlocked("P2", true);
    const c = login("P2");

    const me = (await get(c, "/api/panel/me")).body;
    assert.equal(me.character.firstName, "Ana");
    assert.deepEqual(me.company, { id: me.company.id, name: "Garage Diaz", role: "boss" });
    assert.equal(me.account.currentBalance, 0);
    assert.equal(me.cash, 500);

    const bag = (await get(c, "/api/panel/inventory")).body;
    assert.deepEqual(bag.items.map((i) => i.itemId.split(":")[0]), ["carte_identite", "permis", "pain", "argent", "afterphone"]);
    const pain = bag.items.find((i) => i.itemId === "pain");
    assert.deepEqual([pain.name, pain.quantity, pain.weight], ["Pain", 3, 750]);
    assert.equal(bag.weight, 960);
    assert.equal(bag.maxWeight, inv.MAX_WEIGHT);
    assert.equal(bag.cash, 500);

    const icon = await get(c, "/api/panel/icons/pain.png");
    assert.equal(icon.status, 200);
    assert.match(icon.type, /image\/png/);
    assert.equal((await get(c, "/api/panel/icons/..%2F..%2Fpackage.json")).status, 404);
    assert.equal((await get(c, "/api/panel/icons/inconnu")).status, 404);
});

test("panel : création du personnage (mêmes règles que /personnage)", async () => {
    const { createCanvas } = require("@napi-rs/canvas");
    const canvas = createCanvas(60, 80);
    canvas.getContext("2d").fillRect(0, 0, 60, 80);
    const photo = `data:image/png;base64,${(await canvas.encode("png")).toString("base64")}`;
    const input = { firstName: "  léa ", lastName: "moreau", sex: "Femme", age: 24, nationality: "française", birthplace: "vice city" };
    const c = login("C1");

    // Champs invalides : refusés avec un message clair
    let r = await post(c, "/api/panel/character", { ...input, age: 12, photo });
    assert.equal(r.status, 400); assert.match(r.body.error, /âge/);
    r = await post(c, "/api/panel/character", { ...input, sex: "?", photo });
    assert.equal(r.status, 400);
    r = await post(c, "/api/panel/character", input);
    assert.equal(r.status, 400); assert.match(r.body.error, /photo/);

    // Aperçu : les vraies images, rien d'enregistré
    r = await post(c, "/api/panel/character/preview", { ...input, photo });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.match(r.body.idCard, /^data:image\/webp;base64,/);
    assert.equal(inv.getCharacter("C1"), null);

    r = await post(c, "/api/panel/character", { ...input, photo });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.character.firstName, "Léa");
    assert.equal(r.body.character.birthplace, "Vice city");

    // Une seule fois
    r = await post(c, "/api/panel/character", { ...input, photo });
    assert.equal(r.status, 400); assert.match(r.body.error, /déjà créé/);

    // Papiers dans l'inventaire, avec leur image
    const bag = (await get(c, "/api/panel/inventory")).body;
    const card = bag.items.find((i) => i.itemId === "carte_identite");
    assert.ok(card.image);
    const img = await get(c, card.image);
    assert.equal(img.status, 200); assert.match(img.type, /image\/webp/);
    assert.equal((await get(c, "/api/panel/documents/autre")).status, 404);
});

test("accès panel : rôle whitelist lu sur le serveur Discord", async () => {
    const { createWhitelistCheck } = require("../src/api/panelAccess");
    const members = { A: ["WL"], B: ["autre"] };
    let calls = 0;
    const fake = {
        config: { discord: { guildId: "G" }, roles: { whitelist: "WL" } },
        guilds: {
            fetch: async () => ({
                members: {
                    fetch: async ({ user }) => {
                        calls += 1;
                        if (!members[user]) throw Object.assign(new Error("Unknown Member"), { code: 10007 });
                        return { roles: { cache: new Set(members[user]) } };
                    }
                }
            })
        }
    };
    const check = createWhitelistCheck(fake);
    assert.equal(await check("A"), true);
    assert.equal(await check("B"), false);
    assert.equal(await check("C"), false, "pas sur le serveur");
    assert.equal(await check("A"), true);
    assert.equal(calls, 3, "résultat gardé en mémoire");
    // Sans ROLE_WHITELIST : personne n'entre
    const noRole = createWhitelistCheck({ ...fake, config: { discord: { guildId: "G" }, roles: {} } });
    assert.equal(await noRole("A"), false);
});

// ---------- Étape 4 : actions d'inventaire et staff ----------

function makeCharacter(id, firstName, lastName) {
    inv.createCharacter({ discordId: id, firstName, lastName, nationality: "Américaine",
        sex: "Homme", birthplace: "Vice City", age: 30, photo: null });
}
const slotOf = (id, itemId) => inv.getSlots(id).find((s) => s.item_id === itemId);

test("panel : donner, jeter, utiliser, récupérer", async () => {
    makeCharacter("G1", "Tom", "Ray");
    makeCharacter("R1", "Mia", "Wong");
    makeCharacter("NOWL2", "X", "Y"); // pas de souci : whitelisté (seul "NOWL" ne l'est pas)
    inv.staffAdd({ discordId: "G1", itemId: "pain", quantity: 5 });
    inv.staffAdd({ discordId: "G1", itemId: "argent", quantity: 300 });
    const c = login("G1");

    // Liste des joueurs : pas soi-même ; recherche par nom RP ou pseudo Discord
    let r = await get(c, "/api/panel/players");
    assert.equal(r.status, 200);
    assert.ok(r.body.players.some((p) => p.id === "R1"));
    assert.ok(!r.body.players.some((p) => p.id === "G1"));
    assert.deepEqual((await get(c, "/api/panel/players?q=wong")).body.players.map((p) => p.id), ["R1"]);
    const byDiscord = (await get(c, "/api/panel/players?q=pseudo-r1")).body.players[0];
    assert.deepEqual([byDiscord.id, byDiscord.rpName, byDiscord.displayName], ["R1", "Mia Wong", "Pseudo R1"]);

    // Donner 2 pains et 100 $
    r = await post(c, "/api/panel/inventory/give", { slotId: slotOf("G1", "pain").id, quantity: 2, toId: "R1" });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(inv.countOf("R1", "pain"), 2);
    assert.equal(inv.countOf("G1", "pain"), 3);
    r = await post(c, "/api/panel/inventory/give", { slotId: slotOf("G1", "argent").id, quantity: 100, toId: "R1" });
    assert.equal(r.status, 200);
    assert.equal(inv.countOf("R1", "argent"), 100);
    assert.equal(r.body.inventory.cash, 200);

    // Changer de case : la place demandée revient dans l'inventaire ; case ou objet impossible refusé
    r = await post(c, "/api/panel/inventory/move", { slotId: slotOf("G1", "pain").id, to: 11 });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.inventory.items.find((i) => i.itemId === "pain").cell, 11);
    assert.equal((await post(c, "/api/panel/inventory/move", { slotId: slotOf("G1", "pain").id, to: 99 })).status, 400);
    assert.equal((await post(c, "/api/panel/inventory/move", { slotId: slotOf("R1", "pain").id, to: 3 })).status, 400);
    assert.equal((await post(c, "/api/panel/inventory/bag/move", { bagSlotId: 1, to: 0 })).status, 400, "pas de sac porté");

    // Papiers : ni donnés ni jetés ; soi-même et joueur sans personnage refusés
    const card = slotOf("G1", "carte_identite").id;
    assert.equal((await post(c, "/api/panel/inventory/give", { slotId: card, toId: "R1" })).status, 400);
    assert.equal((await post(c, "/api/panel/inventory/drop", { slotId: card })).status, 400);
    assert.equal((await post(c, "/api/panel/inventory/give", { slotId: slotOf("G1", "pain").id, quantity: 1, toId: "G1" })).status, 400);
    assert.equal((await post(c, "/api/panel/inventory/give", { slotId: slotOf("G1", "pain").id, quantity: 1, toId: "NOPERSO" })).status, 400);
    // Pas plus que ce qu'on a
    assert.equal((await post(c, "/api/panel/inventory/give", { slotId: slotOf("G1", "pain").id, quantity: 99, toId: "R1" })).status, 400);
    // Objet d'un autre joueur : introuvable
    assert.equal((await post(c, "/api/panel/inventory/drop", { slotId: slotOf("R1", "pain").id, quantity: 1 })).status, 400);

    // Utiliser 1 pain
    r = await post(c, "/api/panel/inventory/use", { slotId: slotOf("G1", "pain").id });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(inv.countOf("G1", "pain"), 2);

    // Renommer : le joueur voit son nom et le vrai nom à part ; un nom vide remet l'original
    r = await post(c, "/api/panel/inventory/rename", { from: "inv", id: slotOf("G1", "pain").id, name: "Pain maison" });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const bread = r.body.inventory.items.find((i) => i.itemId === "pain");
    assert.deepEqual([bread.name, bread.label, bread.realName], ["Pain maison", "Pain maison", inv.getSlots("R1").find((s) => s.item_id === "pain").item.name]);
    assert.equal((await post(c, "/api/panel/inventory/rename", { from: "inv", id: slotOf("R1", "pain").id, name: "Volé" })).status, 400);
    assert.equal((await post(c, "/api/panel/inventory/rename", { from: "inv", id: slotOf("G1", "pain").id, name: "" })).body.inventory.items.find((i) => i.itemId === "pain").label, "");

    // Jeter puis récupérer
    r = await post(c, "/api/panel/inventory/drop", { slotId: slotOf("G1", "pain").id, quantity: 2 });
    assert.equal(r.status, 200);
    assert.equal(inv.countOf("G1", "pain"), 0);
    assert.equal(r.body.inventory.drops.length, 1);
    r = await post(c, "/api/panel/inventory/recover", { dropId: r.body.inventory.drops[0].id });
    assert.equal(r.status, 200);
    assert.equal(inv.countOf("G1", "pain"), 2);
    assert.equal((await post(c, "/api/panel/inventory/recover", { dropId: 9999 })).status, 400);
});

test("staff : onglet et routes selon le grade", async () => {
    const player = login("P2");
    assert.equal((await get(player, "/api/panel/me")).body.staff, null);
    assert.equal((await get(player, "/api/panel/staff/players")).status, 403);

    const mod = login("MOD");
    const me = (await get(mod, "/api/panel/me")).body;
    assert.equal(me.staff.grade, "moderateur");
    assert.deepEqual(me.staff.can, { players: true, inventory: true, phone: true, map: true, hall: true, bank: false, company: false, ban: false });
    assert.equal((await get(mod, "/api/panel/staff/players/P2")).status, 200);
    assert.equal((await post(mod, "/api/panel/staff/players/P2/bank/buckme", { open: true })).status, 403);
    assert.equal((await post(mod, "/api/panel/staff/players/P2/ban", { reason: "test" })).status, 403);

    const adm = login("ADM");
    assert.deepEqual(Object.values((await get(adm, "/api/panel/me")).body.staff.can), [true, true, true, true, true, true, true, true]);

    // Staff sans rôle whitelist : entre quand même
    assert.equal((await get(login("STAFF_MOD"), "/api/panel/me")).status, 200);
});

test("staff : fiche joueur, inventaire staff, reset personnage", async () => {
    const mod = login("MOD");
    let r = await get(mod, "/api/panel/staff/players?q=diaz");
    assert.ok(r.body.players.some((p) => p.id === "P2"));
    r = await get(mod, "/api/panel/staff/players/P2");
    assert.equal(r.body.character.fullName, "Ana Diaz");
    assert.ok(r.body.phone.number);
    assert.ok(r.body.inventory.items.length > 0);
    assert.equal(r.body.inventory.items.find((i) => i.document).image, null, "pas d'image de papiers pour le staff");

    // Motif obligatoire
    assert.equal((await post(mod, "/api/panel/staff/players/P2/inventory/add", { itemId: "pain", quantity: 2 })).status, 400);
    r = await post(mod, "/api/panel/staff/players/P2/inventory/add", { itemId: "pain", quantity: 2, motif: "remboursement" });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(inv.countOf("P2", "pain"), 5);
    assert.equal((await post(mod, "/api/panel/staff/players/P2/inventory/add", { itemId: "carte_identite", quantity: 1, motif: "test" })).status, 400);
    r = await post(mod, "/api/panel/staff/players/P2/inventory/remove", { itemId: "pain", quantity: 1, motif: "erreur" });
    assert.equal(r.status, 200);
    assert.equal(inv.countOf("P2", "pain"), 4);

    const catalogue = (await get(mod, "/api/panel/staff/catalogue")).body.items;
    assert.ok(catalogue.some((i) => i.id === "pain"));
    assert.ok(!catalogue.some((i) => i.id === "carte_identite"));
    // Chaque objet est rangé dans une catégorie affichée au staff
    const groups = (await get(mod, "/api/panel/staff/catalogue")).body.groups;
    const shown = new Map(groups.flatMap((g) => g.categories).map((c) => [c.id, c.count]));
    for (const id of new Set(catalogue.map((i) => i.categoryId))) {
        assert.equal(shown.get(id), catalogue.filter((i) => i.categoryId === id).length, id);
    }

    r = await post(mod, "/api/panel/staff/players/P2/inventory/clear", { motif: "wipe" });
    assert.equal(r.status, 200);
    assert.deepEqual(inv.getSlots("P2").map((s) => s.item_id.split(":")[0]), ["carte_identite", "permis", "afterphone"]);

    r = await post(mod, "/api/panel/staff/players/P2/character/reset", { motif: "nouveau perso" });
    assert.equal(r.status, 200);
    assert.equal(inv.getCharacter("P2"), null);

    // Historique
    const history = (await get(mod, "/api/panel/staff/history?target=P2")).body.actions;
    assert.deepEqual(history.map((h) => h.action), ["character_reset", "inventory_clear", "inventory_remove", "inventory_add"]);
    assert.equal(history[0].staffName, "Pseudo MOD");
});

test("staff : banque et reset du téléphone", async () => {
    bank.createPlayer({ discordId: "B1", firstName: "Leo", lastName: "Hart" });
    const resp = login("RESP");
    let r = await post(resp, "/api/panel/staff/players/B1/bank/savings", { open: true });
    assert.equal(r.status, 400, "Buckme d'abord");
    assert.equal((await post(resp, "/api/panel/staff/players/B1/bank/buckme", { open: true })).status, 200);
    assert.equal(bank.getPlayer("B1").buckme_unlocked, 1);
    r = await post(resp, "/api/panel/staff/players/B1/bank/move", { credit: true, amount: "150,50", reason: "salaire" });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(bank.getPlayer("B1").current_balance, 15050);
    assert.equal((await post(resp, "/api/panel/staff/players/B1/bank/move", { credit: false, amount: 1000 })).status, 400);
    r = await post(resp, "/api/panel/staff/players/B1/bank/pro", { name: "Hart Corp" });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.match(r.body.code, /^\d{6}$/, "MP impossible en test : le code est montré au staff");
    assert.equal(bank.getCompanyFor("B1").role, "boss");
    r = await post(resp, "/api/panel/staff/players/B1/bank/pro-code", {});
    assert.equal(r.status, 200);

    // Patron : reset du téléphone refusé (même règle que /reset-telephone)
    const mod = login("MOD");
    r = await post(mod, "/api/panel/staff/players/B1/phone/reset", { motif: "test" });
    assert.equal(r.status, 400);
    bank.createPlayer({ discordId: "B2", firstName: "Zoe", lastName: "Kim" });
    r = await post(mod, "/api/panel/staff/players/B2/phone/reset", { motif: "test reset" });
    assert.equal(r.status, 200);
    assert.equal(bank.getPlayer("B2"), null);
});

test("staff : vrai ban Discord, motif obligatoire, réversible", async () => {
    makeCharacter("V1", "Kai", "Lee");
    const resp = login("RESP");

    assert.equal((await post(resp, "/api/panel/staff/players/V1/ban", { reason: "" })).status, 400, "motif obligatoire");
    assert.equal((await post(resp, "/api/panel/staff/players/RESP/ban", { reason: "moi" })).status, 400, "pas soi-même");
    assert.equal((await post(resp, "/api/panel/staff/players/ADM/ban", { reason: "grade" })).status, 400, "grade supérieur");
    assert.equal((await post(resp, "/api/panel/staff/players/RESP/ban", { reason: "grade" })).status, 400);
    assert.equal((await post(login("MOD"), "/api/panel/staff/players/V1/ban", { reason: "modo" })).status, 403, "modérateur : pas de ban");

    // Bot sans permission : message clair, personne n'est banni
    moderationFake.allowed = false;
    let r = await post(resp, "/api/panel/staff/players/V1/ban", { reason: "triche" });
    assert.equal(r.status, 400);
    assert.match(r.body.error, /Bannir des membres/);
    assert.equal(moderationFake.bans.size, 0);
    moderationFake.allowed = true;

    r = await post(resp, "/api/panel/staff/players/V1/ban", { reason: "triche au casino", deleteMessageSeconds: 86400 });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual(moderationFake.bans.get("V1"), { reason: "triche au casino | Staff : Pseudo RESP (panel)", deleteMessageSeconds: 86400 });
    assert.equal((await post(resp, "/api/panel/staff/players/V1/ban", { reason: "encore" })).status, 400, "déjà banni");
    // Données gardées, ban visible dans la fiche et la liste
    assert.ok(inv.getCharacter("V1"));
    assert.match((await get(resp, "/api/panel/staff/players/V1")).body.ban.reason, /triche/);
    assert.equal((await get(resp, "/api/panel/staff/bans")).body.bans[0].rpName, "Kai Lee");

    assert.equal((await post(resp, "/api/panel/staff/players/V1/unban", {})).status, 400, "motif obligatoire");
    assert.equal((await post(resp, "/api/panel/staff/players/V1/unban", { motif: "appel accepté" })).status, 200);
    assert.equal(moderationFake.bans.size, 0);
    const history = (await get(resp, "/api/panel/staff/history?target=V1")).body.actions.map((h) => h.action);
    assert.deepEqual(history, ["unban", "ban"]);
});

test("ban Discord : permission du bot et hiérarchie des rôles vérifiées", async () => {
    const { createModeration } = require("../src/api/panelModeration");
    const banned = new Map();
    const role = (position) => ({ position, comparePositionTo: (other) => position - other.position });
    let botPerms = true;
    const members = { LOW: role(1), HIGH: role(9) };
    const guild = {
        ownerId: "OWNER",
        members: {
            me: { permissions: { has: () => botPerms }, roles: { highest: role(5) } },
            fetch: async ({ user }) => {
                if (!members[user]) throw Object.assign(new Error("Unknown Member"), { code: 10007 });
                return { id: user, user: { bot: false }, roles: { highest: members[user] } };
            },
            ban: async (id, options) => { banned.set(id, options); }
        },
        bans: {
            fetch: async ({ user }) => {
                if (!banned.has(user)) throw Object.assign(new Error("Unknown Ban"), { code: 10026 });
                return { reason: banned.get(user).reason };
            },
            remove: async (id) => { banned.delete(id); }
        }
    };
    const mod = createModeration({ config: { discord: { guildId: "G" } }, guilds: { fetch: async () => guild } });

    await assert.rejects(mod.ban("HIGH", { reason: "x" }), /rôle d'AfterBot/);
    botPerms = false;
    await assert.rejects(mod.ban("LOW", { reason: "x" }), /Bannir des membres/);
    botPerms = true;
    await mod.ban("LOW", { reason: "motif", deleteMessageSeconds: 999 });
    assert.equal(banned.get("LOW").deleteMessageSeconds, 0, "durée inconnue => 0");
    await mod.ban("GONE", { reason: "plus sur le serveur" }); // ban par identifiant
    await assert.rejects(mod.ban("LOW", { reason: "x" }), /déjà banni/);
    assert.deepEqual(await mod.unban("LOW", "ok"), { reason: "motif" });
    await assert.rejects(mod.unban("LOW", "ok"), /pas banni/);
});

test("panel : montrer ses papiers à un autre joueur", async () => {
    const c = login("G1");
    const card = slotOf("G1", "carte_identite").id;
    assert.equal((await post(c, "/api/panel/inventory/show", { slotId: slotOf("G1", "pain")?.id || 1, toId: "R1" })).status, 400, "pas un document");
    assert.equal((await post(c, "/api/panel/inventory/show", { slotId: card, toId: "G1" })).status, 400, "pas soi-même");
    let r = await post(c, "/api/panel/inventory/show", { slotId: card, toId: "R1" });
    assert.equal(r.status, 200, JSON.stringify(r.body));

    const viewer = login("R1");
    const shown = (await get(viewer, "/api/panel/shown")).body.shown;
    assert.equal(shown.length, 1);
    assert.equal(shown[0].title, "Carte d'identité de Tom Ray");
    const img = await get(viewer, shown[0].image);
    assert.equal(img.status, 200);
    assert.match(img.type, /image\/webp/);
    // Personne d'autre ne peut voir l'image
    assert.equal((await get(login("P1"), shown[0].image)).status, 404);
    // Fermé : il disparaît
    await post(viewer, `/api/panel/shown/${shown[0].id}/dismiss`, {});
    assert.equal((await get(viewer, "/api/panel/shown")).body.shown.length, 0);
});

test("staff : créer une entreprise RP, reset perso qui la ferme, reset téléphone sans déconnexion", async () => {
    inv.createCharacter({ discordId: "E1", firstName: "Eva", lastName: "Moss", nationality: "Américaine", sex: "Femme", birthplace: "Vice City", age: 30, photo: null });
    const mod = login("MOD");
    const resp = login("RESP");

    // Création : Resp. staff et +
    assert.equal((await post(mod, "/api/panel/staff/players/E1/company/create", { name: "Moss Auto" })).status, 403);
    let r = await post(resp, "/api/panel/staff/players/E1/company/create", { name: "Moss Auto" });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    r = await post(resp, "/api/panel/staff/players/E1/company/create", { name: "Autre" });
    assert.equal(r.status, 400, "déjà patron : erreur lisible");
    r = await get(mod, "/api/panel/staff/players/E1");
    assert.equal(r.body.company.name, "Moss Auto");
    assert.equal(r.body.company.role, "boss");

    // Reset du personnage : l'entreprise est fermée
    r = await post(mod, "/api/panel/staff/players/E1/character/reset", { motif: "nouveau perso" });
    assert.equal(r.status, 200);
    assert.match(r.body.message, /Moss Auto/);
    assert.equal(company.membershipOf("E1"), null);

    // Reset du téléphone : la connexion au panel reste
    bank.createPlayer({ discordId: "E1", firstName: "Eva", lastName: "Moss" });
    const player = login("E1");
    r = await post(mod, "/api/panel/staff/players/E1/phone/reset", { motif: "test" });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    r = await get(player, "/api/panel/me");
    assert.equal(r.status, 200, "toujours connecté au panel");
});

test("staff : entreprise RP en détail, embauche / licenciement et fermeture depuis le panel", async () => {
    for (const [id, first] of [["F1", "Finn"], ["F2", "Gus"], ["F3", "Hal"]]) {
        inv.createCharacter({ discordId: id, firstName: first, lastName: "Lane", nationality: "Américaine", sex: "Homme", birthplace: "Vice City", age: 30, photo: null });
    }
    const mod = login("MOD");
    const resp = login("RESP");
    const created = company.createCompany({ bossId: "F1", name: "Lane Garage", staffId: "RESP" });
    db.prepare("INSERT INTO rp_company_stock (company_id, item_id, quantity) VALUES (?, 'pain', 4)").run(created.id);
    const url = `/api/panel/staff/companies/${created.id}`;

    // Consultation : Modérateur et +
    let r = await get(mod, url);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.name, "Lane Garage");
    assert.equal(r.body.boss.name, "Finn Lane");
    assert.equal(r.body.stock.slots[0].quantity, 4);
    assert.equal(r.body.stock.weight, 1000);
    assert.ok(r.body.logs.some((l) => l.action === "create"));
    assert.equal((await get(mod, "/api/panel/staff/companies/99999")).status, 400);

    // Embauche / licenciement : Resp. staff et +
    assert.equal((await post(mod, `${url}/hire`, { employeeId: "F2" })).status, 403);
    r = await post(resp, `${url}/hire`, { employeeId: "F2" });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal((await post(resp, `${url}/hire`, { employeeId: "F2" })).status, 400, "déjà employé");
    assert.equal((await post(resp, `${url}/hire`, { employeeId: "F1" })).status, 400, "le patron");
    await post(resp, `${url}/hire`, { employeeId: "F3" });
    assert.equal((await get(mod, url)).body.employees.length, 2);
    assert.equal((await post(resp, `${url}/fire`, { employeeId: "F3" })).status, 400, "motif obligatoire");
    r = await post(resp, `${url}/fire`, { employeeId: "F3", motif: "absences" });
    assert.equal(r.status, 200);
    assert.equal(company.membershipOf("F3"), null);

    // Fermeture : nom recopié + motif, stock supprimé, employés licenciés
    assert.equal((await post(mod, `${url}/close`, { motif: "x", confirmName: "Lane Garage" })).status, 403);
    assert.equal((await post(resp, `${url}/close`, { motif: "inactive", confirmName: "Lane" })).status, 400, "mauvais nom");
    assert.equal((await post(resp, `${url}/close`, { confirmName: "lane garage" })).status, 400, "motif obligatoire");
    r = await post(resp, `${url}/close`, { motif: "inactive", confirmName: "lane garage" });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.match(r.body.message, /1 employé/);
    assert.equal(company.getCompany(created.id), undefined);
    assert.equal(company.membershipOf("F1"), null);
    assert.equal(company.membershipOf("F2"), null);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM rp_company_stock WHERE company_id = ?").get(created.id).n, 0);
});
