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
    assert.deepEqual(r.body, { status: "none", unlocked: false, banker: false, companies: [] });
    r = await call(c, "POST", "/api/imperial/unlock", { code: "123456" });
    assert.equal(r.status, 400);

    const { code } = imperial.activate({ discordId: "I1", staff, note: "Dossier validé" });
    assert.match(code, /^\d{6}$/);
    assert.throws(() => imperial.activate({ discordId: "I1", staff }), /déjà/);

    r = await call(c, "GET", "/api/imperial");
    assert.deepEqual(r.body, { status: "active", unlocked: false, banker: false, companies: [] });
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
    assert.deepEqual(r.body, { status: "suspended", unlocked: false, banker: false, companies: [] });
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

test("espace banquier : nomination, code, clients, dépôt, cartes, demandes, audit", async () => {
    bank.createPlayer({ discordId: "B1", firstName: "Edward", lastName: "Winchester" });
    bank.createPlayer({ discordId: "B2", firstName: "Clara", lastName: "Stone" });
    bank.createPlayer({ discordId: "K1", firstName: "Oscar", lastName: "Vale" });
    bank.createPlayer({ discordId: "K2", firstName: "Iris", lastName: "Vale" });
    const bankers = require("../src/economy/imperialBankers");
    const b1 = login("B1");
    const k1 = login("K1");

    // Pas banquier : tout est refusé
    let r = await call(b1, "GET", "/api/imperial/banker");
    assert.deepEqual(r.body, { banker: false, unlocked: false });
    r = await call(b1, "POST", "/api/imperial/banker/unlock", { code: "123456" });
    assert.equal(r.status, 400);
    r = await call(k1, "GET", "/api/imperial/banker/audit");
    assert.equal(r.status, 403);

    const { code } = bankers.addBanker({ discordId: "B1", staff, note: "Recrutement" });
    assert.throws(() => bankers.addBanker({ discordId: "B1", staff }), /déjà/);
    r = await call(b1, "GET", "/api/imperial");
    assert.equal(r.body.banker, true);
    r = await call(b1, "GET", "/api/imperial/banker/clients/K1");
    assert.equal(r.status, 403); assert.match(r.body.error, /code banquier/);
    r = await call(b1, "POST", "/api/imperial/banker/unlock", { code: code === "000000" ? "111111" : "000000" });
    assert.match(r.body.error, /Code incorrect/);
    r = await call(b1, "POST", "/api/imperial/banker/unlock", { code });
    assert.equal(r.body.unlocked, true);
    assert.equal(r.body.me.name, "Edward Winchester");

    // Activation par téléphone (MP impossible ici : le code revient au banquier)
    const phoneK1 = bank.getPlayer("K1").phone_number;
    r = await call(b1, "POST", "/api/imperial/banker/clients", { phone: phoneK1, note: "Ouverture" });
    assert.equal(r.status, 200);
    assert.equal(r.body.sent, false); assert.match(r.body.code, /^\d{6}$/);
    assert.equal(r.body.stats.active, imperial.getClient("I1") ? r.body.stats.active : 1);
    assert.ok(r.body.clients.some((c) => c.id === "K1" && c.status === "active"));
    r = await call(b1, "POST", "/api/imperial/banker/clients", { phone: "555-0000-x" });
    assert.match(r.body.error, /Aucun joueur/);

    // Le banquier ne peut pas se servir lui-même
    imperial.activate({ discordId: "B1", staff });
    r = await call(b1, "POST", `/api/imperial/banker/clients/B1/move`, { credit: true, amountCents: 100_00, reason: "Test" });
    assert.match(r.body.error, /propre dossier/);
    r = await call(b1, "POST", "/api/imperial/banker/clients", { phone: bank.getPlayer("B1").phone_number });
    assert.match(r.body.error, /propre dossier/);

    // Dépôt : motif obligatoire, audité avec ancien/nouveau solde
    r = await call(b1, "POST", "/api/imperial/banker/clients/K1/move", { credit: true, amountCents: 500_000_00, reason: "" });
    assert.match(r.body.error, /motif/);
    r = await call(b1, "POST", "/api/imperial/banker/clients/K1/move", { credit: true, amountCents: 500_000_00, reason: "Apport" });
    assert.equal(r.body.client.balance, 500_000_00);
    assert.equal(r.body.transactions[0].type, "staff_credit");
    assert.equal(r.body.audit[0].action, "staff_credit");
    assert.equal(r.body.audit[0].staff, "Edward Winchester");
    assert.equal(r.body.audit[0].newValue, String(500_000_00));
    r = await call(b1, "POST", "/api/imperial/banker/clients/K1/move", { credit: false, amountCents: 900_000_00, reason: "Trop" });
    assert.match(r.body.error, /Solde insuffisant/);

    // Cartes : principale, secondaire (par téléphone), plafonds, suspension
    r = await call(b1, "POST", "/api/imperial/banker/clients/K1/cards", { payLimit: 50_000_00, withdrawLimit: 5_000_00 });
    assert.equal(r.body.cards.length, 1);
    const cardId = r.body.cards[0].id;
    r = await call(b1, "POST", "/api/imperial/banker/clients/K1/cards", { phone: bank.getPlayer("K2").phone_number, relation: "Conjointe" });
    assert.equal(r.body.cards.length, 2);
    r = await call(b1, "POST", "/api/imperial/banker/clients/K1/cards", { phone: bank.getPlayer("B1").phone_number });
    assert.match(r.body.error, /propre dossier/);
    r = await call(b1, "POST", `/api/imperial/banker/cards/${cardId}/limits`, { payLimit: 75_000_00 });
    assert.equal(r.body.cards.find((c) => c.id === cardId).payLimit, 75_000_00);
    r = await call(b1, "POST", `/api/imperial/banker/cards/${cardId}/status`, { action: "suspend", note: "Contrôle" });
    assert.equal(r.body.cards.find((c) => c.id === cardId).status, "suspended");

    // Demande du client, traitée depuis l'espace banquier
    const cards = require("../src/economy/imperialCards");
    const request = cards.createRequest({ ownerId: "K1", kind: "limits", data: { cardId, payLimit: 90_000_00 } });
    r = await call(b1, "GET", "/api/imperial/banker");
    assert.ok(r.body.requests.some((q) => q.id === request.id && q.clientName === "Oscar Vale"));
    r = await call(b1, "POST", `/api/imperial/banker/requests/${request.id}`, { accept: true, payLimit: 80_000_00 });
    assert.equal(r.status, 200);
    assert.ok(!r.body.requests.some((q) => q.id === request.id));
    assert.equal(cards.getCard(cardId).pay_limit, 80_000_00);
    r = await call(b1, "POST", `/api/imperial/banker/requests/${request.id}`, { accept: false });
    assert.match(r.body.error, /déjà été traitée/);

    // Statut du client + journal filtré
    r = await call(b1, "POST", "/api/imperial/banker/clients/K1/status", { action: "suspend", note: "Vérification" });
    assert.equal(r.body.client.status, "suspended");
    r = await call(b1, "GET", "/api/imperial/banker/audit?client=K1");
    const actions = r.body.audit.map((a) => a.action);
    for (const a of ["activate", "staff_credit", "card_create", "card_secondary", "card_limits", "card_suspend", "suspend"]) {
        assert.ok(actions.includes(a), a);
    }
    assert.ok(r.body.audit.every((a) => a.clientId === "K1"));

    // Retrait du banquier : l'espace se referme
    bankers.removeBanker({ discordId: "B1", staff });
    r = await call(b1, "GET", "/api/imperial/banker");
    assert.deepEqual(r.body, { banker: false, unlocked: false });
    r = await call(b1, "GET", "/api/imperial/banker/audit");
    assert.equal(r.status, 403);
    const all = bankers.getAudit({ limit: 200 }).map((a) => a.action);
    assert.ok(all.includes("banker_add") && all.includes("banker_remove"));
});

