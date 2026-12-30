// =========================================
// APPAREILS AFTERPHONE — le téléphone comme objet d'inventaire
// -----------------------------------------
// Un appareil = une ligne de phone_handsets + un objet « afterphone:<id> »
// dans un inventaire (ou un sac, par terre, un stockage d'entreprise).
// L'objet circule comme les autres : donner, jeter, ranger, fouiller.
//
// - Celui qui a l'appareil de quelqu'un d'autre sur lui peut l'ouvrir et
//   s'en servir comme son propriétaire (openStolen).
// - Celui qui n'a plus le sien a son onglet Téléphone verrouillé.
// - Un nouvel appareil (acheté dans le panel ou donné par le staff) retrouve
//   tout : numéro, messages, contacts, apps. Tout est rattaché au JOUEUR,
//   jamais à l'appareil. L'ancien appareil est alors bloqué à distance.
//
// phone_state : ce que le téléphone retenait avant dans le navigateur
// (contacts, fonds d'écran, apps installées, code…), pour qu'un nouvel
// appareil, ou un voleur, retrouve le même téléphone.
// =========================================

const { db, transaction } = require("../database/db");
const bank = require("../economy/bank");
const inv = require("../inventory/inventory");
const cells = require("../inventory/cells");
const catalogue = require("../inventory/catalogue");
const live = require("../api/live");
const { PhoneError } = require("./common");

const ITEM = "afterphone";
const PRICE = 500; // $ : prix d'un nouvel appareil

db.exec(`
    CREATE TABLE IF NOT EXISTS phone_handsets (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        owner_id    TEXT NOT NULL,                      -- joueur dont c'est le téléphone
        status      TEXT NOT NULL DEFAULT 'active',     -- active | blocked (remplacé)
        created_at  INTEGER NOT NULL,
        blocked_at  INTEGER
    );
    CREATE INDEX IF NOT EXISTS idx_handset_owner ON phone_handsets(owner_id);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_handset_active ON phone_handsets(owner_id) WHERE status = 'active';

    CREATE TABLE IF NOT EXISTS phone_state (
        discord_id  TEXT NOT NULL,
        key         TEXT NOT NULL,
        value       TEXT NOT NULL,
        updated_at  INTEGER NOT NULL,
        PRIMARY KEY (discord_id, key)
    );
`);

const q = {
    get: db.prepare("SELECT * FROM phone_handsets WHERE id = ?"),
    active: db.prepare("SELECT * FROM phone_handsets WHERE owner_id = ? AND status = 'active'"),
    any: db.prepare("SELECT 1 FROM phone_handsets WHERE owner_id = ? LIMIT 1"),
    held: db.prepare(`
        SELECT 1 FROM inventory_items WHERE discord_id = :who AND item_id = :item
        UNION ALL SELECT 1 FROM bag_items WHERE discord_id = :who AND item_id = :item LIMIT 1`)
};

const itemIdOf = (handsetId) => `${ITEM}:${handsetId}`;
const idOf = (itemId) => {
    const match = /^afterphone:(\d+)$/.exec(String(itemId || ""));
    return match ? Number(match[1]) : null;
};
const isHeldBy = (handsetId, discordId) =>
    Boolean(q.held.get({ who: String(discordId), item: itemIdOf(handsetId) }));

// Nom et description affichés : un appareil remplacé ne sert plus à rien
catalogue.setVariant(ITEM, (id) => (q.get.get(Number(id))?.status === "blocked"
    ? { name: "AfterPhone bloqué", description: "Cet appareil a été bloqué à distance : son propriétaire a un nouveau téléphone. Il ne s'ouvre plus." }
    : {}));

// ---------- État du téléphone d'un joueur ----------

// null (pas encore de téléphone) | "held" (sur lui) | "lost" (volé, donné, jeté, rangé ailleurs)
function statusOf(discordId) {
    const handset = q.active.get(String(discordId));
    if (!handset) return q.any.get(String(discordId)) ? "lost" : null;
    return isHeldBy(handset.id, discordId) ? "held" : "lost";
}

// L'appareil vu par celui qui le porte : { own, blocked } (null si ce n'est pas un téléphone)
function describeFor(discordId, itemId) {
    const handset = q.get.get(idOf(itemId) || 0);
    if (!handset) return null;
    return { id: handset.id, own: handset.owner_id === String(discordId), blocked: handset.status !== "active" };
}

// ---------- Nouvel appareil ----------

