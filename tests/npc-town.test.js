// Tests des PNJ : acheteurs de drogue et demandes aux joueurs en jeu : node --test tests/*.test.js
process.env.DATABASE_PATH = ":memory:";
const test = require("node:test");
const assert = require("node:assert");
const { db, transaction } = require("../src/database/db");
const inv = require("../src/inventory/inventory");
const company = require("../src/company/company");
const jobs = require("../src/company/jobs");
const invoices = require("../src/farm/invoices");
const hospitalFunds = require("../src/hospital/finance");
const presence = require("../src/session/presence");
const street = require("../src/illegal/street");
const fund = require("../src/npc/fund");
const npcs = require("../src/npc/npcs");
const life = require("../src/npc/life");
const buyers = require("../src/npc/buyers");
const requests = require("../src/npc/requests");

const MIN = 60_000;
const paris = (day, hour) => Date.parse(`2027-01-${String(day).padStart(2, "0")}T00:00:00Z`) + (hour - 1) * 3_600_000;
const character = (id) => inv.createCharacter({ discordId: id, firstName: "Jo", lastName: id.toLowerCase().replace(/[^a-z]/g, "a"), nationality: "Américaine", sex: "Homme", birthplace: "Vice Dale", age: 30, photo: null });
const DRUG = "cocaine_coupee";
const cash = (id) => inv.countOf(id, "argent") * 100;
const stockUp = (id, n) => inv.staffAdd({ discordId: id, itemId: DRUG, quantity: n, staffId: "S" });
const SELLERS = ["VA", "VB", "VC", "VD"];
for (const id of SELLERS) character(id);

// Une vente du début à la fin : le prix, 0 si personne n'est venu
function sell(id, sector, now, random = Math.random) {
    const slot = inv.getSlots(id).find((s) => s.item_id === DRUG);
    const { sale } = street.start({ discordId: id, slotId: slot.id, sector, now, random });
    const row = db.prepare("SELECT * FROM street_sales WHERE id = ?").get(sale.id);
    if (!row.found_at) return 0;
    const out = street.finish({ discordId: id, saleId: sale.id, now: row.found_at + street.DEAL_MS });
    return out.sale.price;
}

test("drogue : sans client activé, rien ne change ; activés, ce sont eux qui paient", () => {
    stockUp("VA", 60);
    const now = paris(5, 18);
    assert.ok(sell("VA", "southside", now, () => 0) > 0);
    assert.strictEqual(db.prepare("SELECT npc_id FROM street_sales ORDER BY id DESC").get().npc_id, 0);

    assert.deepStrictEqual(npcs.setTarget({ count: 100, kind: "street" }), { target: 100, active: 100 });
    assert.strictEqual(fund.total(), fund.START);
    const before = fund.total() + cash("VA");
    const price = sell("VA", "southside", now + MIN, () => 0);
    assert.ok(price > 0);
    assert.strictEqual(fund.total() + cash("VA"), before, "le liquide du vendeur sort de la poche du PNJ");
    const row = db.prepare("SELECT * FROM street_sales ORDER BY id DESC").get();
    const p = db.prepare("SELECT * FROM npc_people WHERE id = ?").get(row.npc_id);
    assert.ok(p.craving_at > now + 3_600_000, "il ne rachète pas tout de suite");
    // Le vendeur voit un prénom et un visage, rien de plus
    const out = street.state({ discordId: "VA", saleId: row.id, now });
    assert.deepStrictEqual(Object.keys(out.customer).sort(), ["avatar", "name"]);
});

test("drogue : personne hors des heures, en pause ou au-dessus du plafond du vendeur", () => {
    assert.strictEqual(sell("VA", "stockyard", paris(6, 12), () => 0), 0);
    npcs.setPaused(true);
    assert.strictEqual(sell("VA", "stockyard", paris(6, 18), () => 0), 0);
    npcs.setPaused(false);
    npcs.setSettings({ values: { street_cap: 50 } });
    assert.strictEqual(sell("VA", "stockyard", paris(6, 18), () => 0), 0);
    npcs.setSettings({ values: { street_cap: 3000 } });
    assert.ok(sell("VA", "stockyard", paris(6, 18), () => 0) > 0);
});

