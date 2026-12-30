// =========================================
// ILLÉGAL — gérant illégal et tablettes (étape 1)
// -----------------------------------------
// Boucle voulue par Lenzo :
// - Le staff nomme un « gérant illégal » (onglet Staff, fiche joueur).
// - Le gérant commande des tablettes « à l'étranger » : il paie en liquide
//   (argent qu'il a sur lui), et la livraison arrive après un délai en temps réel.
// - Il ne peut pas commander plus que ce qu'il peut stocker : place libre de
//   son inventaire + place libre du stockage de son entreprise RP (le coffre),
//   moins les livraisons pas encore récupérées.
// - Il revend ses tablettes aux joueurs au prix qu'il veut (offre à accepter,
//   payée en liquide). Pas de limite de tablettes par joueur.
// Une tablette = un objet « tablette_illegale » de l'inventaire : l'avoir sur soi
// ouvre la tablette dans le panel (Métiers → Illégal).
// Les prix, délais et plafonds sont réglés par le staff (l'économie n'est pas finie).
// Tout est noté dans illegal_log (vu par le staff) et dans le salon de logs.
// =========================================

const { db, transaction } = require("../database/db");
const inv = require("../inventory/inventory");
const company = require("../company/company");
const { getItem } = require("../inventory/catalogue");
const { formatMoney } = require("../economy/bank");
const npcFund = require("../npc/fund");

const TABLET = "tablette_illegale";
const OFFER_MINUTES = 15;
const MAX_PRICE = 1_000_000;   // $

// Ce que le gérant importe en plus des tablettes, puis revend en RP. Prix : réglages import_<objet>
const IMPORTS = ["contact_cambriolage", "contact_vehicules", "pied_de_biche", "crochet", "boitier_piratage"];

class IllegalError extends Error {}

// Réglages modifiables par le staff (valeurs par défaut)
const SETTINGS = {
    tablet_price: { label: "Prix d'achat d'une tablette à l'étranger ($)", value: 5000, min: 0, max: 1_000_000 },
    tablet_delay: { label: "Délai de livraison (minutes)", value: 60, min: 0, max: 7 * 24 * 60 },
    max_per_order: { label: "Tablettes maximum par commande", value: 10, min: 1, max: 100 },
    max_per_day: { label: "Tablettes maximum commandées par 24 h", value: 20, min: 1, max: 1000 },
    // Commandes des factions (src/illegal/supply.js)
    supply_delay: { label: "Délai d'import des pièces et matières (minutes)", value: 30, min: 0, max: 7 * 24 * 60 },
    supply_max_units: { label: "Unités maximum par commande de faction", value: 200, min: 1, max: 10000 },
    supply_max_open: { label: "Commandes en cours maximum par faction", value: 3, min: 1, max: 50 },
    // Braquages (src/heist/heist.js)
    heist_money: { label: "Butin des braquages (% du montant de base)", value: 100, min: 1, max: 1000 },
    heist_police_min: { label: "Policiers en jeu minimum pour braquer une banque ou une bijouterie", value: 0, min: 0, max: 20 },
    heist_wait_player: { label: "Délai entre deux braquages d'un même joueur (minutes)", value: 30, min: 0, max: 7 * 24 * 60 },
    heist_wait_shop: { label: "Fermeture d'une épicerie après un braquage (minutes)", value: 60, min: 0, max: 7 * 24 * 60 },
    heist_wait_jewelry: { label: "Fermeture d'une bijouterie après un braquage (minutes)", value: 180, min: 0, max: 7 * 24 * 60 },
    heist_wait_bank: { label: "Fermeture d'une banque après un braquage (minutes)", value: 360, min: 0, max: 7 * 24 * 60 },
    // Contacts (src/heist/contacts.js)
    tip_home: { label: "Cambriolage : prix d'une adresse chez Tito ($)", value: 500, min: 0, max: 1_000_000 },
    tip_car_mid: { label: "Vol de véhicule moyen : prix de l'info chez Marla ($)", value: 400, min: 0, max: 1_000_000 },
    tip_car_lux: { label: "Vol de véhicule de luxe : prix de l'info chez Marla ($)", value: 2000, min: 0, max: 1_000_000 },
    tip_minutes: { label: "Validité d'une info (minutes)", value: 30, min: 5, max: 24 * 60 },
    burglary_wait_player: { label: "Délai entre deux cambriolages d'un même joueur (minutes)", value: 20, min: 0, max: 7 * 24 * 60 },
    car_wait_player: { label: "Délai entre deux vols de véhicule d'un même joueur (minutes)", value: 20, min: 0, max: 7 * 24 * 60 },
    heist_wait_home: { label: "Logement cambriolé : délai avant d'être redonné (minutes)", value: 360, min: 0, max: 7 * 24 * 60 },
    // Import du gérant (IMPORTS)
    import_contact_cambriolage: { label: "Import : numéro de Tito ($)", value: 2500, min: 0, max: 1_000_000 },
    import_contact_vehicules: { label: "Import : numéro de Marla ($)", value: 4000, min: 0, max: 1_000_000 },
    import_pied_de_biche: { label: "Import : pied-de-biche ($)", value: 250, min: 0, max: 1_000_000 },
    import_crochet: { label: "Import : crochet de serrure ($)", value: 80, min: 0, max: 1_000_000 },
    import_boitier_piratage: { label: "Import : boîtier de piratage ($)", value: 900, min: 0, max: 1_000_000 }
};

