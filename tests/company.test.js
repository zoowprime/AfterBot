// Tests des entreprises (sans Discord) : node --test tests/
process.env.DATABASE_PATH = ":memory:";
const test = require("node:test");
const assert = require("node:assert");
const inv = require("../src/inventory/inventory");
const co = require("../src/company/company");

const BOSS = "701", EMP = "702", OTHER = "703", NOPE = "704", STAFF = "799";
const makeCharacter = (id, first) => inv.createCharacter({
    discordId: id, firstName: first, lastName: "Test", nationality: "Américaine",
    sex: "Homme", birthplace: "Vice City", age: 30, photo: null
});
const slotOf = (id, itemId) => inv.getSlots(id).find((s) => s.item_id === itemId);
const stockOf = (companyId, itemId) => co.getStock(companyId).find((s) => s.item_id === itemId);

let company;

test("création par le staff : le joueur devient patron", () => {
    makeCharacter(BOSS, "Patron");
    makeCharacter(EMP, "Employe");
    makeCharacter(OTHER, "Autre");
    assert.throws(() => co.createCompany({ bossId: NOPE, name: "Sans Perso", staffId: STAFF }), /personnage/);
    company = co.createCompany({ bossId: BOSS, name: "  Vice   Motors ", staffId: STAFF });
    assert.equal(company.name, "Vice Motors");
    assert.equal(co.membershipOf(BOSS).role, "boss");
    assert.throws(() => co.createCompany({ bossId: OTHER, name: "vice motors", staffId: STAFF }), /déjà/);
    assert.throws(() => co.createCompany({ bossId: BOSS, name: "Autre Boîte", staffId: STAFF }), /déjà partie/);
});

test("recruter / virer : seulement le patron", () => {
    co.hire({ bossId: BOSS, employeeId: EMP });
    assert.equal(co.membershipOf(EMP).role, "employee");
    assert.throws(() => co.hire({ bossId: BOSS, employeeId: EMP }), /déjà chez toi/);
    assert.throws(() => co.hire({ bossId: EMP, employeeId: OTHER }), /Seul le patron/);
    assert.throws(() => co.hire({ bossId: BOSS, employeeId: NOPE }), /personnage/);
    co.hire({ bossId: BOSS, employeeId: OTHER });
    co.fire({ bossId: BOSS, employeeId: OTHER, reason: "test" });
    assert.equal(co.membershipOf(OTHER), null);
    assert.throws(() => co.fire({ bossId: BOSS, employeeId: OTHER }), /ne travaille pas/);
    assert.deepEqual(co.getEmployees(company.id).map((e) => e.discord_id), [EMP]);
});

test("déposer : de l'inventaire vers le stock, quantités et objets uniques", () => {
    inv.staffAdd({ discordId: EMP, itemId: "pain", quantity: 10 });
    inv.staffAdd({ discordId: EMP, itemId: "lampe_torche", quantity: 2 });
    co.deposit({ discordId: EMP, slotId: slotOf(EMP, "pain").id, quantity: 4 });
    assert.equal(slotOf(EMP, "pain").quantity, 6);
    assert.equal(stockOf(company.id, "pain").quantity, 4);
    // objet unique : une case = 1 objet, mais il s'empile dans le stock
    co.deposit({ discordId: EMP, slotId: slotOf(EMP, "lampe_torche").id, quantity: 99 });
    co.deposit({ discordId: EMP, slotId: slotOf(EMP, "lampe_torche").id, quantity: 1 });
    assert.equal(stockOf(company.id, "lampe_torche").quantity, 2);
    assert.equal(slotOf(EMP, "lampe_torche"), undefined);
    // les papiers restent sur soi
    assert.throws(() => co.deposit({ discordId: EMP, slotId: slotOf(EMP, "permis").id, quantity: 1 }), /papiers/);
    // pas membre : impossible
    assert.throws(() => co.deposit({ discordId: OTHER, slotId: 1, quantity: 1 }), /aucune entreprise/);
});

test("retirer : limite de l'inventaire et blocage par le patron", () => {
    const lamps = stockOf(company.id, "lampe_torche");
    co.withdraw({ discordId: EMP, stockId: lamps.id, quantity: 2 });
    assert.equal(inv.getSlots(EMP).filter((s) => s.item_id === "lampe_torche").length, 2, "2 cases d'objets uniques");
    assert.equal(stockOf(company.id, "lampe_torche"), undefined);

    co.setWithdrawOpen({ bossId: BOSS, open: false });
    const bread = stockOf(company.id, "pain");
    assert.throws(() => co.withdraw({ discordId: EMP, stockId: bread.id, quantity: 1 }), /bloqué/);
    assert.throws(() => co.setWithdrawOpen({ bossId: EMP, open: true }), /Seul le patron/);
    // le patron, lui, peut toujours retirer
    co.withdraw({ discordId: BOSS, stockId: bread.id, quantity: 1 });
    assert.equal(slotOf(BOSS, "pain").quantity, 1);
    co.setWithdrawOpen({ bossId: BOSS, open: true });
    assert.throws(() => co.withdraw({ discordId: EMP, stockId: bread.id, quantity: 50 }), /que 3/);
});

