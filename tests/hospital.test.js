// Tests de l'hôpital (étape 1 : secteur, postes, licences) : node --test tests/
process.env.DATABASE_PATH = ":memory:";
const test = require("node:test");
const assert = require("node:assert");
const crypto = require("crypto");
const { db } = require("../src/database/db");
const bank = require("../src/economy/bank");
const inv = require("../src/inventory/inventory");
const company = require("../src/company/company");
const { createApiServer } = require("../src/api/server");

const GRADES = { RESP: "respStaff", MODO: "moderateur" };
const client = {
    config: { discord: { clientId: "1" }, api: { port: 0, phoneUrl: "http://localhost:5173", clientSecret: "x" }, channels: {} },
    panelDirectory: {
        isWhitelisted: async () => true,
        staffGrade: async (id) => GRADES[id] || null,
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
    const type = res.headers.get("content-type") || "";
    return { status: res.status, body: type.includes("json") ? await res.json() : null, type };
}

test.before(async () => {
    server = createApiServer(client).listen(0);
    await new Promise((r) => server.once("listening", r));
    base = `http://127.0.0.1:${server.address().port}`;
    for (const [id, first] of [["DIR", "Ana"], ["DOC", "Bob"], ["NUR", "Cid"], ["AMB", "Dan"], ["OUT", "Eve"], ["RESP", "Rex"], ["BOSS2", "Fay"]]) {
        bank.createPlayer({ discordId: id, firstName: first, lastName: "Test" });
        inv.createCharacter({ discordId: id, firstName: first, lastName: "Test", nationality: "Américaine", sex: "Homme", birthplace: "Vice City", age: 30, photo: null });
    }
});
test.after(() => server.close());

test("hôpital : secteur à la création, un seul hôpital, postes, effectif et licences", async () => {
    const resp = login("RESP");
    const modo = login("MODO");
    // Le secteur est proposé et doit exister
    const sectors = await call(resp, "GET", "/api/panel/staff/sectors");
    assert.ok(sectors.body.sectors.some((s) => s.id === "hospital"));
    assert.equal((await call(resp, "POST", "/api/panel/staff/players/DIR/company/create", { name: "Clinique", sector: "boulangerie" })).status, 400);
    const created = await call(resp, "POST", "/api/panel/staff/players/DIR/company/create", { name: "Hôpital Central", sector: "hospital" });
    assert.equal(created.status, 200, JSON.stringify(created.body));
    // Un seul hôpital en ville
    assert.equal((await call(resp, "POST", "/api/panel/staff/players/BOSS2/company/create", { name: "Clinique Nord", sector: "hospital" })).status, 400);
    const hosp = company.membershipOf("DIR").company;
    assert.equal(hosp.sector, "hospital");
    assert.ok(hosp.activity.length > 0);
    for (const id of ["DOC", "NUR", "AMB"]) company.staffHire({ companyId: hosp.id, employeeId: id, staffId: "RESP" });

    // Le patron est directeur par défaut ; les employés sont à affecter
    const dir = login("DIR");
    let o = await call(dir, "GET", `/api/panel/hospital/${hosp.id}`);
    assert.equal(o.status, 200, JSON.stringify(o.body));
    assert.equal(o.body.me.role, "director");
    assert.equal(o.body.team.find((p) => p.id === "DOC").role, null);
    assert.equal(o.body.staffing.level, "incomplete");
    // Un non-membre n'y a pas accès ; un employé ne donne pas de poste
    assert.equal((await call(login("OUT"), "GET", `/api/panel/hospital/${hosp.id}`)).status, 400);
    assert.equal((await call(login("DOC"), "POST", `/api/panel/hospital/${hosp.id}/role`, { memberId: "DOC", role: "director" })).status, 400);

    // Postes : un médecin sans licence est signalé
    const setDoc = await call(dir, "POST", `/api/panel/hospital/${hosp.id}/role`, { memberId: "DOC", role: "doctor" });
    assert.equal(setDoc.status, 200);
    assert.match(setDoc.body.message, /exercice illégal/);
    await call(dir, "POST", `/api/panel/hospital/${hosp.id}/role`, { memberId: "NUR", role: "nurse" });
    await call(dir, "POST", `/api/panel/hospital/${hosp.id}/role`, { memberId: "AMB", role: "paramedic" });
    o = await call(dir, "GET", `/api/panel/hospital/${hosp.id}`);
    assert.equal(o.body.staffing.level, "incomplete"); // licences manquantes

    // Licences : seul le Resp. staff délivre ; le papier arrive dans l'inventaire
    assert.equal((await call(modo, "POST", "/api/panel/staff/players/DOC/licences", { kind: "doctor", action: "issue" })).status, 403);
    const issued = await call(resp, "POST", "/api/panel/staff/players/DOC/licences", { kind: "doctor", action: "issue" });
    assert.equal(issued.status, 200, JSON.stringify(issued.body));
    assert.match(issued.body.licences.doctor.number, /^LM-\d{4}-\d{4}$/);
    assert.equal(inv.countOf("DOC", "licence_medecin"), 1);
    assert.equal((await call(resp, "POST", "/api/panel/staff/players/DOC/licences", { kind: "doctor", action: "issue" })).status, 400);
    await call(resp, "POST", "/api/panel/staff/players/NUR/licences", { kind: "nurse", action: "issue" });
    o = await call(dir, "GET", `/api/panel/hospital/${hosp.id}`);
    assert.equal(o.body.staffing.level, "minimum");
    const docView = await call(login("DOC"), "GET", `/api/panel/hospital/${hosp.id}`);
    assert.equal(docView.body.me.can.medical, true);
    assert.equal(docView.body.me.can.manage, false); // un directeur est en poste

    // Le papier se dessine (image webp) depuis l'inventaire
    const docCookie = login("DOC");
    const slot = (await call(docCookie, "GET", "/api/panel/inventory")).body.items.find((i) => i.itemId === "licence_medecin");
    assert.ok(slot?.image);
    const img = await call(docCookie, "GET", slot.image);
    assert.equal(img.status, 200);
    assert.match(img.type, /webp/);
    // Il ne se donne pas
    assert.equal((await call(docCookie, "POST", "/api/panel/inventory/give", { slotId: slot.id, toId: "NUR", quantity: 1 })).status, 400);

    // Suspendue (motif obligatoire) : plus le droit de soigner ; rétablie ; retirée = papier confisqué
    assert.equal((await call(resp, "POST", "/api/panel/staff/players/DOC/licences", { kind: "doctor", action: "suspend" })).status, 400);
    assert.equal((await call(resp, "POST", "/api/panel/staff/players/DOC/licences", { kind: "doctor", action: "suspend", motif: "Faute grave" })).status, 200);
    assert.equal((await call(docCookie, "GET", `/api/panel/hospital/${hosp.id}`)).body.me.can.medical, false);
    const newVersion = (await call(docCookie, "GET", "/api/panel/inventory")).body.items.find((i) => i.itemId === "licence_medecin").image;
    assert.notEqual(newVersion, slot.image);
    await call(resp, "POST", "/api/panel/staff/players/DOC/licences", { kind: "doctor", action: "restore" });
    assert.equal((await call(docCookie, "GET", `/api/panel/hospital/${hosp.id}`)).body.me.can.medical, true);
    await call(resp, "POST", "/api/panel/staff/players/DOC/licences", { kind: "doctor", action: "revoke", motif: "Mort par négligence" });
    assert.equal(inv.countOf("DOC", "licence_medecin"), 0);
    // Fiche staff : les licences sont visibles
    const fiche = await call(resp, "GET", "/api/panel/staff/players/DOC");
    assert.equal(fiche.body.licences.doctor.status, "revoked");
    assert.equal(fiche.body.company.sector, "hospital");

    // Sans directeur : un médecin licencié reprend la gestion
    await call(resp, "POST", "/api/panel/staff/players/DOC/licences", { kind: "doctor", action: "issue" });
    await call(dir, "POST", `/api/panel/hospital/${hosp.id}/role`, { memberId: "DIR", role: "secretary" });
    assert.equal((await call(docCookie, "GET", `/api/panel/hospital/${hosp.id}`)).body.me.can.manage, true);

    // Le reset du personnage annule la licence
    company.resetCharacter({ discordId: "NUR", staffId: "RESP" });
    inv.createCharacter({ discordId: "NUR", firstName: "Cid", lastName: "Neuf", nationality: "Américaine", sex: "Homme", birthplace: "Vice City", age: 30, photo: null });
    assert.equal(require("../src/hospital/licences").isLicensed("NUR", "nurse"), false);

    // Gouvernement : un agent de la Santé nommé par le staff délivre aussi les licences (pas sur lui-même)
    const gov = login("OUT");
    assert.equal((await call(gov, "GET", "/api/panel/health")).status, 400);
    assert.equal((await call(resp, "POST", "/api/panel/staff/players/OUT/health-official", { on: true })).body.healthOfficial, true);
    assert.equal((await call(gov, "GET", "/api/panel/jobs")).body.job.health, true);
    const found = await call(gov, "GET", "/api/panel/health?q=Cid");
    assert.ok(found.body.players.some((p) => p.id === "NUR"));
    const govIssue = await call(gov, "POST", "/api/panel/health/players/NUR/licences", { kind: "nurse", action: "issue" });
    assert.equal(govIssue.status, 200, JSON.stringify(govIssue.body));
    assert.equal(govIssue.body.player.licences.nurse.status, "active");
    assert.equal((await call(gov, "POST", "/api/panel/health/players/OUT/licences", { kind: "doctor", action: "issue" })).status, 400);
    await call(resp, "POST", "/api/panel/staff/players/OUT/health-official", { on: false });
    assert.equal((await call(gov, "POST", "/api/panel/health/players/NUR/licences", { kind: "nurse", action: "suspend", motif: "Test" })).status, 400);
});

test("hôpital : dossier patient, triage, constantes, diagnostic, aggravation et décès", async () => {
    const resp = login("RESP");
    const hosp = company.membershipOf("DIR").company;
    const patientsMod = require("../src/hospital/patients");
    // Équipe : DOC médecin licencié, AMB ambulancier, NUR infirmier (relicencié après son reset)
    company.staffHire({ companyId: hosp.id, employeeId: "NUR", staffId: "RESP" }).catch?.(() => {});
    const dir = login("DIR");
    await call(dir, "POST", `/api/panel/hospital/${hosp.id}/role`, { memberId: "NUR", role: "nurse" });
    await call(resp, "POST", "/api/panel/staff/players/NUR/licences", { kind: "nurse", action: "issue" });
    const doc = login("DOC");
    const amb = login("AMB");
    const nur = login("NUR");
    const base = `/api/panel/hospital/${hosp.id}/patients`;

    // Recherche du patient, ouverture du dossier par l'ambulancier avec un bon bilan
    const people = await call(amb, "GET", `/api/panel/hospital/${hosp.id}/people?q=Rex`);
    assert.ok(people.body.people.some((p) => p.id === "RESP"));
    assert.equal((await call(amb, "POST", base, { patientId: "AMB", arrival: "walk", circumstance: "fall" })).status, 400);
    const opened = await call(amb, "POST", base, { patientId: "RESP", arrival: "ambulance", circumstance: "gunshot", reason: "Touché à l'épaule", report: "Plaie par balle épaule gauche, compression faite, conscient." });
    assert.equal(opened.status, 200, JSON.stringify(opened.body));
    const file = opened.body.file;
    assert.equal(file.state, "critical");
    assert.equal(file.pathology, undefined); // cachée
    assert.ok(file.nextChangeIn > patientsMod.STEP_MS); // bonus du bilan
    // Pas deux dossiers ouverts pour le même patient
    assert.equal((await call(amb, "POST", base, { patientId: "RESP", arrival: "walk", circumstance: "fall" })).status, 400);

    // Rôles : l'ambulancier ne fait pas le scanner ni le diagnostic ; l'infirmier trie
    assert.equal((await call(amb, "POST", `${base}/${file.id}/scan`)).status, 400);
    assert.equal((await call(nur, "POST", `${base}/${file.id}/triage`, { triage: "critical" })).status, 200);
    const vitals = await call(amb, "POST", `${base}/${file.id}/vitals`);
    assert.equal(vitals.status, 200);
    assert.ok(vitals.body.file.exams.vitals.data.hr > 100);
    // Le médecin ne conclut pas sans examen... ici il y en a un ; scanner + interrogatoire
    assert.equal((await call(doc, "POST", `${base}/${file.id}/scan`)).status, 200);
    const interview = await call(doc, "POST", `${base}/${file.id}/interview`);
    assert.ok(interview.body.file.exams.interview.data.complaints.length >= 1);
    const diag = await call(doc, "POST", `${base}/${file.id}/diagnose`, { pathology: "gunshot" });
    assert.equal(diag.body.file.diagnosis.name, "Blessure par balle");
    assert.ok(diag.body.file.protocol.some((t) => t.label === "Chirurgie"));
    // Pas de sortie normale tant qu'il n'est pas stable
    assert.equal((await call(doc, "POST", `${base}/${file.id}/discharge`)).status, 400);

    // Sans soins : 15 min plus tard (après le bonus), il meurt (critique → décès)
    db.prepare("UPDATE hospital_patients SET clock_at = ? WHERE id = ?").run(Date.now() - patientsMod.STEP_MS - 1000, file.id);
    const list = await call(nur, "GET", base);
    assert.ok(list.body.closed.some((f) => f.id === file.id && f.status === "dead"));
    assert.equal((await call(nur, "POST", `${base}/${file.id}/vitals`)).status, 400);

    // Pathologie mineure : ne dépasse pas « Instable » ; stabiliser remet le compteur ; sortie contre avis médical
    const row = patientsMod.openFile({ actorId: "AMB", companyId: hosp.id, patientId: "OUT", arrival: "walk", circumstance: "belly", random: () => 0 });
    assert.equal(row.pathology, "gastro");
    db.prepare("UPDATE hospital_patients SET clock_at = ? WHERE id = ?").run(Date.now() - 5 * patientsMod.STEP_MS, row.id);
    let f = (await call(nur, "GET", `${base}/${row.id}`)).body.file;
    assert.equal(f.state, "unstable");
    assert.equal(f.nextChangeIn, null);
    f = (await call(nur, "POST", `${base}/${row.id}/stabilize`, { gesture: "Perfusion" })).body.file;
    assert.ok(f.events.some((e) => e.kind === "stabilize"));
    assert.equal((await call(nur, "POST", `${base}/${row.id}/discharge`, { againstAdvice: true, note: "Refuse les soins" })).status, 400); // infirmier : pas le secrétariat
    const left = await call(doc, "POST", `${base}/${row.id}/discharge`, { againstAdvice: true, note: "Refuse les soins" });
    assert.equal(left.body.file.status, "left");
});

test("hôpital : pharmacie, médicaments au patient, qualité, registre des stupéfiants, guérison", async () => {
    const hosp = company.membershipOf("DIR").company;
    const patientsMod = require("../src/hospital/patients");
    const pharmacy = require("../src/hospital/pharmacy");
    const doc = login("DOC");
    const nur = login("NUR");
    const amb = login("AMB");
    const dir = login("DIR");
    const base = `/api/panel/hospital/${hosp.id}`;
    // Dépôt depuis l'inventaire (DOC porte les produits)
    for (const [id, q] of [["morphine", 3], ["serum", 4], ["antibiotique", 2], ["hemostatique", 2], ["anesthesiant", 2], ["antalgique", 1]]) inv.addRaw("DOC", id, q);
    assert.equal((await call(doc, "POST", `${base}/pharmacy/deposit`, { itemId: "pain", quantity: 1 })).status, 400);
    for (const id of ["morphine", "serum", "antibiotique", "hemostatique", "anesthesiant", "antalgique"]) {
        const r = await call(doc, "POST", `${base}/pharmacy/deposit`, { itemId: id, quantity: inv.countOf("DOC", id) });
        assert.equal(r.status, 200, JSON.stringify(r.body));
    }
    let ph = (await call(doc, "GET", `${base}/pharmacy`)).body;
    assert.equal(ph.meds.find((m) => m.id === "morphine").byQuality.standard, 3);
    assert.ok(ph.unsigned >= 2); // morphine + anesthésiant entrés au registre

    // Blessure par balle : hémostatique, morphine, anesthésiant, antibiotique + chirurgie
    const row = patientsMod.openFile({ actorId: "AMB", companyId: hosp.id, patientId: "OUT", arrival: "walk", circumstance: "gunshot" });
    const file = `${base}/patients/${row.id}`;
    // L'infirmier ne donne rien sans prescription ; l'ambulancier seulement du sérum
    assert.equal((await call(nur, "POST", `${file}/administer`, { itemId: "morphine" })).status, 400);
    assert.equal((await call(amb, "POST", `${file}/administer`, { itemId: "morphine" })).status, 400);
    assert.equal((await call(amb, "POST", `${file}/administer`, { itemId: "serum" })).status, 200);
    await call(doc, "POST", `${file}/vitals`);
    await call(doc, "POST", `${file}/diagnose`, { pathology: "gunshot" });
    // Une fois prescrit, l'infirmier injecte
    assert.equal((await call(nur, "POST", `${file}/administer`, { itemId: "morphine" })).status, 200);
    for (const id of ["hemostatique", "anesthesiant", "antibiotique"]) assert.equal((await call(doc, "POST", `${file}/administer`, { itemId: id })).status, 200);
    let f = (await call(doc, "GET", file)).body.file;
    assert.equal(f.state, "unstable"); // amélioré, mais il manque la chirurgie
    assert.equal(f.treated, false);
    assert.ok(f.given.some((g) => g.id === "morphine"));
    // Plus de stock : erreur claire
    assert.equal(pharmacy.countOf(hosp.id, "hemostatique"), 1);
    // Chirurgie (faite par le mini-jeu à l'étape 6) : on la simule ici
    db.prepare("UPDATE hospital_patients SET acts = ? WHERE id = ?").run(JSON.stringify({ surgery: true }), row.id);
    patientsMod.checkCured(row.id, "DOC");
    f = (await call(doc, "GET", file)).body.file;
    assert.equal(f.state, "stable");
    assert.equal(f.treated, true);
    assert.equal(f.nextChangeIn, null);
    // Sortie normale avec ordonnance
    const out = await call(doc, "POST", `${file}/discharge`, { prescription: "Antalgique léger 3 fois par jour" });
    assert.equal(out.body.file.prescription, "Antalgique léger 3 fois par jour");

    // Registre : sorties de morphine et d'anesthésiant pour ce patient ; seul le secrétariat/directeur signe
    ph = (await call(doc, "GET", `${base}/pharmacy`)).body;
    assert.ok(ph.registry.some((r) => r.direction === "out" && r.itemId === "morphine" && r.fileId === row.id));
    assert.equal((await call(nur, "POST", `${base}/registry/sign`, { ids: "all" })).status, 400);
    // DIR est secrétaire depuis le premier test : il signe tout
    const signed = await call(dir, "POST", `${base}/registry/sign`, { ids: "all" });
    assert.equal(signed.status, 200, JSON.stringify(signed.body));
    assert.equal(signed.body.unsigned, 0);
    // Retrait vers l'inventaire : stock courant pour tout poste, réserve sécurisée pour les soignants
    assert.equal((await call(nur, "POST", `${base}/pharmacy/withdraw`, { itemId: "serum", quantity: 1 })).status, 200);
    assert.equal((await call(doc, "POST", `${base}/pharmacy/withdraw`, { itemId: "serum", quantity: 1 })).status, 200);
});

test("hôpital : caisse, filières d'approvisionnement, paie, factures, signalements", async () => {
    const hosp = company.membershipOf("DIR").company;
    const finance = require("../src/hospital/finance");
    const pharmacy = require("../src/hospital/pharmacy");
    const patientsMod = require("../src/hospital/patients");
    const doc = login("DOC");
    const nur = login("NUR");
    const dir = login("DIR");
    const out = login("OUT");
    const base = `/api/panel/hospital/${hosp.id}`;
    db.prepare("UPDATE players SET current_balance = ? WHERE discord_id = ?").run(2_000_000, "DOC"); // 20 000 $
    db.prepare("UPDATE players SET current_balance = ? WHERE discord_id = ?").run(500_000, "OUT");

    // Caisse : la gestion l'alimente, l'infirmier ne voit pas les comptes
    assert.equal((await call(nur, "POST", `${base}/finance/fund`, { amount: 100 })).status, 400);
    assert.equal((await call(doc, "POST", `${base}/finance/fund`, { amount: 50_000 })).status, 400); // pas assez sur le compte
    let r = await call(doc, "POST", `${base}/finance/fund`, { amount: 15_000 });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.balance, 1_500_000);
    assert.equal(bank.getPlayer("DOC").current_balance, 500_000);

    // Caisse de médicaments : instantané, registre pour les stupéfiants
    const morphineBefore = pharmacy.countOf(hosp.id, "morphine");
    r = await call(doc, "POST", `${base}/finance/buy`, { channel: "crate", itemId: "morphine", quantity: 2 });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.balance, 1_500_000 - 2 * 52_000);
    assert.equal(pharmacy.countOf(hosp.id, "morphine"), morphineBefore + 2);
    assert.ok(pharmacy.registry(hosp.id).some((x) => x.reason === "Caisse livrée"));
    // Fournisseur : ingrédients seulement
    assert.equal((await call(doc, "POST", `${base}/finance/buy`, { channel: "supplier", itemId: "morphine", quantity: 1 })).status, 400);
    assert.equal((await call(doc, "POST", `${base}/finance/buy`, { channel: "supplier", itemId: "pavot", quantity: 5 })).status, 200);
    assert.equal(pharmacy.countOf(hosp.id, "pavot"), 5);
    // Marché noir (hasard maîtrisé) : arnaque, puis livraison médiocre tracée, hors registre
    const regBefore = pharmacy.registry(hosp.id).length;
    const scam = finance.buy({ actorId: "DOC", companyId: hosp.id, channel: "black", itemId: "morphine", quantity: 1, random: () => 0.1 });
    assert.equal(scam.outcome, "scam");
    const seq = [0.1, 0.9, 0.1]; // tracé, pas d'arnaque, médiocre
    const deal = finance.buy({ actorId: "DOC", companyId: hosp.id, channel: "black", itemId: "morphine", quantity: 1, random: () => seq.shift() });
    assert.equal(deal.outcome, "delivered");
    assert.equal(deal.quality, "poor");
    assert.equal(pharmacy.countOf(hosp.id, "morphine", "poor"), 1);
    assert.equal(pharmacy.registry(hosp.id).length, regBefore);
    assert.ok(finance.flags().length >= 2);
    // Le Département de la Santé voit les signalements
    const resp = login("RESP");
    await call(resp, "POST", "/api/panel/staff/players/BOSS2/health-official", { on: true });
    const gov = (await call(login("BOSS2"), "GET", "/api/panel/health")).body;
    assert.ok(gov.flags.some((f) => f.kind === "black_market"));

    // Paie : salaire fixé, tout ou rien
    assert.equal((await call(doc, "POST", `${base}/finance/salary`, { memberId: "NUR", amount: 800 })).status, 200);
    assert.equal((await call(doc, "POST", `${base}/finance/salary`, { memberId: "OUT", amount: 800 })).status, 400);
    const nurBefore = bank.getPlayer("NUR").current_balance;
    r = await call(doc, "POST", `${base}/finance/payroll`);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(bank.getPlayer("NUR").current_balance, nurBefore + 80_000);
    db.prepare("UPDATE hospital_salaries SET salary = ? WHERE discord_id = 'NUR'").run(100_000_000);
    assert.equal((await call(doc, "POST", `${base}/finance/payroll`)).status, 400);

    // Facture : secrétariat (DIR) facture, le patient paie depuis son compte
    const row = patientsMod.openFile({ actorId: "NUR", companyId: hosp.id, patientId: "OUT", arrival: "walk", circumstance: "fall" });
    const file = (await call(dir, "GET", `${base}/patients/${row.id}`)).body.file;
    assert.ok(file.suggestedBill > 0);
    assert.equal(file.bill, null);
    assert.equal((await call(nur, "POST", `${base}/bills`, { fileId: row.id, amount: 300 })).status, 400);
    const bill = await call(dir, "POST", `${base}/bills`, { fileId: row.id, amount: 300, motif: "Consultation" });
    assert.equal(bill.status, 200, JSON.stringify(bill.body));
    assert.equal((await call(dir, "POST", `${base}/bills`, { fileId: row.id, amount: 300 })).status, 400); // déjà facturé
    let care = (await call(out, "GET", "/api/panel/care")).body;
    assert.equal(care.bills[0].status, "unpaid");
    const before = finance.balanceOf(hosp.id);
    const paid = await call(out, "POST", `/api/panel/care/bills/${care.bills[0].id}/pay`);
    assert.equal(paid.status, 200, JSON.stringify(paid.body));
    assert.equal(finance.balanceOf(hosp.id), before + 30_000);
    assert.equal(bank.getPlayer("OUT").current_balance, 470_000);
    assert.equal((await call(out, "POST", `/api/panel/care/bills/${care.bills[0].id}/pay`)).status, 400);
    care = (await call(out, "GET", "/api/panel/care")).body;
    assert.ok(care.prescriptions.some((p) => p.text.includes("Antalgique")));
});

