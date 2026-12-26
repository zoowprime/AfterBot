// =========================================
// FOUILLE — un joueur demande à en fouiller un autre
// -----------------------------------------
//   1. ask      la demande arrive sur le panel de la cible (ASK_MS pour répondre)
//   2. answer   accepter ouvre la fouille pendant OPEN_MS ; refuser la ferme
//   3. view     celui qui fouille voit l'inventaire (poches, objets portés, sac)
//   4. take     prendre un objet (poches ou sac ; les papiers se regardent seulement)
//   5. close    l'un ou l'autre met fin à la fouille
// Un agent du VDPD fouille une personne menottée sans demander (forced) : elle ne peut pas y mettre fin.
// Une seule fouille à la fois par joueur, dans un sens comme dans l'autre.
// Chaque objet pris est noté dans l'historique des deux joueurs (frisk_out / frisk_in).
// Gardé en mémoire : un redémarrage du bot ferme les fouilles en cours.
// =========================================

const presence = require("../session/presence");
const inv = require("../inventory/inventory");
const equipment = require("../inventory/equipment");
const bus = require("./panelBus");

const { InventoryError } = inv;

const ASK_MS = 60_000;
const OPEN_MS = 5 * 60_000;
const REFUSED_MS = 60_000; // après un refus : pas de nouvelle demande au même joueur avant ce délai

const frisks = new Map(); // id -> { id, by, byName, target, targetName, status: asked|open, expiresAt, taken: [] }
const refused = new Map(); // "by>target" -> date
let seq = Date.now();

const nameOf = (id) => {
    const c = inv.getCharacter(id);
    return c ? inv.fullName(c) : "";
};

function remove(f) {
    frisks.delete(f.id);
    bus.notify(f.by, f.target);
}

function sweep(now = Date.now()) {
    for (const f of frisks.values()) {
        if (now >= f.expiresAt || !presence.isActive(f.by, now) || !presence.isActive(f.target, now)) remove(f);
    }
}

const involving = (id) => [...frisks.values()].find((f) => f.by === id || f.target === id) || null;

function ask({ discordId, targetId, forced = false, now = Date.now() }) {
    const by = String(discordId);
    const target = String(targetId || "");
    if (by === target) throw new InventoryError("Tu ne peux pas te fouiller toi-même.");
    const targetName = nameOf(target);
    if (!targetName) throw new InventoryError("Choisis le joueur à fouiller.");
    if (!presence.isActive(target, now)) throw new InventoryError(`${targetName} n'est pas en jeu en ce moment.`);
    sweep(now);
    if (involving(by)) throw new InventoryError("Tu as déjà une fouille ou une demande en cours.");
    if (involving(target)) throw new InventoryError(`${targetName} est déjà concerné par une fouille.`);
    const wait = (refused.get(`${by}>${target}`) || 0) + REFUSED_MS - now;
    if (wait > 0 && !forced) throw new InventoryError(`${targetName} vient de refuser. Réessaie dans ${Math.ceil(wait / 1000)} s.`);
    const f = { id: ++seq, by, byName: nameOf(by), target, targetName, status: forced ? "open" : "asked", forced, expiresAt: now + (forced ? OPEN_MS : ASK_MS), taken: [] };
    frisks.set(f.id, f);
    bus.notify(by, target);
    return f;
}

function find(id, discordId, side) {
    sweep();
    const f = frisks.get(Number(id));
    const me = String(discordId);
    if (!f || (f.by !== me && f.target !== me) || (side && f[side] !== me)) throw new InventoryError("Cette fouille est terminée.");
    return f;
}

function answer({ discordId, id, accept, now = Date.now() }) {
    const f = find(id, discordId, "target");
    if (f.status !== "asked") throw new InventoryError("Tu as déjà répondu.");
    if (!accept) {
        refused.set(`${f.by}>${f.target}`, now);
        remove(f);
        return f;
    }
    f.status = "open";
    f.expiresAt = now + OPEN_MS;
    bus.notify(f.by, f.target);
    return f;
}

function close({ discordId, id }) {
    const f = find(id, discordId);
    if (f.forced && f.target === String(discordId)) throw new InventoryError("Tu es menotté : seul l'agent peut mettre fin à la fouille.");
    remove(f);
    return f;
}

function requireOpen(id, discordId) {
    const f = find(id, discordId, "by");
    if (f.status !== "open") throw new InventoryError(`${f.targetName} n'a pas encore accepté.`);
    return f;
}

// L'inventaire de la cible, relu à chaque fois
function view({ discordId, id }) {
    const f = requireOpen(id, discordId);
    return {
        frisk: f,
        slots: inv.getSlots(f.target),
        worn: inv.getWorn(f.target),
        bag: equipment.bagOf(f.target)
    };
}

function take({ discordId, id, from, slotId, quantity }) {
    const f = requireOpen(id, discordId);
    const inBag = from === "bag";
    const row = (inBag ? equipment.bagOf(f.target)?.slots || [] : inv.getSlots(f.target)).find((s) => s.id === Number(slotId));
    if (!row) throw new InventoryError("Cet objet n'est plus là.");
    const qty = Number(quantity);
    if (!Number.isSafeInteger(qty) || qty < 1) throw new InventoryError("Quantité invalide.");
    if (row.item.stackable && qty > row.quantity) throw new InventoryError(`Il n'y en a que ${inv.formatCount(row.quantity)}.`);
    const args = { fromId: f.target, toId: f.by, quantity: qty };
    const out = inBag ? equipment.takeFromBagOf({ ...args, bagSlotId: row.id }) : inv.takeFrom({ ...args, slotId: row.id });
    f.taken.push({ name: out.item.name, quantity: out.quantity, cash: Boolean(out.item.cash) });
    bus.notify(f.by, f.target);
    return { ...out, itemId: row.item_id, frisk: f };
}

// Papier regardé pendant la fouille (il s'affiche chez celui qui fouille)
function documentOf({ discordId, id, slotId }) {
    const f = requireOpen(id, discordId);
    const row = inv.getSlots(f.target).find((s) => s.id === Number(slotId) && s.item.document);
    if (!row) throw new InventoryError("Ce papier n'est plus là.");
    return { frisk: f, itemId: row.item_id };
}

// Ce que le panel d'un joueur doit afficher (null si rien)
function stateOf(discordId) {
    sweep();
    const me = String(discordId);
    const f = involving(me);
    if (!f) return null;
    return {
        id: f.id, role: f.by === me ? "by" : "target", status: f.status, other: f.by === me ? f.targetName : f.byName,
        expiresAt: f.expiresAt, taken: f.taken, forced: Boolean(f.forced)
    };
}

const reset = () => {
    frisks.clear();
    refused.clear();
};

module.exports = { ASK_MS, OPEN_MS, REFUSED_MS, ask, answer, close, view, take, documentOf, stateOf, reset };