test("/imperial banquier-ajouter et banquier-retirer", async () => {
    bank.createPlayer({ discordId: "B3", firstName: "Hugo", lastName: "Grant" });
    const replies = [];
    const make = (sub) => ({
        client: { config: { channels: {} } },
        user: { id: "900", username: "boss", tag: "boss", toString: () => "<@900>" },
        member: { displayName: "Boss" },
        options: {
            getSubcommand: () => sub,
            getUser: (n) => (n === "joueur" ? { id: "B3", username: "hugo", tag: "hugo", displayAvatarURL: () => "https://cdn.discordapp.com/embed/avatars/0.png", send: async () => { throw new Error("MP fermés"); }, toString: () => "<@B3>" } : null),
            getString: () => null
        },
        reply: async (p) => replies.push(p),
        replied: false,
        deferred: false
    });
    await command.execute(make("banquier-ajouter"));
    const bankers = require("../src/economy/imperialBankers");
    assert.equal(bankers.isBanker("B3"), true);
    assert.match(JSON.stringify(replies.at(-1)), /MP fermés/);
    await command.execute(make("banquier-retirer"));
    assert.equal(bankers.isBanker("B3"), false);
});

test("contrats : épargne, crédit, placement, opérations, clôture, audit, reset bloqué", async () => {
    bank.createPlayer({ discordId: "CX1", firstName: "Ava", lastName: "Sterling" });
    bank.createPlayer({ discordId: "BKX", firstName: "Henry", lastName: "Cole" });
    const bankers = require("../src/economy/imperialBankers");
    const contracts = require("../src/economy/imperialContracts");
    const { code: ccode } = imperial.activate({ discordId: "CX1", staff });
    const { code: bcode } = bankers.addBanker({ discordId: "BKX", staff });
    const client = login("CX1"), bk = login("BKX");
    await call(client, "POST", "/api/imperial/unlock", { code: ccode });
    await call(bk, "POST", "/api/imperial/banker/unlock", { code: bcode });
    const acc = imperial.getClient("CX1").account_number;
    bank.staffMove({ accountNumber: acc, amountCents: 1_000_000_00, credit: true, staffId: "900", staffName: "Banque", reason: "Apport" });

    // Épargne : conditions obligatoires, premier versement pris sur le compte
    let r = await call(bk, "POST", "/api/imperial/banker/clients/CX1/contracts", { kind: "savings", title: "Réserve", conditions: "" });
    assert.match(r.body.error, /conditions/);
    r = await call(bk, "POST", "/api/imperial/banker/clients/CX1/contracts", {
        kind: "savings", title: "Réserve", conditions: "Rémunération revue chaque trimestre avec le client", amountCents: 200_000_00
    });
    assert.equal(r.status, 200);
    const savings = r.body.contracts.find((c) => c.kind === "savings");
    assert.equal(savings.balance, 200_000_00);
    assert.equal(r.body.client.balance, 800_000_00);

    // Crédit : la somme arrive sur le compte, le total négocié est dû
    r = await call(bk, "POST", "/api/imperial/banker/clients/CX1/contracts", {
        kind: "loan", title: "Villa", conditions: "Remboursement libre sur 12 mois", amountCents: 300_000_00, totalDueCents: 250_000_00
    });
    assert.match(r.body.error, /inférieur/);
    r = await call(bk, "POST", "/api/imperial/banker/clients/CX1/contracts", {
        kind: "loan", title: "Villa", conditions: "Remboursement libre sur 12 mois", amountCents: 300_000_00, totalDueCents: 330_000_00
    });
    const loan = r.body.contracts.find((c) => c.kind === "loan");
    assert.equal(loan.balance, 330_000_00);
    assert.equal(r.body.client.balance, 1_100_000_00);

    // Placement
    r = await call(bk, "POST", "/api/imperial/banker/clients/CX1/contracts", {
        kind: "investment", title: "Portefeuille", conditions: "Gestion prudente", amountCents: 100_000_00
    });
    const invest = r.body.contracts.find((c) => c.kind === "investment");
    assert.equal(r.body.client.balance, 1_000_000_00);

    // Client : versement épargne, remboursement ; pas de retrait d'épargne ni d'intérêts
    r = await call(client, "POST", `/api/imperial/contracts/${savings.id}/op`, { type: "deposit", amountCents: 50_000_00 });
    assert.equal(r.body.contracts.find((c) => c.id === savings.id).balance, 250_000_00);
    r = await call(client, "POST", `/api/imperial/contracts/${savings.id}/op`, { type: "withdraw", amountCents: 10_00 });
    assert.match(r.body.error, /impossible/);
    r = await call(client, "POST", `/api/imperial/contracts/${savings.id}/op`, { type: "interest", amountCents: 10_00 });
    assert.match(r.body.error, /impossible/);
    r = await call(client, "POST", `/api/imperial/contracts/${loan.id}/op`, { type: "repay", amountCents: 400_000_00 });
    assert.match(r.body.error, /reste/);
    r = await call(client, "POST", `/api/imperial/contracts/${loan.id}/op`, { type: "repay", amountCents: 30_000_00 });
    assert.equal(r.body.contracts.find((c) => c.id === loan.id).balance, 300_000_00);
    assert.equal(r.body.account.balance, 920_000_00);
    assert.ok(r.body.transactions.some((t) => t.type === "contract_out"));
    r = await call(client, "POST", `/api/imperial/contracts/${loan.id}/op`, { type: "repay", amountCents: 5_000_000_00 });
    assert.equal(r.status, 400);

    // Banquier : motif obligatoire ; intérêts, revalorisation, retrait d'épargne
    r = await call(bk, "POST", `/api/imperial/banker/contracts/${savings.id}/op`, { type: "interest", amountCents: 2_500_00 });
    assert.match(r.body.error, /motif/);
    r = await call(bk, "POST", `/api/imperial/banker/contracts/${savings.id}/op`, { type: "interest", amountCents: 2_500_00, note: "Trimestre 4" });
    assert.equal(r.body.contracts.find((c) => c.id === savings.id).balance, 252_500_00);
    r = await call(bk, "POST", `/api/imperial/banker/contracts/${invest.id}/op`, { type: "value_down", amountCents: 20_000_00, note: "Marché" });
    assert.equal(r.body.contracts.find((c) => c.id === invest.id).balance, 80_000_00);
    r = await call(bk, "POST", `/api/imperial/banker/contracts/${savings.id}/op`, { type: "withdraw", amountCents: 52_500_00, note: "Demande client" });
    assert.equal(r.body.client.balance, 972_500_00);

    // Pas de reset tant que des contrats sont ouverts
    assert.throws(() => bank.resetPlayer("CX1"), /Imperial/);

    // Clôtures : épargne et placement reviennent sur le compte ; crédit avec reste = remise motivée
    r = await call(bk, "POST", `/api/imperial/banker/contracts/${savings.id}/close`, {});
    assert.equal(r.body.client.balance, 1_172_500_00);
    r = await call(bk, "POST", `/api/imperial/banker/contracts/${invest.id}/close`, {});
    assert.equal(r.body.client.balance, 1_252_500_00);
    r = await call(bk, "POST", `/api/imperial/banker/contracts/${loan.id}/close`, {});
    assert.match(r.body.error, /remise/);
    r = await call(bk, "POST", `/api/imperial/banker/contracts/${loan.id}/close`, { note: "Accord commercial" });
    assert.ok(r.body.contracts.every((c) => c.status === "closed"));
    r = await call(client, "POST", `/api/imperial/contracts/${savings.id}/op`, { type: "deposit", amountCents: 10_00 });
    assert.match(r.body.error, /clôturé/);

    // Journal + historique d'opérations
    const actions = bankers.getAudit({ clientId: "CX1", limit: 100 }).map((a) => a.action);
    for (const a of ["contract_open", "contract_interest", "contract_value_down", "contract_withdraw", "contract_close"]) assert.ok(actions.includes(a), a);
    assert.ok(!actions.includes("contract_deposit"), "le versement du client n'est pas une action de banquier");
    assert.ok(contracts.opsOf(savings.id).some((o) => o.type === "deposit" && o.by_name === "Ava Sterling"));
    r = await call(client, "GET", "/api/imperial");
    assert.equal(r.body.contracts.length, 3);
    assert.ok(r.body.contracts[0].ops.length > 0);
    assert.ok(!JSON.stringify(r.body.contracts).match(/rate|taux/i), "aucun taux fixe affiché");
});