test("hôpital : laboratoire, mini-jeu de production rejoué et noté par le serveur", async () => {
    const hosp = company.membershipOf("DIR").company;
    const lab = require("../src/hospital/lab");
    const pharmacy = require("../src/hospital/pharmacy");
    const nur = login("NUR");
    const amb = login("AMB");
    const base = `/api/panel/hospital/${hosp.id}`;
    for (const [id, n] of [["ecorce_saule", 4], ["menthe", 2], ["eau_sterile", 2]]) pharmacy.addRaw(hosp.id, id, n);

    // L'ambulancier n'a pas accès au labo ; il manque des ingrédients pour l'antibiotique
    assert.equal((await call(amb, "POST", `${base}/lab/start`, { medId: "antalgique" })).status, 400);
    assert.equal((await call(nur, "POST", `${base}/lab/start`, { medId: "antibiotique" })).status, 400);
    let r = await call(nur, "POST", `${base}/lab/start`, { medId: "antalgique" });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(pharmacy.countOf(hosp.id, "ecorce_saule"), 2);
    assert.equal((await call(nur, "POST", `${base}/lab/start`, { medId: "antalgique" })).status, 400); // une à la fois
    const { params: p, session } = r.body;
    assert.equal(r.body.mine.id, session.id);

    // Gestes parfaits construits à partir des paramètres
    const grind = Array.from({ length: p.grind.beats }, (_, i) => p.grind.lead + i * p.grind.interval);
    assert.equal(lab.scoreGrind(p.grind, grind), 100);
    assert.ok(lab.scoreGrind(p.grind, grind.map((t) => t + p.grind.interval / 2)) < 20);
    // Dosage : un pilote automatique qui suit la zone
    const holds = [];
    let g = 0;
    let down = null;
    for (let t = 0; t < p.dose.duration; t += p.dose.step) {
        const hold = g < lab.doseZone(p.dose, t);
        if (hold && down === null) down = t;
        if (!hold && down !== null) { holds.push([down, t]); down = null; }
        g = Math.max(0, Math.min(1, g + (hold ? p.dose.up : -p.dose.down) * (p.dose.step / 1000)));
    }
    if (down !== null) holds.push([down, p.dose.duration]);
    assert.ok(lab.scoreDose(p.dose, holds) >= 90, String(lab.scoreDose(p.dose, holds)));
    assert.ok(lab.scoreDose(p.dose, []) < 30);
    // Mélange : tourner à la bonne vitesse dans le bon sens
    const speed = ((2 * Math.PI) / p.mix.turn) * (p.mix.clockwise ? 1 : -1);
    const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
    const mix = Array.from({ length: 200 }, (_, i) => [i * 40, wrap(i * 40 * speed)]);
    assert.ok(lab.scoreMix(p.mix, mix) >= 90);
    assert.ok(lab.scoreMix(p.mix, mix.map(([t, a]) => [t, -a])) < 20); // mauvais sens

    // Trop rapide : refusé ; à temps : qualité excellente, puis repos et rangement
    assert.throws(() => lab.finish({ actorId: "NUR", companyId: hosp.id, sessionId: session.id, grind, dose: holds, mix, now: Date.now() + 1000 }), /trop rapide/);
    const done = lab.finish({ actorId: "NUR", companyId: hosp.id, sessionId: session.id, grind, dose: holds, mix, now: Date.now() + 40_000 });
    assert.equal(done.quality, "excellent");
    assert.equal(done.status, "brewing");
    assert.equal((await call(nur, "POST", `${base}/lab/${session.id}/collect`)).status, 400); // pas encore prêt
    db.prepare("UPDATE hospital_lab SET ready_at = 0 WHERE id = ?").run(session.id);
    const before = pharmacy.countOf(hosp.id, "antalgique", "excellent");
    r = await call(nur, "POST", `${base}/lab/${session.id}/collect`);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(pharmacy.countOf(hosp.id, "antalgique", "excellent"), before + 2);

    // Une partie bâclée : ratée, ingrédients perdus
    r = await call(nur, "POST", `${base}/lab/start`, { medId: "antalgique" });
    const bad = lab.finish({ actorId: "NUR", companyId: hosp.id, sessionId: r.body.session.id, grind: [], dose: [], mix: [], now: Date.now() + 40_000 });
    assert.equal(bad.status, "failed");
    assert.equal(pharmacy.countOf(hosp.id, "ecorce_saule"), 0);
});

