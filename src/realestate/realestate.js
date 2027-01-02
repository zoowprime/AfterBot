// =========================================
// IMMOBILIER — secteur « realestate » : biens, agences, baux et serrures
// -----------------------------------------
// Le circuit d'un bien :
//   gouvernement → l'agence l'achète avec sa caisse (l'argent va à la caisse du gouvernement)
//   agence       → elle le vend (le client devient propriétaire) ou le loue à la semaine
//   propriétaire mort, bien cédé, agence fermée, reprise par le staff → retour au gouvernement,
//   et une agence doit le racheter.
// Bail : du vendredi au vendredi (heure de Paris). La première semaine est payée au prorata
// jusqu'au vendredi suivant, puis le loyer est prélevé chaque vendredi sur le compte Buckme
// courant du locataire. S'il échoue : un délai pour payer à la main, puis le bail s'arrête.
// Serrure : chaque serrure a son numéro (re_locks), écrit sur ses clés « cle_propriete:<n°> ».
// Une nouvelle serrure rend les anciennes clés inutiles. Elle change à chaque départ d'occupant.
// Ventes, locations, clés et serrures passent par une facture : deals.js. Stockage : storage.js.
// Les valeurs sont des réglages du staff : l'économie n'est pas encore fixée.
// =========================================

const { db, transaction } = require("../database/db");
const company = require("../company/company");
const inv = require("../inventory/inventory");
const invoices = require("../farm/invoices");
const trade = require("../trade/trade");
const { baseId, setVariant } = require("../inventory/catalogue");
const labels = require("../inventory/labels");
const { TYPES, SEED } = require("./types");
const { nextFriday, dateText } = require("./calendar");

const { CompanyError } = company;
const SECTOR = "realestate";
const KEY = "cle_propriete";
const KEYS_GIVEN = 2;               // clés remises à chaque nouvel occupant et à chaque nouvelle serrure
const MAX_PRICE = 50_000_000;       // $
const TEXT_MAX = 300;
const DAY = 86_400_000;

const SETTINGS = {
    buy_percent: { label: "Achat au gouvernement par l'agence (% de la valeur)", value: 60, min: 0, max: 100 },
    rent_permille: { label: "Loyer conseillé par semaine (pour 1 000 $ de valeur)", value: 20, min: 1, max: 1000 },
    rent_hour: { label: "Loyer du vendredi : heure du prélèvement (Paris)", value: 18, min: 0, max: 23 },
    grace_hours: { label: "Loyer impayé : délai avant la fin du bail (heures)", value: 48, min: 1, max: 160 },
    left_days: { label: "Affaires laissées par un ancien occupant (jours pour les reprendre)", value: 7, min: 1, max: 60 },
    key_price: { label: "Prix conseillé d'un double de clé ($)", value: 150, min: 1, max: 100000 },
    lock_price: { label: "Prix conseillé d'un changement de serrure ($)", value: 600, min: 1, max: 100000 }
};

