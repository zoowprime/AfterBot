// =========================================
// POINTAGE « EN SESSION » + FAIM ET SOIF
// -----------------------------------------
// Le RP se joue sur GTA Online, sans script en jeu : le joueur pointe sur le
// panel quand il arrive en jeu (« Je suis en jeu ») et quand il part.
//
// - Tant qu'il n'est pas pointé, tout le RP du panel et du téléphone est
//   fermé (voir src/api/rpGate.js).
// - Toutes les PROMPT_MS, le panel lui demande « Toujours en jeu ? ».
//   Sans réponse sous ANSWER_MS, il est dépointé tout seul, à l'heure limite.
// - La faim et la soif (sur 100) ne baissent que pendant qu'il est pointé.
//   Manger ou boire depuis l'inventaire les fait remonter.
// - Sous LOW % : alerte. À 0 % : « affaibli » (visible par l'hôpital).
//   Jamais de mort automatique.
//
// Rien ne tourne en continu : l'état est recalculé à chaque lecture
// (comme les dossiers de l'hôpital). sweep() sert juste à prévenir les
// joueurs (MP) et à dépointer ceux qui ont oublié.
// =========================================

const { db, transaction } = require("../database/db");

const PROMPT_MS = 40 * 60_000;        // « Toujours en jeu ? » toutes les 40 min
const ANSWER_MS = 5 * 60_000;         // 5 min pour répondre
const HUNGER_MS_PER_POINT = 3 * 60_000; // -1 % de faim toutes les 3 min (100 → 0 en 5 h)
const THIRST_MS_PER_POINT = 2 * 60_000; // -1 % de soif toutes les 2 min (100 → 0 en 3 h 20)
const LOW = 20;
const REASONS = { manual: "Départ du joueur", timeout: "Pas de réponse à « Toujours en jeu ? »", staff: "Dépointé par le staff" };

db.exec(`
    CREATE TABLE IF NOT EXISTS rp_presence (
        discord_id      TEXT PRIMARY KEY,
        since           INTEGER NOT NULL,   -- arrivée en jeu
        confirmed_at    INTEGER NOT NULL,   -- dernière réponse à « Toujours en jeu ? »
        prompt_sent     INTEGER NOT NULL DEFAULT 0  -- MP de rappel déjà envoyé
    );

    -- Historique des sessions (paie à l'heure, effectifs… plus tard)
    CREATE TABLE IF NOT EXISTS rp_presence_log (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        discord_id  TEXT NOT NULL,
        started_at  INTEGER NOT NULL,
        ended_at    INTEGER NOT NULL DEFAULT 0,
        reason      TEXT NOT NULL DEFAULT ''
    );
    CREATE INDEX IF NOT EXISTS rp_presence_log_player ON rp_presence_log (discord_id, started_at);

    CREATE TABLE IF NOT EXISTS rp_needs (
        discord_id      TEXT PRIMARY KEY,
        hunger          REAL NOT NULL DEFAULT 100,
        thirst          REAL NOT NULL DEFAULT 100,
        updated_at      INTEGER NOT NULL,
        low_alerted     INTEGER NOT NULL DEFAULT 0,  -- MP déjà envoyé : 1 = « moins de 20 % », 2 = « affaibli »
        weakened_since  INTEGER NOT NULL DEFAULT 0   -- 0 = pas affaibli
    );
`);

class PresenceError extends Error {}

const clamp = (n) => Math.max(0, Math.min(100, n));
// Chargé à la demande : equipment.js charge aussi ce fichier
const needsRate = (id) => require("../inventory/equipment").needsRate(id);
const deadlineOf = (p) => p.confirmed_at + PROMPT_MS + ANSWER_MS;

function needsRow(id, now) {
    let row = db.prepare("SELECT * FROM rp_needs WHERE discord_id = ?").get(id);
    if (!row) {
        db.prepare("INSERT INTO rp_needs (discord_id, updated_at) VALUES (?, ?)").run(id, now);
        row = db.prepare("SELECT * FROM rp_needs WHERE discord_id = ?").get(id);
    }
    return row;
}

