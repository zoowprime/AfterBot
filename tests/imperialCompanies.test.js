// Tests Buck Me Imperial — espace entreprises et cartes IMPERIAL SOVEREIGN. node --test tests/
process.env.DATABASE_PATH = ":memory:";
const test = require("node:test");
const assert = require("node:assert");
const crypto = require("crypto");
const { db } = require("../src/database/db");
const bank = require("../src/economy/bank");
const bankers = require("../src/economy/imperialBankers");
const companies = require("../src/economy/imperialCompanies");
const sovereign = require("../src/economy/imperialSovereign");
const { createApiServer } = require("../src/api/server");

// client.users.fetch échoue : le code n'est pas envoyé en MP, il revient au banquier
const client = { config: { discord: { clientId: "1" }, api: { port: 0, phoneUrl: "http://localhost:5173", clientSecret: "x" } } };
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

const staff = { id: "900", name: "Direction Winchester" };
const phone = (id) => bank.getPlayer(id).phone_number;

test.before(async () => {
    server = createApiServer(client).listen(0);
    await new Promise((r) => server.once("listening", r));
    base = `http://127.0.0.1:${server.address().port}`;
});
test.after(() => server.close());

test("entreprise Imperial : ouverture, accès, collaborateurs, virements, cartes SOVEREIGN, contrats, messagerie, audit", async () => {
    bank.createPlayer({ discordId: "BK", firstName: "Edward", lastName: "Winchester" });
    bank.createPlayer({ discordId: "AD", firstName: "Helena", lastName: "Croft" });
    bank.createPlayer({ discordId: "CF", firstName: "Marcus", lastName: "Reed" });
    bank.createPlayer({ discordId: "SU", firstName: "Nora", lastName: "Supply" });
    bank.setBuckmeUnlocked("AD", true);
    bank.setBuckmeUnlocked("SU", true);

    // Banquier
    const { code: bankerCode } = bankers.addBanker({ discordId: "BK", staff });
    const bk = login("BK");
    await call(bk, "POST", "/api/imperial/banker/unlock", { code: bankerCode });

    // Ouverture : jamais avec le banquier comme administrateur
    let r = await call(bk, "POST", "/api/imperial/banker/companies", { name: "Croft Holdings", adminPhone: phone("BK") });
    assert.match(r.body.error, /propre dossier/);
    r = await call(bk, "POST", "/api/imperial/banker/companies", {
        name: "Croft Holdings", registration: "LS-2041", sector: "Immobilier", adminPhone: phone("AD"), note: "Dossier validé"
    });
    assert.equal(r.status, 200);
    assert.equal(r.body.sent, false);
    const companyCode = r.body.code;
    const id = r.body.companyId;
    assert.match(companyCode, /^\d{6}$/);
    assert.equal(r.body.companies[0].name, "Croft Holdings");
    assert.equal(r.body.companies[0].admin, "Helena Croft");

    // L'administrateur voit l'entreprise sans être client Imperial particulier
    const ad = login("AD");
    r = await call(ad, "GET", "/api/imperial");
    assert.equal(r.body.status, "none");
    assert.deepEqual(r.body.companies, [{ id, name: "Croft Holdings", status: "active", role: "Administrateur principal", admin: true, unlocked: false }]);
    r = await call(ad, "GET", `/api/imperial/company/${id}`);
    assert.match(r.body.error, /code de l'entreprise/);
    r = await call(ad, "POST", `/api/imperial/company/${id}/unlock`, { code: companyCode === "000000" ? "111111" : "000000" });
    assert.match(r.body.error, /Code incorrect/);
    r = await call(ad, "POST", `/api/imperial/company/${id}/unlock`, { code: companyCode });
    assert.equal(r.body.company.name, "Croft Holdings");
    assert.equal(r.body.company.legalRep, "Helena Croft");
    assert.equal(r.body.balance, 0);
    assert.equal(r.body.me.admin, true);

    // Dépôt banquier (motif obligatoire, audité sous « company:<id> »)
    r = await call(bk, "POST", `/api/imperial/banker/companies/${id}/move`, { credit: true, amountCents: 2_000_000_00, reason: "" });
    assert.match(r.body.error, /motif/);
    r = await call(bk, "POST", `/api/imperial/banker/companies/${id}/move`, { credit: true, amountCents: 2_000_000_00, reason: "Apport en capital" });
    assert.equal(r.body.company.balance, 2_000_000_00);

    // Collaborateur avec l'historique seulement
    r = await call(ad, "POST", `/api/imperial/company/${id}/members`, { phone: phone("CF"), role: "Directeur financier", perms: ["history", "hack"] });
    assert.equal(r.body.members.length, 1);
    assert.deepEqual(r.body.members[0].perms, ["history"]);
    const cf = login("CF");
    r = await call(cf, "POST", `/api/imperial/company/${id}/unlock`, { code: companyCode });
    assert.equal(r.body.balance, undefined);
    assert.equal(r.body.transactions.length, 1);
    assert.equal(r.body.members, undefined);
    r = await call(cf, "POST", `/api/imperial/company/${id}/transfer`, { toAccount: bank.getPlayer("SU").account_number, amountCents: 100 });
    assert.match(r.body.error, /autorisation/);
    r = await call(cf, "POST", `/api/imperial/company/${id}/members`, { phone: phone("SU") });
    assert.match(r.body.error, /autorisation/);

    // L'administrateur donne les virements et les paiements
    r = await call(ad, "POST", `/api/imperial/company/${id}/members/CF`, { perms: ["history", "transfers", "payments", "balance"] });
    r = await call(cf, "POST", `/api/imperial/company/${id}/transfer`, { toAccount: bank.getPlayer("SU").account_number, amountCents: 50_000_00, note: "Facture 118" });
    assert.equal(r.status, 200);
    assert.equal(r.body.balance, 1_950_000_00);
    assert.equal(r.body.transactions[0].type, "transfer_out");
    assert.equal(r.body.transactions[0].by.name, "Marcus Reed");

    // Vers son compte personnel : opération distincte des deux côtés
    r = await call(ad, "POST", `/api/imperial/company/${id}/transfer`, { toAccount: bank.getPlayer("AD").account_number, amountCents: 10_000_00 });
    assert.equal(r.body.transactions[0].type, "company_to_personal");
    assert.equal(bank.getTransactions(bank.getPlayer("AD").account_number, "current")[0].type, "company_to_personal");
    // Et dans l'autre sens
    bank.transfer({ discordId: "AD", toAccount: r.body.company.accountNumber, amountCents: 1_000_00 });
    assert.equal(companies.transactionsOf(id)[0].type, "personal_to_company");
    assert.equal(companies.getCompany(id).balance, 1_941_000_00);

    // Cartes SOVEREIGN : uniquement pour un membre de l'entreprise
    r = await call(bk, "POST", `/api/imperial/banker/companies/${id}/cards`, { holderId: "SU" });
    assert.match(r.body.error, /collaborateur/);
    r = await call(bk, "POST", `/api/imperial/banker/companies/${id}/cards`, { holderId: "CF", role: "Directeur financier", payLimit: 100_000_00, withdrawLimit: 5_000_00 });
    const card = r.body.cards[0];
    assert.equal(card.holder, "Marcus Reed");
    assert.equal(card.payLimit, 100_000_00);

    // Paiement par la carte : l'argent sort du compte de l'entreprise
    const paid = sovereign.pay({ cardId: card.id, holderId: "CF", toAccount: bank.getPlayer("SU").account_number, amountCents: 30_000_00, note: "Matériel" });
    assert.equal(paid.company.row.balance, 1_911_000_00);
    assert.throws(() => sovereign.pay({ cardId: card.id, holderId: "CF", toAccount: bank.getPlayer("SU").account_number, amountCents: 80_000_00 }), /Plafond/);
    assert.throws(() => sovereign.pay({ cardId: card.id, holderId: "AD", toAccount: bank.getPlayer("SU").account_number, amountCents: 100 }), /pas à ton nom/);

    // Le collaborateur voit sa carte, pas le suivi des dépenses ; l'administrateur voit tout
    r = await call(cf, "GET", `/api/imperial/company/${id}`);
    assert.equal(r.body.cards.length, 1);
    assert.equal(r.body.spending, undefined);
    r = await call(cf, "POST", `/api/imperial/company/${id}/cards/${card.id}/limits`, { payLimit: 1 });
    assert.match(r.body.error, /autorisation/);
    r = await call(ad, "GET", `/api/imperial/company/${id}`);
    assert.equal(r.body.spending.total, 30_000_00);
    assert.equal(r.body.spending.holders[0].name, "Marcus Reed");
    assert.equal(r.body.spending.unusual.length, 1); // 30 000 $ ≥ un quart de 100 000 $

    // Blocage par l'entreprise, plafonds, puis déblocage
    r = await call(ad, "POST", `/api/imperial/company/${id}/cards/${card.id}/status`, { action: "block" });
    assert.equal(r.body.cards[0].status, "blocked");
    assert.throws(() => sovereign.pay({ cardId: card.id, holderId: "CF", toAccount: bank.getPlayer("SU").account_number, amountCents: 100 }), /bloquée/);
    r = await call(ad, "POST", `/api/imperial/company/${id}/cards/${card.id}/limits`, { payLimit: 200_000_00 });
    assert.equal(r.body.cards[0].payLimit, 200_000_00);
    r = await call(ad, "POST", `/api/imperial/company/${id}/cards/${card.id}/status`, { action: "unblock" });
    assert.equal(r.body.cards[0].status, "active");

    // Demande d'une nouvelle carte → acceptée par le banquier
    r = await call(ad, "POST", `/api/imperial/company/${id}/requests`, { holderId: "AD", role: "Présidente" });
    assert.equal(r.body.requests[0].status, "pending");
    const reqId = r.body.requests[0].id;
    r = await call(bk, "GET", "/api/imperial/banker");
    assert.equal(r.body.companyRequests[0].id, reqId);
    r = await call(bk, "POST", `/api/imperial/banker/company-requests/${reqId}`, { accept: true, note: "Accordé" });
    assert.equal(r.body.companyRequests.length, 0);
    assert.equal(sovereign.cardsOf(id).length, 2);

    // Crédit professionnel : versé sur le compte, remboursé par le directeur financier (permission « paiements »)
    r = await call(bk, "POST", `/api/imperial/banker/companies/${id}/contracts`, {
        kind: "loan", title: "Entrepôt Nord", conditions: "Remboursement trimestriel, garantie sur l'entrepôt", amountCents: 500_000_00, totalDueCents: 540_000_00
    });
    const loan = r.body.contracts[0];
    assert.equal(r.body.company.balance, 2_411_000_00);
    r = await call(cf, "POST", `/api/imperial/company/${id}/contracts/${loan.id}/op`, { type: "repay", amountCents: 40_000_00 });
    assert.equal(r.status, 200);
    assert.equal(r.body.contracts[0].balance, 500_000_00);

    // Messagerie avec le conseiller
    r = await call(cf, "POST", `/api/imperial/company/${id}/messages`, { body: "Bonjour, rendez-vous pour un placement ?" });
    assert.equal(r.body.messages.length, 1);
    r = await call(bk, "GET", "/api/imperial/banker/messages");
    assert.equal(r.body.companies[0].name, "Croft Holdings");
    assert.equal(r.body.companies[0].unread, 1);
    r = await call(bk, "POST", `/api/imperial/banker/company-messages/${id}`, { body: "Avec plaisir, jeudi 15 h." });
    assert.equal(r.body.messages.length, 2);
    r = await call(ad, "GET", `/api/imperial/company/${id}`);
    assert.equal(r.body.unreadMessages, 1);

    // Retirer un collaborateur : ses cartes sont révoquées, il perd l'accès
    r = await call(ad, "POST", `/api/imperial/company/${id}/members/CF/remove`, {});
    assert.equal(r.body.members.length, 0);
    assert.equal(sovereign.getCard(card.id).status, "disabled");
    r = await call(cf, "GET", `/api/imperial/company/${id}`);
    assert.equal(r.status, 400);

    // Un banquier membre de l'entreprise ne peut pas y toucher
    r = await call(ad, "POST", `/api/imperial/company/${id}/members`, { phone: phone("BK"), perms: ["balance"] });
    r = await call(bk, "POST", `/api/imperial/banker/companies/${id}/move`, { credit: true, amountCents: 100, reason: "Test" });
    assert.match(r.body.error, /propre dossier/);
    await call(ad, "POST", `/api/imperial/company/${id}/members/BK/remove`, {});

    // L'administrateur ne peut pas être effacé ; suspension = accès refermé
    assert.throws(() => bank.resetPlayer("AD"), /administrateur/);
    r = await call(bk, "POST", `/api/imperial/banker/companies/${id}/status`, { action: "suspend", note: "Contrôle" });
    assert.equal(r.body.company.status, "suspended");
    r = await call(ad, "GET", `/api/imperial/company/${id}`);
    assert.equal(r.status, 400);
    r = await call(bk, "POST", `/api/imperial/banker/companies/${id}/status`, { action: "revoke", note: "Fin de relation" });
    assert.throws(() => bank.transfer({ discordId: "SU", toAccount: companies.getCompany(id).account_number, amountCents: 100 }), /clôturé/);

    // Journal : tout est tracé sous la même clé
    const actions = bankers.getAudit({ clientId: `company:${id}`, limit: 100 }).map((a) => a.action);
    for (const a of ["company_create", "staff_credit", "company_member_add", "company_member_update", "sovereign_create",
        "sovereign_company_block", "sovereign_company_limits", "contract_open", "company_member_remove", "company_suspend", "company_revoke"]) {
        assert.ok(actions.includes(a), a);
    }
});
