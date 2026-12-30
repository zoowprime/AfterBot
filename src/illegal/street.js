// =========================================
// ILLÉGAL — vente de drogue dans la rue, par secteur
// -----------------------------------------
// Tout joueur qui a au moins une unité de drogue sur lui peut la vendre depuis
// son inventaire. Le RP se joue sur GTA Online : le joueur choisit le secteur où
// il se trouve VRAIMENT (sinon sanction du staff) et ne bouge plus.
//   1. start   le serveur cherche un client : 30 secondes au plus, parfois personne
//   2. state   le panel demande où ça en est (la réponse n'est jamais connue d'avance)
//   3. finish  5 secondes d'échange : 1 unité en moins, l'argent en poche
//
// Les joueurs NE DOIVENT PAS connaître les prix ni la demande : rien de ce fichier
// n'est envoyé au panel, sauf le prix d'une vente terminée. Voir sectors() / staffView().
//
// Économie, indépendante pour chaque secteur et chaque drogue :
//   demande (1 à 5)   chance de trouver un client, vitesse, clients par heure
//   clients           chaque vente en prend un, ils reviennent avec le temps ;
//                     un quartier cher a moins de clients (volume)
//   bouche-à-oreille  chaque vente augmente un peu la demande, qui retombe en 1 à 2 h
//   prix              base du tableau ; baisse si le secteur est saturé ou si d'autres
//                     groupes y vendent ; monte si le produit y manque depuis longtemps
//   événement         posé par le staff : police, fête… change demande et prix un moment
//
// Clients : dès que le staff active des clients de la drogue (Staff > PNJ), chaque acheteur est un PNJ de
// Leonida qui paie avec SON argent (src/npc/buyers.js). Sinon, client anonyme comme avant.
//
// Alerte au VDPD : au-delà de ALERT_AFTER ventes en une heure dans un secteur, chaque
// vente y est signalée aux policiers en jeu pendant ALERT_MS (secteur et heure, jamais
// le vendeur ni le produit). Ensuite le compte repart de zéro.
// =========================================

const { db, transaction } = require("../database/db");
const inv = require("../inventory/inventory");
const { baseId, getItem } = require("../inventory/catalogue");
const { DRUGS, isDrug } = require("./drugs");
const illegal = require("./illegal");
const factions = require("./factions");
const company = require("../company/company");
const presence = require("../session/presence");

const buyers = require("../npc/buyers");

const { IllegalError, nameOf } = illegal;

const SEARCH_MS = 30_000;       // recherche d'un client, au plus
const DEAL_MS = 5_000;          // durée de l'échange
const DEAL_WAIT_MS = 60_000;    // le client s'en va si l'échange n'est pas terminé
const HOUR = 3_600_000;
const GROUP_MS = 2 * HOUR;      // un groupe compte comme concurrent pendant 2 h
const ALERT_AFTER = 8;          // le VDPD est prévenu à partir de la vente suivante
const ALERT_MS = 10 * 60_000;   // durée des alertes, puis le compte repart
const ALERT_DM_MS = 60_000;     // un message privé par minute et par secteur au plus (le panel montre tout)
const LOG_MS = 10 * 60_000;     // un seul log Discord par joueur et par secteur sur cette durée

// Ordre des colonnes : weed, cocaïne pure, cocaïne synthétisée, crack, ecstasy, purple drank
const COLUMNS = ["pochon_weed", "cocaine_pure", "cocaine_coupee", "crack", "ecstasy", "purple_drank"];
// volume : nombre de clients par rapport à un quartier ordinaire
const SECTORS = [
    { id: "downtown", name: "Downtown", volume: 0.7, price: [45, 180, 110, 70, 65, 100], demand: [3, 5, 3, 1, 4, 4] },
    { id: "ocean_beach", name: "Ocean Beach", volume: 0.8, price: [45, 160, 105, 65, 85, 85], demand: [3, 4, 3, 1, 5, 3] },
    { id: "washington_beach", name: "Washington Beach", volume: 0.9, price: [40, 145, 100, 65, 75, 80], demand: [4, 3, 4, 2, 4, 3] },
    { id: "starfish_island", name: "Starfish Island", volume: 0.4, price: [55, 220, 140, 90, 100, 150], demand: [2, 5, 2, 1, 3, 5] },
    { id: "little_cuba", name: "Little Cuba", volume: 1.2, price: [30, 135, 85, 55, 60, 75], demand: [4, 2, 4, 5, 2, 3] },
    { id: "la_perle", name: "La Perle", volume: 1.2, price: [30, 130, 85, 55, 60, 75], demand: [4, 2, 4, 5, 2, 3] },
    { id: "southside", name: "Southside", volume: 1.3, price: [35, 140, 95, 60, 65, 85], demand: [4, 2, 5, 5, 3, 4] },
    { id: "stockyard", name: "Stockyard", volume: 1, price: [35, 150, 95, 65, 70, 80], demand: [3, 2, 4, 4, 3, 3] },
    { id: "balsero", name: "Balsero", volume: 1, price: [35, 145, 100, 65, 60, 75], demand: [3, 3, 4, 3, 2, 3] },
    { id: "crosstown", name: "Crosstown", volume: 1, price: [40, 150, 100, 65, 75, 85], demand: [4, 3, 3, 3, 4, 3] }
];
const BY_ID = new Map(SECTORS.map((s) => [s.id, s]));

