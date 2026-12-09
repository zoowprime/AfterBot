// Tests de l'ATM du panel (Actions → ATM) : node --test tests/
process.env.DATABASE_PATH = ":memory:";
const test = require("node:test");
const assert = require("node:assert");
const crypto = require("crypto");
const { db } = require("../src/database/db");
const bank = require("../src/economy/bank");
const atm = require("../src/economy/atm");
const office = require("../src/economy/bankOffice");
const inv = require("../src/inventory/inventory");
const { createApiServer } = require("../src/api/server");

const client = {
    config: { discord: { clientId: "1" }, api: { port: 0, phoneUrl: "http://localhost:5173", clientSecret: "x" }, channels: {} },
    panelDirectory: {
        isWhitelisted: async () => true,
        staffGrade: async () => null,
        member: async (id) => ({ id, username: id, displayName: id, avatar: null, roles: new Set() }),
        search: async () => []
    }
};
let server, base;
function login(id) {
    const token = crypto.randomBytes(8).toString("hex");
    db.prepare("INSERT INTO sessions (token_hash, discord_id, expires_at) VALUES (?, ?, ?)")
        .run(crypto.createHash("sha256").update(token).digest("hex"), id, Date.now() + 60000);
    require("../src/session/presence").checkIn(id); // le joueur est pointé « en jeu »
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
    for (const [id, first] of [["ANA", "Ana"], ["BOB", "Bob"]]) {
        bank.createPlayer({ discordId: id, firstName: first, lastName: "Test" });
        inv.createCharacter({ discordId: id, firstName: first, lastName: "Test", nationality: "Américaine", sex: "Homme", birthplace: "Vice City", age: 30, photo: null });
    }
    const staff = { id: "STAFF", name: "Staff", access: { role: "directeur", staff: true } };
    office.openAccount(staff, { discordId: "ANA", plan: "buckme" });
    office.moveMoney(staff, { discordId: "ANA", credit: true, amountCents: 5_000_00, note: "Paie" });
    atm.setPin("ANA", "1234");
});
test.after(() => server.close());

test("ATM du panel : code, comptes, retrait, dépôt, historique", async () => {
    const ana = login("ANA");
    assert.equal((await call(ana, "GET", "/api/panel/atm")).body.hasPin, true);
    // Sans code ou compte : refusé ; mauvais code : essais restants
    assert.match((await call(login("BOB"), "POST", "/api/panel/atm/unlock", { pin: "1234" })).body.error, /code ATM/);
    const bad = await call(ana, "POST", "/api/panel/atm/unlock", { pin: "0000" });
    assert.equal(bad.body.left, 2);
    const ok = await call(ana, "POST", "/api/panel/atm/unlock", { pin: "1234" });
    assert.equal(ok.status, 200);
    const sid = ok.body.session;
    assert.equal(ok.body.accounts[0].key, "buckme");
    assert.equal(ok.body.accounts[0].balance, 5_000_00);
    // Retrait : plus que le solde refusé, sinon liquide en poche
    assert.equal((await call(ana, "POST", `/api/panel/atm/${sid}/move`, { account: "buckme", withdraw: true, dollars: 6000 })).status, 400);
    const out = await call(ana, "POST", `/api/panel/atm/${sid}/move`, { account: "buckme", withdraw: true, dollars: 1500 });
    assert.equal(out.status, 200);
    assert.equal(out.body.cash, 1500);
    assert.equal(out.body.accounts[0].balance, 3_500_00);
    // Dépôt : pas plus que le liquide sur soi
    assert.equal((await call(ana, "POST", `/api/panel/atm/${sid}/move`, { account: "buckme", withdraw: false, dollars: 2000 })).status, 400);
    assert.equal((await call(ana, "POST", `/api/panel/atm/${sid}/move`, { account: "buckme", withdraw: false, dollars: 500 })).body.cash, 1000);
    const tx = await call(ana, "GET", `/api/panel/atm/${sid}/transactions?account=buckme`);
    assert.ok(tx.body.transactions.length >= 3);
    // Un autre joueur ne peut pas utiliser la session ; après déconnexion elle expire
    assert.equal((await call(login("BOB"), "GET", `/api/panel/atm/${sid}`)).body.expired, true);
    await call(ana, "POST", `/api/panel/atm/${sid}/logout`);
    assert.equal((await call(ana, "GET", `/api/panel/atm/${sid}`)).body.expired, true);
    // Compte gelé : retrait refusé
    const sid2 = (await call(ana, "POST", "/api/panel/atm/unlock", { pin: "1234" })).body.session;
    office.setFrozen({ id: "STAFF", name: "Staff", access: { role: "directeur", staff: true } }, { discordId: "ANA", frozen: true, note: "Test" });
    assert.match((await call(ana, "POST", `/api/panel/atm/${sid2}/move`, { account: "buckme", withdraw: true, dollars: 10 })).body.error, /gelé/);
});