db.exec(`
    CREATE TABLE IF NOT EXISTS re_settings (
        key   TEXT PRIMARY KEY,
        value INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS re_properties (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        slug        TEXT NOT NULL UNIQUE,              -- « id » de properties.json, et nom de l'image
        name        TEXT NOT NULL,
        area        TEXT NOT NULL,
        type        TEXT NOT NULL,
        price       INTEGER NOT NULL,                  -- valeur, $
        slots       INTEGER,                           -- vide = ceux du type
        kg          INTEGER,
        places      INTEGER NOT NULL DEFAULT 0,
        confirmed   INTEGER NOT NULL DEFAULT 0,        -- 0 = à vérifier en jeu
        hidden      INTEGER NOT NULL DEFAULT 0,        -- 1 = retiré par le staff
        note        TEXT NOT NULL DEFAULT '',
        description TEXT NOT NULL DEFAULT '',
        owner_kind  TEXT NOT NULL DEFAULT 'state',     -- state | agency | player
        agency_id   INTEGER,                           -- agence propriétaire, ou celle qui l'a vendu
        owner_id    TEXT,
        lock_id     INTEGER,
        for_sale    INTEGER NOT NULL DEFAULT 1,
        for_rent    INTEGER NOT NULL DEFAULT 1,
        sale_price  INTEGER,                           -- vide = prix conseillé
        rent_price  INTEGER,
        listing     TEXT NOT NULL DEFAULT '',          -- annonce écrite par l'agence
        since       INTEGER NOT NULL DEFAULT 0         -- propriétaire actuel depuis
    );
    CREATE TABLE IF NOT EXISTS re_locks (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        property_id INTEGER NOT NULL,
        at          INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS re_leases (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        property_id INTEGER NOT NULL,
        tenant_id   TEXT NOT NULL,
        company_id  INTEGER NOT NULL,
        rent        INTEGER NOT NULL,                  -- $ par semaine, fixe pour tout le bail
        started_at  INTEGER NOT NULL,
        paid_until  INTEGER NOT NULL,
        late        INTEGER NOT NULL DEFAULT 0,        -- 1 = le dernier prélèvement a échoué
        ending      INTEGER NOT NULL DEFAULT 0,        -- 1 = s'arrête à paid_until
        ended_at    INTEGER NOT NULL DEFAULT 0,
        reason      TEXT NOT NULL DEFAULT ''
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_re_leases_active ON re_leases(property_id) WHERE ended_at = 0;
    CREATE INDEX IF NOT EXISTS idx_re_leases_tenant ON re_leases(tenant_id, ended_at);
    CREATE TABLE IF NOT EXISTS re_storage (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        property_id INTEGER NOT NULL,
        item_id     TEXT NOT NULL,
        quantity    INTEGER NOT NULL CHECK (quantity > 0)
    );
    CREATE INDEX IF NOT EXISTS idx_re_storage ON re_storage(property_id, id);
    -- Affaires d'un ancien occupant, à reprendre avant « until »
    CREATE TABLE IF NOT EXISTS re_left (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        discord_id  TEXT NOT NULL,
        property_id INTEGER NOT NULL,
        item_id     TEXT NOT NULL,
        quantity    INTEGER NOT NULL CHECK (quantity > 0),
        until       INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_re_left ON re_left(discord_id, id);
    -- Demandes des clients et factures de l'agence (règles : deals.js)
    CREATE TABLE IF NOT EXISTS re_deals (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        kind        TEXT NOT NULL,                     -- buy | rent | keys | lock
        property_id INTEGER NOT NULL,
        company_id  INTEGER NOT NULL,
        client_id   TEXT NOT NULL,
        quantity    INTEGER NOT NULL DEFAULT 1,        -- clés
        price       INTEGER NOT NULL,                  -- $ : vente, loyer par semaine, une clé ou la serrure
        amount      INTEGER NOT NULL DEFAULT 0,        -- $ : total facturé
        until       INTEGER NOT NULL DEFAULT 0,        -- location : fin de la première période
        note        TEXT NOT NULL DEFAULT '',
        answer      TEXT NOT NULL DEFAULT '',
        status      TEXT NOT NULL DEFAULT 'asked',     -- asked | billed | paid | refused | cancelled
        seller_id   TEXT,
        invoice_id  INTEGER,
        created_at  INTEGER NOT NULL,
        closed_at   INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS idx_re_deals_company ON re_deals(company_id, status);
    CREATE INDEX IF NOT EXISTS idx_re_deals_client ON re_deals(client_id, status);
    CREATE INDEX IF NOT EXISTS idx_re_deals_property ON re_deals(property_id, status);
    CREATE INDEX IF NOT EXISTS idx_re_deals_invoice ON re_deals(invoice_id);
    -- Prix des clés et des serrures fixés par une agence
    CREATE TABLE IF NOT EXISTS re_agencies (
        company_id INTEGER PRIMARY KEY,
        key_price  INTEGER,
        lock_price INTEGER
    );
`);
for (const table of ["re_storage", "re_left"]) labels.addColumn(table);

// Nouveaux biens de properties.json. Un bien déjà en base n'est pas touché : le staff a pu le changer.
// (Une seule requête, sans transaction : ce fichier peut être chargé au milieu d'une autre.)
db.prepare(`INSERT OR IGNORE INTO re_properties (slug, name, area, type, price, places, confirmed, note, description)
    SELECT value ->> 'id', value ->> 'name', value ->> 'area', value ->> 'type', value ->> 'price', COALESCE(value ->> 'places', 0),
        value ->> 'confirmed', COALESCE(value ->> 'note', ''), COALESCE(value ->> 'description', '') FROM json_each(?) WHERE true`).run(JSON.stringify(SEED));

/* ---------- Messages privés ---------- */

// Le serveur branche l'envoi (panelRealestateRoutes.js). Envoyé une fois l'action terminée.
let sender = null;
const onNotice = (fn) => { sender = fn; };
function notify(discordId, title, text) {
    if (discordId && sender) setImmediate(() => sender(String(discordId), title, text));
}