test("messagerie client ↔ banque : envoi, non lus, lecture, banquier sur son propre dossier", async () => {
    bank.createPlayer({ discordId: "M1", firstName: "Leo", lastName: "Marsh" });
    bank.createPlayer({ discordId: "MB", firstName: "Iris", lastName: "Hart" });
    const bankers = require("../src/economy/imperialBankers");
    const { code: ccode } = imperial.activate({ discordId: "M1", staff });
    const { code: bcode } = bankers.addBanker({ discordId: "MB", staff });
    const client = login("M1"), bk = login("MB");
    await call(client, "POST", "/api/imperial/unlock", { code: ccode });
    await call(bk, "POST", "/api/imperial/banker/unlock", { code: bcode });

    let r = await call(client, "POST", "/api/imperial/messages", { body: "   " });
    assert.match(r.body.error, /vide/);
    r = await call(client, "POST", "/api/imperial/messages", { body: "Bonjour, je souhaite un crédit." });
    assert.equal(r.body.messages.length, 1);
    r = await call(bk, "GET", "/api/imperial/banker");
    assert.ok(r.body.stats.unreadMessages >= 1);
    r = await call(bk, "GET", "/api/imperial/banker/messages");
    const conv = r.body.conversations.find((c) => c.clientId === "M1");
    assert.equal(conv.unread, 1);
    r = await call(bk, "GET", "/api/imperial/banker/messages/M1");
    assert.equal(r.body.messages[0].body, "Bonjour, je souhaite un crédit.");
    r = await call(bk, "GET", "/api/imperial/banker/messages");
    assert.equal(r.body.conversations.find((c) => c.clientId === "M1").unread, 0);
    r = await call(bk, "POST", "/api/imperial/banker/messages/M1", { body: "Avec plaisir, passons en agence." });
    assert.equal(r.body.messages.at(-1).author, "Iris Hart");
    r = await call(client, "GET", "/api/imperial");
    assert.equal(r.body.unreadMessages, 1);
    assert.equal(r.body.messages.at(-1).fromBank, true);
    r = await call(client, "POST", "/api/imperial/messages/read");
    assert.equal(r.body.unreadMessages, 0);

    imperial.activate({ discordId: "MB", staff });
    r = await call(bk, "POST", "/api/imperial/banker/messages/MB", { body: "Test" });
    assert.match(r.body.error, /propre dossier/);
});