test("ATM du panel : 3 codes faux bloquent aussi /atm", async () => {
    const ana = login("ANA");
    db.prepare("UPDATE players SET atm_fails = 0, atm_locked_until = 0 WHERE discord_id = 'ANA'").run();
    for (let i = 0; i < 2; i++) await call(ana, "POST", "/api/panel/atm/unlock", { pin: "9999" });
    const locked = await call(ana, "POST", "/api/panel/atm/unlock", { pin: "9999" });
    assert.equal(locked.body.lockedMinutes, 10);
    assert.ok(atm.lockedMinutes("ANA") > 0);
    assert.equal((await call(ana, "POST", "/api/panel/atm/unlock", { pin: "1234" })).status, 400);
});

test("cartes dans le panel (ex-/carte) : infos, paiement, retrait, plafond", async () => {
    const staff = { id: "STAFF", name: "Staff", access: { role: "directeur", staff: true } };
    bank.createPlayer({ discordId: "CID", firstName: "Cid", lastName: "Test" });
    inv.createCharacter({ discordId: "CID", firstName: "Cid", lastName: "Test", nationality: "Américaine", sex: "Homme", birthplace: "Vice City", age: 30, photo: null });
    office.openAccount(staff, { discordId: "CID", plan: "buckme" });
    office.moveMoney(staff, { discordId: "CID", credit: true, amountCents: 20_000_00, note: "Paie" });
    require("../src/economy/bankOfficeCards").issueCard(staff, { discordId: "CID", account: "player" });
    const cid = login("CID");
    const list = await call(cid, "GET", "/api/panel/cards");
    assert.equal(list.body.cards.length, 1);
    const card = list.body.cards[0];
    assert.equal(card.usable, true);
    // Paiement vers le compte de Bob, puis retrait de liquide
    const bob = bank.getPlayer("ANA"); // compte ouvert (gelé : il peut encore recevoir)
    const paid = await call(cid, "POST", "/api/panel/cards/pay", { key: card.key, toAccount: bob.account_number, amount: "150", motif: "Café" });
    assert.equal(paid.status, 200, paid.body.error);
    assert.equal(bank.getPlayer("CID").current_balance, 20_000_00 - 150_00);
    const out = await call(cid, "POST", "/api/panel/cards/withdraw", { key: card.key, dollars: 100 });
    assert.equal(out.status, 200, out.body.error);
    assert.equal(out.body.cash, 100);
    // Au-delà du plafond de retrait de la carte ORIGIN (2 000 $) : refusé ; carte d'un autre : refusée
    assert.equal((await call(cid, "POST", "/api/panel/cards/withdraw", { key: card.key, dollars: 5000 })).status, 400);
    assert.equal((await call(login("BOB"), "POST", "/api/panel/cards/withdraw", { key: card.key, dollars: 10 })).status, 400);
});