/* ---------- Réglages du staff ---------- */

function getSetting(key) {
    const row = db.prepare("SELECT value FROM re_settings WHERE key = ?").get(key);
    return row ? row.value : SETTINGS[key].value;
}

function settings() {
    return Object.entries(SETTINGS).map(([key, s]) => ({ key, label: s.label, value: getSetting(key), min: s.min, max: s.max, default: s.value }));
}

function setSettings({ values }) {
    const changed = [];
    return transaction(() => {
        for (const [key, raw] of Object.entries(values || {})) {
            if (!Object.hasOwn(SETTINGS, key)) continue;
            const s = SETTINGS[key];
            const n = Number(raw);
            if (!Number.isInteger(n) || n < s.min || n > s.max) throw new CompanyError(`${s.label} : nombre entier entre ${s.min} et ${s.max}.`);
            if (n === getSetting(key)) continue;
            db.prepare("INSERT INTO re_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, n);
            changed.push(`${s.label} : ${n}`);
        }
        return changed;
    });
}

function checkPrice(raw, what, max = MAX_PRICE) {
    const n = Number(raw);
    if (!Number.isInteger(n) || n < 1 || n > max) throw new CompanyError(`${what} : nombre entier entre 1 et ${max.toLocaleString("fr-FR")} $.`);
    return n;
}

/* ---------- Accès ---------- */

const isAgency = (c) => Boolean(c && c.sector === SECTOR);

function check(a) {
    if (!isAgency(a.company)) throw new CompanyError("Cette entreprise n'est pas une agence immobilière.");
    return a;
}
// Patron, responsables et employés : les mêmes que sur les autres tablettes (src/trade/trade.js)
const requireWorker = (actorId, companyId) => check(trade.requireWorker(actorId, companyId));
const requireLead = (actorId, companyId) => check(trade.requireLead(actorId, companyId));

/* ---------- Biens ---------- */

const getProperty = (id) => db.prepare("SELECT * FROM re_properties WHERE id = ?").get(Number(id)) || null;
const activeLease = (propertyId) => db.prepare("SELECT * FROM re_leases WHERE property_id = ? AND ended_at = 0").get(Number(propertyId)) || null;

function requireProperty(id) {
    const p = getProperty(id);
    if (!p) throw new CompanyError("Ce bien n'existe pas.");
    return p;
}

// Celui qui habite là : { id, kind: owner | tenant, lease }, ou null
function occupantOf(p) {
    if (p.owner_kind === "player") return { id: p.owner_id, kind: "owner", lease: null };
    const lease = activeLease(p.id);
    return lease ? { id: lease.tenant_id, kind: "tenant", lease } : null;
}

const advisedRent = (p) => Math.max(1, Math.round((p.price * getSetting("rent_permille")) / 1000));
const salePrice = (p) => p.sale_price ?? p.price;
const rentPrice = (p) => p.rent_price ?? advisedRent(p);
const costOf = (p) => Math.round((p.price * getSetting("buy_percent")) / 100);

function limitsOf(p) {
    const t = TYPES[p.type] || TYPES.maison;
    return { maxSlots: p.slots ?? t.slots, maxWeight: (p.kg ?? t.kg) * 1000 };
}

const propertyOut = (p) => ({
    id: p.id, image: p.slug, name: p.name, area: p.area, type: p.type, typeName: TYPES[p.type]?.name || p.type,
    places: p.places, description: p.listing || p.description, ...limitsOf(p)
});

// Retenu par une facture de vente ou de location pas encore payée
const isBilled = (propertyId) => Boolean(db.prepare("SELECT 1 FROM re_deals WHERE property_id = ? AND status = 'billed' AND kind IN ('buy', 'rent')").get(propertyId));
const isFree = (p) => !activeLease(p.id) && !isBilled(p.id);

const ownedBy = (companyId) => db.prepare("SELECT * FROM re_properties WHERE owner_kind = 'agency' AND agency_id = ? ORDER BY area, name").all(Number(companyId));

// Ce qu'une agence propose en ce moment (sans rien d'interne)
function listings(c) {
    return ownedBy(c.id).filter((p) => !p.hidden && (p.for_sale || p.for_rent) && isFree(p))
        .map((p) => ({ ...propertyOut(p), sale: p.for_sale ? salePrice(p) : null, rent: p.for_rent ? rentPrice(p) : null }));
}

const usedTypes = (list) => Object.entries(TYPES).filter(([id]) => list.some((p) => p.type === id)).map(([id, t]) => ({ id, name: t.plural }));

function customerCatalogue(actorId, companyId) {
    const c = trade.requireCompany(companyId);
    if (!isAgency(c)) throw new CompanyError("Cette entreprise n'est pas une agence immobilière.");
    const works = company.membershipOf(actorId)?.company.id === c.id;
    if (!c.is_open && !works) throw new CompanyError(`${c.name} est fermé pour le moment.`);
    tick();
    const properties = listings(c);
    return {
        company: { id: c.id, name: c.name }, types: usedTypes(properties), properties, now: Date.now(), works,
        asked: db.prepare("SELECT property_id FROM re_deals WHERE client_id = ? AND status IN ('asked', 'billed') AND kind IN ('buy', 'rent')").all(String(actorId)).map((d) => d.property_id)
    };
}

/* ---------- Serrures et clés ---------- */

const lockOf = (itemId) => (baseId(itemId) === KEY ? db.prepare("SELECT * FROM re_locks WHERE id = ?").get(Number(String(itemId).split(":")[1])) || null : null);

setVariant(KEY, (n) => {
    const p = getProperty(lockOf(`${KEY}:${n}`)?.property_id);
    return p ? { name: `Clé · ${p.name}`, description: `Clé d'un bien à ${p.area}. Celui qui l'a sur lui peut entrer et ouvrir le stockage.` } : {};
});

// { id, label } du bien d'une clé (null pour un autre objet)
function describeItem(itemId) {
    const p = getProperty(lockOf(itemId)?.property_id);
    return p ? { id: p.id, label: p.name } : null;
}

// Nouvelle serrure : les clés de l'ancienne n'ouvrent plus rien
function newLock(propertyId) {
    const id = Number(db.prepare("INSERT INTO re_locks (property_id, at) VALUES (?, ?)").run(propertyId, Date.now()).lastInsertRowid);
    db.prepare("UPDATE re_properties SET lock_id = ? WHERE id = ?").run(id, propertyId);
    return id;
}

function giveKeys(discordId, p, quantity) {
    const item = `${KEY}:${getProperty(p.id).lock_id}`;
    inv.grantRaw(discordId, item, quantity);
    inv.logHistory(discordId, "property_key", item, quantity, String(p.id));
}

// Clé de la serrure actuelle, dans l'inventaire ou dans le sac porté
function holdsKey(discordId, p) {
    if (!p.lock_id) return false;
    return ["inventory_items", "bag_items"].some((t) => db.prepare(`SELECT 1 FROM ${t} WHERE discord_id = ? AND item_id = ?`).get(String(discordId), `${KEY}:${p.lock_id}`));
}

/* ---------- Départ d'un occupant, retour au gouvernement ---------- */

// Annule les demandes et factures d'un bien (à appeler dans une transaction)
function dropDeals(where, ...values) {
    for (const d of db.prepare(`SELECT * FROM re_deals WHERE status IN ('asked', 'billed') AND ${where}`).all(...values)) {
        if (d.status === "billed") invoices.cancelRaw(d.invoice_id);
        else db.prepare("UPDATE re_deals SET status = 'cancelled', closed_at = ? WHERE id = ?").run(Date.now(), d.id);
    }
}

// L'occupant s'en va : ses affaires sont gardées (keep) ou perdues, la serrure change
function vacate(p, { keep }) {
    const who = occupantOf(p);
    if (!who) return;
    if (who.lease) db.prepare("UPDATE re_leases SET ended_at = ? WHERE id = ?").run(Date.now(), who.lease.id);
    if (keep) {
        db.prepare("INSERT INTO re_left (discord_id, property_id, item_id, quantity, until, label) SELECT ?, property_id, item_id, quantity, ?, label FROM re_storage WHERE property_id = ? ORDER BY id")
            .run(who.id, Date.now() + getSetting("left_days") * DAY, p.id);
    }
    db.prepare("DELETE FROM re_storage WHERE property_id = ?").run(p.id);
    dropDeals("property_id = ? AND kind IN ('keys', 'lock')", p.id);
    newLock(p.id);
}

function toState(p) {
    dropDeals("property_id = ?", p.id);
    db.prepare(`UPDATE re_properties SET owner_kind = 'state', owner_id = NULL, agency_id = NULL, for_sale = 1, for_rent = 1,
        sale_price = NULL, rent_price = NULL, listing = '', since = ? WHERE id = ?`).run(Date.now(), p.id);
}

// Personnage mort ou réinitialisé (company.resetCharacter, dans sa transaction) :
// ses biens vont au gouvernement, ses locations retournent à l'agence, tout ce qu'il gardait est perdu.
function removeCharacterRaw(discordId) {
    const id = String(discordId);
    dropDeals("client_id = ?", id);
    const owned = db.prepare("SELECT * FROM re_properties WHERE owner_kind = 'player' AND owner_id = ?").all(id);
    for (const p of owned) {
        vacate(p, { keep: false });
        toState(p);
    }
    for (const l of db.prepare("SELECT * FROM re_leases WHERE tenant_id = ? AND ended_at = 0").all(id)) {
        const p = getProperty(l.property_id);
        vacate(p, { keep: false });
        if (p.owner_kind === "agency") company.log(p.agency_id, "property", { note: `${p.name} : fin du bail, le locataire n'est plus là` });
    }
    db.prepare("DELETE FROM re_left WHERE discord_id = ?").run(id);
    return owned.map((p) => p.name);
}

// Agence fermée ou changée de secteur (company.js, dans sa transaction) : ses biens vont au
// gouvernement. Un locataire garde le sien jusqu'à la fin de la semaine payée.
function agencyClosedRaw(companyId) {
    dropDeals("company_id = ?", Number(companyId));
    for (const p of ownedBy(companyId)) {
        const lease = activeLease(p.id);
        if (lease) {
            db.prepare("UPDATE re_leases SET ending = 1 WHERE id = ?").run(lease.id);
            notify(lease.tenant_id, "🏠 Ton agence a fermé", `Le bail de **${p.name}** s'arrête le ${dateText(lease.paid_until)}. Reprends tes affaires avant.`);
        }
        toState(p);
    }
    db.prepare("DELETE FROM re_agencies WHERE company_id = ?").run(Number(companyId));
}

// Le propriétaire rend son bien, sans être remboursé
function giveUp({ discordId, propertyId }) {
    return transaction(() => {
        const p = requireProperty(propertyId);
        if (p.owner_kind !== "player" || p.owner_id !== String(discordId)) throw new CompanyError("Ce bien n'est pas à toi.");
        vacate(p, { keep: true });
        toState(p);
        return { name: p.name };
    });
}

/* ---------- L'agence : acheter et proposer ---------- */

// total : ce que l'agence a vu à l'écran (le staff a pu changer la valeur entre-temps)
function buyFromState({ actorId, companyId, propertyId, total }) {
    const a = requireLead(actorId, companyId);
    return transaction(() => {
        const p = requireProperty(propertyId);
        if (p.owner_kind !== "state" || p.hidden || !p.confirmed) throw new CompanyError("Ce bien n'est pas à vendre par le gouvernement.");
        if (activeLease(p.id)) throw new CompanyError("Un locataire occupe encore ce bien.");
        const cost = costOf(p);
        if (total !== undefined && Number(total) !== cost) throw new CompanyError("Le prix vient de changer : vérifie et recommence.");
        if (cost) {
            invoices.moveFunds(a.company.id, -cost * 100, "property", `Achat au gouvernement : ${p.name}`, actorId);
            const state = company.listCompanies().find((c) => c.sector === "government");
            if (state) invoices.moveFunds(state.id, cost * 100, "property", `Vente à ${a.company.name} : ${p.name}`, actorId);
        }
        db.prepare("UPDATE re_properties SET owner_kind = 'agency', agency_id = ?, since = ? WHERE id = ?").run(a.company.id, Date.now(), p.id);
        company.log(a.company.id, "property", { actorId, note: `${p.name} acheté au gouvernement` });
        return { name: p.name, cost };
    });
}

function ownProperty(a, propertyId) {
    const p = requireProperty(propertyId);
    if (p.owner_kind !== "agency" || p.agency_id !== a.company.id) throw new CompanyError("Ce bien n'est pas à ton agence.");
    return p;
}

// Prix vide (null) = prix conseillé ; champs absents = inchangés
function editListing({ actorId, companyId, propertyId, sale, rent, forSale, forRent, listing }) {
    const a = requireLead(actorId, companyId);
    const p = ownProperty(a, propertyId);
    const price = (raw, now, what) => (raw === undefined ? now : raw === null || raw === "" ? null : checkPrice(raw, what));
    db.prepare("UPDATE re_properties SET sale_price = ?, rent_price = ?, for_sale = ?, for_rent = ?, listing = ? WHERE id = ?").run(
        price(sale, p.sale_price, "Prix de vente"), price(rent, p.rent_price, "Loyer"),
        (forSale === undefined ? p.for_sale : forSale) ? 1 : 0, (forRent === undefined ? p.for_rent : forRent) ? 1 : 0,
        listing === undefined ? p.listing : String(listing || "").trim().slice(0, TEXT_MAX), p.id);
    return { name: p.name };
}

function servicePrices(companyId) {
    const own = db.prepare("SELECT * FROM re_agencies WHERE company_id = ?").get(Number(companyId));
    return { keys: own?.key_price ?? getSetting("key_price"), lock: own?.lock_price ?? getSetting("lock_price") };
}

function setServicePrices({ actorId, companyId, keys, lock }) {
    const a = requireLead(actorId, companyId);
    const read = (raw, what) => (raw === null || raw === undefined || raw === "" ? null : checkPrice(raw, what, 100_000));
    db.prepare(`INSERT INTO re_agencies (company_id, key_price, lock_price) VALUES (?, ?, ?)
        ON CONFLICT(company_id) DO UPDATE SET key_price = excluded.key_price, lock_price = excluded.lock_price`)
        .run(a.company.id, read(keys, "Double de clé"), read(lock, "Changement de serrure"));
    return servicePrices(a.company.id);
}

/* ---------- Baux ---------- */

// Première semaine : au prorata des jours jusqu'au prochain vendredi
function firstRent(rent, now = Date.now()) {
    const until = nextFriday(now, getSetting("rent_hour"));
    const days = Math.min(7, Math.ceil((until - now) / DAY));
    return { until, days, amount: Math.max(1, Math.ceil((rent * days) / 7)) };
}

function startLease({ property: p, tenantId, companyId, rent, until }) {
    db.prepare("INSERT INTO re_leases (property_id, tenant_id, company_id, rent, started_at, paid_until) VALUES (?, ?, ?, ?, ?, ?)")
        .run(p.id, String(tenantId), Number(companyId), rent, Date.now(), until);
}

// Une semaine de loyer, d'un vendredi au suivant (dans une transaction)
function collect(l, method) {
    const p = getProperty(l.property_id);
    const c = company.getCompany(l.company_id);
    if (!c) throw new CompanyError("Cette agence n'existe plus.");
    const until = nextFriday(l.paid_until, getSetting("rent_hour"));
    invoices.charge(l.tenant_id, method, l.rent * 100, { label: `Loyer ${p.name}`, counterpartName: c.name, note: `Loyer jusqu'au ${dateText(until)}`, history: "rent_cash", companyId: c.id });
    invoices.moveFunds(c.id, l.rent * 100, "rent", `Loyer de ${p.name} (${company.nameOf(l.tenant_id) || "locataire"})`, l.tenant_id);
    db.prepare("UPDATE re_leases SET paid_until = ?, late = 0 WHERE id = ?").run(until, l.id);
    return { name: p.name, until, rent: l.rent, company: c.name };
}

function endLease(l, reason) {
    const p = getProperty(l.property_id);
    db.prepare("UPDATE re_leases SET reason = ? WHERE id = ?").run(reason, l.id);
    vacate(p, { keep: true });
    if (p.owner_kind === "agency") company.log(p.agency_id, "property", { targetId: l.tenant_id, note: `${p.name} : fin du bail (${reason})` });
    notify(l.tenant_id, "🏠 Fin de ton bail", `Le bail de **${p.name}** est terminé (${reason}). La serrure a changé. Tu as ${getSetting("left_days")} jours pour reprendre tes affaires, dans Actions, « Mes propriétés ».`);
}

const ownLease = (discordId, propertyId) => {
    const l = activeLease(propertyId);
    if (!l || l.tenant_id !== String(discordId)) throw new CompanyError("Tu ne loues pas ce bien.");
    return l;
};

function payRent({ discordId, propertyId, method }) {
    tick();
    return transaction(() => {
        const l = ownLease(discordId, propertyId);
        if (l.paid_until > Date.now()) throw new CompanyError("Ton loyer est déjà payé.");
        return collect(l, String(method || ""));
    });
}

// Le locataire donne ou annule son congé : effet à la fin de la semaine payée
function setLeaving({ discordId, propertyId, on }) {
    const l = ownLease(discordId, propertyId);
    const p = getProperty(propertyId);
    if (l.ending === 2 || p.owner_kind !== "agency") throw new CompanyError("L'agence a mis fin à ce bail.");
    db.prepare("UPDATE re_leases SET ending = ? WHERE id = ?").run(on ? 1 : 0, l.id);
    company.log(p.agency_id, "property", { actorId: discordId, note: `${p.name} : ${on ? "le locataire part" : "le locataire reste"}` });
    return { name: p.name, until: l.paid_until };
}

// La direction met fin au bail, ou revient sur sa décision (ending = 2 : décidé par l'agence)
function setNotice({ actorId, companyId, propertyId, on }) {
    const a = requireLead(actorId, companyId);
    const p = ownProperty(a, propertyId);
    const l = activeLease(p.id);
    if (!l) throw new CompanyError("Ce bien n'est pas loué.");
    if (!on && l.ending === 1) throw new CompanyError("C'est le locataire qui a donné son congé.");
    db.prepare("UPDATE re_leases SET ending = ? WHERE id = ?").run(on ? 2 : 0, l.id);
    company.log(a.company.id, "property", { actorId, targetId: l.tenant_id, note: `${p.name} : ${on ? "fin du bail décidée" : "bail maintenu"}` });
    notify(l.tenant_id, on ? "🏠 Ton bail s'arrête" : "🏠 Ton bail continue", on
        ? `**${a.company.name}** met fin au bail de **${p.name}** le ${dateText(l.paid_until)}. Reprends tes affaires avant.`
        : `**${a.company.name}** maintient ton bail de **${p.name}**.`);
    return { name: p.name, until: l.paid_until };
}

const graceEnd = (l) => l.paid_until + getSetting("grace_hours") * 3_600_000;

// Loyers du vendredi, fins de bail, factures de location dépassées, affaires jamais reprises.
// Appelé par une horloge et avant chaque lecture.
function tick(now = Date.now()) {
    const due = db.prepare("SELECT id FROM re_leases WHERE ended_at = 0 AND paid_until <= ? ORDER BY paid_until, id").all(now);
    for (const { id } of due) {
        for (;;) {
            const l = db.prepare("SELECT * FROM re_leases WHERE id = ? AND ended_at = 0 AND paid_until <= ?").get(id, now);
            if (!l) break;
            if (l.ending) {
                transaction(() => endLease(l, l.ending === 2 ? "décision de l'agence" : getProperty(l.property_id).owner_kind === "agency" ? "congé du locataire" : "agence fermée"));
                break;
            }
            try {
                const out = transaction(() => collect(l, "buckme"));
                notify(l.tenant_id, "🏠 Loyer payé", `${out.rent.toLocaleString("fr-FR")} $ versés à **${out.company}** pour **${out.name}**. Prochain loyer le ${dateText(out.until)}.`);
            } catch (error) {
                if (!(error instanceof CompanyError)) throw error;
                if (graceEnd(l) <= now) transaction(() => endLease(l, "loyer impayé"));
                else if (!l.late) {
                    db.prepare("UPDATE re_leases SET late = 1 WHERE id = ?").run(l.id);
                    notify(l.tenant_id, "🏠 Loyer impayé", `Le loyer de **${getProperty(l.property_id).name}** n'a pas pu être prélevé. Paie-le avant le ${dateText(graceEnd(l))}, dans Actions, « Mes propriétés », sinon le bail s'arrête.`);
                }
                break;
            }
        }
    }
    const stale = db.prepare("SELECT 1 FROM re_deals WHERE status = 'billed' AND kind = 'rent' AND until <= ?").get(now);
    if (stale) transaction(() => dropDeals("status = 'billed' AND kind = 'rent' AND until <= ?", now));
    db.prepare("DELETE FROM re_left WHERE until <= ?").run(now);
}

function startClock(everyMs = 60_000) {
    const timer = setInterval(() => {
        try {
            tick();
        } catch (error) {
            console.error("❌ Loyers :", error);
        }
    }, everyMs);
    timer.unref();
    return timer;
}

/* ---------- Staff ---------- */

const ownerText = (p) => {
    if (p.owner_kind === "player") return company.nameOf(p.owner_id) || "Inconnu";
    return p.owner_kind === "agency" ? company.getCompany(p.agency_id)?.name || "Agence fermée" : "Gouvernement";
};

function staffList() {
    tick();
    return db.prepare("SELECT * FROM re_properties ORDER BY area, name, id").all().map((p) => {
        const l = activeLease(p.id);
        return {
            ...propertyOut(p), description: p.description, price: p.price, slots: p.slots, kg: p.kg, note: p.note, confirmed: Boolean(p.confirmed), hidden: Boolean(p.hidden),
            ownerKind: p.owner_kind, owner: ownerText(p), tenant: l ? company.nameOf(l.tenant_id) || "Inconnu" : null
        };
    });
}

const slugOf = (text) => String(text).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 60) || "bien";

