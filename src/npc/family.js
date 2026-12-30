// =========================================
// PNJ DE LEONIDA — couples, enfants, décès, arrivées
// -----------------------------------------
// dayRaw() passe une fois par jour, avec la paie. Seuls les PNJ actifs vieillissent.
//   Une année de leur vie dure « year_days » jours réels (14 par défaut) : tout le rythme en dépend.
//   Couple     deux célibataires proches (amis, voisins, collègues), jamais de la même famille. Mariage au gouvernement.
//   Naissance  au plus MAX_CHILDREN par couple. L'enfant n'est pas un PNJ de plus : il grandit dans sa famille.
//   Décès      rare avant 60 ans. Son argent va à son conjoint, sinon à ses enfants adultes, sinon à l'État
//              (à la réserve sans gouvernement). Ses enfants mineurs vont chez l'autre parent, sinon chez un proche.
//   Départ     un enfant devenu adulte attend qu'une place se libère ; à LEAVES ans, il part étudier ailleurs.
//   Arrivée    le même jour, quelqu'un prend la place : un enfant de la ville devenu adulte, sinon un nouveau venu.
// La population reste donc de 150 habitants et 100 clients de la drogue, et pas un dollar n'est créé.
// npc_errands : démarches qui attendent un membre du gouvernement en jeu (requests.js).
// npc_register : l'état civil, lu par le staff.
// =========================================

const { db } = require("../database/db");
const cast = require("./cast");
const fund = require("./fund");
const npcs = require("./npcs");

const ADULT = 18;
const LEAVES = 22;                  // aucune place libre à cet âge : il quitte Leonida
const MAX_CHILDREN = 3;
const LIVING_CHILD = 0.05;          // part du salaire en plus par enfant, pour vivre
const MEET = 0.03;                  // chance par jour de rencontrer quelqu'un
const SPLIT = 0.002;
const BIRTH_YEAR = 0.25;            // par année de PNJ
const ERRAND_MS = 14 * 24 * 3_600_000;
// Risque de décès par année de PNJ, selon l'âge
const RISK = [[40, 0.003], [55, 0.008], [65, 0.02], [75, 0.06], [85, 0.15], [Infinity, 0.35]];
const HABIT_RISK = 3;

db.exec(`
    CREATE TABLE IF NOT EXISTS npc_children (
        id         INTEGER PRIMARY KEY AUTOINCREMENT,
        first_name TEXT NOT NULL,
        last_name  TEXT NOT NULL,
        sex        TEXT NOT NULL,
        parent_a   INTEGER NOT NULL,
        parent_b   INTEGER NOT NULL DEFAULT 0,
        family     TEXT NOT NULL,                   -- JSON : ses parents de naissance (id)
        avatar     TEXT NOT NULL,
        days       INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS npc_errands (
        id     INTEGER PRIMARY KEY AUTOINCREMENT,
        npc_id INTEGER NOT NULL,
        kind   TEXT NOT NULL,                       -- birth | death | marry
        title  TEXT NOT NULL,
        text   TEXT NOT NULL,
        price  INTEGER NOT NULL,                    -- $
        at     INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS npc_register (
        id   INTEGER PRIMARY KEY AUTOINCREMENT,
        at   INTEGER NOT NULL,
        kind TEXT NOT NULL,                         -- couple | split | marry | birth | death | arrival
        text TEXT NOT NULL
    );
`);