test("drogue : client parti entre-temps, le vendeur garde son produit", () => {
    const now = paris(6, 20);
    const slot = inv.getSlots("VA").find((s) => s.item_id === DRUG);
    const { sale } = street.start({ discordId: "VA", slotId: slot.id, sector: "crosstown", now, random: () => 0 });
    const row = db.prepare("SELECT * FROM street_sales WHERE id = ?").get(sale.id);
    db.prepare("UPDATE npc_people SET active = 0 WHERE id = ?").run(row.npc_id);
    const have = inv.countOf("VA", DRUG);
    assert.throws(() => street.finish({ discordId: "VA", saleId: sale.id, now: row.found_at + street.DEAL_MS }), /parti/);
    assert.strictEqual(inv.countOf("VA", DRUG), have);
    db.prepare("UPDATE npc_people SET active = 1 WHERE id = ?").run(row.npc_id);
});

test("drogue : quatre vendeurs acharnés pendant dix jours, pas un centime créé et des gains qui restent modestes", () => {
    const sectors = street.SECTORS.map((s) => s.id);
    const start = fund.total() + SELLERS.reduce((s, id) => s + cash(id), 0);
    const had = new Map(SELLERS.map((id) => [id, cash(id)]));
    for (let day = 8; day < 18; day++) {
        life.settleDay(paris(day, 9), Math.random);
        for (let m = 0; m < 5 * 60; m += 4) {
            for (const [i, id] of SELLERS.entries()) {
                if (inv.countOf(id, DRUG) < 5) stockUp(id, 40);
                sell(id, sectors[(day + i + Math.floor(m / 60)) % sectors.length], paris(day, 18) + m * MIN + i);
            }
        }
    }
    assert.strictEqual(fund.total() + SELLERS.reduce((s, id) => s + cash(id), 0), start);
    const gains = SELLERS.map((id) => Math.round((cash(id) - had.get(id)) / 1000));
    console.log("Vente de drogue, 5 h par soir : gain par jour et par vendeur ($)", gains.join(", "));
    assert.ok(gains.every((g) => g > 100 && g <= 3000), gains.join());
});

/* ---------- Demandes ---------- */

const ids = {};
const found = (boss, sector) => {
    character(boss);
    ids[sector] = company.createCompany({ bossId: boss, name: `Maison ${sector}`, staffId: "S", sector }).id;
};
const add = (sector, { price = 100, minutes = 3, wallet = 50_000 } = {}, now) => {
    const p = db.prepare("SELECT * FROM npc_people WHERE active = 1 AND kind = 'resident' AND id NOT IN (SELECT npc_id FROM npc_requests WHERE status IN ('open', 'taken')) LIMIT 1").get();
    fund.moveReserve(p.wallet - wallet);
    db.prepare("UPDATE npc_people SET wallet = ? WHERE id = ?").run(wallet, p.id);
    const id = Number(db.prepare("INSERT INTO npc_requests (npc_id, company_id, title, text, price, minutes, at, expires_at) VALUES (?, ?, 'Vidange', '…', ?, ?, ?, ?)").run(p.id, ids[sector], price, minutes, now, now + 8 * MIN).lastInsertRowid);
    return { id, npc: p.id };
};

test("demandes : seulement si quelqu'un est en jeu, puis visibles par toute l'équipe", () => {
    found("MECA", "garage");
    found("DOC", "hospital");
    found("COP", "police");
    npcs.setTarget({ count: 60 });
    npcs.setSettings({ values: { requests: 12 } });
    const now = paris(20, 18);
    for (let i = 0; i < 60; i++) requests.spawn(now + i * MIN, Math.random);
    assert.strictEqual(db.prepare("SELECT COUNT(*) AS n FROM npc_requests").get().n, 0);
    for (const id of ["MECA", "DOC", "COP"]) presence.checkIn(id);
    jobs.setOpen("MECA", ids.garage, true);
    for (let i = 0; i < 60; i++) {
        requests.spawn(now + i * MIN, Math.random);
        for (const c of Object.values(ids)) assert.ok(db.prepare("SELECT COUNT(*) AS n FROM npc_requests WHERE company_id = ? AND status = 'open' AND expires_at > ?").get(c, now + i * MIN).n <= 2);
    }
    for (const c of Object.values(ids)) assert.ok(db.prepare("SELECT 1 FROM npc_requests WHERE company_id = ?").get(c), String(c));
    assert.ok(requests.liveFor("VA").length === 0);
    db.prepare("DELETE FROM npc_requests").run();
});

