// =========================================
// ILLÉGAL — les drogues et leur nom
// -----------------------------------------
// Toute drogue porte le nom choisi par ses producteurs (règlement illégal, règle 8) :
// le nom est demandé au lancement de la fabrication et reste attaché au produit,
// même revendu à un autre groupe.
// Une drogue nommée est un objet à numéro : « crack:12 » = du crack de la marque n° 12
// (voir setVariant dans src/inventory/catalogue.js). Deux noms différents ne s'empilent pas.
// Un nom appartient à la première faction qui l'utilise, pour chaque type de drogue.
// Une drogue = un objet du catalogue avec « drug » (son petit nom : weed, crack…).
// =========================================

const { db } = require("../database/db");
const { ITEMS, getItem, baseId, setVariant } = require("../inventory/catalogue");
const inv = require("../inventory/inventory");
const { IllegalError } = require("./illegal");

const NAME_MIN = 2;
const NAME_MAX = 24;
const DRUGS = ITEMS.filter((i) => i.drug);

db.exec(`
    CREATE TABLE IF NOT EXISTS drug_brands (
        id         INTEGER PRIMARY KEY AUTOINCREMENT,
        item_id    TEXT NOT NULL,           -- objet du catalogue (crack, pochon_weed…)
        name       TEXT NOT NULL,
        name_key   TEXT NOT NULL,           -- nom en minuscules, sans accent (pour comparer)
        faction_id INTEGER NOT NULL,
        created_by TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        used_at    INTEGER NOT NULL,
        UNIQUE (item_id, name_key)
    );
`);

const brandRow = db.prepare("SELECT * FROM drug_brands WHERE id = ?");
for (const { id, drug } of DRUGS) {
    setVariant(id, (number) => {
        const row = brandRow.get(Number(number));
        if (!row || row.item_id !== id) return {};
        return { name: `${row.name} (${drug})`, description: `${getItem(id).name}, vendu sous le nom « ${row.name} ».` };
    });
}

const isDrug = (itemId) => Boolean(getItem(baseId(itemId))?.drug);

const keyOf = (name) => name.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

function cleanName(value) {
    const name = String(value ?? "").replace(/\s+/g, " ").trim();
    if (!name) throw new IllegalError("Donne un nom à ta production avant de la lancer.");
    if (name.length < NAME_MIN || name.length > NAME_MAX) throw new IllegalError(`Le nom doit faire entre ${NAME_MIN} et ${NAME_MAX} caractères.`);
    if (!/^[\p{L}\p{N} '’.&!-]+$/u.test(name) || !/[\p{L}\p{N}]/u.test(name)) throw new IllegalError("Le nom ne peut contenir que des lettres, des chiffres, des espaces et ' . & ! -");
    return name;
}

// Numéro de la marque (créée si besoin). Sans transaction.
function brandFor({ itemId, name, factionId, discordId }) {
    const clean = cleanName(name);
    const now = Date.now();
    const row = db.prepare("SELECT * FROM drug_brands WHERE item_id = ? AND name_key = ?").get(itemId, keyOf(clean));
    if (!row) {
        return Number(db.prepare(`INSERT INTO drug_brands (item_id, name, name_key, faction_id, created_by, created_at, used_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)`).run(itemId, clean, keyOf(clean), Number(factionId), String(discordId), now, now).lastInsertRowid);
    }
    if (row.faction_id !== Number(factionId)) {
        // Le nom d'une faction dissoute redevient libre
        if (db.prepare("SELECT 1 FROM illegal_factions WHERE id = ?").get(row.faction_id)) throw new IllegalError("Ce nom est déjà pris par un autre groupe : choisis-en un autre.");
        db.prepare("UPDATE drug_brands SET faction_id = ? WHERE id = ?").run(Number(factionId), row.id);
    }
    db.prepare("UPDATE drug_brands SET used_at = ? WHERE id = ?").run(now, row.id);
    return row.id;
}

// Noms déjà utilisés par la faction, le plus récent d'abord : { objet: [noms] }
function namesOf(factionId) {
    const out = {};
    for (const r of db.prepare("SELECT item_id, name FROM drug_brands WHERE faction_id = ? ORDER BY used_at DESC, id DESC").all(Number(factionId))) {
        const list = (out[r.item_id] ||= []);
        if (list.length < 6) list.push(r.name);
    }
    return out;
}

/* ---------- Une drogue comme matière (cocaïne pure) : tous les noms conviennent ---------- */

const stacksOf = (discordId, itemId) => inv.getSlots(discordId)
    .filter((s) => (isDrug(itemId) ? baseId(s.item_id) === itemId : s.item_id === itemId));

const haveOf = (discordId, itemId) => stacksOf(discordId, itemId).reduce((n, s) => n + s.quantity, 0);

// Retire q unités et renvoie ce qui a vraiment été pris : [[id complet, quantité], …]. Sans transaction.
function takeRaw(discordId, itemId, q) {
    if (!isDrug(itemId)) {
        inv.removeByItem(discordId, itemId, q);
        return [[itemId, q]];
    }
    const taken = [];
    let left = q;
    for (const s of stacksOf(discordId, itemId).sort((a, b) => a.quantity - b.quantity)) {
        if (!left) break;
        const n = Math.min(left, s.quantity);
        inv.removeFromSlot(s, n);
        taken.push([s.item_id, n]);
        left -= n;
    }
    if (left) throw new IllegalError(`Il te manque ${left} × ${getItem(itemId).name}.`);
    return taken;
}

module.exports = { DRUGS, NAME_MAX, isDrug, cleanName, brandFor, namesOf, haveOf, takeRaw };
