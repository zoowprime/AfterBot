// Tests Buck Me Imperial : accès client, banquier, journal d'audit. node --test tests/
process.env.DATABASE_PATH = ":memory:";
const test = require("node:test");
const assert = require("node:assert");
const crypto = require("crypto");
const { db } = require("../src/database/db");
const bank = require("../src/economy/bank");
const imperial = require("../src/economy/imperial");
const { createApiServer } = require("../src/api/server");
const command = require("../src/commands/imperial");

const client = { config: { discord: { clientId: "1" }, api: { port: 0, phoneUrl: "http://localhost:5173", clientSecret: "x" } } };
let server, base;

function login(discordId) {
    const token = crypto.randomBytes(8).toString("hex");
    db.prepare("INSERT INTO sessions (token_hash, discord_id, expires_at) VALUES (?, ?, ?)")
        .run(crypto.createHash("sha256").update(token).digest("hex"), discordId, Date.now() + 60000);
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

const staff = { id: "900", name: "Banquier Winchester" };

test.before(async () => {
    server = createApiServer(client).listen(0);
    await new Promise((r) => server.once("listening", r));
    base = `http://127.0.0.1:${server.address().port}`;
});
test.after(() => server.close());

test("activation, code, suspension, réactivation, révocation + journal", async () => {
    bank.createPlayer({ discordId: "I1", firstName: "Victoria", lastName: "Winchester" });
    const c = login("I1");

    let r = await call(c, "GET", "/api/imperial");
    assert.deepEqual(r.body, { status: "none", unlocked: false });
    r = await call(c, "POST", "/api/imperial/unlock", { code: "123456" });
    assert.equal(r.status, 400);

    const { code } = imperial.activate({ discordId: "I1", staff, note: "Dossier validé" });
    assert.match(code, /^\d{6}$/);
    assert.throws(() => imperial.activate({ discordId: "I1", staff }), /déjà/);

    r = await call(c, "GET", "/api/imperial");
    assert.deepEqual(r.body, { status: "active", unlocked: false });
    r = await call(c, "POST", "/api/imperial/unlock", { code: code === "000000" ? "111111" : "000000" });
    assert.equal(r.status, 400); assert.match(r.body.error, /Code incorrect/);
    r = await call(c, "POST", "/api/imperial/unlock", { code });
    assert.equal(r.status, 200);
    assert.equal(r.body.unlocked, true);
    assert.equal(r.body.client.holder, "Victoria Winchester");
    assert.equal(r.body.client.advisor, "Banquier Winchester");

    // Suspendu : l'app se referme et le code ne marche plus
    imperial.changeStatus({ discordId: "I1", action: "suspend", staff, note: "Contrôle" });
    r = await call(c, "GET", "/api/imperial");
    assert.deepEqual(r.body, { status: "suspended", unlocked: false });
    r = await call(c, "POST", "/api/imperial/unlock", { code });
    assert.match(r.body.error, /pas actif/);
    assert.throws(() => imperial.changeStatus({ discordId: "I1", action: "suspend", staff }), /Suspendu/);

    imperial.changeStatus({ discordId: "I1", action: "reactivate", staff });
    r = await call(c, "POST", "/api/imperial/unlock", { code });
    assert.equal(r.body.unlocked, true);

    // Nouveau code : l'ancien est refusé, il faut retaper
    const second = imperial.newCode({ discordId: "I1", staff }).code;
    assert.equal((await call(c, "GET", "/api/imperial")).body.unlocked, false);
    assert.equal(imperial.verifyCode("I1", second), true);

    imperial.changeStatus({ discordId: "I1", action: "revoke", staff, note: "Fin de relation" });
    assert.throws(() => imperial.changeStatus({ discordId: "I1", action: "reactivate", staff }), /Révoqué/);
    assert.throws(() => imperial.activate({ discordId: "I1", staff }), /révoqué/);
    assert.equal(imperial.verifyCode("I1", second), false);

    const history = imperial.getHistory("I1");
    assert.deepEqual(history.map((h) => h.action), ["revoke", "new_code", "reactivate", "suspend", "activate"]);
    assert.equal(history[0].old_value, "active");
    assert.equal(history[0].new_value, "revoked");
    assert.equal(history[0].staff_name, "Banquier Winchester");
    assert.equal(history[4].note, "Dossier validé");
});

test("reset du téléphone : l'accès part, le journal reste", () => {
    bank.createPlayer({ discordId: "I2", firstName: "Hugo", lastName: "Stern" });
    imperial.activate({ discordId: "I2", staff });
    bank.resetPlayer("I2");
    assert.equal(imperial.getStatus("I2"), "none");
    assert.equal(imperial.getHistory("I2").length, 1);
});

test("/imperial activer : code en MP, réponse et log", async () => {
    bank.createPlayer({ discordId: "I3", firstName: "Ada", lastName: "Noir" });
    const dms = [];
    const target = {
        id: "I3", username: "ada", tag: "ada", toString: () => "<@I3>",
        displayAvatarURL: () => "https://cdn.discordapp.com/embed/avatars/0.png",
        send: async (m) => dms.push(m)
    };
    const replies = [], logs = [];
    const interaction = {
        user: { id: "900", username: "Banquier", tag: "Banquier", toString: () => "<@900>" },
        member: { displayName: "Banquier" },
        replied: false,
        client: {
            config: { channels: { logs: "LOGS" } },
            channels: { fetch: async () => ({ send: async (m) => logs.push(m) }) }
        },
        options: {
            getUser: () => target,
            getString: () => null,
            getSubcommand: () => "activer"
        },
        reply: async (p) => { interaction.replied = true; replies.push(p); }
    };
    await command.execute(interaction);
    assert.equal(imperial.getStatus("I3"), "active");
    assert.equal(dms.length, 1);
    assert.match(JSON.stringify(dms[0].embeds[0].toJSON()), /\|\|\d{6}\|\|/);
    assert.match(replies[0].embeds[0].toJSON().title, /activé/);
    assert.equal(logs.length, 1);
});

test("compte Imperial séparé : dépôt banquier, virements dans les deux sens, audit", async () => {
    const p = bank.createPlayer({ discordId: "I4", firstName: "Léon", lastName: "Gold" }).player;
    const friend = bank.createPlayer({ discordId: "I5", firstName: "Mia", lastName: "Ray" }).player;
    bank.setBuckmeUnlocked("I4", true); bank.setBuckmeUnlocked("I5", true);
    const { code } = imperial.activate({ discordId: "I4", staff });
    const acc = imperial.getClient("I4").account_number;
    assert.match(acc, /^\d{10}$/);
    assert.notEqual(acc, p.account_number);

    // Dépôt du banquier : solde Imperial seulement, avec trace d'audit
    bank.staffMove({ accountNumber: acc, amountCents: 2_000_000_00, credit: true, staffId: "900", staffName: "Banquier Winchester", reason: "Apport" });
    assert.equal(imperial.getClient("I4").balance, 2_000_000_00); // pas de plafond Imperial
    assert.equal(bank.getPlayer("I4").current_balance, 0);
    const audit = imperial.getHistory("I4")[0];
    assert.equal(audit.action, "staff_credit");
    assert.equal(audit.old_value, "0"); assert.equal(audit.new_value, "200000000");

    const c = login("I4");
    let r = await call(c, "POST", "/api/imperial/transfer", { toAccount: friend.account_number, amountCents: 100 });
    assert.equal(r.status, 403); // code pas encore tapé
    await call(c, "POST", "/api/imperial/unlock", { code });
    r = await call(c, "GET", "/api/imperial");
    assert.equal(r.body.account.number, acc);
    assert.equal(r.body.transactions[0].type, "staff_credit");

    r = await call(c, "POST", "/api/imperial/transfer", { toAccount: friend.account_number, amountCents: 1500_00, note: "Dîner" });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.account.balance, 2_000_000_00 - 1500_00); // gratuit : aucun frais
    assert.equal(r.body.transactions[0].counterpart.name, "Mia Ray");
    assert.equal(bank.getPlayer("I5").current_balance, 1500_00);

    // Vers son propre compte Buckme : opération distincte, bien tracée
    r = await call(c, "POST", "/api/imperial/transfer", { toAccount: p.account_number, amountCents: 100_00 });
    assert.equal(r.status, 200);
    assert.equal(bank.getPlayer("I4").current_balance, 100_00);

    r = await call(c, "POST", "/api/imperial/transfer", { toAccount: friend.account_number, amountCents: 999_999_999_00 });
    assert.equal(r.status, 400);

    // Buckme -> Imperial
    bank.transfer({ discordId: "I5", toAccount: acc, amountCents: 500_00 });
    assert.equal(imperial.getClient("I4").balance, 2_000_000_00 - 1500_00 - 100_00 + 500_00);
    const found = bank.findAccount(acc);
    assert.equal(found.kind, "imperial"); assert.equal(found.name, "Léon Gold");

    // Reset refusé tant qu'il reste de l'argent sur le compte Imperial
    assert.throws(() => bank.resetPlayer("I4"), /Buck Me Imperial/);

    // Suspendu : plus de virement sortant
    imperial.changeStatus({ discordId: "I4", action: "suspend", staff });
    r = await call(c, "POST", "/api/imperial/transfer", { toAccount: friend.account_number, amountCents: 100 });
    assert.equal(r.status, 403);
    // Révoqué : ne reçoit plus rien
    imperial.changeStatus({ discordId: "I4", action: "revoke", staff });
    assert.throws(() => bank.transfer({ discordId: "I5", toAccount: acc, amountCents: 100 }), /clôturé/);
});