test("demandes : accepter, attendre, encaisser ; un seul à la fois ; l'argent reste dans le circuit", () => {
    const now = paris(21, 18);
    const total = () => fund.total() + invoices.balanceOf(ids.garage) + hospitalFunds.balanceOf(ids.hospital) + invoices.balanceOf(ids.police);
    const a = add("garage", {}, now);
    const b = add("garage", {}, now);
    const before = total();
    assert.throws(() => requests.accept({ actorId: "DOC", id: a.id, now }), /pas pour ton entreprise/);
    requests.accept({ actorId: "MECA", id: a.id, now });
    assert.throws(() => requests.accept({ actorId: "MECA", id: b.id, now }), /Termine d'abord/);
    assert.throws(() => requests.finish({ actorId: "MECA", id: a.id, now: now + MIN }), /Prends le temps/);
    assert.match(requests.finish({ actorId: "MECA", id: a.id, now: now + 3 * MIN }), /paie 100 \$/);
    assert.throws(() => requests.finish({ actorId: "MECA", id: a.id, now: now + 4 * MIN }));
    assert.strictEqual(invoices.balanceOf(ids.garage), 10_000);
    requests.refuse({ actorId: "MECA", id: b.id, now });
    // Hôpital : sa propre caisse, et le malade guérit
    const h = add("hospital", { price: 150 }, now);
    db.prepare("UPDATE npc_people SET sick_until = ? WHERE id = ?").run(now + 1e9, h.npc);
    requests.accept({ actorId: "DOC", id: h.id, now });
    requests.finish({ actorId: "DOC", id: h.id, now: now + 3 * MIN });
    assert.strictEqual(hospitalFunds.balanceOf(ids.hospital), 15_000);
    assert.strictEqual(db.prepare("SELECT sick_until AS s FROM npc_people WHERE id = ?").get(h.npc).s, 0);
    // Plainte : rien à encaisser
    const p = add("police", { price: 0 }, now);
    requests.accept({ actorId: "COP", id: p.id, now });
    assert.match(requests.finish({ actorId: "COP", id: p.id, now: now + 3 * MIN }), /remercie/);
    assert.strictEqual(total(), before);
});

test("demandes : négocier une seule fois, 30 % au plus, et le PNJ peut partir", () => {
    const now = paris(22, 18);
    const a = add("garage", {}, now);
    assert.throws(() => requests.counter({ actorId: "MECA", id: a.id, price: 200, now }), /entre 101 et 130/);
    assert.match(requests.counter({ actorId: "MECA", id: a.id, price: 101, now, random: () => 0.9 }), /accepte 101/);
    assert.throws(() => requests.counter({ actorId: "MECA", id: a.id, price: 105, now }), /déjà négocié/);
    requests.refuse({ actorId: "MECA", id: a.id, now });
    const b = add("garage", { wallet: 10_000 }, now);
    assert.match(requests.counter({ actorId: "MECA", id: b.id, price: 130, now, random: () => 0 }), /s'en va/);
    assert.throws(() => requests.accept({ actorId: "MECA", id: b.id, now }), /déjà partie/);
    // PNJ supprimé pendant la scène
    const c = add("garage", {}, now);
    requests.accept({ actorId: "MECA", id: c.id, now });
    npcs.remove({ id: c.npc });
    assert.throws(() => requests.finish({ actorId: "MECA", id: c.id, now: now + 3 * MIN }), /déjà partie/);
});
