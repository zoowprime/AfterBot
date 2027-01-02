// =========================================
// IMMOBILIER — « Mes propriétés » : le stockage d'un bien et les affaires laissées
// -----------------------------------------
// Entre : l'occupant (propriétaire ou locataire), et celui qui a sur lui une clé de la serrure
// actuelle. On range depuis son inventaire ou depuis le stockage de son entreprise, comme dans un
// coffre de véhicule (src/dealership/vehicles.js). Cases et poids : types.js ou fiche du bien.
// =========================================

const { db, transaction } = require("../database/db");
const inv = require("../inventory/inventory");
const company = require("../company/company");
const { getItem } = require("../inventory/catalogue");
const labels = require("../inventory/labels");
const re = require("./realestate");
const deals = require("./deals");

const { InventoryError } = inv;

function requireAccess(discordId, propertyId) {
    re.tick();
    const p = re.getProperty(propertyId);
    const who = p && re.occupantOf(p);
    if (!who || (who.id !== String(discordId) && !re.holdsKey(discordId, p))) throw new InventoryError("Il te faut une clé de ce bien. La serrure a peut-être changé.");
    return { p, who };
}

const rowsOf = (propertyId) => db.prepare("SELECT * FROM re_storage WHERE property_id = ? ORDER BY id").all(propertyId).filter((r) => getItem(r.item_id));
const weightOf = (rows) => rows.reduce((s, r) => s + inv.rowWeight(r.item_id, r.quantity), 0);

function cardOut(p, who, discordId) {
    const mine = who.id === String(discordId);
    const l = who.lease;
    return {
        ...re.propertyOut(p), role: mine ? who.kind : "key", occupant: mine ? "" : company.nameOf(who.id) || "", since: l ? l.started_at : p.since,
        keys: p.lock_id ? inv.countOf(discordId, `${re.KEY}:${p.lock_id}`) : 0, used: rowsOf(p.id).length,
        lease: l && mine ? {
            companyId: l.company_id, company: company.getCompany(l.company_id)?.name || "Agence fermée", rent: l.rent, paidUntil: l.paid_until,
            late: Boolean(l.late), graceEnd: re.graceEnd(l), ending: l.ending > 0, canStay: l.ending === 1 && p.owner_kind === "agency"
        } : null
    };
}

// Mes biens, mes locations, ceux dont j'ai une clé ; mes demandes ; ce que j'ai laissé ailleurs
function mine(discordId) {
    re.tick();
    const id = String(discordId);
    const list = db.prepare(`SELECT p.* FROM re_properties p LEFT JOIN re_leases l ON l.property_id = p.id AND l.ended_at = 0
        WHERE (p.owner_kind = 'player' AND p.owner_id = ?1) OR l.tenant_id = ?1
            OR '${re.KEY}:' || p.lock_id IN (SELECT item_id FROM inventory_items WHERE discord_id = ?1 UNION SELECT item_id FROM bag_items WHERE discord_id = ?1)
        ORDER BY p.name`).all(id).map((p) => ({ p, who: re.occupantOf(p) })).filter((x) => x.who).map(({ p, who }) => cardOut(p, who, id));
    const rank = { owner: 0, tenant: 1, key: 2 };
    return {
        properties: list.sort((a, b) => rank[a.role] - rank[b.role]), deals: deals.ofClient(id), maxKeys: deals.MAX_KEYS,
        left: db.prepare("SELECT * FROM re_left WHERE discord_id = ? ORDER BY until, id").all(id).filter((r) => getItem(r.item_id))
            .map((r) => ({ ...r, item: labels.itemOf(r), from: re.getProperty(r.property_id)?.name || "" })),
        agencies: company.listCompanies().filter(re.isAgency).map((c) => ({ id: c.id, name: c.name, open: Boolean(c.is_open), prices: re.servicePrices(c.id) }))
    };
}

// Stockage de mon entreprise (null sans entreprise). canTake : le patron peut bloquer les retraits
function companyStock(discordId) {
    const m = company.membershipOf(discordId);
    if (!m) return null;
    return { id: m.company.id, name: m.company.name, canTake: m.role === "boss" || Boolean(m.company.withdraw_open), slots: company.getStock(m.company.id) };
}

function view({ discordId, propertyId }) {
    const { p, who } = requireAccess(discordId, propertyId);
    const rows = rowsOf(p.id);
    return { property: cardOut(p, who, discordId), storage: { rows, weight: weightOf(rows), ...re.limitsOf(p) }, company: companyStock(discordId) };
}