test("cartes IMPERIAL NOIR : principale, secondaire, plafonds, blocage, perte, demandes", async () => {
    const cards = require("../src/economy/imperialCards");
    const inv = require("../src/inventory/inventory");
    bank.createPlayer({ discordId: "C1", firstName: "Iris", lastName: "Vale" });
    const spouse = bank.createPlayer({ discordId: "C2", firstName: "Noah", lastName: "Vale" }).player;
    const shop = bank.createPlayer({ discordId: "C3", firstName: "Shop", lastName: "Owner" }).player;
    bank.setBuckmeUnlocked("C3", true);
    const { code } = imperial.activate({ discordId: "C1", staff });
    const acc = imperial.getClient("C1").account_number;
    bank.staffMove({ accountNumber: acc, amountCents: 50_000_00, credit: true, staffId: "900", staffName: "B" });

    const main = cards.createCard({ ownerId: "C1", payLimit: 1_000_00, withdrawLimit: 300_00, staff });
    assert.equal(main.kind, "primary");
    assert.match(main.number, /^7319\d{12}$/);
    assert.throws(() => cards.createCard({ ownerId: "C1", staff }), /déjà une carte principale/);

    // Paiement par carte : débit Imperial, crédit marchand, plafond 30 jours
    cards.pay({ cardId: main.id, holderId: "C1", toAccount: shop.account_number, amountCents: 800_00, note: "Dîner" });
    assert.equal(imperial.getClient("C1").balance, 49_200_00);
    assert.equal(bank.getPlayer("C3").current_balance, 800_00);
    assert.throws(() => cards.pay({ cardId: main.id, holderId: "C1", toAccount: shop.account_number, amountCents: 300_00 }), /Plafond de paiement/);
    assert.throws(() => cards.pay({ cardId: main.id, holderId: "C2", toAccount: shop.account_number, amountCents: 1 }), /pas à ton nom/);

    // Retrait d'espèces : liquide dans l'inventaire, plafond de retrait
    const w = inv.withdrawCashImperialCard({ discordId: "C1", cardId: main.id, dollars: 300 });
    assert.equal(w.cash, 300);
    assert.throws(() => inv.withdrawCashImperialCard({ discordId: "C1", cardId: main.id, dollars: 1 }), /Plafond de retrait/);
    assert.equal(imperial.getClient("C1").balance, 48_900_00);

    // Demande de carte secondaire depuis le téléphone, acceptée par le banquier
    const c = login("C1");
    await call(c, "POST", "/api/imperial/unlock", { code });
    let r = await call(c, "POST", "/api/imperial/requests", { kind: "secondary_card", phone: spouse.phone_number, relation: "Conjoint", payLimit: 500_00, withdrawLimit: 0 });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.requests[0].status, "pending");
    r = await call(c, "POST", "/api/imperial/requests", { kind: "secondary_card", phone: spouse.phone_number, relation: "Conjoint", payLimit: 500_00, withdrawLimit: 0 });
    assert.match(r.body.error, /déjà en cours/);
    const reqId = cards.pendingRequests()[0].id;
    const { result: second } = cards.handleRequest({ requestId: reqId, accept: true, staff });
    assert.equal(second.kind, "secondary");
    assert.equal(second.holder_id, "C2");
    assert.equal(second.pay_limit, 500_00);

    // Le conjoint paie avec l'argent du client, sans être propriétaire du compte
    cards.pay({ cardId: second.id, holderId: "C2", toAccount: shop.account_number, amountCents: 200_00 });
    assert.equal(imperial.getClient("C1").balance, 48_700_00);
    assert.equal(bank.getPlayer("C2").current_balance, 0);
    assert.throws(() => inv.withdrawCashImperialCard({ discordId: "C2", cardId: second.id, dollars: 1 }), /Plafond de retrait/);

    r = await call(c, "GET", "/api/imperial");
    const sec = r.body.cards.find((x) => x.kind === "secondary");
    assert.equal(sec.holder, "Noah Vale");
    assert.equal(sec.paid30, 200_00);
    assert.equal(sec.payLeft, 300_00);
    assert.equal(r.body.transactions[0].type, "card_payment");
    assert.equal(r.body.transactions[0].by.name, "Noah Vale");

    // Blocage par le client, puis déblocage
    r = await call(c, "POST", `/api/imperial/cards/${sec.id}/block`, { blocked: true });
    assert.equal(r.body.cards.find((x) => x.id === sec.id).status, "blocked");
    assert.throws(() => cards.pay({ cardId: second.id, holderId: "C2", toAccount: shop.account_number, amountCents: 1 }), /bloquée/);
    await call(c, "POST", `/api/imperial/cards/${sec.id}/block`, { blocked: false });

    // Suspendue par la banque : le client ne peut pas la débloquer
    cards.staffSetStatus({ cardId: second.id, action: "suspend", staff });
    r = await call(c, "POST", `/api/imperial/cards/${sec.id}/block`, { blocked: false });
    assert.match(r.body.error, /suspendue par la banque/);

    // Carte perdue : définitive + demande de remplacement créée
    r = await call(c, "POST", `/api/imperial/cards/${main.id}/lost`);
    assert.equal(r.body.cards.find((x) => x.id === main.id).status, "lost");
    assert.equal(r.body.requests[0].kind, "new_card");
    const replace = cards.handleRequest({ requestId: r.body.requests[0].id, accept: true, staff });
    assert.equal(replace.result.kind, "primary");
    assert.notEqual(replace.result.number, main.number);
    assert.equal(replace.result.pay_limit, 1_000_00); // mêmes plafonds que l'ancienne

    // Plafonds via demande, le banquier fixe un autre montant
    r = await call(c, "POST", "/api/imperial/requests", { kind: "limits", cardId: replace.result.id, payLimit: 5_000_00 });
    const lim = cards.handleRequest({ requestId: r.body.requests[0].id, accept: true, staff, payLimit: 3_000_00 });
    assert.equal(lim.result.pay_limit, 3_000_00);
    const actions = imperial.getHistory("C1", 30).map((h) => h.action);
    assert.ok(actions.includes("card_secondary") && actions.includes("card_limits") && actions.includes("card_suspend"));
});