const name = npcs.fullName;
const write = (kind, text, now) => db.prepare("INSERT INTO npc_register (at, kind, text) VALUES (?, ?, ?)").run(now, kind, text);
const errand = (npcId, kind, title, text, price, now) => db.prepare("INSERT INTO npc_errands (npc_id, kind, title, text, price, at) VALUES (?, ?, ?, ?, ?, ?)").run(npcId, kind, title, text, price, now);
const errands = () => db.prepare("SELECT * FROM npc_errands ORDER BY id").all();
const register = (limit = 20) => db.prepare("SELECT * FROM npc_register ORDER BY id DESC LIMIT ?").all(limit).map((r) => ({ id: r.id, at: r.at, kind: r.kind, text: r.text }));
const years = (days) => Math.floor(days / npcs.getSetting("year_days"));
const childrenOf = (id) => db.prepare("SELECT * FROM npc_children WHERE parent_a = ? OR parent_b = ? ORDER BY id").all(id, id).map((c) => ({ id: c.id, name: c.first_name, age: years(c.days) }));

/* ---------- Couples ---------- */

function related(a, b) {
    const pa = JSON.parse(a.parents);
    const pb = JSON.parse(b.parents);
    return pa.includes(b.id) || pb.includes(a.id) || pa.some((x) => pb.includes(x));
}

function meetRaw(p, all, now, random) {
    const circle = JSON.parse(p.circle);
    const sameSex = random() < 0.1;
    const pool = all.filter((o) => o.id !== p.id && o.kind === p.kind && !o.partner_id && Math.abs(o.age - p.age) <= 12 && (o.sex === p.sex) === sameSex && !related(p, o)
        && (circle.includes(o.id) || o.district === p.district || o.company_id === p.company_id));
    if (!pool.length) return;
    const o = cast.pick(random, pool);
    db.prepare("UPDATE npc_people SET partner_id = ?, married = 0 WHERE id = ?").run(o.id, p.id);
    db.prepare("UPDATE npc_people SET partner_id = ?, married = 0, district = ? WHERE id = ?").run(p.id, p.district, o.id);
    Object.assign(p, { partner_id: o.id, married: 0 });
    Object.assign(o, { partner_id: p.id, married: 0, district: p.district });
    npcs.event(p.id, "life", `En couple avec ${name(o)}`, { now });
    npcs.event(o.id, "life", `En couple avec ${name(p)}`, { now });
    write("couple", `${name(p)} et ${name(o)} se mettent en couple`, now);
    if (random() < 0.6) errand(p.id, "marry", "Se marier", `Avec ${name(o)}, c'est décidé. Vous pouvez nous marier ?`, 60, now);
}

function splitRaw(p, o, now) {
    db.prepare("UPDATE npc_people SET partner_id = 0, married = 0 WHERE id IN (?, ?)").run(p.id, o.id);
    db.prepare("DELETE FROM npc_errands WHERE kind = 'marry' AND npc_id IN (?, ?)").run(p.id, o.id);
    for (const x of [p, o]) x.partner_id = 0;
    npcs.event(p.id, "life", `Séparation avec ${name(o)}`, { now });
    npcs.event(o.id, "life", `Séparation avec ${name(p)}`, { now });
    write("split", `${name(p)} et ${name(o)} se séparent`, now);
}

/* ---------- Naissances ---------- */

function birthRaw(p, o, now, random) {
    const identity = cast.person(random, "resident", new Set());
    const last = cast.pick(random, [p, o]).last_name;
    db.prepare("INSERT INTO npc_children (first_name, last_name, sex, parent_a, parent_b, family, avatar) VALUES (?, ?, ?, ?, ?, ?, ?)")
        .run(identity.first, last, identity.sex, p.id, o.id, JSON.stringify([p.id, o.id]), JSON.stringify({ ...identity.avatar, accessory: "none", skin: JSON.parse(cast.pick(random, [p, o]).avatar).skin }));
    const word = identity.sex === "f" ? "Naissance de sa fille" : "Naissance de son fils";
    for (const x of [p, o]) npcs.event(x.id, "life", `${word} ${identity.first}`, { now });
    write("birth", `${identity.first} ${last} naît chez ${name(p)} et ${name(o)}`, now);
    errand(p.id, "birth", "Déclarer une naissance", `Voici ${identity.first}, ${last}. Je viens pour ses papiers.`, 20, now);
}

/* ---------- Décès et arrivées ---------- */