// Fait baisser faim et soif jusqu'à « at » (seulement appelé pendant une session)
function settleNeeds(id, at) {
    const n = needsRow(id, at);
    // Sac de sport porté : faim et soif baissent plus vite (voir src/inventory/equipment.js)
    const elapsed = Math.max(0, at - n.updated_at) * needsRate(id);
    const hunger = clamp(n.hunger - elapsed / HUNGER_MS_PER_POINT);
    const thirst = clamp(n.thirst - elapsed / THIRST_MS_PER_POINT);
    const empty = hunger <= 0 || thirst <= 0;
    const weakenedSince = empty ? (n.weakened_since || at) : 0;
    db.prepare("UPDATE rp_needs SET hunger = ?, thirst = ?, updated_at = ?, weakened_since = ? WHERE discord_id = ?")
        .run(hunger, thirst, Math.max(at, n.updated_at), weakenedSince, id);
}

function endSession(id, at, reason) {
    db.prepare("DELETE FROM rp_presence WHERE discord_id = ?").run(id);
    db.prepare("UPDATE rp_presence_log SET ended_at = ?, reason = ? WHERE discord_id = ? AND ended_at = 0").run(at, reason, id);
}

// Recalcule et renvoie { presence, needs, ended } (ended : dépointé à l'instant faute de réponse)
function settle(discordId, now = Date.now()) {
    const id = String(discordId);
    return transaction(() => {
        let p = db.prepare("SELECT * FROM rp_presence WHERE discord_id = ?").get(id);
        let ended = null;
        if (p && now >= deadlineOf(p)) {
            const at = deadlineOf(p);
            settleNeeds(id, at);
            endSession(id, at, "timeout");
            ended = { at, reason: "timeout" };
            p = null;
        } else if (p) {
            settleNeeds(id, now);
        }
        return { presence: p, needs: needsRow(id, now), ended };
    });
}

const isActive = (discordId, now = Date.now()) => Boolean(settle(discordId, now).presence);

// Ce que le panel affiche
function stateOf(discordId, now = Date.now()) {
    const { presence: p, needs: n } = settle(discordId, now);
    const hunger = Math.round(n.hunger);
    const thirst = Math.round(n.thirst);
    return {
        active: Boolean(p),
        // En cellule ou menotté (src/police/custody.js)
        custody: require("../police/custody").stateOf(discordId, now),
        // Dans le coma (src/hospital/coma.js)
        coma: require("../hospital/coma").stateOf(discordId, now),
        // Son téléphone : "held" (sur lui), "lost" (volé, perdu…) ou null (pas encore de téléphone)
        phone: require("../phone/handsets").statusOf(discordId),
        // Son AfterPad : { id, color, held, locked } ou null (il n'en a pas)
        tablet: require("../phone/tablets").stateOf(discordId),
        since: p ? p.since : null,
        // Heure de la prochaine question « Toujours en jeu ? » et heure limite pour y répondre
        promptAt: p ? p.confirmed_at + PROMPT_MS : null,
        deadline: p ? deadlineOf(p) : null,
        asking: Boolean(p && now >= p.confirmed_at + PROMPT_MS),
        needs: {
            hunger,
            thirst,
            low: hunger < LOW || thirst < LOW,
            weakened: Boolean(n.weakened_since),
            weakenedSince: n.weakened_since || null,
            // Vitesse de baisse (1 = normal, plus avec un sac de sport porté)
            rate: Math.round(needsRate(String(discordId)) * 100) / 100
        },
        rules: {
            promptMinutes: PROMPT_MS / 60_000,
            answerMinutes: ANSWER_MS / 60_000,
            hungerMinutesPerPoint: HUNGER_MS_PER_POINT / 60_000,
            thirstMinutesPerPoint: THIRST_MS_PER_POINT / 60_000,
            low: LOW
        }
    };
}

function checkIn(discordId, now = Date.now()) {
    const id = String(discordId);
    return transaction(() => {
        if (db.prepare("SELECT 1 FROM rp_presence WHERE discord_id = ?").get(id)) return false;
        // Hors session, rien n'a baissé : le compteur repart de maintenant
        needsRow(id, now);
        db.prepare("UPDATE rp_needs SET updated_at = ? WHERE discord_id = ?").run(now, id);
        db.prepare("INSERT INTO rp_presence (discord_id, since, confirmed_at) VALUES (?, ?, ?)").run(id, now, now);
        db.prepare("UPDATE rp_presence_log SET ended_at = ?, reason = 'timeout' WHERE discord_id = ? AND ended_at = 0").run(now, id);
        db.prepare("INSERT INTO rp_presence_log (discord_id, started_at) VALUES (?, ?)").run(id, now);
        return true;
    });
}

