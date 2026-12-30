// =========================================
// PNJ DE LEONIDA — les acheteurs de drogue (ventes de rue : src/illegal/street.js)
// -----------------------------------------
// Actif dès que le staff active au moins un « client de la drogue ». Chaque vente a alors un vrai PNJ en
// face : un client réservé, ou un habitant actif qui consomme. Il paie avec son argent, rien n'est créé.
//   pick()    qui se présente ? 0 = personne : trop tôt pour en racheter, pas assez d'argent, hors des heures
//             des PNJ, en pause, ou vendeur au plafond du jour. Son quartier et son produit habituels comptent.
//   payRaw()  l'argent sort de son portefeuille, dans la transaction de la vente
// Le vendeur ne sait jamais pourquoi personne ne vient.
// =========================================

const { db } = require("../database/db");
const { getItem } = require("../inventory/catalogue");
const cast = require("./cast");
const fund = require("./fund");
const npcs = require("./npcs");

const WEEK = 7 * 24 * 3_600_000;
const HELD_MS = 100_000;            // un client déjà en route vers un autre vendeur

if (!db.prepare("PRAGMA table_info(npc_people)").all().some((c) => c.name === "craving_at")) {
    db.exec("ALTER TABLE npc_people ADD COLUMN craving_at INTEGER NOT NULL DEFAULT 0");      // prochain achat de drogue
}

const on = () => fund.get("street_target") > 0;

// Ce que ce joueur a déjà gagné avec des PNJ depuis 6 h ce matin ($)
function earnedToday(sellerId, now) {
    const day = fund.dayOf(now);
    return db.prepare("SELECT price, done_at FROM street_sales WHERE discord_id = ? AND npc_id > 0 AND status = 'done' AND done_at > ?")
        .all(String(sellerId), now - 26 * 3_600_000).filter((r) => fund.dayOf(r.done_at) === day).reduce((s, r) => s + r.price, 0);
}

function pick({ sellerId, district, itemId, price, now, random }) {
    if (npcs.paused() || !require("./life").inHours(now)) return 0;
    if (earnedToday(sellerId, now) + price > npcs.getSetting("street_cap")) return 0;
    const held = new Set(db.prepare("SELECT npc_id FROM street_sales WHERE status = 'searching' AND npc_id > 0 AND started_at > ? AND discord_id != ?").all(now - HELD_MS, String(sellerId)).map((r) => r.npc_id));
    const list = db.prepare("SELECT * FROM npc_people WHERE active = 1 AND habit != '' AND craving_at <= ? AND sick_until <= ? AND wallet >= ?").all(now, now, Math.ceil(price * 105))
        .filter((p) => !held.has(p.id)).map((p) => {
            const h = JSON.parse(p.habit);
            return { id: p.id, w: (h.item === itemId ? 4 : 1) * (h.district === district || p.district === district ? 3 : 1) };
        });
    return list.length ? cast.weighted(list, random).id : 0;
}

// Renvoie le prix payé ($), 0 s'il est parti entre-temps
function payRaw({ npcId, price, itemId, district, now, random = Math.random }) {
    const p = db.prepare("SELECT * FROM npc_people WHERE id = ? AND active = 1").get(npcId);
    const paid = Math.min(price, Math.floor((p?.wallet || 0) / 100));
    if (paid < 1) return 0;
    const perWeek = Math.max(1, JSON.parse(p.habit || "{}").perWeek || 1);
    db.prepare("UPDATE npc_people SET wallet = wallet - ?, craving_at = ? WHERE id = ?").run(paid * 100, Math.round(now + (WEEK / perWeek) * (0.5 + random())), p.id);
    fund.record("drug", paid * 100, now);
    npcs.event(p.id, "drug", `Achète 1 × ${getItem(itemId)?.name || itemId} dans la rue, à ${district}`, { amount: -paid * 100, now });
    return paid;
}

// Ce que le vendeur voit de son client : un prénom et un visage
function face(npcId) {
    const p = db.prepare("SELECT first_name, avatar FROM npc_people WHERE id = ?").get(npcId);
    return p ? { name: p.first_name, avatar: JSON.parse(p.avatar) } : null;
}

module.exports = { on, pick, payRaw, face };