function put(p, item, n) {
    const { maxSlots, maxWeight } = re.limitsOf(p);
    const row = labels.stackIn(rowsOf(p.id), item.id, item.label || "");
    if (row) db.prepare("UPDATE re_storage SET quantity = quantity + ? WHERE id = ?").run(n, row.id);
    else db.prepare("INSERT INTO re_storage (property_id, item_id, quantity, label) VALUES (?, ?, ?, ?)").run(p.id, item.id, n, item.label || "");
    const rows = rowsOf(p.id);
    if (rows.length > maxSlots) throw new InventoryError(`Le stockage est plein (${maxSlots} cases maximum).`);
    const weight = weightOf(rows);
    if (weight > maxWeight) throw new InventoryError(`Trop lourd pour ce stockage : ${inv.formatWeight(weight)} sur ${inv.formatWeight(maxWeight)} maximum.`);
}

function amountOf(row, quantity) {
    const n = row.item.stackable ? Number(quantity) : 1;
    if (!Number.isSafeInteger(n) || n < 1) throw new InventoryError("Quantité invalide.");
    if (n > row.quantity) throw new InventoryError(`Il n'y en a que ${inv.formatCount(row.quantity)}.`);
    return n;
}

function takeRow(table, row, n) {
    if (n === row.quantity) db.prepare(`DELETE FROM ${table} WHERE id = ?`).run(row.id);
    else db.prepare(`UPDATE ${table} SET quantity = quantity - ? WHERE id = ?`).run(n, row.id);
}

// from / to : « me » (mon inventaire), « home » (le bien), « company » (stockage de mon entreprise).
// L'un des deux est toujours le bien. slotId : la case de départ.
function move({ discordId, propertyId, from, to, slotId, quantity }) {
    const sides = ["me", "company"];
    if (!(from === "home" && sides.includes(to)) && !(to === "home" && sides.includes(from))) throw new InventoryError("Déplacement impossible.");
    const { p } = requireAccess(discordId, propertyId);
    return transaction(() => {
        const m = from === "company" || to === "company" ? company.membershipOf(discordId) : null;
        if ((from === "company" || to === "company") && !m) throw new InventoryError("Tu n'as pas d'entreprise.");
        let row;
        if (from === "me") row = inv.getSlot(discordId, slotId);
        else if (from === "company") row = company.getStockRow(m.company.id, slotId);
        else {
            row = rowsOf(p.id).find((r) => r.id === Number(slotId));
            if (!row) throw new InventoryError("Cet objet n'est plus dans le stockage.");
            row = { ...row, item: labels.itemOf(row) };
        }
        if (row.item.document) throw new InventoryError("Tes papiers restent sur toi.");
        const n = amountOf(row, quantity);

        // Départ
        if (from === "me") {
            inv.removeFromSlot(row, n);
            inv.logHistory(discordId, "property_in", row.item_id, n, String(p.id));
        } else if (from === "company") {
            if (m.role !== "boss" && !m.company.withdraw_open) throw new InventoryError("Le patron a bloqué les retraits du stockage pour les employés.");
            company.takeFromStock(row, n);
            company.log(m.company.id, "withdraw", { actorId: discordId, itemId: row.item_id, quantity: n, note: p.name });
        } else takeRow("re_storage", row, n);

        // Arrivée
        if (to === "home") put(p, row.item, n);
        else if (to === "me") {
            inv.addRaw(discordId, row.item_id, n, "Tu", null, row.label);
            inv.logHistory(discordId, "property_out", row.item_id, n, String(p.id));
        } else {
            company.addToStock(m.company.id, row.item_id, n);
            company.log(m.company.id, "deposit", { actorId: discordId, itemId: row.item_id, quantity: n, note: p.name });
        }
        return { itemName: row.item.name, quantity: n };
    });
}

function takeLeft({ discordId, id, quantity }) {
    return transaction(() => {
        const row = db.prepare("SELECT * FROM re_left WHERE id = ? AND discord_id = ? AND until > ?").get(Number(id), String(discordId), Date.now());
        const item = row && labels.itemOf(row);
        if (!item) throw new InventoryError("Cet objet n'est plus là.");
        const n = amountOf({ ...row, item }, quantity);
        takeRow("re_left", row, n);
        inv.addRaw(discordId, row.item_id, n, "Tu", null, row.label);
        inv.logHistory(discordId, "property_out", row.item_id, n, String(row.property_id));
        return { itemName: item.name, quantity: n };
    });
}

module.exports = { mine, view, move, takeLeft };