// Selon la demande, de 0 à 5
const CHANCE = [0.1, 0.4, 0.55, 0.7, 0.82, 0.92];       // trouver un client
const CLIENTS = [2, 6, 12, 20, 30, 45];                 // clients par heure
const EVENTS = { police: "Opération de police", event: "Événement RP" };

db.exec(`
    -- Une ligne par secteur et par drogue (créée à la première vente ou au premier réglage)
    CREATE TABLE IF NOT EXISTS street_cells (
        sector    TEXT NOT NULL,
        item_id   TEXT NOT NULL,
        price     INTEGER,                      -- réglage du staff ($), vide = prix de base
        demand    INTEGER,                      -- réglage du staff (1 à 5), vide = demande de base
        clients   REAL,                         -- clients restants, vide = au complet
        buzz      REAL NOT NULL DEFAULT 0,      -- demande en plus après des ventes (0 à 1)
        at        INTEGER NOT NULL DEFAULT 0,   -- date de clients et buzz
        last_sale INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (sector, item_id)
    );
    CREATE TABLE IF NOT EXISTS street_events (
        sector    TEXT PRIMARY KEY,
        kind      TEXT NOT NULL,                -- police | event
        label     TEXT NOT NULL DEFAULT '',
        price_pct INTEGER NOT NULL DEFAULT 0,
        demand    INTEGER NOT NULL DEFAULT 0,
        ends_at   INTEGER NOT NULL,
        by_id     TEXT NOT NULL
    );
    -- Dernière série d'alertes au VDPD de chaque secteur
    CREATE TABLE IF NOT EXISTS street_alerts (
        sector     TEXT PRIMARY KEY,
        opened_at  INTEGER NOT NULL,
        last_at    INTEGER NOT NULL,            -- dernière vente signalée
        count      INTEGER NOT NULL,            -- ventes depuis le début du compte
        dm_at      INTEGER NOT NULL             -- dernier message privé envoyé
    );
    CREATE TABLE IF NOT EXISTS street_sales (
        id         INTEGER PRIMARY KEY AUTOINCREMENT,
        discord_id TEXT NOT NULL,
        grp        TEXT NOT NULL,               -- « f:3 » (faction) ou « p:<joueur> »
        sector     TEXT NOT NULL,
        item_id    TEXT NOT NULL,               -- id complet, avec la marque
        status     TEXT NOT NULL DEFAULT 'searching',   -- searching | done | none | cancelled
        started_at INTEGER NOT NULL,
        found_at   INTEGER NOT NULL DEFAULT 0,  -- un client arrive à cette date (0 : personne)
        ends_at    INTEGER NOT NULL,            -- fin de la recherche
        done_at    INTEGER NOT NULL DEFAULT 0,
        price      INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS idx_street_sales_p ON street_sales(discord_id, id DESC);
    CREATE INDEX IF NOT EXISTS idx_street_sales_s ON street_sales(sector, done_at);
`);
// Lieu précis placé par le vendeur sur la carte (JSON { x, y, name }) : la police le reçoit si la vente est signalée
if (!db.prepare("PRAGMA table_info(street_sales)").all().some((c) => c.name === "spot")) {
    db.exec("ALTER TABLE street_sales ADD COLUMN spot TEXT NOT NULL DEFAULT ''");
}

if (!db.prepare("PRAGMA table_info(street_sales)").all().some((c) => c.name === "npc_id")) {
    db.exec("ALTER TABLE street_sales ADD COLUMN npc_id INTEGER NOT NULL DEFAULT 0");
}