// Ajoute un bien (sans id) ou modifie sa fiche
function saveProperty({ id, name, area, type, price, slots, kg, places, confirmed, hidden, note, description }) {
    const now = id ? requireProperty(id) : { name: "", area: "", type: "maison", price: 0, slots: null, kg: null, places: 0, confirmed: 1, hidden: 0, note: "", description: "" };
    const text = (raw, old, max) => (raw === undefined ? old : String(raw || "").trim().replace(/\s+/g, " ").slice(0, max));
    const size = (raw, old, what, max) => {
        if (raw === undefined) return old;
        if (raw === null || raw === "") return null;
        const n = Number(raw);
        if (!Number.isInteger(n) || n < 0 || n > max) throw new CompanyError(`${what} : nombre entier entre 0 et ${max}.`);
        return n;
    };
    const next = {
        name: text(name, now.name, 60), area: text(area, now.area, 40), type: type === undefined ? now.type : String(type),
        price: price === undefined ? now.price : checkPrice(price, "Valeur"),
        slots: size(slots, now.slots, "Cases", 500), kg: size(kg, now.kg, "Poids (kg)", 20_000), places: size(places, now.places, "Places", 50) || 0,
        confirmed: (confirmed === undefined ? now.confirmed : confirmed) ? 1 : 0, hidden: (hidden === undefined ? now.hidden : hidden) ? 1 : 0,
        note: text(note, now.note, TEXT_MAX), description: text(description, now.description, TEXT_MAX)
    };
    if (next.name.length < 2 || next.area.length < 2) throw new CompanyError("Indique le nom et le quartier du bien.");
    if (!Object.hasOwn(TYPES, next.type)) throw new CompanyError("Choisis le type du bien.");
    if (!next.price) throw new CompanyError("Indique la valeur du bien.");
    return transaction(() => {
        let key = Number(id) || 0;
        if (!key) {
            const base = slugOf(`${next.name} ${next.area}`);
            let slug = base;
            for (let n = 2; db.prepare("SELECT 1 FROM re_properties WHERE slug = ?").get(slug); n++) slug = `${base}_${n}`;
            key = Number(db.prepare("INSERT INTO re_properties (slug, name, area, type, price) VALUES (?, ?, ?, ?, ?)").run(slug, next.name, next.area, next.type, next.price).lastInsertRowid);
        }
        const fields = Object.keys(next);
        db.prepare(`UPDATE re_properties SET ${fields.map((f) => `${f} = ?`).join(", ")} WHERE id = ?`).run(...fields.map((f) => next[f]), key);
        return { ...getProperty(key), created: !id };
    });
}