// Bloque l'ancien et met le nouveau dans l'inventaire. Sans transaction.
// Comme les papiers, il est ajouté même si l'inventaire est plein.
function issueRaw(discordId) {
    const id = String(discordId);
    const now = Date.now();
    const old = q.active.get(id);
    if (old) {
        db.prepare("UPDATE phone_handsets SET status = 'blocked', blocked_at = ? WHERE id = ?").run(now, old.id);
        closeSessions(old.id);
    }
    const handsetId = Number(db.prepare("INSERT INTO phone_handsets (owner_id, created_at) VALUES (?, ?)").run(id, now).lastInsertRowid);
    db.prepare("INSERT INTO inventory_items (discord_id, item_id, quantity, added_at, cell) VALUES (?, ?, 1, ?, ?)")
        .run(id, itemIdOf(handsetId), now, cells.freeCell("inventory_items", id));
    inv.logHistory(id, "phone_new", itemIdOf(handsetId), 1);
    if (old) moved(itemIdOf(handsetId)); // l'ancien se ferme tout de suite chez celui qui l'a
    return handsetId;
}

// Joueur qui avait déjà un téléphone avant qu'il devienne un objet (ou tout nouveau
// joueur) : il reçoit son appareil une seule fois
function ensureHandset(discordId) {
    const id = String(discordId);
    if (q.any.get(id) || !bank.getPlayer(id)) return false;
    transaction(() => issueRaw(id));
    return true;
}

// Achat d'un nouvel appareil : pay = "cash" (liquide) ou "buckme" (compte courant)
function replace({ discordId, pay }) {
    const id = String(discordId);
    return transaction(() => {
        const player = bank.getPlayer(id);
        if (!player) throw new inv.InventoryError("Crée d'abord ton personnage.");
        if (statusOf(id) === "held") throw new inv.InventoryError("Tu as déjà ton téléphone sur toi.");
        if (pay === "cash") {
            inv.removeByItem(id, "argent", PRICE, `Il te faut ${bank.formatMoney(PRICE * 100)} en liquide sur toi.`);
        } else if (pay === "buckme") {
            const account = { kind: "player", row: player };
            if (!player.buckme_unlocked) throw new inv.InventoryError("Ton compte Buckme n'est pas ouvert.");
            const frozen = bank.frozenError(account);
            if (frozen) throw new inv.InventoryError(frozen);
            if (player.current_balance < PRICE * 100) {
                throw new inv.InventoryError(`Ton compte Buckme n'a que ${bank.formatMoney(player.current_balance)}.`);
            }
            bank.applyMovement(account, -PRICE * 100, { type: "phone_purchase", label: "Nouvel AfterPhone", counterpartName: "AfterPhone", byId: id });
        } else {
            throw new inv.InventoryError("Choisis comment payer.");
        }
        return issueRaw(id);
    });
}

// Ce que le panel affiche quand le téléphone est perdu
function replacementOffer(discordId) {
    const player = bank.getPlayer(discordId);
    return {
        status: statusOf(discordId),
        price: PRICE,
        cash: inv.countOf(discordId, "argent"),
        // null : compte Buckme pas ouvert
        buckme: player?.buckme_unlocked ? player.current_balance : null
    };
}

// ---------- Téléphone d'un autre joueur ----------

const sessionKey = (session, handsetId) => `${session.token_hash}:p${handsetId}`;

function closeSessions(handsetId) {
    db.prepare("DELETE FROM sessions WHERE token_hash LIKE ?").run(`%:p${Number(handsetId)}`);
}

// Ouvre l'appareil que le joueur a sur lui. Renvoie { player, session, first }.
// La session est à part : les codes tapés (Pro, Imperial, banquier) par le voleur
// n'ouvrent rien sur son propre téléphone, et inversement. Son identifiant n'est pas
// un hash de cookie : impossible de se connecter avec.
function openStolen({ session, handsetId }) {
    const handset = q.get.get(Number(handsetId));
    if (!handset || !isHeldBy(handset.id, session.discord_id)) {
        throw Object.assign(new PhoneError("Tu n'as plus ce téléphone sur toi.", 423), { code: "handset_gone" });
    }
    if (handset.status !== "active") {
        throw Object.assign(new PhoneError("Ce téléphone a été bloqué à distance par son propriétaire.", 423), { code: "handset_gone" });
    }
    const player = bank.getPlayer(handset.owner_id);
    if (!player) throw Object.assign(new PhoneError("Ce téléphone ne s'ouvre plus.", 423), { code: "handset_gone" });
    const key = sessionKey(session, handset.id);
    const first = Number(db.prepare("INSERT OR IGNORE INTO sessions (token_hash, discord_id, expires_at) VALUES (?, ?, ?)")
        .run(key, handset.owner_id, session.expires_at).changes) > 0;
    return { player, first, session: db.prepare("SELECT * FROM sessions WHERE token_hash = ?").get(key) };
}