const clamp = (n, min, max) => Math.max(min, Math.min(max, n));
// Valeur d'un barème (0 à 5) pour une demande à virgule
const scale = (list, demand) => {
    const d = clamp(demand, 0, 5);
    const i = Math.min(4, Math.floor(d));
    return list[i] + (list[i + 1] - list[i]) * (d - i);
};

function sectorOf(id) {
    const s = BY_ID.get(String(id || ""));
    if (!s) throw new IllegalError("Choisis le secteur où tu te trouves.");
    return s;
}

/* ---------- Économie d'un secteur ---------- */

const eventOf = (sectorId, now = Date.now()) => db.prepare("SELECT * FROM street_events WHERE sector = ? AND ends_at > ?").get(sectorId, now) || null;

// Autres groupes qui ont vendu ce produit ici récemment
function rivals(sectorId, itemId, group, now) {
    return db.prepare(`SELECT COUNT(DISTINCT grp) AS n FROM street_sales
        WHERE sector = ? AND status = 'done' AND done_at > ? AND grp <> ? AND (item_id = ? OR item_id LIKE ? || ':%')`)
        .get(sectorId, now - GROUP_MS, group, itemId, itemId).n;
}

function market(sector, itemId, group = "", now = Date.now()) {
    const col = COLUMNS.indexOf(itemId);
    const row = db.prepare("SELECT * FROM street_cells WHERE sector = ? AND item_id = ?").get(sector.id, itemId);
    const event = eventOf(sector.id, now);
    const base = row?.price ?? sector.price[col];
    const stars = row?.demand ?? sector.demand[col];
    const hours = row ? Math.max(0, now - row.at) / HOUR : 0;
    const buzz = row ? row.buzz * 0.5 ** hours : 0;
    const demand = clamp(stars + buzz + (event?.demand || 0), 0, 5);
    // Clients : le plein correspond à une heure de passage
    const full = Math.max(2, scale(CLIENTS, stars) * sector.volume);
    const clients = row?.clients == null ? full : Math.min(full, row.clients + hours * scale(CLIENTS, demand) * sector.volume);

    const saturation = Math.max(0, 0.5 - clients / full) * -0.3;             // jusqu'à -15 %
    const idle = row?.last_sale ? (now - row.last_sale) / HOUR : 0;
    const shortage = clamp((idle - 12) / 36, 0, 1) * 0.15;                   // +15 % après 2 jours sans vente
    const others = rivals(sector.id, itemId, group, now);
    const competition = -Math.min(0.24, others * 0.08);                      // -8 % par autre groupe
    const factor = clamp(1 + saturation + shortage + competition + (event?.price_pct || 0) / 100, 0.3, 3);
    return { base, stars, demand, buzz, clients, full, others, price: Math.max(1, Math.round(base * factor)), event };
}

function recordSale(sector, itemId, now) {
    const m = market(sector, itemId, "", now);
    db.prepare(`INSERT INTO street_cells (sector, item_id, clients, buzz, at, last_sale) VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(sector, item_id) DO UPDATE SET clients = excluded.clients, buzz = excluded.buzz, at = excluded.at, last_sale = excluded.last_sale`)
        .run(sector.id, itemId, Math.max(0, m.clients - 1), Math.min(1, m.buzz + 0.08), now, now);
}

/* ---------- Alerte au VDPD ---------- */

// Une vente vient d'être conclue : faut-il la signaler ? { sectorName, at, count, dm } ou null
function alertAfterSale(sector, now) {
    const last = db.prepare("SELECT * FROM street_alerts WHERE sector = ?").get(sector.id);
    if (last && now < last.opened_at + ALERT_MS) {
        const dm = now >= last.dm_at + ALERT_DM_MS;
        db.prepare("UPDATE street_alerts SET last_at = ?, count = count + 1, dm_at = ? WHERE sector = ?").run(now, dm ? now : last.dm_at, sector.id);
        return { sectorName: sector.name, at: now, count: last.count + 1, dm };
    }
    // Les ventes déjà signalées ne comptent pas dans la série suivante
    const since = Math.max(now - HOUR, last ? last.opened_at + ALERT_MS - 1 : 0);
    const { n } = db.prepare("SELECT COUNT(*) AS n FROM street_sales WHERE sector = ? AND status = 'done' AND done_at > ?").get(sector.id, since);
    if (n <= ALERT_AFTER) return null;
    db.prepare("INSERT OR REPLACE INTO street_alerts (sector, opened_at, last_at, count, dm_at) VALUES (?, ?, ?, ?, ?)").run(sector.id, now, now, n, now);
    return { sectorName: sector.name, at: now, count: n, dm: true };
}

