// Tests de la facture libre (tous les métiers) : node --test tests/billing.test.js
process.env.DATABASE_PATH = ":memory:";
const test = require("node:test");
const assert = require("node:assert");
const crypto = require("crypto");
const { db } = require("../src/database/db");
const bank = require("../src/economy/bank");
const inv = require("../src/inventory/inventory");
const { SECTORS } = require("../src/company/sectors");
const company = require("../src/company/company");
const trade = require("../src/trade/trade");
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
const ids = {};
const cookies = {};
const ALL = [...SECTORS.map((s) => s.id), ""];
const bossOf = (sector) => `BOSS_${sector || "classic"}`;
function login(who) {
    if (cookies[who]) return cookies[who];
    const token = crypto.randomBytes(8).toString("hex");
    db.prepare("INSERT INTO sessions (token_hash, discord_id, expires_at) VALUES (?, ?, ?)")
        .run(crypto.createHash("sha256").update(token).digest("hex"), who, Date.now() + 600000);
    require("../src/session/presence").checkIn(who);
    return (cookies[who] = `ap_session=${token}`);
}
async function call(who, method, url, body) {
    const res = await fetch(`${base}/api/panel${url}`, { method, headers: { cookie: login(who), "content-type": "application/json", origin: "http://localhost:5173" }, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, body: await res.json() };
}
const api = (who, sector, method, url = "", body = undefined) => call(who, method, `/trade/${ids[sector]}/invoices${url}`, body);
async function ok(promise) {
    const r = await promise;
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    return r.body;
}
async function refused(promise, pattern) {
    const r = await promise;
    assert.strictEqual(r.status, 400, JSON.stringify(r.body));
    assert.match(r.body.error, pattern);
}
const money = (sector) => trade.balanceOf(company.getCompany(ids[sector])) / 100;
const bill = (lines, buyerId = "CIV", note = "") => ({ buyerId, lines, note });
const LINE = { name: "Prestation", quantity: 2, price: 50 };

test.before(async () => {
    for (const p of ["CIV", "EMP", "EMP2", "BANKER", ...ALL.map(bossOf)]) inv.createCharacter({ discordId: p, firstName: "Jo", lastName: p.replace(/[\d_]/g, ""), nationality: "Américaine", sex: "Homme", birthplace: "Vice City", age: 30, photo: null });
    for (const sector of ALL) ids[sector] = company.createCompany({ bossId: bossOf(sector), name: `Entreprise ${sector || "classique"}`, staffId: "S", sector }).id;
    company.hire({ bossId: bossOf("government"), employeeId: "EMP" });
    company.hire({ bossId: bossOf("government"), employeeId: "EMP2" });
    // Ancien banquier qui travaille ailleurs : il garde son accès
    company.hire({ bossId: bossOf("garage"), employeeId: "BANKER" });
    bank.createPlayer({ discordId: "BANKER", firstName: "Jo", lastName: "Banker" });
    db.prepare("INSERT INTO imperial_bankers (discord_id, active, access_code_hash, added_at, added_by_name, updated_at) VALUES ('BANKER', 1, '', 1, 'S', 1)").run();
    server = createApiServer(client).listen(0);
    await new Promise((r) => server.once("listening", r));
    base = `http://127.0.0.1:${server.address().port}`;
});
test.after(() => server.close());

test("chaque métier facture un service, le client paie et l'argent arrive dans SA caisse", async () => {
    inv.addRaw("CIV", "argent", 100 * ALL.length);
    for (const sector of ALL) {
        const out = await ok(api(bossOf(sector), sector, "POST", "", bill([LINE], "CIV", "Merci")));
        const i = out.billing.invoices[0];
        assert.deepStrictEqual([i.total, i.status, i.note, i.lines[0].name], [10_000, "unpaid", "Merci", "Prestation"], sector);
        assert.ok((await ok(call("CIV", "GET", "/invoices"))).popup.some((p) => p.id === i.id), sector);
        const before = money(sector);
        await ok(call("CIV", "POST", `/invoices/${i.id}/pay`, { method: "cash" }));
        // Les entreprises paient 5 % de taxe au gouvernement, pas les services publics
        assert.strictEqual(money(sector), before + (["government", "police", "hospital", "justice", "bank"].includes(sector) ? 100 : 95), sector);
        assert.strictEqual((await ok(api(bossOf(sector), sector, "GET"))).invoices[0].status, "paid", sector);
        await refused(api(bossOf(sector), sector, "POST", `/${i.id}/cancel`), /plus à payer/);
    }
    assert.strictEqual(inv.countOf("CIV", "argent"), 0);
});

test("droits : employés oui, étrangers non ; annuler = le vendeur ou la direction", async () => {
    await refused(api("CIV", "government", "GET"), /ne travailles pas/);
    await refused(api("CIV", "government", "POST", "", bill([LINE], "EMP")), /ne travailles pas/);
    await refused(api("BANKER", "government", "POST", "", bill([LINE])), /ne travailles pas/);
    const first = (await ok(api("EMP", "government", "POST", "", bill([LINE])))).billing.invoices[0];
    assert.strictEqual(first.canCancel, true);
    assert.strictEqual((await ok(api("EMP2", "government", "GET"))).invoices[0].canCancel, false);
    await refused(api("EMP2", "government", "POST", `/${first.id}/cancel`), /vendeur et la direction/);
    await refused(api(bossOf("taxi"), "taxi", "POST", `/${first.id}/cancel`), /introuvable/);
    await ok(api(bossOf("government"), "government", "POST", `/${first.id}/cancel`));
    await refused(call("CIV", "POST", `/invoices/${first.id}/pay`, { method: "cash" }), /annulée/);
});

test("banque : un banquier facture au nom de la banque sans être dans l'équipe", async () => {
    assert.strictEqual((await ok(call("BANKER", "GET", "/jobs"))).job.bank.billing, ids.bank);
    const i = (await ok(api("BANKER", "bank", "POST", "", bill([{ name: "Frais de dossier", quantity: 1, price: 80 }])))).billing.invoices[0];
    assert.strictEqual(i.canCancel, true);
    await ok(api("BANKER", "bank", "POST", `/${i.id}/cancel`));
    const other = (await ok(api(bossOf("bank"), "bank", "POST", "", bill([LINE])))).billing.invoices[0];
    await refused(api("BANKER", "bank", "POST", `/${other.id}/cancel`), /vendeur et la direction/);
});

test("saisie : lignes, quantités, prix et client vérifiés", async () => {
    const send = (lines, buyer) => api("EMP", "government", "POST", "", bill(lines, buyer));
    await refused(send([]), /au moins une ligne/);
    await refused(send(Array(11).fill(LINE)), /10 lignes/);
    await refused(send([{ ...LINE, name: "  " }]), /Ligne 1/);
    await refused(send([{ ...LINE, name: "x".repeat(61) }]), /Ligne 1/);
    await refused(send([{ ...LINE, quantity: 0 }]), /quantité/);
    await refused(send([{ ...LINE, price: 1.5 }]), /prix/);
    await refused(send([{ ...LINE, price: -5 }]), /prix/);
    await refused(send([{ ...LINE, quantity: 1000, price: 100_000 }]), /dépasser/);
    await refused(send([LINE], "EMP"), /pas toi-même/);
    await refused(send([LINE], "PERSONNE"), /personnage/);
    // Deux lignes au même nom gardent chacune leur identifiant (affichage du papier)
    const i = (await ok(send([LINE, LINE]))).billing.invoices[0];
    assert.strictEqual(new Set(i.lines.map((l) => l.itemId)).size, 2);
});