const riskOf = (p) => RISK.find(([age]) => p.age < age)[1] * (p.habit ? HABIT_RISK : 1);

function deathRaw(p, now, random) {
    const partner = p.partner_id ? npcs.one(p.partner_id) : null;
    const everyone = db.prepare("SELECT * FROM npc_people WHERE id != ?").all(p.id);
    const heirs = partner ? [partner] : everyone.filter((x) => JSON.parse(x.parents).includes(p.id));
    const estate = p.wallet + p.bank;
    db.prepare("UPDATE npc_people SET wallet = 0, bank = 0 WHERE id = ?").run(p.id);
    if (heirs.length) {
        heirs.forEach((h, i) => {
            const n = Math.floor(estate / heirs.length) + (i ? 0 : estate % heirs.length);
            db.prepare("UPDATE npc_people SET wallet = wallet + ? WHERE id = ?").run(n, h.id);
            npcs.event(h.id, "life", `Perd ${name(p)} et reçoit son héritage`, { amount: n, now });
        });
        errand(heirs[0].id, "death", "Déclarer un décès", `${name(p)} nous a quittés. Je dois faire les papiers.`, 15, now);
    } else if (estate) {
        const state = require("../government/government").theCompany();
        if (state) require("../farm/invoices").moveDaily(state.id, estate, "tax", "Successions sans héritier", now);
        else fund.moveReserve(estate);
    }
    // Enfants mineurs : l'autre parent, sinon un proche
    for (const c of db.prepare("SELECT * FROM npc_children WHERE parent_a = ? OR parent_b = ?").all(p.id, p.id)) {
        const other = npcs.one(c.parent_a === p.id ? c.parent_b : c.parent_a);
        // Un enfant ne grandit qu'auprès d'un habitant actif
        const near = other || [...JSON.parse(p.circle).map(npcs.one), ...everyone].find((x) => x?.active && x.kind === "resident");
        db.prepare("UPDATE npc_children SET parent_a = ?, parent_b = 0 WHERE id = ?").run(near?.id || 0, c.id);
        if (near && !other) npcs.event(near.id, "life", `Recueille ${c.first_name}, enfant de ${name(p)}`, { now });
    }
    db.prepare("DELETE FROM npc_errands WHERE npc_id = ?").run(p.id);
    write("death", `${name(p)} meurt à ${p.age} ans`, now);
    npcs.deleteRaw({ ...p, wallet: 0, bank: 0 });
    arrivalRaw(p, now, random);
}

function arrivalRaw(gone, now, random) {
    const id = npcs.createRaw(gone.kind, random);
    const child = gone.kind === "resident" ? db.prepare("SELECT * FROM npc_children WHERE days >= ? ORDER BY days DESC LIMIT 1").get(ADULT * npcs.getSetting("year_days")) : null;
    if (child) {
        const home = npcs.one(child.parent_a) || npcs.one(child.parent_b);
        let first = child.first_name;
        const free = (f) => !db.prepare("SELECT 1 FROM npc_people WHERE first_name = ? AND last_name = ? AND id != ?").get(f, child.last_name, id);
        // Même nom qu'un autre habitant : une initiale en plus
        for (const letter of "JLMRT") if (!free(first)) first = `${child.first_name} ${letter}.`;
        const made = npcs.one(id);
        const { job, salary } = cast.jobIn(random, fund.companies().find((c) => c.id === made.company_id).key, child.sex);
        db.prepare("UPDATE npc_people SET first_name = ?, last_name = ?, sex = ?, age = ?, district = ?, parents = ?, avatar = ?, job = ?, salary = ? WHERE id = ?")
            .run(first, child.last_name, child.sex, years(child.days), home?.district || made.district, child.family, child.avatar, job, salary * 100, id);
        db.prepare("DELETE FROM npc_children WHERE id = ?").run(child.id);
    }
    npcs.befriendRaw(id, random);
    npcs.activateRaw(npcs.one(id));
    const p = npcs.one(id);
    write("arrival", child ? `${name(p)} devient adulte et s'installe à ${p.district}` : `${name(p)} arrive à Leonida, à ${p.district}`, now);
    npcs.event(id, "life", child ? "Prend son indépendance" : "Arrive à Leonida", { now });
}

