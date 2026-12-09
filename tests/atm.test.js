// Tests du distributeur /atm (sans Discord) : node --test tests/
process.env.DATABASE_PATH = ":memory:";
const test = require("node:test");
const assert = require("node:assert");
const crypto = require("crypto");
const { db } = require("../src/database/db");
const bank = require("../src/economy/bank");
const atm = require("../src/economy/atm");
const imperial = require("../src/economy/imperial");
const inv = require("../src/inventory/inventory");
const screens = require("../src/atm/screens");
const { renderPin, renderInterface } = require("../src/atm/render");
const { createApiServer } = require("../src/api/server");

const client = { config: { discord: { clientId: "1" }, api: { port: 0, phoneUrl: "http://localhost:5173", clientSecret: "x" } } };
const staff = { id: "900", name: "Banquier Winchester" };
const A = "701", B = "702";
let server, base;

function login(discordId) {
    const token = crypto.randomBytes(8).toString("hex");
    db.prepare("INSERT INTO sessions (token_hash, discord_id, expires_at) VALUES (?, ?, ?)")
        .run(crypto.createHash("sha256").update(token).digest("hex"), discordId, Date.now() + 60000);
    require("../src/session/presence").checkIn(discordId); // le joueur est pointé « en jeu »
    return `ap_session=${token}`;
}

async function call(cookie, method, url, body) {
    const res = await fetch(base + url, {
        method,
        headers: { cookie, "content-type": "application/json", origin: "http://localhost:5173" },
        body: body ? JSON.stringify(body) : undefined
    });
    return { status: res.status, body: await res.json() };
}

test.before(async () => {
    server = createApiServer(client).listen(0);
    await new Promise((r) => server.once("listening", r));
    base = `http://127.0.0.1:${server.address().port}`;
});
test.after(() => server.close());

test("code ATM : choisi et revu depuis le téléphone", async () => {
    bank.createPlayer({ discordId: A, firstName: "Lenzo", lastName: "Martinez" });
    const c = login(A);
    let r = await call(c, "GET", "/api/atm");
    assert.deepEqual(r.body, { hasPin: false });
    r = await call(c, "POST", "/api/atm/pin", { pin: "12a4" });
    assert.equal(r.status, 400);
    r = await call(c, "POST", "/api/atm/pin", { pin: "4821" });
    assert.deepEqual(r.body, { hasPin: true });
    r = await call(c, "GET", "/api/atm/pin");
    assert.equal(r.body.pin, "4821");
});

test("code ATM : 3 codes faux => distributeur bloqué, un nouveau code le débloque", () => {
    assert.deepEqual(atm.verifyPin(A, "0000"), { ok: false, left: 2, lockedMinutes: 0 });
    assert.equal(atm.verifyPin(A, "1111").left, 1);
    assert.equal(atm.verifyPin(A, "2222").lockedMinutes, atm.LOCK_MINUTES);
    assert.equal(atm.verifyPin(A, "4821").ok, false, "bloqué même avec le bon code");
    assert.ok(atm.lockedMinutes(A) > 0);
    atm.setPin(A, "4821");
    assert.equal(atm.lockedMinutes(A), 0);
    assert.deepEqual(atm.verifyPin(A, "4821"), { ok: true });
});

test("comptes du distributeur : Buckme, Pro et Imperial seulement s'ils sont ouverts", () => {
    assert.deepEqual(bank.atmAccounts(A).map((a) => a.key), []);
    bank.setBuckmeUnlocked(A, true);
    bank.createCompany({ name: "Martinez Auto", ownerId: A });
    imperial.activate({ discordId: A, staff });
    assert.deepEqual(bank.atmAccounts(A).map((a) => a.key), ["buckme", "pro", "imperial"]);

    // Un membre de l'entreprise voit le compte Pro, pas l'Imperial du patron
    bank.createPlayer({ discordId: B, firstName: "Ana", lastName: "Diaz" });
    bank.addMember({ bossId: A, phone: bank.getPlayer(B).phone_number });
    assert.deepEqual(bank.atmAccounts(B).map((a) => a.key), ["pro"]);
});

test("dépôt et retrait sur chaque compte, avec l'historique « ATM »", () => {
    const acc = (key) => bank.atmAccounts(A).find((a) => a.key === key);
    inv.staffAdd({ discordId: A, itemId: "argent", quantity: 10_000 });

    inv.depositCash({ discordId: A, dollars: 4000, account: "pro" });
    assert.equal(acc("pro").row.balance, 4000_00);
    const proTx = bank.getTransactions(acc("pro").row.account_number, "company")[0];
    assert.equal(proTx.type, "atm_deposit");
    assert.equal(proTx.label, "Dépôt ATM");
    assert.equal(proTx.by_role, "boss");

    inv.depositCash({ discordId: A, dollars: 6000, account: "imperial" });
    const r = inv.withdrawCash({ discordId: A, dollars: 2500, account: "imperial" });
    assert.equal(r.cash, 2500);
    assert.equal(acc("imperial").row.balance, 3500_00);
    assert.equal(bank.getTransactions(acc("imperial").row.account_number, "imperial")[0].type, "atm_withdrawal");

    assert.throws(() => inv.withdrawCash({ discordId: A, dollars: 9999, account: "pro" }), /entreprise/);
    assert.throws(() => inv.withdrawCash({ discordId: B, dollars: 1, account: "imperial" }), /Imperial/);
    // Le membre retire sur le compte de l'entreprise
    inv.withdrawCash({ discordId: B, dollars: 1000, account: "pro" });
    assert.equal(acc("pro").row.balance, 3000_00);
    assert.equal(inv.countOf(B, "argent"), 1000);
});

// Discord refuse tout le message si un bouton a un « emoji » qui n'en est pas un (ex. ⏻)
test("boutons et menu : uniquement de vrais emojis", async () => {
    const session = screens.createSession(A);
    session.unlocked = true;
    const screensToCheck = [await screens.pinScreen(session), await screens.accountScreen(session)];
    for (const screen of screensToCheck) {
        for (const row of screen.components) {
            for (const c of row.toJSON().components) {
                const emojis = [c.emoji, ...(c.options || []).map((o) => o.emoji)].filter(Boolean);
                for (const e of emojis) assert.match(e.name, /^\p{Extended_Pictographic}/u, `emoji invalide : ${e.name}`);
            }
        }
    }
});

test("montant tapé dans la fenêtre", () => {
    assert.equal(screens.parseDollars("1 500"), 1500);
    assert.equal(screens.parseDollars("250 $"), 250);
    assert.equal(screens.parseDollars("0"), null);
    assert.equal(screens.parseDollars("12,5"), null);
    assert.equal(screens.parseDollars("2000000"), null);
});

test("images : clavier et écran du compte, pour les 3 thèmes", async () => {
    for (const theme of ["buckme", "pro", "imperial"]) {
        const pin = await renderPin({ theme, filled: 3, message: "Code incorrect", error: true });
        assert.ok(pin.length > 10_000);
    }
    const screen = await renderInterface({
        theme: "imperial", holder: "Lenzo Martinez", accountNumber: "1234567890", balance: 350_000,
        history: bank.getTransactions(bank.atmAccounts(A).find((a) => a.key === "imperial").row.account_number, "imperial", 5),
        cash: 2500, message: "Retrait de 2 500 $ effectué."
    });
    assert.ok(screen.length > 10_000);
});