test("stockage : 4 tonnes maximum, rien ne bouge si c'est trop lourd", () => {
    // 3 pains (0,75 kg) déjà dedans ; on remplit presque avec des kits (1,5 kg)
    inv.staffAdd({ discordId: BOSS, itemId: "kit_reparation", quantity: 5 });
    for (const s of inv.getSlots(BOSS).filter((s) => s.item_id === "kit_reparation")) {
        co.deposit({ discordId: BOSS, slotId: s.id, quantity: 1 });
    }
    assert.equal(co.stockSummary(company.id).weight, 750 + 7500);
    // on simule un stock quasi plein
    const { db } = require("../src/database/db");
    db.prepare("UPDATE rp_company_stock SET quantity = 2664 WHERE company_id = ? AND item_id = 'kit_reparation'").run(company.id);
    assert.equal(co.stockSummary(company.id).weight, 750 + 3_996_000);
    inv.staffAdd({ discordId: BOSS, itemId: "gilet_pare_balles", quantity: 1 });
    const vest = slotOf(BOSS, "gilet_pare_balles");
    assert.throws(() => co.deposit({ discordId: BOSS, slotId: vest.id, quantity: 1 }), /trop plein/);
    assert.ok(slotOf(BOSS, "gilet_pare_balles"), "le gilet est resté dans l'inventaire");
});

test("détruire : seulement le patron ; journal complet", () => {
    const bread = stockOf(company.id, "pain");
    assert.throws(() => co.destroy({ bossId: EMP, stockId: bread.id, quantity: 1 }), /Seul le patron/);
    co.destroy({ bossId: BOSS, stockId: bread.id, quantity: 3 });
    assert.equal(stockOf(company.id, "pain"), undefined);
    const actions = co.getLogs(company.id, 100).map((l) => l.action);
    for (const a of ["create", "hire", "fire", "deposit", "withdraw", "lock", "unlock", "destroy"]) {
        assert.ok(actions.includes(a), `journal : ${a}`);
    }
});

test("quitter, changer de patron, fermer", () => {
    assert.throws(() => co.quit({ discordId: BOSS }), /patron ne peut pas/);
    co.quit({ discordId: EMP });
    assert.equal(co.membershipOf(EMP), null);

    co.hire({ bossId: BOSS, employeeId: EMP });
    co.changeBoss({ companyId: company.id, newBossId: EMP, staffId: STAFF, keepOldBoss: true });
    assert.equal(co.membershipOf(EMP).role, "boss");
    assert.equal(co.membershipOf(BOSS).role, "employee");

    co.renameCompany({ companyId: company.id, name: "Vice Garage", staffId: STAFF });
    assert.equal(co.getCompany(company.id).name, "Vice Garage");

    const { stock } = co.deleteCompany({ companyId: company.id, staffId: STAFF, reason: "test" });
    assert.ok(stock.length > 0);
    assert.equal(co.getCompany(company.id), null);
    assert.equal(co.membershipOf(BOSS), null);
    assert.equal(co.membershipOf(EMP), null);
    assert.equal(co.getStock(company.id).length, 0);
    assert.ok(co.getLogs(company.id, 100).some((l) => l.action === "delete"), "le journal reste après la fermeture");
});

test("image du stockage : se dessine (vide et plein, plusieurs pages)", async () => {
    const { renderStorage } = require("../src/company/render");
    const { ITEMS } = require("../src/inventory/catalogue");
    const empty = await renderStorage({ slots: [], weight: 0, maxWeight: co.MAX_WEIGHT });
    assert.ok(empty.length > 1000);
    const slots = ITEMS.filter((i) => !i.document).slice(0, 25).map((item, i) => ({ item_id: item.id, quantity: i + 1, item }));
    const page2 = await renderStorage({ slots, weight: 3_000_000, maxWeight: co.MAX_WEIGHT, page: 1 });
    assert.ok(page2.length > 1000);
});

test("reset du personnage : l'employé quitte, le patron ferme son entreprise", () => {
    const R_BOSS = "711", R_EMP = "712", R_SOLO = "713";
    makeCharacter(R_BOSS, "Patronne");
    makeCharacter(R_EMP, "Salarie");
    makeCharacter(R_SOLO, "Solo");
    const shop = co.createCompany({ bossId: R_BOSS, name: "Reset Garage", staffId: STAFF });
    co.hire({ bossId: R_BOSS, employeeId: R_EMP });

    // Sans entreprise : seulement le personnage
    let r = co.resetCharacter({ discordId: R_SOLO, staffId: STAFF, reason: "test" });
    assert.equal(r.company, null);
    assert.equal(inv.getCharacter(R_SOLO), null);

    // Employé : retiré de l'entreprise, qui continue
    const boss2 = "714";
    makeCharacter(boss2, "Autre");
    r = co.resetCharacter({ discordId: R_EMP, staffId: STAFF, reason: "nouveau perso" });
    assert.equal(r.company.role, "employee");
    assert.equal(co.membershipOf(R_EMP), null);
    assert.ok(co.getCompany(shop.id));

    // Patron : entreprise fermée, employés libérés
    makeCharacter(R_EMP, "Salarie");
    co.hire({ bossId: R_BOSS, employeeId: R_EMP });
    r = co.resetCharacter({ discordId: R_BOSS, staffId: STAFF, reason: "nouveau perso" });
    assert.equal(r.company.role, "boss");
    assert.equal(r.company.employees.length, 1);
    assert.equal(co.getCompany(shop.id), undefined);
    assert.equal(co.membershipOf(R_EMP), null);
    assert.equal(inv.getCharacter(R_BOSS), null);
    assert.ok(co.getLogs(shop.id).some((l) => l.action === "delete" && /Personnage réinitialisé/.test(l.note)));

    // Pas de personnage : rien ne change (erreur lisible)
    assert.throws(() => co.resetCharacter({ discordId: R_BOSS, staffId: STAFF }), /rien à réinitialiser/);
});