/* ---------- Une journée ---------- */

function dayRaw(now, random) {
    const year = npcs.getSetting("year_days");
    db.prepare("UPDATE npc_people SET days = days + 1 WHERE active = 1").run();
    db.prepare("UPDATE npc_people SET age = age + 1, days = 0 WHERE active = 1 AND days >= ?").run(year);
    db.prepare("UPDATE npc_children SET days = days + 1 WHERE parent_a IN (SELECT id FROM npc_people WHERE active = 1) OR parent_b IN (SELECT id FROM npc_people WHERE active = 1)").run();
    for (const c of db.prepare("SELECT * FROM npc_children WHERE days >= ?").all(LEAVES * year)) {
        for (const id of [c.parent_a, c.parent_b]) if (id) npcs.event(id, "life", `${c.first_name} quitte Leonida pour ses études`, { now });
        db.prepare("DELETE FROM npc_children WHERE id = ?").run(c.id);
    }
    db.prepare("DELETE FROM npc_errands WHERE at < ?").run(now - ERRAND_MS);
    db.prepare("DELETE FROM npc_register WHERE id <= (SELECT MAX(id) FROM npc_register) - 500").run();

    const all = db.prepare("SELECT * FROM npc_people WHERE active = 1").all();
    const byId = new Map(all.map((p) => [p.id, p]));
    for (const p of all) {
        const o = byId.get(p.partner_id);
        if (!p.partner_id) {
            if (random() < MEET) meetRaw(p, all, now, random);
        } else if (o && p.id < o.id) {
            const mother = [p, o].find((x) => x.sex === "f");
            if (random() < SPLIT) splitRaw(p, o, now);
            else if (p.sex !== o.sex && mother.age <= 44 && childrenOf(p.id).length < MAX_CHILDREN && random() < BIRTH_YEAR / year) birthRaw(mother, mother === p ? o : p, now, random);
        }
    }
    for (const p of all) if (random() < riskOf(p) / year) deathRaw(npcs.one(p.id), now, random);
}

// PNJ supprimé : ses enfants restent avec l'autre parent, sinon ils quittent la ville avec lui
function forgetRaw(id) {
    db.prepare("DELETE FROM npc_errands WHERE npc_id = ?").run(id);
    db.prepare("UPDATE npc_children SET parent_a = parent_b, parent_b = 0 WHERE parent_a = ?").run(id);
    db.prepare("UPDATE npc_children SET parent_b = 0 WHERE parent_b = ?").run(id);
    db.prepare("DELETE FROM npc_children WHERE parent_a = 0").run();
}

// Démarche faite au guichet du gouvernement
function errandDoneRaw(id, now) {
    const e = db.prepare("SELECT * FROM npc_errands WHERE id = ?").get(id);
    if (!e) return;
    db.prepare("DELETE FROM npc_errands WHERE id = ?").run(id);
    if (e.kind !== "marry") return;
    const p = npcs.one(e.npc_id);
    const o = p?.partner_id ? npcs.one(p.partner_id) : null;
    if (!o) return;
    db.prepare("UPDATE npc_people SET married = 1 WHERE id IN (?, ?)").run(p.id, o.id);
    npcs.event(p.id, "life", `Mariage avec ${name(o)}`, { now });
    npcs.event(o.id, "life", `Mariage avec ${name(p)}`, { now });
    write("marry", `${name(p)} et ${name(o)} se marient`, now);
}

module.exports = { LIVING_CHILD, register, childrenOf, errands, errandDoneRaw, forgetRaw, dayRaw, meetRaw, birthRaw, deathRaw };
