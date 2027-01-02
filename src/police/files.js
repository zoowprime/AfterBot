// =========================================
// VDPD : IDENTITÉS, CASIERS JUDICIAIRES, AMENDES, AVIS DE RECHERCHE
// -----------------------------------------
// Casier judiciaire : une ligne par fait (KINDS). Une ligne effacée reste en base avec le nom de l'agent
// qui l'a effacée, elle ne s'affiche plus.
// Amende : une facture au nom du VDPD (src/farm/invoices.js). La personne la paie depuis son panel ou son
// téléphone, et l'argent arrive sur le compte du VDPD.
// =========================================

const { db, transaction } = require("../database/db");
const bank = require("../economy/bank");
const company = require("../company/company");
const { sectorLabel } = require("../company/sectors");
const inv = require("../inventory/inventory");
const invoices = require("../farm/invoices");
const police = require("./police");
const custody = require("./custody");

const { CompanyError } = company;
const KINDS = { arrest: "Arrestation", fine: "Amende", jail: "Cellule", warning: "Avertissement", note: "Note d'enquête", judgment: "Jugement" };
const WRITABLE = ["arrest", "warning", "note"]; // les autres s'écrivent toutes seules
const TITLE_MAX = 120;
const DETAIL_MAX = 1000;
const FINE_MAX = 50_000;

db.exec(`
    CREATE TABLE IF NOT EXISTS police_records (
        id         INTEGER PRIMARY KEY AUTOINCREMENT,
        suspect_id TEXT NOT NULL,
        agent_id   TEXT NOT NULL,
        kind       TEXT NOT NULL,
        title      TEXT NOT NULL,
        detail     TEXT NOT NULL DEFAULT '',
        minutes    INTEGER NOT NULL DEFAULT 0,
        amount     INTEGER NOT NULL DEFAULT 0,      -- $
        invoice_id INTEGER UNIQUE,
        at         INTEGER NOT NULL,
        erased_by  TEXT NOT NULL DEFAULT ''
    );
    CREATE INDEX IF NOT EXISTS idx_police_records ON police_records(suspect_id, id DESC);
    CREATE TABLE IF NOT EXISTS police_wanted (
        discord_id TEXT PRIMARY KEY,
        agent_id   TEXT NOT NULL,
        reason     TEXT NOT NULL,
        at         INTEGER NOT NULL
    );
`);

const nameOf = (id) => company.nameOf(id) || "Inconnu";
const clean = (text, max) => String(text || "").trim().slice(0, max);
function person(id) {
    const c = inv.getCharacter(String(id || ""));
    if (!c) throw new CompanyError("Cette personne n'est pas dans le fichier.");
    return c;
}

