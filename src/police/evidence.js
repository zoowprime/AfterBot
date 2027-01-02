// =========================================
// VDPD : DÉPÔT DES SAISIES ET CASIERS DES AGENTS
// -----------------------------------------
// Saisie : un agent dépose un objet de son inventaire, avec le nom du suspect. Chaque ligne garde
//   qui a déposé, quand, et ce qu'elle est devenue (rendue, sortie, détruite, versée au VDPD).
//   Rendre ou sortir : Sergeant. Détruire, ou verser l'argent saisi sur le compte : Lieutenant.
// Casier d'agent : ses affaires personnelles au poste, LOCKER_WEIGHT au plus, visibles de lui seul.
// =========================================

const { db, transaction } = require("../database/db");
const company = require("../company/company");
const inv = require("../inventory/inventory");
const invoices = require("../farm/invoices");
const labels = require("../inventory/labels");
const presence = require("../session/presence");
const police = require("./police");

const { CompanyError } = company;
const LOCKER_WEIGHT = 30_000;
const LOCKER_SLOTS = 30;
const FATES = { taken: "Sortie", returned: "Rendue", destroyed: "Détruite", banked: "Versée au VDPD" };

db.exec(`
    CREATE TABLE IF NOT EXISTS police_evidence (
        id         INTEGER PRIMARY KEY AUTOINCREMENT,
        item_id    TEXT NOT NULL,
        quantity   INTEGER NOT NULL CHECK (quantity > 0),
        suspect_id TEXT NOT NULL DEFAULT '',
        agent_id   TEXT NOT NULL,
        note       TEXT NOT NULL DEFAULT '',
        at         INTEGER NOT NULL,
        fate       TEXT NOT NULL DEFAULT '',        -- vide : au dépôt ; sinon une clé de FATES
        fate_by    TEXT NOT NULL DEFAULT '',
        fate_at    INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS idx_police_evidence ON police_evidence(fate, id DESC);
    CREATE TABLE IF NOT EXISTS police_lockers (
        id         INTEGER PRIMARY KEY AUTOINCREMENT,
        discord_id TEXT NOT NULL,
        item_id    TEXT NOT NULL,
        quantity   INTEGER NOT NULL CHECK (quantity > 0)
    );
    CREATE INDEX IF NOT EXISTS idx_police_lockers ON police_lockers(discord_id);
`);
for (const table of ["police_evidence", "police_lockers"]) labels.addColumn(table);

const nameOf = (id) => company.nameOf(id) || "Inconnu";

// Prend un objet de l'inventaire de l'agent (sans transaction)
function fromPocketsRaw(actorId, slotId, quantity) {
    const slot = inv.getSlot(actorId, slotId);
    if (slot.item.document) throw new CompanyError("Les papiers d'identité restent sur leur propriétaire.");
    const n = slot.item.stackable ? Number(quantity) : 1;
    if (!Number.isSafeInteger(n) || n < 1) throw new CompanyError("Quantité invalide.");
    inv.removeFromSlot(slot, n);
    return { itemId: slot.item_id, item: slot.item, quantity: n, label: slot.label };
}

/* ---------- Saisies ---------- */

const evidenceOut = (e) => {
    const item = labels.itemOf(e);
    return {
        id: e.id, itemId: e.item_id, name: item?.name || e.item_id, emoji: item?.emoji || "", quantity: e.quantity, cash: Boolean(item?.cash),
        suspectId: e.suspect_id, suspect: e.suspect_id ? nameOf(e.suspect_id) : "", agent: nameOf(e.agent_id), note: e.note, at: e.at,
        fate: e.fate, fateLabel: FATES[e.fate] || "", fateBy: e.fate_by ? nameOf(e.fate_by) : "", fateAt: e.fate_at
    };
};

function deposit({ actorId, slotId, quantity, suspectId = "", note = "" }) {
    police.requireAgent(actorId, "evidence");
    const suspect = String(suspectId || "");
    if (suspect && !inv.getCharacter(suspect)) throw new CompanyError("Choisis le suspect dans la liste.");
    return transaction(() => {
        const out = fromPocketsRaw(actorId, slotId, quantity);
        db.prepare("INSERT INTO police_evidence (item_id, quantity, suspect_id, agent_id, note, at, label) VALUES (?, ?, ?, ?, ?, ?, ?)")
            .run(out.itemId, out.quantity, suspect, String(actorId), String(note || "").trim().slice(0, 200), Date.now(), out.label);
        inv.logHistory(actorId, "evidence_in", out.itemId, out.quantity, suspect);
        return out;
    });
}

// Saisie pendant une fouille : ce que l'agent vient de prendre part directement au dépôt
function depositSeized({ actorId, itemId, label = "", quantity, suspectId }) {
    const slot = inv.getSlots(actorId).find((s) => s.item_id === itemId && (s.item.cash || s.label === label) && s.quantity >= quantity);
    return slot ? deposit({ actorId, slotId: slot.id, quantity, suspectId, note: "Saisi pendant une fouille" }) : null;
}

