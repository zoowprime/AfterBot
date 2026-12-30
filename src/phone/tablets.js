// =========================================
// AFTERPAD — la tablette personnelle du joueur
// -----------------------------------------
// Une tablette = une ligne de phone_tablets + un objet « afterpad:<id> »
// dans un inventaire (ou un sac, par terre, un coffre…), comme l'AfterPhone.
// Elle s'achète dans l'After Store du téléphone.
//
// - Elle ne garde rien : elle montre les données du JOUEUR (messages, contacts,
//   apps, Buckme…), les mêmes que son téléphone. Voir handsets.js, phone_state.
// - Elle marche même quand le téléphone est perdu.
// - Celui qui a la tablette d'un autre sur lui l'ouvre et s'en sert comme son
//   propriétaire, jusqu'à ce que celui-ci la verrouille (Réglages) ou en rachète une.
//
// Le téléphone de l'API : /api/t/<n° de tablette>/… (voir server.js)
// =========================================

const { db, transaction } = require("../database/db");
const bank = require("../economy/bank");
const inv = require("../inventory/inventory");
const catalogue = require("../inventory/catalogue");
const live = require("../api/live");
const { PhoneError } = require("./common");

const ITEM = "afterpad";
const PRICE = 1200; // $ : prix d'une tablette
const COLORS = ["minuit", "argent", "lilas", "ocean"];

db.exec(`
    CREATE TABLE IF NOT EXISTS phone_tablets (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        owner_id    TEXT NOT NULL,                      -- joueur dont elle montre les données
        color       TEXT NOT NULL DEFAULT 'minuit',
        status      TEXT NOT NULL DEFAULT 'active',     -- active | locked (mode perdu) | blocked (remplacée)
        created_at  INTEGER NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_tablet_current ON phone_tablets(owner_id) WHERE status != 'blocked';
`);

const q = {
    get: db.prepare("SELECT * FROM phone_tablets WHERE id = ?"),
    current: db.prepare("SELECT * FROM phone_tablets WHERE owner_id = ? AND status != 'blocked'"),
    held: db.prepare(`
        SELECT 1 FROM inventory_items WHERE discord_id = :who AND item_id = :item
        UNION ALL SELECT 1 FROM bag_items WHERE discord_id = :who AND item_id = :item LIMIT 1`)
};

const itemIdOf = (tabletId) => `${ITEM}:${tabletId}`;
const idOf = (itemId) => {
    const match = /^afterpad:(\d+)$/.exec(String(itemId || ""));
    return match ? Number(match[1]) : null;
};
const isHeldBy = (tabletId, discordId) => Boolean(q.held.get({ who: String(discordId), item: itemIdOf(tabletId) }));

catalogue.setVariant(ITEM, (id) => (q.get.get(Number(id))?.status === "blocked"
    ? { name: "AfterPad bloqué", description: "Cette tablette a été bloquée à distance : son propriétaire en a une nouvelle. Elle ne s'ouvre plus." }
    : {}));

// ---------- État ----------

// La tablette d'un joueur : null (il n'en a pas) ou { id, color, held, locked }
function stateOf(discordId) {
    const tablet = q.current.get(String(discordId));
    if (!tablet) return null;
    return { id: tablet.id, color: tablet.color, held: isHeldBy(tablet.id, discordId), locked: tablet.status === "locked" };
}

// La tablette vue par celui qui la porte (null si l'objet n'en est pas une)
function describeFor(discordId, itemId) {
    const tablet = q.get.get(idOf(itemId) || 0);
    if (!tablet) return null;
    return { id: tablet.id, color: tablet.color, own: tablet.owner_id === String(discordId), blocked: tablet.status === "blocked" };
}

// Ce que l'After Store et les Réglages affichent
function offerOf(discordId) {
    const player = bank.getPlayer(discordId);
    return {
        price: PRICE,
        colors: COLORS,
        cash: inv.countOf(discordId, "argent"),
        // null : compte Buckme pas ouvert
        buckme: player?.buckme_unlocked ? player.current_balance : null,
        tablet: stateOf(discordId)
    };
}

// ---------- Achat, don du staff, mode perdu ----------

// Bloque l'ancienne et met la nouvelle dans l'inventaire (refusé s'il est plein). Sans transaction.
function issueRaw(discordId, color, who) {
    const id = String(discordId);
    const old = q.current.get(id);
    if (old) {
        db.prepare("UPDATE phone_tablets SET status = 'blocked' WHERE id = ?").run(old.id);
        closeSessions(old.id);
    }
    const tabletId = Number(db.prepare("INSERT INTO phone_tablets (owner_id, color, created_at) VALUES (?, ?, ?)")
        .run(id, COLORS.includes(color) ? color : COLORS[0], Date.now()).lastInsertRowid);
    inv.addRaw(id, itemIdOf(tabletId), 1, who);
    inv.logHistory(id, "tablet_new", itemIdOf(tabletId), 1);
    return tabletId;
}