test("hôpital : bloc opératoire, chirurgie rejouée et notée par le serveur, échec mortel", async () => {
    const hosp = company.membershipOf("DIR").company;
    const surgery = require("../src/hospital/surgery");
    const patientsMod = require("../src/hospital/patients");
    const pharmacy = require("../src/hospital/pharmacy");
    const doc = login("DOC");
    const nur = login("NUR");
    const base = `/api/panel/hospital/${hosp.id}`;
    db.prepare("UPDATE hospital_patients SET status = 'discharged' WHERE patient_id = 'OUT' AND status = 'open'").run();
    pharmacy.addRaw(hosp.id, "anesthesiant", 5);
    pharmacy.addRaw(hosp.id, "hemostatique", 5);

    // Fracture ouverte (tirage forcé), patient instable
    const row = patientsMod.openFile({ actorId: "NUR", companyId: hosp.id, patientId: "OUT", arrival: "walk", circumstance: "road", random: () => 0.6 });
    assert.equal(patientsMod.getRow(row.id).pathology, "open_fracture");
    const file = `${base}/patients/${row.id}`;
    assert.equal((await call(nur, "POST", `${file}/surgery/start`, { operation: "fracture" })).status, 400); // pas médecin
    assert.equal((await call(doc, "POST", `${file}/surgery/start`, { operation: "fracture" })).status, 400); // pas d'anesthésiant
    assert.equal((await call(doc, "POST", `${file}/administer`, { itemId: "anesthesiant" })).status, 200);
    let r = await call(doc, "POST", `${file}/surgery/start`, { operation: "fracture" });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const p = r.body.params;
    assert.equal((await call(doc, "GET", `${file}/surgery`)).body.current.id, r.body.id);

    // Gestes parfaits
    const incision = p.incision.line.flatMap(([x, y], i) => [[i * 80, x, y]]);
    assert.equal(surgery.scoreIncision(p.incision, incision), 100);
    assert.ok(surgery.scoreIncision(p.incision, incision.map(([t, x, y]) => [t, x, y + 60])) < 20);
    const clicks = p.intervention.targets.map((g) => [g.at + 300, g.x, g.y]);
    assert.equal(surgery.scoreIntervention(p.intervention, clicks), 100);
    const h = p.intervention.hazards[0];
    assert.equal(surgery.scoreIntervention(p.intervention, [...clicks, [500, h.x, h.y]]), 85);
    const suture = p.suture.sequence.map((k, i) => [i * 1000 + 400, k]);
    assert.equal(surgery.scoreSuture(p.suture, suture), 100);
    assert.ok(surgery.scoreSuture(p.suture, suture.map(([t, k]) => [t + 5000, k])) < 60);

    assert.throws(() => surgery.finish({ actorId: "DOC", companyId: hosp.id, surgeryId: r.body.id, incision, intervention: clicks, suture, now: Date.now() + 500 }), /trop rapide/);
    const ok = surgery.finish({ actorId: "DOC", companyId: hosp.id, surgeryId: r.body.id, incision, intervention: clicks, suture, now: Date.now() + 30_000 });
    assert.equal(ok.status, "success");
    assert.equal(ok.score, 100);
    assert.equal(patientsMod.json(patientsMod.getRow(row.id).acts).surgery, true);
    assert.equal((await call(doc, "POST", `${file}/surgery/start`, { operation: "fracture" })).status, 400); // déjà opéré

    db.prepare("UPDATE hospital_patients SET status = 'discharged' WHERE id = ?").run(row.id);
    // Blessure par balle (critique) : mauvaise opération → inutile ; opération bâclée → décès
    const shot = patientsMod.openFile({ actorId: "NUR", companyId: hosp.id, patientId: "OUT", arrival: "walk", circumstance: "gunshot" });
    await call(doc, "POST", `${base}/patients/${shot.id}/administer`, { itemId: "anesthesiant" });
    let s = surgery.start({ actorId: "DOC", companyId: hosp.id, fileId: shot.id, operation: "fracture" });
    const useless = surgery.finish({ actorId: "DOC", companyId: hosp.id, surgeryId: s.id, incision, intervention: clicks, suture, now: Date.now() + 30_000 });
    assert.equal(useless.status, "useless");
    assert.equal(patientsMod.getRow(shot.id).status, "open");
    s = surgery.start({ actorId: "DOC", companyId: hosp.id, fileId: shot.id, operation: "extraction" });
    const bad = surgery.finish({ actorId: "DOC", companyId: hosp.id, surgeryId: s.id, incision: [], intervention: [], suture: [], now: Date.now() + 30_000 });
    assert.equal(bad.status, "failed");
    assert.equal(bad.died, true);
    assert.equal(patientsMod.getRow(shot.id).status, "dead");
});

