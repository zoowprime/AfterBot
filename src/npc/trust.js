// =========================================
// PNJ DE LEONIDA — leur confiance dans les entreprises des joueurs
// -----------------------------------------
// Un score par habitant et par entreprise, de -100 à 100. Il revient peu à peu vers 0.
//   Monte   demande bien servie, achat dans un commerce
//   Baisse  refus, demande laissée sans réponse ou abandonnée, prix trop gonflé en négociation
// Un habitant confiant revient plus souvent et accepte mieux un prix négocié ; un habitant fâché va ailleurs,
// et n'entre plus du tout à AVOID. Son conjoint entend la moitié de l'histoire.
// Les joueurs ne voient qu'un mot sur la carte de la demande (word), jamais le score.
// =========================================

const { db } = require("../database/db");

const AVOID = -60;
const CHANGE = { served: 10, bought: 1, refused: -4, ignored: -3, dropped: -10, greedy: -5 };

db.exec(`
    CREATE TABLE IF NOT EXISTS npc_trust (
        npc_id  INTEGER NOT NULL,
        shop_id INTEGER NOT NULL,
        score   INTEGER NOT NULL,
        PRIMARY KEY (npc_id, shop_id)
    );
`);

const of = (npcId, shopId) => db.prepare("SELECT score FROM npc_trust WHERE npc_id = ? AND shop_id = ?").get(npcId, shopId)?.score || 0;
const weight = (npcId, shopId) => Math.max(0.1, 1 + of(npcId, shopId) / 40);
const word = (npcId, shopId) => { const s = of(npcId, shopId); return s >= 30 ? "regular" : s <= -30 ? "wary" : ""; };

function addRaw(npcId, shopId, delta) {
    const score = Math.max(-100, Math.min(100, of(npcId, shopId) + delta));
    db.prepare("INSERT INTO npc_trust (npc_id, shop_id, score) VALUES (?, ?, ?) ON CONFLICT(npc_id, shop_id) DO UPDATE SET score = excluded.score").run(npcId, shopId, score);
}
function changeRaw(npcId, shopId, what) {
    addRaw(npcId, shopId, CHANGE[what]);
    const partner = db.prepare("SELECT partner_id AS id FROM npc_people WHERE id = ?").get(npcId)?.id;
    if (partner) addRaw(partner, shopId, Math.trunc(CHANGE[what] / 2));
}

// Une fois par jour : un pas vers 0
function dayRaw() {
    db.prepare("UPDATE npc_trust SET score = score - (score > 0) + (score < 0)").run();
    db.prepare("DELETE FROM npc_trust WHERE score = 0 OR npc_id NOT IN (SELECT id FROM npc_people) OR shop_id NOT IN (SELECT id FROM rp_companies)").run();
}

module.exports = { AVOID, CHANGE, of, weight, word, changeRaw, dayRaw };