// pay : "cash" (liquide) ou "buckme" (compte courant)
function buy({ discordId, pay, color }) {
    const id = String(discordId);
    return transaction(() => {
        const player = bank.getPlayer(id);
        if (!player) throw new PhoneError("Crée d'abord ton personnage.");
        if (stateOf(id)?.held) throw new PhoneError("Tu as déjà ton AfterPad sur toi.");
        if (!COLORS.includes(color)) throw new PhoneError("Choisis une couleur.");
        try {
            if (pay === "cash") {
                inv.removeByItem(id, "argent", PRICE, `Il te faut ${bank.formatMoney(PRICE * 100)} en liquide sur toi.`);
            } else if (pay === "buckme") {
                const account = { kind: "player", row: player };
                if (!player.buckme_unlocked) throw new PhoneError("Ton compte Buckme n'est pas ouvert.");
                const frozen = bank.frozenError(account);
                if (frozen) throw new PhoneError(frozen);
                if (player.current_balance < PRICE * 100) {
                    throw new PhoneError(`Ton compte Buckme n'a que ${bank.formatMoney(player.current_balance)}.`);
                }
                bank.applyMovement(account, -PRICE * 100, { type: "phone_purchase", label: "AfterPad", counterpartName: "After Store", byId: id });
            } else {
                throw new PhoneError("Choisis comment payer.");
            }
            return issueRaw(id, color);
        } catch (error) {
            if (error instanceof inv.InventoryError) throw new PhoneError(error.message);
            throw error;
        }
    });
}

// Mode perdu : la tablette ne s'ouvre plus, ses données restent sur le téléphone. Réversible.
function setLocked(discordId, locked) {
    const tablet = q.current.get(String(discordId));
    if (!tablet) throw new PhoneError("Tu n'as pas d'AfterPad.");
    db.prepare("UPDATE phone_tablets SET status = ? WHERE id = ?").run(locked ? "locked" : "active", tablet.id);
    if (locked) closeSessions(tablet.id);
    live.emit(tablet.owner_id, "tablet", {});
}

// ---------- Ouverture ----------

// Session à part pour celui qui ouvre la tablette d'un autre (même règle que openStolen dans handsets.js)
function closeSessions(tabletId) {
    db.prepare("DELETE FROM sessions WHERE token_hash LIKE ?").run(`%:t${Number(tabletId)}`);
}

const gone = (message) => Object.assign(new PhoneError(message, 423), { code: "handset_gone" });

// Ouvre la tablette que le joueur a sur lui. Renvoie { player, session, own, first }.
function open({ session, tabletId }) {
    const tablet = q.get.get(Number(tabletId));
    if (!tablet || !isHeldBy(tablet.id, session.discord_id)) throw gone("Tu n'as plus cet AfterPad sur toi.");
    if (tablet.status === "blocked") throw gone("Cet AfterPad a été bloqué à distance par son propriétaire.");
    const own = tablet.owner_id === session.discord_id;
    if (tablet.status === "locked") {
        throw gone(own ? "Ton AfterPad est en mode perdu. Réactive-le dans Réglages, sur ton téléphone." : "Cet AfterPad est verrouillé à distance par son propriétaire.");
    }
    const player = bank.getPlayer(tablet.owner_id);
    if (!player) throw gone("Cet AfterPad ne s'ouvre plus.");
    if (own) return { player, session, own, first: false };
    const key = `${session.token_hash}:t${tablet.id}`;
    const first = Number(db.prepare("INSERT OR IGNORE INTO sessions (token_hash, discord_id, expires_at) VALUES (?, ?, ?)")
        .run(key, tablet.owner_id, session.expires_at).changes) > 0;
    return { player, own, first, session: db.prepare("SELECT * FROM sessions WHERE token_hash = ?").get(key) };
}

// L'objet a changé de main : la tablette ouverte se referme
const pending = new Set();
function moved(itemId) {
    const tablet = q.get.get(idOf(itemId) || 0);
    if (!tablet) return;
    if (!pending.size) {
        setImmediate(() => {
            const owners = [...pending];
            pending.clear();
            live.emit(owners, "phoneMoved", {});
        });
    }
    pending.add(tablet.owner_id);
}

// Joueur remis à zéro par le staff. Sans transaction.
function forget(discordId) {
    const id = String(discordId);
    const tables = ["inventory_items", "bag_items", "dropped_items", "rp_company_stock", "vehicle_trunk"]
        .filter((t) => db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(t));
    for (const tablet of db.prepare("SELECT id FROM phone_tablets WHERE owner_id = ?").all(id)) {
        for (const table of tables) db.prepare(`DELETE FROM ${table} WHERE item_id = ?`).run(itemIdOf(tablet.id));
        closeSessions(tablet.id);
    }
    db.prepare("DELETE FROM phone_tablets WHERE owner_id = ?").run(id);
}

function registerTabletRoutes(app, { auth, handle, onBought }) {
    // Appareil d'un autre joueur : ni achat, ni verrouillage à sa place
    const ownOnly = (req, res, next) => (req.stolen
        ? res.status(403).json({ error: "Visage non reconnu : seul le propriétaire peut faire ça." })
        : next());
    app.get("/api/tablet", auth, (req, res) => res.json(req.stolen ? { price: PRICE, colors: COLORS, stolen: true } : offerOf(req.player.discord_id)));
    app.post("/api/tablet/buy", auth, ownOnly, handle((req, res) => {
        const id = req.player.discord_id;
        const pay = String(req.body?.pay || "");
        buy({ discordId: id, pay, color: String(req.body?.color || "") });
        onBought?.(id, pay);
        res.json(offerOf(id));
    }));
    app.post("/api/tablet/lock", auth, ownOnly, handle((req, res) => {
        setLocked(req.player.discord_id, Boolean(req.body?.locked));
        res.json(offerOf(req.player.discord_id));
    }));
}

module.exports = {
    ITEM, PRICE, COLORS, idOf, itemIdOf, isHeldBy, stateOf, describeFor, offerOf,
    issueRaw, buy, setLocked, open, moved, forget, registerTabletRoutes
};