const isPolice = (discordId) => company.membershipOf(discordId)?.company?.sector === "police";

// Les policiers en jeu
function policeOnDuty() {
    const vdpd = company.listCompanies().find((c) => c.sector === "police");
    if (!vdpd) return [];
    return [vdpd.boss_id, ...company.getEmployees(vdpd.id).map((e) => e.discord_id)].filter((id) => id && presence.isActive(id));
}

// Alertes en cours (ventes, braquages, cambriolages, véhicules volés), pour un policier seulement
function alertsFor(discordId, now = Date.now()) {
    if (!isPolice(discordId)) return [];
    const sales = db.prepare("SELECT * FROM street_alerts WHERE opened_at > ? ORDER BY last_at DESC").all(now - ALERT_MS)
        .map((a) => ({ sector: a.sector, sectorName: BY_ID.get(a.sector)?.name || a.sector, count: a.count, at: a.last_at, expiresAt: a.opened_at + ALERT_MS }));
    return [...require("../heist/heist").alarms(now), ...require("../heist/contacts").alarms(now), ...sales];
}

/* ---------- Vente ---------- */

const lastRow = (discordId) => db.prepare("SELECT * FROM street_sales WHERE discord_id = ? ORDER BY id DESC LIMIT 1").get(String(discordId)) || null;
const setStatus = (id, status) => db.prepare("UPDATE street_sales SET status = ? WHERE id = ?").run(status, id);

function groupOf(discordId) {
    const m = factions.membershipOf(discordId);
    return m?.faction ? `f:${m.faction.id}` : `p:${discordId}`;
}

// Ce que le joueur peut savoir : jamais l'issue de la recherche avant l'heure
function saleOut(row, now = Date.now()) {
    let status = row.status;
    if (status === "searching") {
        if (row.found_at && now >= row.found_at) status = now > row.found_at + DEAL_MS + DEAL_WAIT_MS ? "none" : "deal";
        else if (now >= row.ends_at) status = "none";
    }
    return {
        id: row.id,
        status,
        sector: row.sector,
        sectorName: BY_ID.get(row.sector)?.name || row.sector,
        itemId: row.item_id,
        name: getItem(row.item_id)?.name || row.item_id,
        price: status === "done" ? row.price : null,
        ...(row.npc_id && ["deal", "done"].includes(status) ? { customer: buyers.face(row.npc_id) } : {}),
        searchLeft: status === "searching" ? Math.max(0, row.started_at + SEARCH_MS - now) : 0,
        dealLeft: status === "deal" ? Math.max(0, row.found_at + DEAL_MS - now) : 0
    };
}

function ownRow(discordId, saleId) {
    const row = db.prepare("SELECT * FROM street_sales WHERE id = ? AND discord_id = ?").get(Number(saleId), String(discordId));
    if (!row) throw new IllegalError("Vente introuvable.");
    return row;
}

// L'argent doit pouvoir entrer : vérifié avant de faire attendre le joueur
function checkRoom(discordId, itemId) {
    const { slots, maxSlots } = inv.summary(discordId);
    const last = slots.find((s) => s.item_id === itemId)?.quantity === 1;
    if (slots.length >= maxSlots && !last && !slots.some((s) => s.item_id === "argent")) {
        throw new IllegalError("Ton inventaire est plein : libère une case pour l'argent de la vente.");
    }
}

// Point de la carte de Leonida (x et y de 0 à 1024)
function cleanSpot(spot) {
    const ok = (v) => typeof v === "number" && v >= 0 && v <= 1024;
    if (!spot || !ok(spot.x) || !ok(spot.y)) throw new IllegalError("Place sur la carte l'endroit exact où tu vends.");
    return { x: Math.round(spot.x * 100) / 100, y: Math.round(spot.y * 100) / 100, name: String(spot.name || "").replace(/\s+/g, " ").trim().slice(0, 60) };
}