db.exec(`
    CREATE TABLE IF NOT EXISTS illegal_managers (
        discord_id TEXT PRIMARY KEY,
        named_by   TEXT NOT NULL DEFAULT '',
        named_at   INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS illegal_settings (
        key   TEXT PRIMARY KEY,
        value INTEGER NOT NULL
    );
    -- Commandes du gérant à l'étranger
    CREATE TABLE IF NOT EXISTS illegal_orders (
        id           INTEGER PRIMARY KEY AUTOINCREMENT,
        manager_id   TEXT NOT NULL,
        item_id      TEXT NOT NULL,
        quantity     INTEGER NOT NULL CHECK (quantity > 0),
        unit_price   INTEGER NOT NULL,          -- $
        ordered_at   INTEGER NOT NULL,
        eta          INTEGER NOT NULL,
        status       TEXT NOT NULL DEFAULT 'pending',   -- pending | collected
        collected_at INTEGER NOT NULL DEFAULT 0,
        collected_to TEXT NOT NULL DEFAULT ''
    );
    CREATE INDEX IF NOT EXISTS idx_illegal_orders ON illegal_orders(manager_id, status);
    -- Offres de vente d'une tablette (gérant → joueur)
    CREATE TABLE IF NOT EXISTS illegal_offers (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        seller_id   TEXT NOT NULL,
        buyer_id    TEXT NOT NULL,
        price       INTEGER NOT NULL,           -- $
        created_at  INTEGER NOT NULL,
        expires_at  INTEGER NOT NULL,
        status      TEXT NOT NULL DEFAULT 'pending',   -- pending | accepted | declined | cancelled | expired
        closed_at   INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS idx_illegal_offers ON illegal_offers(buyer_id, status);
    -- Journal de tout l'illégal (vu par le staff)
    CREATE TABLE IF NOT EXISTS illegal_log (
        id        INTEGER PRIMARY KEY AUTOINCREMENT,
        kind      TEXT NOT NULL,     -- manager_add | manager_remove | order | collect | offer | sale | decline | cancel | settings
        actor_id  TEXT NOT NULL DEFAULT '',
        target_id TEXT NOT NULL DEFAULT '',
        item_id   TEXT NOT NULL DEFAULT '',
        quantity  INTEGER NOT NULL DEFAULT 0,
        amount    INTEGER NOT NULL DEFAULT 0,  -- $
        note      TEXT NOT NULL DEFAULT '',
        at        INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_illegal_log ON illegal_log(id DESC);
    -- Mode test du staff : tablette sans attente (voir « Mode test » plus bas)
    CREATE TABLE IF NOT EXISTS illegal_test (
        discord_id TEXT PRIMARY KEY,
        since      INTEGER NOT NULL,
        tablets    INTEGER NOT NULL DEFAULT 0   -- tablettes créées en test (retirées à la sortie)
    );
`);

const nameOf = (id) => company.nameOf(id) || String(id);
const dollars = (n) => formatMoney(Number(n) * 100);