// Renvoie la durée de la session (ms), ou null si le joueur n'était pas pointé
function checkOut(discordId, reason = "manual", now = Date.now()) {
    const id = String(discordId);
    const { presence } = settle(id, now);
    if (!presence) return null;
    transaction(() => {
        settleNeeds(id, now);
        endSession(id, now, reason);
    });
    return now - presence.since;
}

// « Toujours en jeu ? » → « Oui »
function confirm(discordId, now = Date.now()) {
    const id = String(discordId);
    const { presence } = settle(id, now);
    if (!presence) throw new PresenceError("Tu n'es plus pointé en jeu : clique sur « Je suis en jeu ».");
    db.prepare("UPDATE rp_presence SET confirmed_at = ?, prompt_sent = 0 WHERE discord_id = ?").run(now, id);
    return true;
}

// Manger ou boire : item.use.hunger / item.use.thirst (points sur 100)
function nourish(discordId, use, now = Date.now()) {
    const id = String(discordId);
    const hunger = Number(use?.hunger) || 0;
    const thirst = Number(use?.thirst) || 0;
    if (!hunger && !thirst) return null;
    settle(id, now);
    const n = needsRow(id, now);
    const next = { hunger: clamp(n.hunger + hunger), thirst: clamp(n.thirst + thirst) };
    const weakened = next.hunger <= 0 || next.thirst <= 0;
    const low = next.hunger < LOW || next.thirst < LOW;
    db.prepare("UPDATE rp_needs SET hunger = ?, thirst = ?, weakened_since = ?, low_alerted = ? WHERE discord_id = ?")
        .run(next.hunger, next.thirst, weakened ? n.weakened_since || now : 0, weakened ? n.low_alerted : low ? Math.min(n.low_alerted, 1) : 0, id);
    return { hunger: Math.round(next.hunger), thirst: Math.round(next.thirst) };
}

// État visible par l'hôpital (et le staff)
function conditionOf(discordId, now = Date.now()) {
    const s = stateOf(discordId, now).needs;
    const label = s.weakened ? "Affaibli (faim ou soif à 0 %)" : s.low ? "Fatigué (faim ou soif basse)" : "Normal";
    return { hunger: s.hunger, thirst: s.thirst, weakened: s.weakened, low: s.low, label };
}

const activeIds = () => db.prepare("SELECT discord_id FROM rp_presence").all().map((r) => r.discord_id);

// Passe toutes les minutes : renvoie qui prévenir (le serveur envoie les MP)
//   asks : « Toujours en jeu ? » à confirmer ; ended : dépointés faute de réponse
//   low : faim ou soif sous 20 % ; weakened : vient de tomber à 0 %
function sweep(now = Date.now()) {
    const out = { asks: [], ended: [], low: [], weakened: [] };
    for (const id of activeIds()) {
        const { presence: p, needs: n, ended } = settle(id, now);
        if (ended) out.ended.push({ id, ...ended });
        if (p && !p.prompt_sent && now >= p.confirmed_at + PROMPT_MS) {
            db.prepare("UPDATE rp_presence SET prompt_sent = 1 WHERE discord_id = ?").run(id);
            out.asks.push({ id, deadline: deadlineOf(p) });
        }
        if (n.weakened_since && n.low_alerted < 2) {
            db.prepare("UPDATE rp_needs SET low_alerted = 2 WHERE discord_id = ?").run(id);
            out.weakened.push({ id });
        } else if (!n.low_alerted && (n.hunger < LOW || n.thirst < LOW)) {
            db.prepare("UPDATE rp_needs SET low_alerted = 1 WHERE discord_id = ?").run(id);
            out.low.push({ id, hunger: Math.round(n.hunger), thirst: Math.round(n.thirst) });
        }
    }
    return out;
}

// Personnage remis à zéro par le staff : on repart de 100 %
function forget(discordId) {
    const id = String(discordId);
    db.prepare("DELETE FROM rp_presence WHERE discord_id = ?").run(id);
    db.prepare("DELETE FROM rp_needs WHERE discord_id = ?").run(id);
    db.prepare("UPDATE rp_presence_log SET ended_at = ?, reason = 'staff' WHERE discord_id = ? AND ended_at = 0").run(Date.now(), id);
}

module.exports = {
    PROMPT_MS, ANSWER_MS, HUNGER_MS_PER_POINT, THIRST_MS_PER_POINT, LOW, REASONS,
    PresenceError, settle, isActive, stateOf, checkIn, checkOut, confirm, nourish, conditionOf, activeIds, sweep, forget
};