// Le staff rend un bien au gouvernement (joueur parti, abus…). Les affaires peuvent être reprises.
function takeBack({ propertyId, reason }) {
    return transaction(() => {
        const p = requireProperty(propertyId);
        const who = occupantOf(p);
        if (p.owner_kind === "state" && !who) throw new CompanyError("Ce bien est déjà au gouvernement.");
        const owner = ownerText(p);
        vacate(p, { keep: true });
        toState(p);
        if (p.owner_kind === "agency") company.log(p.agency_id, "property", { note: `${p.name} repris par le gouvernement` });
        if (who) notify(who.id, "🏛️ Bien repris", `Le gouvernement a repris **${p.name}**${reason ? ` : ${reason}` : ""}. Tu peux encore reprendre tes affaires dans Actions, « Mes propriétés ».`);
        return { name: p.name, owner, occupantId: who?.id || null };
    });
}

module.exports = {
    SECTOR, KEY, KEYS_GIVEN, SETTINGS, TYPES, TEXT_MAX, getSetting, settings, setSettings, checkPrice, onNotice, notify,
    isAgency, requireWorker, requireLead, getProperty, requireProperty, ownProperty, activeLease, occupantOf, ownedBy, propertyOut, limitsOf, salePrice, rentPrice, advisedRent, costOf,
    isFree, listings, usedTypes, customerCatalogue, describeItem, newLock, giveKeys, holdsKey, removeCharacterRaw, agencyClosedRaw, giveUp,
    buyFromState, editListing, servicePrices, setServicePrices, firstRent, startLease, payRent, setLeaving, setNotice, graceEnd, tick, startClock,
    ownerText, staffList, saveProperty, takeBack
};