test("hôpital : réserve sécurisée, journal des mouvements, vol déclaré, inventaire des stupéfiants", async () => {
    const hosp = company.membershipOf("DIR").company;
    const pharmacy = require("../src/hospital/pharmacy");
    const finance = require("../src/hospital/finance");
    const amb = login("AMB");
    const nur = login("NUR");
    const dir = login("DIR");
    const base = `/api/panel/hospital/${hosp.id}`;
    pharmacy.addRaw(hosp.id, "morphine", 4);
    pharmacy.addRaw(hosp.id, "serum", 4);
    // L'ambulancier ne voit pas la réserve et ne peut pas y toucher ; le stock courant, si
    let ph = (await call(amb, "GET", `${base}/pharmacy`)).body;
    assert.equal(ph.meds.find((m) => m.id === "morphine").locked, true);
    assert.equal(ph.ingredients.find((i) => i.id === "pavot").quantity, null);
    assert.equal(ph.moves.length, 0); // pas le journal
    assert.equal((await call(amb, "POST", `${base}/pharmacy/withdraw`, { itemId: "morphine", quantity: 1 })).status, 400);
    assert.equal((await call(amb, "POST", `${base}/pharmacy/withdraw`, { itemId: "serum", quantity: 1 })).status, 200);
    // L'infirmier a accès à la réserve : sortie notée au registre et au journal
    assert.equal((await call(nur, "POST", `${base}/pharmacy/withdraw`, { itemId: "morphine", quantity: 1 })).status, 200);
    ph = (await call(dir, "GET", `${base}/pharmacy`)).body;
    assert.ok(ph.moves.some((m) => m.kind === "withdraw" && m.itemId === "morphine" && m.actor.startsWith("Cid")));
    assert.ok(ph.moves.some((m) => m.kind === "withdraw" && m.itemId === "serum" && m.actor.startsWith("Dan")));

    // Vol déclaré par le secrétariat (DIR) : stock, registre, signalement
    assert.equal((await call(nur, "POST", `${base}/pharmacy/theft`, { items: [{ itemId: "morphine", quantity: 1 }], note: "Armoire forcée" })).status, 400);
    const before = pharmacy.countOf(hosp.id, "morphine", "standard");
    const r = await call(dir, "POST", `${base}/pharmacy/theft`, { items: [{ itemId: "morphine", quantity: 2 }], note: "Armoire forcée cette nuit", suspect: "Homme cagoulé" });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(pharmacy.countOf(hosp.id, "morphine", "standard"), before - 2);
    assert.ok(r.body.registry.some((x) => x.reason === "Vol déclaré"));
    assert.ok(finance.flags().some((f) => f.kind === "theft" && f.note.includes("cagoulé")));

    // Inventaire : la morphine achetée au marché noir (hors registre) crée un écart
    const st = await call(dir, "POST", `${base}/pharmacy/stocktake`);
    assert.equal(st.status, 200, JSON.stringify(st.body));
    const morphine = st.body.stocktake.find((x) => x.id === "morphine");
    assert.notEqual(morphine.gap, 0);
});