// ---------- L'objet a bougé ----------

// Appelé par l'inventaire et le sac à chaque ajout ou retrait. Prévient le téléphone
// du propriétaire (et celui du voleur, qui lit la même file) une fois l'action enregistrée.
const pending = new Set();
function moved(itemId) {
    const handsetId = idOf(itemId);
    if (!handsetId) return;
    if (!pending.size) {
        setImmediate(() => {
            const ids = [...pending];
            pending.clear();
            for (const id of ids) {
                const handset = q.get.get(id);
                if (handset) live.emit(handset.owner_id, "phoneMoved", {});
            }
        });
    }
    pending.add(handsetId);
}

// Téléphone remis à zéro par le staff : appareils, objets et données effacés. Sans transaction.
function forget(discordId) {
    const id = String(discordId);
    const tables = ["inventory_items", "bag_items", "dropped_items", "rp_company_stock", "vehicle_trunk"]
        .filter((t) => db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(t));
    for (const { id: handsetId } of db.prepare("SELECT id FROM phone_handsets WHERE owner_id = ?").all(id)) {
        for (const table of tables) db.prepare(`DELETE FROM ${table} WHERE item_id = ?`).run(itemIdOf(handsetId));
        closeSessions(handsetId);
    }
    db.prepare("DELETE FROM phone_handsets WHERE owner_id = ?").run(id);
    db.prepare("DELETE FROM phone_state WHERE discord_id = ?").run(id);
}

// ---------- Données du téléphone ----------

const KEY_RULE = /^afterphone\.[A-Za-z0-9._-]{1,100}$/;
const VALUE_MAX = 2_500_000;
const TOTAL_MAX = 8_000_000;
// Le code de déverrouillage reste au propriétaire : le voleur ne le lit pas et ne le change pas
const PASSCODE = "afterphone.system.passcode";

// key : une seule donnée (facultatif)
function readState(discordId, { stolen = false, key = null } = {}) {
    const rows = db.prepare("SELECT key, value FROM phone_state WHERE discord_id = :who AND (:key IS NULL OR key = :key)")
        .all({ who: String(discordId), key });
    return Object.fromEntries(rows.filter((r) => !(stolen && r.key === PASSCODE)).map((r) => [r.key, r.value]));
}

// value : texte, ou null pour effacer
function writeState(discordId, { key, value }, { stolen = false } = {}) {
    if (!KEY_RULE.test(String(key || ""))) throw new PhoneError("Donnée inconnue.");
    if (stolen && key === PASSCODE) return;
    const id = String(discordId);
    if (value === null) {
        db.prepare("DELETE FROM phone_state WHERE discord_id = ? AND key = ?").run(id, key);
        return;
    }
    if (typeof value !== "string" || value.length > VALUE_MAX) throw new PhoneError("Donnée trop lourde.", 413);
    const others = db.prepare("SELECT COALESCE(SUM(LENGTH(value)), 0) AS n, COUNT(*) AS c FROM phone_state WHERE discord_id = ? AND key != ?").get(id, key);
    if (others.n + value.length > TOTAL_MAX || others.c >= 200) throw new PhoneError("Le stockage du téléphone est plein.", 413);
    db.prepare(`
        INSERT INTO phone_state (discord_id, key, value, updated_at) VALUES (?, ?, ?, ?)
        ON CONFLICT(discord_id, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`)
        .run(id, key, value, Date.now());
}

function registerHandsetRoutes(app, { auth, handle }) {
    app.get("/api/phone/state", auth, (req, res) => {
        res.json({ state: readState(req.player.discord_id, { stolen: Boolean(req.stolen), key: req.query.key ? String(req.query.key) : null }) });
    });
    app.post("/api/phone/state", auth, handle((req, res) => {
        writeState(req.player.discord_id, req.body || {}, { stolen: Boolean(req.stolen) });
        // Téléphone et AfterPad ouverts en même temps : l'autre relit cette donnée (from : l'écran qui l'a changée)
        live.emit(req.player.discord_id, "phoneState", { key: String(req.body.key), from: String(req.body.from || "").slice(0, 20) });
        res.json({ ok: true });
    }));
}

module.exports = {
    ITEM, PRICE, idOf, itemIdOf, isHeldBy, statusOf, describeFor, issueRaw, ensureHandset,
    replace, replacementOffer, openStolen, moved, forget, readState, writeState, registerHandsetRoutes
};