function log(kind, { actorId = "", targetId = "", itemId = "", quantity = 0, amount = 0, note = "" } = {}) {
    db.prepare(`INSERT INTO illegal_log (kind, actor_id, target_id, item_id, quantity, amount, note, at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(kind, String(actorId || ""), String(targetId || ""), itemId, quantity, amount, String(note || "").slice(0, 300), Date.now());
}

/* ---------- Réglages ---------- */

function getSetting(key) {
    const row = db.prepare("SELECT value FROM illegal_settings WHERE key = ?").get(key);
    return row ? row.value : SETTINGS[key].value;
}

function settings() {
    return Object.entries(SETTINGS).map(([key, s]) => ({ key, label: s.label, value: getSetting(key), min: s.min, max: s.max, default: s.value }));
}

function setSettings({ values, staffId }) {
    const changed = [];
    return transaction(() => {
        for (const [key, raw] of Object.entries(values || {})) {
            const s = SETTINGS[key];
            if (!s) continue;
            const n = Number(raw);
            if (!Number.isInteger(n) || n < s.min || n > s.max) throw new IllegalError(`${s.label} : nombre entier entre ${s.min} et ${s.max}.`);
            if (n === getSetting(key)) continue;
            db.prepare("INSERT INTO illegal_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, n);
            changed.push(`${s.label} : ${n}`);
        }
        if (changed.length) log("settings", { actorId: staffId, note: changed.join(" · ") });
        return changed;
    });
}

/* ---------- Gérant illégal ---------- */

function isManager(discordId) {
    return Boolean(db.prepare("SELECT 1 FROM illegal_managers WHERE discord_id = ?").get(String(discordId)));
}

function listManagers() {
    return db.prepare("SELECT * FROM illegal_managers ORDER BY named_at").all()
        .map((r) => ({ id: r.discord_id, name: nameOf(r.discord_id), namedAt: r.named_at }));
}

function setManager({ discordId, on, staffId }) {
    if (on && !inv.getCharacter(discordId)) throw new IllegalError("Ce joueur n'a pas de personnage.");
    return transaction(() => {
        if (on === isManager(discordId)) return on;
        if (on) db.prepare("INSERT INTO illegal_managers (discord_id, named_by, named_at) VALUES (?, ?, ?)").run(String(discordId), String(staffId || ""), Date.now());
        else db.prepare("DELETE FROM illegal_managers WHERE discord_id = ?").run(String(discordId));
        log(on ? "manager_add" : "manager_remove", { actorId: staffId, targetId: discordId });
        return on;
    });
}

function requireManager(discordId) {
    if (!isManager(discordId)) throw new IllegalError("Réservé au gérant illégal.");
}

/* ---------- Stockage du gérant ---------- */

// Combien de tablettes peuvent encore entrer, livraisons en attente déduites.
// Inventaire : 1 case par tablette + poids. Entreprise RP : poids du stockage.
function capacity(discordId) {
    const item = getItem(TABLET);
    const { slots, weight, maxWeight, maxSlots } = inv.summary(discordId);
    const inventory = Math.max(0, Math.min(maxSlots - slots.length, Math.floor((maxWeight - weight) / item.weight)));
    let storage = 0;
    let companyName = null;
    const m = company.membershipOf(discordId);
    if (m && (m.role === "boss" || m.company.withdraw_open)) {
        const s = company.stockSummary(m.company.id);
        storage = Math.max(0, Math.floor((s.maxWeight - s.weight) / item.weight));
        companyName = m.company.name;
    }
    const pending = db.prepare("SELECT COALESCE(SUM(quantity), 0) AS n FROM illegal_orders WHERE manager_id = ? AND item_id = ? AND status = 'pending'").get(String(discordId), TABLET).n;
    return { inventory, storage, companyName, pending, free: Math.max(0, inventory + storage - pending) };
}

/* ---------- Commandes à l'étranger ---------- */

function orderOut(row, now = Date.now()) {
    return {
        id: row.id,
        itemId: row.item_id,
        item: getItem(row.item_id)?.name || row.item_id,
        quantity: row.quantity,
        unitPrice: row.unit_price,
        total: row.unit_price * row.quantity,
        orderedAt: row.ordered_at,
        eta: row.eta,
        arrived: now >= row.eta,
        status: row.status,
        collectedAt: row.collected_at,
        collectedTo: row.collected_to
    };
}

function orders(managerId, limit = 20) {
    return db.prepare("SELECT * FROM illegal_orders WHERE manager_id = ? ORDER BY (status = 'pending') DESC, id DESC LIMIT ?")
        .all(String(managerId), limit).map((r) => orderOut(r));
}

function orderedLastDay(managerId) {
    return db.prepare("SELECT COALESCE(SUM(quantity), 0) AS n FROM illegal_orders WHERE manager_id = ? AND item_id = ? AND ordered_at > ?")
        .get(String(managerId), TABLET, Date.now() - 24 * 3600_000).n;
}

/* ---------- Mode test (staff) ----------
   Voulu par Lenzo : tester la tablette sans attendre ni payer.
   - commandes gratuites, livrées tout de suite, sans plafond par 24 h ;
   - la tablette s'ouvre même hors session (rpGate) ;
   - « Me donner une tablette » pour tester côté joueur ;
   - à la sortie, les tablettes créées en test sont retirées de l'inventaire.
   Tout est noté « [TEST] » au journal. */

function isTest(discordId) {
    return Boolean(db.prepare("SELECT 1 FROM illegal_test WHERE discord_id = ?").get(String(discordId)));
}

function addTestTablets(discordId, n) {
    db.prepare("UPDATE illegal_test SET tablets = tablets + ? WHERE discord_id = ?").run(n, String(discordId));
}

function setTest({ discordId, on }) {
    return transaction(() => {
        if (on === isTest(discordId)) return { on, removed: 0 };
        if (on) {
            if (!inv.getCharacter(discordId)) throw new IllegalError("Il te faut un personnage pour tester la tablette.");
            db.prepare("INSERT INTO illegal_test (discord_id, since) VALUES (?, ?)").run(String(discordId), Date.now());
            log("test_on", { actorId: discordId, note: "[TEST]" });
            return { on: true, removed: 0 };
        }
        const made = db.prepare("SELECT tablets FROM illegal_test WHERE discord_id = ?").get(String(discordId)).tablets;
        const removed = Math.min(made, inv.countOf(discordId, TABLET));
        if (removed > 0) inv.removeByItem(discordId, TABLET, removed);
        db.prepare("DELETE FROM illegal_test WHERE discord_id = ?").run(String(discordId));
        log("test_off", { actorId: discordId, itemId: TABLET, quantity: removed, note: "[TEST] tablettes de test retirées" });
        return { on: false, removed };
    });
}

function giveTestTablet(discordId) {
    if (!isTest(discordId)) throw new IllegalError("Active d'abord le mode test.");
    return transaction(() => {
        try {
            inv.addRaw(discordId, TABLET, 1);
        } catch (error) {
            if (error instanceof inv.InventoryError) throw new IllegalError(error.message);
            throw error;
        }
        addTestTablets(discordId, 1);
        log("test_tablet", { actorId: discordId, itemId: TABLET, quantity: 1, note: "[TEST]" });
    });
}

// Mode test : les matières d'un business, de quoi fabriquer une fois chaque recette.
// En jeu, ces matières viendront de l'armurerie / d'une usine (armes) et de fournisseurs (drogue).
function giveTestKit(discordId, businessId) {
    if (!isTest(discordId)) throw new IllegalError("Active d'abord le mode test.");
    const b = require("./businesses").getBusiness(businessId);
    if (!b) throw new IllegalError("Business inconnu.");
    const made = new Set(b.recipes.flatMap((r) => r.outputs.map(([id]) => id)));
    const kit = new Map();
    for (const r of b.recipes) for (const [id, q] of r.inputs) if (!made.has(id)) kit.set(id, Math.max(kit.get(id) || 0, q));
    const list = [...kit.entries()];
    return transaction(() => {
        let place = "ton inventaire";
        try {
            try {
                db.exec("SAVEPOINT test_kit");
                for (const [id, q] of list) inv.addRaw(discordId, id, q);
                db.exec("RELEASE test_kit");
            } catch (error) {
                db.exec("ROLLBACK TO test_kit");
                db.exec("RELEASE test_kit");
                if (!(error instanceof inv.InventoryError)) throw error;
                // Trop lourd pour l'inventaire : stockage de l'entreprise si possible
                const m = company.membershipOf(discordId);
                if (!m) throw new IllegalError(`Inventaire trop plein pour le kit (${error.message}). Vide-le ou rejoins une entreprise pour utiliser son stockage.`);
                for (const [id, q] of list) company.addToStock(m.company.id, id, q);
                place = `le stockage de ${m.company.name}`;
            }
        } catch (error) {
            if (error instanceof company.CompanyError) throw new IllegalError(error.message);
            throw error;
        }
        log("test_kit", { actorId: discordId, quantity: list.reduce((n, [, q]) => n + q, 0), note: `${b.name} [TEST]` });
        return { place, business: b.name, items: list.map(([id, q]) => `${q} × ${getItem(id).name}`) };
    });
}

function orderTablets({ managerId, quantity }) {
    requireManager(managerId);
    const test = isTest(managerId);
    const qty = Number(quantity);
    const maxOrder = getSetting("max_per_order");
    if (!Number.isInteger(qty) || qty < 1) throw new IllegalError("Quantité invalide.");
    if (qty > maxOrder) throw new IllegalError(`${maxOrder} tablettes maximum par commande.`);
    return transaction(() => {
        const day = orderedLastDay(managerId);
        const maxDay = getSetting("max_per_day");
        if (!test && day + qty > maxDay) throw new IllegalError(`Plafond atteint : ${maxDay} tablettes par 24 h (déjà ${day} commandée(s)).`);
        const price = test ? 0 : getSetting("tablet_price");
        const total = price * qty;
        if (total > 0) {
            const cash = inv.countOf(managerId, "argent");
            if (cash < total) throw new IllegalError(`Il faut ${dollars(total)} en liquide sur toi (tu as ${dollars(cash)}).`);
            inv.removeByItem(managerId, "argent", total);
            inv.logHistory(managerId, "illegal_order", "argent", total);
            npcFund.contrabandRaw(total);
        }
        // Place vérifiée APRÈS le paiement : le liquide donné allège l'inventaire
        // (tout est annulé si la place manque)
        const cap = capacity(managerId);
        if (qty > cap.free) {
            throw new IllegalError(cap.free === 0
                ? "Tu n'as plus de place pour stocker de nouvelles tablettes (inventaire et stockage pleins, livraisons en attente comprises)."
                : `Tu ne peux stocker que ${cap.free} tablette(s) de plus (inventaire, stockage et livraisons en attente comprises).`);
        }
        const now = Date.now();
        const eta = test ? now : now + getSetting("tablet_delay") * 60_000;
        const id = Number(db.prepare("INSERT INTO illegal_orders (manager_id, item_id, quantity, unit_price, ordered_at, eta) VALUES (?, ?, ?, ?, ?, ?)")
            .run(String(managerId), TABLET, qty, price, now, eta).lastInsertRowid);
        log("order", { actorId: managerId, itemId: TABLET, quantity: qty, amount: total, note: test ? "[TEST]" : "" });
        return orderOut(db.prepare("SELECT * FROM illegal_orders WHERE id = ?").get(id), now);
    });
}

// Récupérer une livraison arrivée : dans l'inventaire ou dans le stockage de l'entreprise
// Contacts et outils : même circuit que les tablettes (liquide, délai, livraison à récupérer)
function orderGoods({ managerId, itemId, quantity }) {
    requireManager(managerId);
    if (!IMPORTS.includes(itemId)) throw new IllegalError("Cet objet ne s'importe pas.");
    const qty = Number(quantity);
    if (!Number.isInteger(qty) || qty < 1) throw new IllegalError("Quantité invalide.");
    if (qty > getSetting("max_per_order")) throw new IllegalError(`${getSetting("max_per_order")} unités maximum par commande.`);
    return transaction(() => {
        const price = getSetting(`import_${itemId}`);
        const total = price * qty;
        const cash = inv.countOf(managerId, "argent");
        if (cash < total) throw new IllegalError(`Il faut ${dollars(total)} en liquide sur toi (tu as ${dollars(cash)}).`);
        if (total > 0) {
            inv.removeByItem(managerId, "argent", total);
            inv.logHistory(managerId, "illegal_order", "argent", total);
            npcFund.contrabandRaw(total);
        }
        const now = Date.now();
        const id = Number(db.prepare("INSERT INTO illegal_orders (manager_id, item_id, quantity, unit_price, ordered_at, eta) VALUES (?, ?, ?, ?, ?, ?)")
            .run(String(managerId), itemId, qty, price, now, now + getSetting("tablet_delay") * 60_000).lastInsertRowid);
        log("order", { actorId: managerId, itemId, quantity: qty, amount: total });
        return orderOut(db.prepare("SELECT * FROM illegal_orders WHERE id = ?").get(id), now);
    });
}

function collect({ managerId, orderId, to = "inventory" }) {
    return transaction(() => {
        const row = db.prepare("SELECT * FROM illegal_orders WHERE id = ? AND manager_id = ?").get(Number(orderId), String(managerId));
        if (!row) throw new IllegalError("Commande introuvable.");
        if (row.status !== "pending") throw new IllegalError("Cette livraison est déjà récupérée.");
        if (Date.now() < row.eta) throw new IllegalError("La livraison n'est pas encore arrivée.");
        let place = "inventaire";
        try {
            if (to === "company") {
                const m = company.membershipOf(managerId);
                if (!m) throw new IllegalError("Tu n'as pas d'entreprise pour stocker la livraison.");
                if (m.role !== "boss" && !m.company.withdraw_open) throw new IllegalError("Le patron a bloqué le stockage de l'entreprise.");
                company.addToStock(m.company.id, row.item_id, row.quantity);
                place = `stockage de ${m.company.name}`;
            } else {
                inv.addRaw(managerId, row.item_id, row.quantity);
                inv.logHistory(managerId, "illegal_collect", row.item_id, row.quantity);
                // Commande de test (gratuite) : ces tablettes repartiront à la sortie du mode test
                if (row.item_id === TABLET && row.unit_price === 0 && isTest(managerId)) addTestTablets(managerId, row.quantity);
            }
        } catch (error) {
            if (error instanceof inv.InventoryError || error instanceof company.CompanyError) throw new IllegalError(error.message);
            throw error;
        }
        db.prepare("UPDATE illegal_orders SET status = 'collected', collected_at = ?, collected_to = ? WHERE id = ?").run(Date.now(), place, row.id);
        log("collect", { actorId: managerId, itemId: row.item_id, quantity: row.quantity, note: place });
        return { quantity: row.quantity, item: getItem(row.item_id)?.name || row.item_id, place };
    });
}

/* ---------- Vente des tablettes aux joueurs ---------- */

function expireOffers() {
    const now = Date.now();
    db.prepare("UPDATE illegal_offers SET status = 'expired', closed_at = ? WHERE status = 'pending' AND expires_at <= ?").run(now, now);
}

function offerOut(row) {
    return {
        id: row.id,
        sellerId: row.seller_id,
        seller: nameOf(row.seller_id),
        buyerId: row.buyer_id,
        buyer: nameOf(row.buyer_id),
        price: row.price,
        createdAt: row.created_at,
        expiresAt: row.expires_at,
        status: row.status
    };
}

function offersReceived(buyerId) {
    expireOffers();
    return db.prepare("SELECT * FROM illegal_offers WHERE buyer_id = ? AND status = 'pending' ORDER BY id DESC").all(String(buyerId)).map(offerOut);
}

function offersSent(sellerId, limit = 15) {
    expireOffers();
    return db.prepare("SELECT * FROM illegal_offers WHERE seller_id = ? ORDER BY (status = 'pending') DESC, id DESC LIMIT ?").all(String(sellerId), limit).map(offerOut);
}

function offerTablet({ sellerId, buyerId, price }) {
    requireManager(sellerId);
    if (String(sellerId) === String(buyerId)) throw new IllegalError("Tu ne peux pas te vendre une tablette.");
    if (!inv.getCharacter(buyerId)) throw new IllegalError("Ce joueur n'a pas de personnage.");
    const p = Number(price);
    if (!Number.isInteger(p) || p < 0 || p > MAX_PRICE) throw new IllegalError(`Prix invalide (entre 0 et ${dollars(MAX_PRICE)}).`);
    expireOffers();
    return transaction(() => {
        const pending = db.prepare("SELECT COUNT(*) AS n FROM illegal_offers WHERE seller_id = ? AND status = 'pending'").get(String(sellerId)).n;
        if (inv.countOf(sellerId, TABLET) <= pending) throw new IllegalError("Tu n'as pas de tablette libre sur toi (récupère une livraison ou sors-en une du stockage).");
        if (db.prepare("SELECT 1 FROM illegal_offers WHERE seller_id = ? AND buyer_id = ? AND status = 'pending'").get(String(sellerId), String(buyerId))) {
            throw new IllegalError("Tu as déjà une offre en attente pour ce joueur.");
        }
        const now = Date.now();
        const id = Number(db.prepare("INSERT INTO illegal_offers (seller_id, buyer_id, price, created_at, expires_at) VALUES (?, ?, ?, ?, ?)")
            .run(String(sellerId), String(buyerId), p, now, now + OFFER_MINUTES * 60_000).lastInsertRowid);
        log("offer", { actorId: sellerId, targetId: buyerId, itemId: TABLET, quantity: 1, amount: p });
        return offerOut(db.prepare("SELECT * FROM illegal_offers WHERE id = ?").get(id));
    });
}

function pendingOffer(offerId) {
    expireOffers();
    const row = db.prepare("SELECT * FROM illegal_offers WHERE id = ?").get(Number(offerId));
    if (!row) throw new IllegalError("Offre introuvable.");
    if (row.status !== "pending") throw new IllegalError(row.status === "expired" ? "Cette offre a expiré." : "Cette offre n'est plus valable.");
    return row;
}

function closeOffer(row, status) {
    db.prepare("UPDATE illegal_offers SET status = ?, closed_at = ? WHERE id = ?").run(status, Date.now(), row.id);
}

// Le joueur accepte : il paie en liquide, la tablette passe de l'inventaire du vendeur au sien
function acceptOffer({ buyerId, offerId }) {
    return transaction(() => {
        const row = pendingOffer(offerId);
        if (row.buyer_id !== String(buyerId)) throw new IllegalError("Cette offre ne t'est pas adressée.");
        if (inv.countOf(row.seller_id, TABLET) < 1) throw new IllegalError("Le vendeur n'a plus de tablette sur lui.");
        try {
            const cash = inv.countOf(buyerId, "argent");
            if (cash < row.price) throw new IllegalError(`Il faut ${dollars(row.price)} en liquide sur toi (tu as ${dollars(cash)}).`);
            // Tablette d'abord (elle libère une case chez le vendeur), puis l'argent
            inv.removeByItem(row.seller_id, TABLET, 1);
            if (row.price > 0) inv.removeByItem(buyerId, "argent", row.price);
            inv.addRaw(buyerId, TABLET, 1);
            if (row.price > 0) {
                inv.addRaw(row.seller_id, "argent", row.price, nameOf(row.seller_id));
                inv.logHistory(buyerId, "give_out", "argent", row.price, row.seller_id);
                inv.logHistory(row.seller_id, "give_in", "argent", row.price, buyerId);
            }
            inv.logHistory(row.seller_id, "give_out", TABLET, 1, buyerId);
            inv.logHistory(buyerId, "give_in", TABLET, 1, row.seller_id);
        } catch (error) {
            if (error instanceof inv.InventoryError) throw new IllegalError(error.message);
            throw error;
        }
        closeOffer(row, "accepted");
        log("sale", { actorId: row.seller_id, targetId: buyerId, itemId: TABLET, quantity: 1, amount: row.price });
        return offerOut({ ...row, status: "accepted" });
    });
}

function declineOffer({ buyerId, offerId }) {
    return transaction(() => {
        const row = pendingOffer(offerId);
        if (row.buyer_id !== String(buyerId)) throw new IllegalError("Cette offre ne t'est pas adressée.");
        closeOffer(row, "declined");
        log("decline", { actorId: buyerId, targetId: row.seller_id, itemId: TABLET, amount: row.price });
        return offerOut({ ...row, status: "declined" });
    });
}

function cancelOffer({ sellerId, offerId }) {
    return transaction(() => {
        const row = pendingOffer(offerId);
        if (row.seller_id !== String(sellerId)) throw new IllegalError("Ce n'est pas ton offre.");
        closeOffer(row, "cancelled");
        log("cancel", { actorId: sellerId, targetId: row.buyer_id, itemId: TABLET, amount: row.price });
        return offerOut({ ...row, status: "cancelled" });
    });
}

/* ---------- Journal (staff) ---------- */

const LOG_LABELS = {
    manager_add: "Gérant nommé", manager_remove: "Gérant retiré", order: "Commande à l'étranger", collect: "Livraison récupérée",
    offer: "Offre de tablette", sale: "Tablette vendue", decline: "Offre refusée", cancel: "Offre annulée", settings: "Réglages modifiés",
    faction_create: "Faction créée", faction_invite: "Invitation envoyée", faction_join: "Membre recruté", faction_decline: "Invitation refusée",
    faction_kick: "Membre exclu", faction_leave: "Membre parti", faction_role: "Rôle changé", faction_lead: "Nouveau chef",
    faction_dissolve: "Faction dissoute", faction_business: "Business attribué",
    test_on: "Mode test activé", test_off: "Mode test arrêté", test_tablet: "Tablette de test", test_kit: "Matières de test", craft: "Fabrication",
    supply_request: "Commande de faction", supply_quote: "Devis du gérant", supply_refuse: "Commande refusée", supply_cancel: "Commande annulée",
    supply_pay: "Commande payée", supply_ship: "Import lancé", supply_collect: "Commande récupérée",
    wallet_in: "Caisse : dépôt", wallet_out: "Caisse : retrait", prices: "Prix d'import modifiés",
    street_prices: "Prix de rue modifiés", street_event: "Événement dans un secteur", street_event_end: "Fin d'événement",
    heist_start: "Braquage lancé", heist_pawn: "Bijoux revendus", heist_stop: "Braquage arrêté par le staff", heist_reopen: "Lieu de braquage rouvert",
    burglary_start: "Cambriolage lancé", contact_pay: "Contact payé", car_start: "Vol de véhicule lancé", car_sold: "Véhicule volé livré", car_stop: "Vol de véhicule arrêté par le staff"
};

function journal({ limit = 80, targetId = null } = {}) {
    const rows = targetId
        ? db.prepare("SELECT * FROM illegal_log WHERE actor_id = ? OR target_id = ? ORDER BY id DESC LIMIT ?").all(String(targetId), String(targetId), limit)
        : db.prepare("SELECT * FROM illegal_log ORDER BY id DESC LIMIT ?").all(limit);
    return rows.map((r) => ({
        id: r.id,
        kind: r.kind,
        label: LOG_LABELS[r.kind] || r.kind,
        actorId: r.actor_id,
        actor: r.actor_id ? nameOf(r.actor_id) : "",
        targetId: r.target_id,
        target: r.target_id ? nameOf(r.target_id) : "",
        item: r.item_id ? getItem(r.item_id)?.name || r.item_id : "",
        quantity: r.quantity,
        amount: r.amount,
        note: r.note,
        at: r.at
    }));
}

/* ---------- Vue d'ensemble pour le joueur ---------- */

function overview(discordId) {
    const manager = isManager(discordId);
    const out = {
        manager,
        tablets: inv.countOf(discordId, TABLET),
        cash: inv.countOf(discordId, "argent"),
        offers: offersReceived(discordId),
        test: isTest(discordId)
    };
    if (manager) {
        out.shop = {
            price: getSetting("tablet_price"),
            delay: getSetting("tablet_delay"),
            maxPerOrder: getSetting("max_per_order"),
            maxPerDay: getSetting("max_per_day"),
            orderedToday: orderedLastDay(discordId),
            capacity: capacity(discordId),
            goods: IMPORTS.map((id) => ({ itemId: id, name: getItem(id).name, price: getSetting(`import_${id}`) }))
        };
        out.orders = orders(discordId);
        out.sent = offersSent(discordId);
    }
    return out;
}

module.exports = {
    TABLET,
    isTest,
    setTest,
    giveTestTablet,
    giveTestKit,
    log,
    nameOf,
    OFFER_MINUTES,
    SETTINGS,
    IllegalError,
    getSetting,
    settings,
    setSettings,
    isManager,
    listManagers,
    setManager,
    capacity,
    orders,
    orderTablets,
    orderGoods,
    IMPORTS,
    collect,
    offersReceived,
    offersSent,
    offerTablet,
    acceptOffer,
    declineOffer,
    cancelOffer,
    journal,
    overview
};