function start({ discordId, slotId, sector: sectorId, spot = null, now = Date.now(), random = Math.random }) {
    const sector = sectorOf(sectorId);
    const place = spot ? cleanSpot(spot) : null;
    const slot = inv.getSlots(discordId).find((s) => s.id === Number(slotId));
    if (!slot) throw new IllegalError("Ce produit n'est plus dans ton inventaire.");
    if (!isDrug(slot.item_id)) throw new IllegalError("Ça ne se vend pas dans la rue.");
    checkRoom(discordId, slot.item_id);
    return transaction(() => {
        const previous = lastRow(discordId);
        if (previous?.status === "searching") setStatus(previous.id, "cancelled");
        const group = groupOf(discordId);
        const m = market(sector, baseId(slot.item_id), group, now);
        let foundAt = 0;
        if (m.clients >= 1 && random() < scale(CHANCE, m.demand)) {
            const slowest = SEARCH_MS - 3_000 - m.demand * 3_500;
            foundAt = now + Math.round(3_000 + random() * (slowest - 3_000));
            // Annuler pour relancer ne fait pas gagner de temps
            if (previous && ["searching", "cancelled"].includes(previous.status)) {
                foundAt = Math.max(foundAt, Math.min(previous.found_at || previous.ends_at, now + SEARCH_MS - 1_000));
            }
        }
        let npcId = 0;
        if (foundAt && buyers.on()) {
            npcId = buyers.pick({ sellerId: discordId, district: sector.name, itemId: baseId(slot.item_id), price: m.price, now, random });
            if (!npcId) foundAt = 0;
        }
        const recent = db.prepare("SELECT 1 FROM street_sales WHERE discord_id = ? AND sector = ? AND started_at > ?").get(String(discordId), sector.id, now - LOG_MS);
        const id = Number(db.prepare(`INSERT INTO street_sales (discord_id, grp, sector, item_id, started_at, found_at, ends_at, spot, npc_id)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(String(discordId), group, sector.id, slot.item_id, now, foundAt, now + SEARCH_MS, place ? JSON.stringify(place) : "", npcId).lastInsertRowid);
        return { sale: saleOut(ownRow(discordId, id), now), firstHere: !recent };
    });
}

function state({ discordId, saleId, now = Date.now() }) {
    const row = ownRow(discordId, saleId);
    const out = saleOut(row, now);
    if (out.status === "none" && row.status !== "none") setStatus(row.id, "none");
    return out;
}

function finish({ discordId, saleId, now = Date.now() }) {
    return transaction(() => {
        const row = ownRow(discordId, saleId);
        const status = saleOut(row, now).status;
        if (status === "searching") throw new IllegalError("Aucun client pour l'instant.");
        if (status !== "deal") throw new IllegalError("Cette vente est terminée.");
        // Petite marge : l'horloge du navigateur n'est pas celle du serveur
        if (now < row.found_at + DEAL_MS - 300) throw new IllegalError("L'échange n'est pas terminé.");
        if (inv.countOf(discordId, row.item_id) < 1) throw new IllegalError("Tu n'as plus ce produit sur toi : le client est parti.");
        const sector = sectorOf(row.sector);
        const itemId = baseId(row.item_id);
        const { price: average } = market(sector, itemId, row.grp, now);
        let price = Math.max(1, Math.round(average * (0.95 + Math.random() * 0.1))); // chaque client marchande un peu
        if (row.npc_id) {
            price = buyers.payRaw({ npcId: row.npc_id, price, itemId, district: sector.name, now });
            if (!price) throw new IllegalError("Le client a changé d'avis et il est parti.");
        }
        try {
            inv.removeByItem(discordId, row.item_id, 1);
            inv.addRaw(discordId, "argent", price);
        } catch (error) {
            if (error instanceof inv.InventoryError) throw new IllegalError(error.message);
            throw error;
        }
        inv.logHistory(discordId, "street_out", row.item_id, 1);
        inv.logHistory(discordId, "street_in", "argent", price);
        db.prepare("UPDATE street_sales SET status = 'done', done_at = ?, price = ? WHERE id = ?").run(now, price, row.id);
        recordSale(sector, itemId, now);
        return { sale: saleOut(ownRow(discordId, row.id), now), left: inv.countOf(discordId, row.item_id), alert: alertAfterSale(sector, now), spot: row.spot ? JSON.parse(row.spot) : null };
    });
}

function cancel({ discordId, saleId }) {
    const row = ownRow(discordId, saleId);
    if (row.status === "searching") setStatus(row.id, "cancelled");
}

// Les secteurs vus par un joueur : leur nom, rien d'autre
const sectors = () => SECTORS.map((s) => ({ id: s.id, name: s.name }));

/* ---------- Staff ---------- */

// Ventes en cours et récentes : pour aller vérifier que le vendeur est bien sur place
function recentSales(limit = 40, now = Date.now()) {
    return db.prepare("SELECT * FROM street_sales ORDER BY id DESC LIMIT ?").all(limit).map((r) => {
        const out = saleOut(r, now);
        return {
            id: r.id, playerId: r.discord_id, player: nameOf(r.discord_id), sector: out.sectorName, item: out.name,
            status: out.status, live: ["searching", "deal"].includes(out.status), price: out.price, at: r.started_at
        };
    });
}

// Prix, demande et état réel de chaque secteur : jamais pour les joueurs
function staffView(now = Date.now()) {
    return {
        drugs: COLUMNS.map((id) => ({ id, name: DRUGS.find((d) => d.id === id).drug })),
        sectors: SECTORS.map((s) => {
            const e = eventOf(s.id, now);
            return {
                id: s.id, name: s.name,
                event: e && { kind: e.kind, label: e.label || EVENTS[e.kind], pricePct: e.price_pct, demand: e.demand, endsAt: e.ends_at },
                cells: COLUMNS.map((itemId, i) => {
                    const m = market(s, itemId, "", now);
                    return {
                        itemId, price: m.base, demand: m.stars, basePrice: s.price[i], baseDemand: s.demand[i],
                        now: m.price, clients: Math.floor(m.clients), full: Math.round(m.full), groups: m.others
                    };
                })
            };
        })
    };
}

const whole = (value, min, max, label) => {
    const n = Number(value);
    if (!Number.isInteger(n) || n < min || n > max) throw new IllegalError(`${label} : nombre entier entre ${min} et ${max}.`);
    return n;
};

// cells : [{ itemId, price, demand }] d'un secteur
function setCells({ sector: sectorId, cells, staffId }) {
    const sector = sectorOf(sectorId);
    return transaction(() => {
        const changed = [];
        for (const c of Array.isArray(cells) ? cells : []) {
            const col = COLUMNS.indexOf(String(c?.itemId));
            if (col < 0) continue;
            const label = `${sector.name}, ${getItem(COLUMNS[col]).drug}`;
            const price = whole(c.price, 1, 100_000, `${label} (prix)`);
            const demand = whole(c.demand, 1, 5, `${label} (demande)`);
            const m = market(sector, COLUMNS[col]);
            if (price === m.base && demand === m.stars) continue;
            db.prepare(`INSERT INTO street_cells (sector, item_id, price, demand) VALUES (?, ?, ?, ?)
                ON CONFLICT(sector, item_id) DO UPDATE SET price = excluded.price, demand = excluded.demand`).run(sector.id, COLUMNS[col], price, demand);
            changed.push(`${label} : ${price} $, demande ${demand}/5`);
        }
        if (changed.length) illegal.log("street_prices", { actorId: staffId, note: changed.join(" · ") });
        return changed;
    });
}

function setEvent({ sector: sectorId, kind, label = "", pricePct = 0, demand = 0, minutes, staffId, now = Date.now() }) {
    const sector = sectorOf(sectorId);
    if (!EVENTS[kind]) throw new IllegalError("Type d'événement inconnu.");
    const text = String(label || "").trim().slice(0, 60);
    const pct = whole(pricePct, -70, 200, "Prix (%)");
    const delta = whole(demand, -5, 5, "Demande");
    const length = whole(minutes, 1, 7 * 24 * 60, "Durée (minutes)");
    db.prepare(`INSERT OR REPLACE INTO street_events (sector, kind, label, price_pct, demand, ends_at, by_id) VALUES (?, ?, ?, ?, ?, ?, ?)`)
        .run(sector.id, kind, text, pct, delta, now + length * 60_000, String(staffId));
    const sign = (n) => (n > 0 ? `+${n}` : String(n));
    const note = `${sector.name} · ${text || EVENTS[kind]} · prix ${sign(pct)} %, demande ${sign(delta)}, ${length} min`;
    illegal.log("street_event", { actorId: staffId, note });
    return note;
}

function endEvent({ sector: sectorId, staffId }) {
    const sector = sectorOf(sectorId);
    if (!db.prepare("DELETE FROM street_events WHERE sector = ?").run(sector.id).changes) throw new IllegalError("Aucun événement dans ce secteur.");
    illegal.log("street_event_end", { actorId: staffId, note: sector.name });
    return sector.name;
}

module.exports = {
    SEARCH_MS, DEAL_MS, ALERT_AFTER, ALERT_MS, COLUMNS, SECTORS, sectors, market, cleanSpot, start, state, finish, cancel, policeOnDuty, alertsFor,
    recentSales, staffView, setCells, setEvent, endEvent
};