// Écrit une ligne, sans vérifier les droits ni ouvrir de transaction
function addRaw({ suspectId, agentId, kind, title, detail = "", minutes = 0, amount = 0, invoiceId = null, now = Date.now() }) {
    return Number(db.prepare("INSERT INTO police_records (suspect_id, agent_id, kind, title, detail, minutes, amount, invoice_id, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
        .run(String(suspectId), String(agentId), kind, title, detail, minutes, amount, invoiceId, now).lastInsertRowid);
}

function invoiceStatus(id) {
    return id ? db.prepare("SELECT status FROM farm_invoices WHERE id = ?").get(id)?.status || "" : "";
}
const recordOut = (r) => ({
    id: r.id, kind: r.kind, kindLabel: KINDS[r.kind] || r.kind, title: r.title, detail: r.detail, minutes: r.minutes,
    amount: r.amount, paid: r.invoice_id ? invoiceStatus(r.invoice_id) : "", agent: nameOf(r.agent_id), at: r.at
});

/* ---------- Recherche ---------- */

function search(actorId, query) {
    police.requireAgent(actorId, "lookup");
    const q = clean(query, 50);
    if (q.length < 2) return { people: [], vehicles: [] };
    const like = `%${q.replace(/[\\%_]/g, "\\$&")}%`;
    const phone = require("../phone/common").normalizeNumber(q);
    const ids = db.prepare(`SELECT c.discord_id AS id FROM characters c LEFT JOIN players p ON p.discord_id = c.discord_id
        WHERE (c.first_name || ' ' || c.last_name) LIKE ? ESCAPE '\\' OR p.phone_number = ? ORDER BY c.last_name, c.first_name LIMIT 25`).all(like, phone || "").map((r) => r.id);
    return {
        people: ids.map((id) => ({
            id, name: nameOf(id), age: inv.getCharacter(id).age, wanted: Boolean(wantedOf(id)),
            records: db.prepare("SELECT COUNT(*) AS n FROM police_records WHERE suspect_id = ? AND erased_by = '' AND kind != 'note'").get(id).n
        })),
        vehicles: vehiclesWhere("v.plate LIKE ? ESCAPE '\\' OR v.plate_key LIKE ? ESCAPE '\\'", like, like)
    };
}

function vehiclesWhere(where, ...args) {
    require("../dealership/vehicles");
    return db.prepare(`SELECT v.* FROM rp_vehicles v WHERE ${where} ORDER BY v.id DESC LIMIT 25`).all(...args)
        .map((v) => ({ id: v.id, plate: v.plate, label: v.model_name, color: v.color, ownerId: v.owner_id, owner: nameOf(v.owner_id) }));
}

const wantedOf = (id) => db.prepare("SELECT * FROM police_wanted WHERE discord_id = ?").get(String(id)) || null;

function profile(actorId, targetId) {
    police.requireAgent(actorId, "lookup");
    const c = person(targetId);
    const id = c.discord_id;
    const job = company.membershipOf(id);
    const w = wantedOf(id);
    const j = custody.jailOf(id);
    return {
        id, name: inv.fullName(c), sex: c.sex, age: c.age, nationality: c.nationality, birthplace: c.birthplace, hasPhoto: Boolean(c.photo),
        phone: bank.getPlayer(id)?.phone_number || "",
        job: job ? { name: job.company.name, sector: sectorLabel(job.company.sector), role: job.role === "boss" ? "Patron" : "Employé" } : null,
        vehicles: vehiclesWhere("v.owner_id = ?", id),
        wanted: w ? { reason: w.reason, agent: nameOf(w.agent_id), at: w.at } : null,
        cuffed: Boolean(custody.cuffsOf(id)),
        jail: j ? { endsAt: j.ends_at, reason: j.reason } : null,
        records: db.prepare("SELECT * FROM police_records WHERE suspect_id = ? AND erased_by = '' ORDER BY id DESC LIMIT 60").all(id).map(recordOut)
    };
}
function photoOf(actorId, targetId) {
    police.requireAgent(actorId, "lookup");
    return person(targetId).photo || null;
}

/* ---------- Casier judiciaire ---------- */

function add({ actorId, targetId, kind, title, detail }) {
    police.requireAgent(actorId, "record");
    const c = person(targetId);
    if (!WRITABLE.includes(kind)) throw new CompanyError("Choisis le type de fait.");
    const t = clean(title, TITLE_MAX);
    if (!t) throw new CompanyError("Écris les faits reprochés.");
    addRaw({ suspectId: c.discord_id, agentId: actorId, kind, title: t, detail: clean(detail, DETAIL_MAX) });
    return { name: inv.fullName(c), kindLabel: KINDS[kind] };
}

function eraseRaw(r, byId) {
    db.prepare("UPDATE police_records SET erased_by = ? WHERE id = ?").run(String(byId), r.id);
    if (r.invoice_id) invoices.cancelRaw(r.invoice_id); // amende pas encore payée : annulée
}
// Ce que la personne (ou la cour) voit de son casier : sans les notes d'enquête
const recordsOf = (id) => db.prepare("SELECT * FROM police_records WHERE suspect_id = ? AND erased_by = '' AND kind != 'note' ORDER BY id DESC LIMIT 60").all(String(id)).map(recordOut);

function erase({ actorId, recordId }) {
    police.requireAgent(actorId, "erase");
    const r = db.prepare("SELECT * FROM police_records WHERE id = ? AND erased_by = ''").get(Number(recordId));
    if (!r) throw new CompanyError("Cette ligne n'est plus au casier.");
    if (r.kind === "judgment") throw new CompanyError("Une condamnation du tribunal : seul un juge peut l'effacer.");
    transaction(() => eraseRaw(r, actorId));
    return { targetId: r.suspect_id, name: nameOf(r.suspect_id), title: r.title };
}

/* ---------- Amendes ---------- */

function fine({ actorId, targetId, amount, reason }) {
    const a = police.requireAgent(actorId, "record");
    const c = person(targetId);
    if (c.discord_id === String(actorId)) throw new CompanyError("Tu ne peux pas te verbaliser toi-même.");
    const n = Number(amount);
    const text = clean(reason, TITLE_MAX);
    if (!Number.isInteger(n) || n < 1 || n > FINE_MAX) throw new CompanyError(`Amende : entre 1 $ et ${bank.formatMoney(FINE_MAX * 100)}.`);
    if (!text) throw new CompanyError("Écris le motif de l'amende.");
    return transaction(() => {
        const invoice = invoices.issue({
            company: a.company, actorId, buyer: c.discord_id, totalDollars: n, note: "Amende du VDPD",
            lines: [{ itemId: "amende", name: `Amende : ${text}`, quantity: 1, price: n }]
        });
        addRaw({ suspectId: c.discord_id, agentId: actorId, kind: "fine", title: text, amount: n, invoiceId: invoice.id });
        return { id: c.discord_id, name: inv.fullName(c), amount: n, reason: text };
    });
}

/* ---------- Avis de recherche ---------- */

const wantedRaw = (id, byId, reason) => db.prepare("INSERT OR REPLACE INTO police_wanted (discord_id, agent_id, reason, at) VALUES (?, ?, ?, ?)").run(String(id), String(byId), reason, Date.now());
// Le tribunal retire SON avis (mandat exécuté, peine commencée), pas celui d'un agent
const unwantedRaw = (id, start) => {
    if (wantedOf(id)?.reason.startsWith(start)) db.prepare("DELETE FROM police_wanted WHERE discord_id = ?").run(String(id));
};

function setWanted({ actorId, targetId, reason, on }) {
    police.requireAgent(actorId, "wanted");
    const c = person(targetId);
    const text = clean(reason, 200);
    if (on && !text) throw new CompanyError("Écris pourquoi cette personne est recherchée.");
    if (on) wantedRaw(c.discord_id, actorId, text);
    else db.prepare("DELETE FROM police_wanted WHERE discord_id = ?").run(c.discord_id);
    return { name: inv.fullName(c), on: Boolean(on) };
}
const wanted = () => db.prepare("SELECT * FROM police_wanted ORDER BY at DESC").all().map((w) => ({ id: w.discord_id, name: nameOf(w.discord_id), reason: w.reason, agent: nameOf(w.agent_id), at: w.at }));

// Personnage supprimé (staff) : son dossier part avec lui. Sans transaction.
function forgetRaw(discordId) {
    db.prepare("DELETE FROM police_records WHERE suspect_id = ?").run(String(discordId));
    db.prepare("DELETE FROM police_wanted WHERE discord_id = ?").run(String(discordId));
}

module.exports = { KINDS, WRITABLE, FINE_MAX, addRaw, eraseRaw, recordsOf, wantedRaw, unwantedRaw, search, profile, photoOf, add, erase, fine, setWanted, wanted, forgetRaw };