// op : take | return | destroy | bank
function settle({ actorId, evidenceId, op }) {
    const a = police.requireAgent(actorId, op === "destroy" || op === "bank" ? "evidence_destroy" : "evidence_out");
    const e = db.prepare("SELECT * FROM police_evidence WHERE id = ? AND fate = ''").get(Number(evidenceId));
    if (!e) throw new CompanyError("Cette saisie n'est plus au dépôt.");
    const item = labels.itemOf(e);
    const fate = { take: "taken", return: "returned", destroy: "destroyed", bank: "banked" }[op];
    if (!fate) throw new CompanyError("Action inconnue.");
    if (op === "bank" && !item?.cash) throw new CompanyError("Seul l'argent se verse sur le compte du VDPD.");
    if (op === "return") {
        if (!e.suspect_id) throw new CompanyError("Aucun suspect n'est noté sur cette saisie.");
        if (!presence.isActive(e.suspect_id)) throw new CompanyError(`${nameOf(e.suspect_id)} n'est pas en jeu.`);
    }
    return transaction(() => {
        const to = op === "take" ? String(actorId) : op === "return" ? e.suspect_id : "";
        if (to) {
            inv.addRaw(to, e.item_id, e.quantity, op === "take" ? "Tu" : nameOf(to), null, e.label);
            inv.logHistory(to, "evidence_out", e.item_id, e.quantity, String(actorId));
        }
        if (op === "bank") invoices.moveFunds(a.company.id, e.quantity * 100, "seized", `Argent saisi${e.suspect_id ? ` (${nameOf(e.suspect_id)})` : ""}`, actorId);
        db.prepare("UPDATE police_evidence SET fate = ?, fate_by = ?, fate_at = ? WHERE id = ?").run(fate, String(actorId), Date.now(), e.id);
        return { name: item?.name || e.item_id, quantity: e.quantity, cash: Boolean(item?.cash), to, toName: to ? nameOf(to) : "" };
    });
}

const list = () => db.prepare("SELECT * FROM police_evidence WHERE fate = '' ORDER BY id DESC LIMIT 200").all().map(evidenceOut);
const history = () => db.prepare("SELECT * FROM police_evidence WHERE fate != '' ORDER BY fate_at DESC LIMIT 40").all().map(evidenceOut);

/* ---------- Casier d'un agent ---------- */

const lockerRows = (id) => db.prepare("SELECT * FROM police_lockers WHERE discord_id = ? ORDER BY id").all(String(id)).map((r) => ({ ...r, item: labels.itemOf(r) })).filter((r) => r.item);

function locker(actorId) {
    police.requireAgent(actorId, "evidence");
    const rows = lockerRows(actorId);
    return {
        items: rows.map((r) => ({ id: r.id, itemId: r.item_id, name: r.item.name, quantity: r.quantity, stackable: Boolean(r.item.stackable), cash: Boolean(r.item.cash) })),
        weight: inv.totalWeight(rows), maxWeight: LOCKER_WEIGHT, maxSlots: LOCKER_SLOTS
    };
}

function lockerMove({ actorId, op, id, quantity }) {
    police.requireAgent(actorId, "evidence");
    return transaction(() => {
        if (op === "in") {
            const out = fromPocketsRaw(actorId, id, quantity);
            const rows = lockerRows(actorId);
            const same = labels.stackIn(rows, out.itemId, out.label);
            if (!same && rows.length >= LOCKER_SLOTS) throw new CompanyError("Ton casier est plein.");
            if (inv.totalWeight(rows) + inv.rowWeight(out.itemId, out.quantity) > LOCKER_WEIGHT) throw new CompanyError("Ton casier est trop lourd.");
            if (same) db.prepare("UPDATE police_lockers SET quantity = quantity + ? WHERE id = ?").run(out.quantity, same.id);
            else db.prepare("INSERT INTO police_lockers (discord_id, item_id, quantity, label) VALUES (?, ?, ?, ?)").run(String(actorId), out.itemId, out.quantity, out.label);
            return out;
        }
        const row = lockerRows(actorId).find((r) => r.id === Number(id));
        if (!row) throw new CompanyError("Cet objet n'est plus dans ton casier.");
        const n = row.item.stackable ? Number(quantity) : 1;
        if (!Number.isSafeInteger(n) || n < 1 || n > row.quantity) throw new CompanyError("Quantité invalide.");
        inv.addRaw(actorId, row.item_id, n, "Tu", null, row.label);
        if (n === row.quantity) db.prepare("DELETE FROM police_lockers WHERE id = ?").run(row.id);
        else db.prepare("UPDATE police_lockers SET quantity = quantity - ? WHERE id = ?").run(n, row.id);
        return { item: row.item, quantity: n };
    });
}

module.exports = { FATES, deposit, depositSeized, settle, list, history, locker, lockerMove };
