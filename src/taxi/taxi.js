// =========================================
// RYDEME — la compagnie de taxi : commandes, courses, tarifs, classement des chauffeurs
// -----------------------------------------
// Distance : par la route, en vrais mètres de GTA 6 (roads.js). Le serveur la recalcule toujours.
// Prix : prise en charge + prix au km, avec un minimum. Fixé par la direction, annoncé avant la course.
//
// Une course, étape par étape :
//   pending    commandée sur l'app Rydeme, tous les chauffeurs en service la voient
//   accepted   un chauffeur l'a prise, il est en route vers le client
//   arrived    il est au point de départ
//   started    le client est à bord (une course créée au compteur du chauffeur commence ici)
//   billed     arrivée : le client a sa facture (src/farm/invoices.js)
//   paid       payée : l'argent est dans la caisse, et la part du chauffeur sur son compte Buckme
//   cancelled  annulée, avec la raison dans « reason »
//
// Chauffeurs : ils prennent leur service depuis la tablette. Plus en jeu ou plus dans
// l'entreprise = plus en service, et la course qu'ils n'ont pas commencée repart en attente.
// Classement : sur les courses payées seulement (semaine : du lundi, heure de Paris).
// =========================================

const { db, transaction } = require("../database/db");
const bank = require("../economy/bank");
const company = require("../company/company");
const jobs = require("../company/jobs");
const inv = require("../inventory/inventory");
const invoices = require("../farm/invoices");
const vehicles = require("../dealership/vehicles");
const presence = require("../session/presence");
const trade = require("../trade/trade");
const { weekStart, monthStart } = require("../planning/dates");
const roads = require("./roads");

const { CompanyError } = company;
const SECTOR = "taxi";
const MIN_METERS = 100;
const SPOT_NAME_MAX = 60;
const NOTE_MAX = 120;
const WAIT_MS = 20 * 60_000;            // sans chauffeur au bout de 20 min, la commande s'annule
const RIDE_MS = 3 * 60 * 60_000;        // une course oubliée se ferme au bout de 3 h

const FARES = {
    base: { label: "Prise en charge", value: 10, min: 0, max: 1_000 },
    per_km: { label: "Prix au km", value: 12, min: 1, max: 1_000 },
    minimum: { label: "Prix minimum", value: 20, min: 1, max: 5_000 },
    share: { label: "Part du chauffeur", value: 40, min: 0, max: 90 }     // % du prix payé
};
const OPEN = "('accepted', 'arrived', 'started')";     // courses qu'un chauffeur a en main

db.exec(`
    CREATE TABLE IF NOT EXISTS taxi_fares (
        company_id INTEGER NOT NULL,
        key        TEXT NOT NULL,
        value      INTEGER NOT NULL,
        PRIMARY KEY (company_id, key)
    );
    CREATE TABLE IF NOT EXISTS taxi_duty (
        discord_id TEXT PRIMARY KEY,
        company_id INTEGER NOT NULL,
        vehicle_id INTEGER,                            -- NULL : véhicule non précisé
        since      INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS taxi_rides (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        company_id  INTEGER NOT NULL,
        client_id   TEXT NOT NULL,
        driver_id   TEXT,
        source      TEXT NOT NULL,                     -- app | driver (créée par le chauffeur)
        start_spot  TEXT NOT NULL,                     -- { x, y, name }
        end_spot    TEXT NOT NULL,
        meters      INTEGER NOT NULL,
        line        TEXT NOT NULL,                     -- [[x, y], …] le trajet sur la carte
        price       INTEGER NOT NULL,                  -- $
        note        TEXT NOT NULL DEFAULT '',
        car         TEXT NOT NULL DEFAULT '',          -- { label, color, plate } ou vide
        status      TEXT NOT NULL,
        reason      TEXT NOT NULL DEFAULT '',
        invoice_id  INTEGER UNIQUE,
        share       INTEGER NOT NULL DEFAULT 0,        -- $ : part du chauffeur, prévue puis versée
        stars       INTEGER,                           -- note du client, 1 à 5
        created_at  INTEGER NOT NULL,
        step_at     INTEGER NOT NULL,                  -- début de l'étape en cours
        closed_at   INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS idx_taxi_rides_company ON taxi_rides(company_id, status);
    CREATE INDEX IF NOT EXISTS idx_taxi_rides_client ON taxi_rides(client_id, id);
    CREATE INDEX IF NOT EXISTS idx_taxi_rides_driver ON taxi_rides(driver_id, status);
`);

/* ---------- Accès ---------- */

function requireTaxi(a) {
    if (a.company.sector !== SECTOR) throw new CompanyError("Réservé à la compagnie de taxi.");
    return a;
}
const requireWorker = (actorId, companyId) => requireTaxi(trade.requireWorker(actorId, companyId));
const requireLead = (actorId, companyId) => requireTaxi(trade.requireLead(actorId, companyId));

// Rydeme est unique en ville
const theCompany = () => db.prepare("SELECT * FROM rp_companies WHERE sector = ? ORDER BY id LIMIT 1").get(SECTOR) || null;
function requireOpenCompany() {
    const c = theCompany();
    if (!c) throw new CompanyError("Rydeme n'a pas encore ouvert en ville.");
    if (!c.is_open) throw new CompanyError(`${c.name} est fermé pour le moment.`);
    return c;
}

/* ---------- Tarifs ---------- */

function fares(companyId) {
    const own = new Map(db.prepare("SELECT key, value FROM taxi_fares WHERE company_id = ?").all(Number(companyId)).map((r) => [r.key, r.value]));
    return Object.fromEntries(Object.entries(FARES).map(([key, f]) => [key, own.get(key) ?? f.value]));
}

function setFares({ actorId, companyId, values }) {
    const a = requireLead(actorId, companyId);
    return transaction(() => {
        const now = fares(a.company.id);
        const changed = [];
        for (const [key, f] of Object.entries(FARES)) {
            const raw = values?.[key];
            if (raw === undefined) continue;
            const n = raw === null || raw === "" ? NaN : Number(raw);
            if (!Number.isInteger(n) || n < f.min || n > f.max) throw new CompanyError(`${f.label} : nombre entier entre ${f.min} et ${f.max}.`);
            if (n === now[key]) continue;
            db.prepare("INSERT INTO taxi_fares (company_id, key, value) VALUES (?, ?, ?) ON CONFLICT(company_id, key) DO UPDATE SET value = excluded.value").run(a.company.id, key, n);
            changed.push(`${f.label} : ${n} ${key === "share" ? "%" : "$"}`);
        }
        if (changed.length) company.log(a.company.id, "prices", { actorId, note: changed.join(", ") });
        return changed;
    });
}

const priceOf = (meters, f) => Math.max(f.minimum, Math.round(f.base + f.per_km * meters / 1000));

/* ---------- Trajet ---------- */

function cleanSpot(spot, what) {
    const place = (v) => {
        if (typeof v !== "number" || !(v >= 0 && v <= 1024)) throw new CompanyError(`Choisis ${what} sur la carte.`);
        return Math.round(v * 100) / 100;
    };
    return { x: place(spot?.x), y: place(spot?.y), name: String(spot?.name || "").replace(/\s+/g, " ").trim().slice(0, SPOT_NAME_MAX) || "Point GPS" };
}

function trip(c, from, to) {
    const start = cleanSpot(from, "le départ");
    const end = cleanSpot(to, "la destination");
    const found = roads.route(start, end);
    if (!found) throw new CompanyError("Aucune route ne va jusque-là : choisis un point plus près d'une route.");
    if (found.meters < MIN_METERS) throw new CompanyError("C'est à deux pas : vas-y à pied.");
    return { from: start, to: end, meters: found.meters, line: found.line, price: priceOf(found.meters, fares(c.id)) };
}

/* ---------- Chauffeurs en service ---------- */

const isMember = (discordId, companyId) => company.membershipOf(discordId)?.company.id === Number(companyId);

function carOf(discordId, vehicleId) {
    if (!vehicleId) return null;
    const v = vehicles.getVehicle(vehicleId);
    if (!v || (v.owner_id !== String(discordId) && !vehicles.holdsKey(discordId, v.id))) return null;
    return { label: v.model_name, color: v.color, plate: v.plate };
}

const onDuty = (companyId) => db.prepare("SELECT * FROM taxi_duty WHERE company_id = ? ORDER BY since").all(Number(companyId));

function setStatus(ride, status, { reason = "", closed = false } = {}) {
    const now = Date.now();
    db.prepare("UPDATE taxi_rides SET status = ?, reason = ?, step_at = ?, closed_at = ? WHERE id = ?").run(status, reason, now, closed ? now : 0, ride.id);
}
const release = (rideId) => db.prepare("UPDATE taxi_rides SET status = 'pending', driver_id = NULL, car = '', step_at = ? WHERE id = ?").run(Date.now(), rideId);

// Remet tout d'aplomb avant chaque lecture ou action (jamais dans une transaction) :
// chauffeurs partis, commandes sans réponse, courses oubliées, entreprise fermée pour de bon.
function settle(now = Date.now()) {
    for (const d of db.prepare("SELECT * FROM taxi_duty").all()) {
        if (!isMember(d.discord_id, d.company_id) || !presence.isActive(d.discord_id, now)) db.prepare("DELETE FROM taxi_duty WHERE discord_id = ?").run(d.discord_id);
    }
    for (const r of db.prepare(`SELECT * FROM taxi_rides WHERE status = 'pending' OR status IN ${OPEN}`).all()) {
        const c = company.getCompany(r.company_id);
        if (c?.sector !== SECTOR) setStatus(r, "cancelled", { reason: "La compagnie a fermé.", closed: true });
        else if (r.status === "pending") {
            if (now - r.step_at > WAIT_MS) setStatus(r, "cancelled", { reason: "Aucun chauffeur n'était libre.", closed: true });
        } else if (r.status === "started") {
            if (!isMember(r.driver_id, r.company_id) || now - r.step_at > RIDE_MS) setStatus(r, "cancelled", { reason: "La course n'a pas été terminée.", closed: true });
        } else if (!db.prepare("SELECT 1 FROM taxi_duty WHERE discord_id = ? AND company_id = ?").get(r.driver_id, r.company_id)) release(r.id);
    }
}

const rideInHand = (driverId) => db.prepare(`SELECT * FROM taxi_rides WHERE driver_id = ? AND status IN ${OPEN}`).get(String(driverId)) || null;

function setDuty({ actorId, companyId, on, vehicleId = null }) {
    const a = requireWorker(actorId, companyId);
    settle();
    const id = String(actorId);
    if (!on) {
        if (rideInHand(id)) throw new CompanyError("Termine ou rends ta course avant de quitter ton service.");
        db.prepare("DELETE FROM taxi_duty WHERE discord_id = ?").run(id);
        return { on: false, opened: false };
    }
    if (vehicleId && !carOf(id, vehicleId)) throw new CompanyError("Il te faut une clé de ce véhicule.");
    // Le premier chauffeur ouvre la compagnie : sinon aucun client ne pourrait commander
    const opened = !a.company.is_open;
    if (opened) jobs.setOpen(id, a.company.id, true);
    db.prepare(`INSERT INTO taxi_duty (discord_id, company_id, vehicle_id, since) VALUES (?, ?, ?, ?)
        ON CONFLICT(discord_id) DO UPDATE SET company_id = excluded.company_id, vehicle_id = excluded.vehicle_id`)
        .run(id, a.company.id, vehicleId ? Number(vehicleId) : null, Date.now());
    return { on: true, opened };
}

/* ---------- Ce qu'on montre d'une course ---------- */

const phoneOf = (discordId) => bank.getPlayer(discordId)?.phone_number || "";

function rating(driverId) {
    const r = db.prepare("SELECT AVG(stars) AS mean, COUNT(stars) AS n FROM taxi_rides WHERE driver_id = ? AND stars IS NOT NULL").get(String(driverId));
    return r.n ? { stars: Math.round(r.mean * 10) / 10, count: r.n } : null;
}

// full : avec le trajet et les numéros (la course du joueur lui-même, ou celles à prendre)
function rideOut(r, { full = false } = {}) {
    const out = {
        id: r.id, source: r.source, status: r.status, reason: r.reason, from: JSON.parse(r.start_spot), to: JSON.parse(r.end_spot), meters: r.meters, price: r.price,
        note: r.note, client: company.nameOf(r.client_id) || "Inconnu", driver: r.driver_id ? company.nameOf(r.driver_id) || "Ancien chauffeur" : "",
        share: r.share, stars: r.stars, createdAt: r.created_at, stepAt: r.step_at, closedAt: r.closed_at || null
    };
    if (!full) return out;
    return { ...out, line: JSON.parse(r.line), car: r.car ? JSON.parse(r.car) : null, clientPhone: phoneOf(r.client_id), driverPhone: r.driver_id ? phoneOf(r.driver_id) : "", rating: r.driver_id ? rating(r.driver_id) : null };
}

function insertRide(c, t, { clientId, driverId = null, source, note = "", car = null, status }) {
    const now = Date.now();
    return Number(db.prepare(`INSERT INTO taxi_rides (company_id, client_id, driver_id, source, start_spot, end_spot, meters, line, price, note, car, status, created_at, step_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(c.id, String(clientId), driverId, source, JSON.stringify(t.from), JSON.stringify(t.to), t.meters, JSON.stringify(t.line), t.price, note, car ? JSON.stringify(car) : "", status, now, now).lastInsertRowid);
}
const getRide = (id) => db.prepare("SELECT * FROM taxi_rides WHERE id = ?").get(Number(id)) || null;

// Une commande ou une course encore ouverte de ce client
const current = (clientId) => db.prepare(`SELECT * FROM taxi_rides WHERE client_id = ? AND (status = 'pending' OR status IN ${OPEN}) ORDER BY id DESC`).get(String(clientId)) || null;
const samePrice = (t, total) => {
    if (total !== undefined && Number(total) !== t.price) throw new CompanyError("Le tarif vient de changer : vérifie le nouveau prix.");
};

/* ---------- Côté client (app Rydeme) ---------- */

function quote({ from, to }) {
    return trip(requireOpenCompany(), from, to);
}

// total : le prix vu à l'écran
function order({ clientId, from, to, note, total }) {
    const id = String(clientId);
    if (!inv.getCharacter(id)) throw new CompanyError("Il te faut un personnage pour commander.");
    settle();
    const c = requireOpenCompany();
    const drivers = onDuty(c.id);
    if (drivers.some((d) => d.discord_id === id)) throw new CompanyError("Tu es en service : quitte ton service pour commander une course.");
    if (!drivers.length) throw new CompanyError("Aucun chauffeur en service pour le moment.");
    if (current(id)) throw new CompanyError("Tu as déjà une course en cours.");
    if (db.prepare("SELECT 1 FROM taxi_rides WHERE client_id = ? AND source = 'app' AND status = 'billed'").get(id)) throw new CompanyError("Paie d'abord ta dernière course.");
    const t = trip(c, from, to);
    samePrice(t, total);
    const rideId = insertRide(c, t, { clientId: id, source: "app", note: String(note || "").replace(/\s+/g, " ").trim().slice(0, NOTE_MAX), status: "pending" });
    return { ride: rideOut(getRide(rideId)), driverIds: drivers.map((d) => d.discord_id) };
}

function ownRide(clientId, rideId) {
    const r = getRide(rideId);
    if (!r || r.client_id !== String(clientId)) throw new CompanyError("Course introuvable.");
    return r;
}

function cancelByClient({ clientId, rideId }) {
    settle();
    const r = ownRide(clientId, rideId);
    if (r.status === "started") throw new CompanyError("Tu es déjà à bord : vois avec ton chauffeur.");
    if (!["pending", "accepted", "arrived"].includes(r.status)) throw new CompanyError("Cette course est déjà close.");
    setStatus(r, "cancelled", { reason: "Annulée par le client.", closed: true });
    return { ride: rideOut(getRide(r.id)), driverId: r.driver_id };
}

function pay({ clientId, rideId }) {
    const r = ownRide(clientId, rideId);
    if (r.status !== "billed") throw new CompanyError(r.status === "paid" ? "Cette course est déjà payée." : "Cette course n'est pas à payer.");
    invoices.pay({ discordId: clientId, invoiceId: r.invoice_id, method: "buckme" });
    return { ride: rideOut(getRide(r.id)), driverId: r.driver_id };
}

function rate({ clientId, rideId, stars }) {
    const r = ownRide(clientId, rideId);
    const n = Number(stars);
    if (!Number.isInteger(n) || n < 1 || n > 5) throw new CompanyError("Donne une note de 1 à 5 étoiles.");
    if (r.status !== "paid") throw new CompanyError("Tu pourras noter la course une fois payée.");
    if (r.stars) throw new CompanyError("Tu as déjà noté cette course.");
    db.prepare("UPDATE taxi_rides SET stars = ? WHERE id = ?").run(n, r.id);
    return { stars: n };
}

function wallet(discordId) {
    const account = invoices.payOptions(discordId).accounts.find((a) => a.key === "buckme");
    return account ? { balance: account.balance, frozen: account.frozen } : null;
}

// Ce que l'app Rydeme affiche
function clientView(discordId) {
    settle();
    const id = String(discordId);
    const c = theCompany();
    const now = current(id);
    const { share, ...shown } = c ? fares(c.id) : {};
    return {
        company: c ? { name: c.name, open: Boolean(c.is_open) } : null,
        drivers: c ? onDuty(c.id).length : 0,
        fares: c ? shown : null,
        noteMax: NOTE_MAX,
        ride: now ? rideOut(now, { full: true }) : null,
        past: db.prepare(`SELECT * FROM taxi_rides WHERE client_id = ? AND status IN ('billed', 'paid', 'cancelled') ORDER BY status = 'billed' DESC, id DESC LIMIT 20`).all(id).map((r) => rideOut(r)),
        wallet: wallet(id)
    };
}

/* ---------- Côté chauffeur (tablette) ---------- */

function requireDuty(a, actorId) {
    settle();
    const d = db.prepare("SELECT * FROM taxi_duty WHERE discord_id = ? AND company_id = ?").get(String(actorId), a.company.id);
    if (!d) throw new CompanyError("Prends d'abord ton service.");
    if (rideInHand(actorId)) throw new CompanyError("Termine d'abord ta course en cours.");
    return d;
}

function rideOf(a, rideId) {
    const r = getRide(rideId);
    if (!r || r.company_id !== a.company.id) throw new CompanyError("Course introuvable.");
    return r;
}

function driverQuote({ actorId, companyId, from, to }) {
    return trip(requireWorker(actorId, companyId).company, from, to);
}

// Au compteur : le client est déjà dans la voiture, le chauffeur choisit le trajet
function startAtMeter({ actorId, companyId, clientId, from, to, total }) {
    const a = requireWorker(actorId, companyId);
    const client = String(clientId || "");
    if (!client || client === String(actorId)) throw new CompanyError("Choisis le client (pas toi-même).");
    if (!inv.getCharacter(client)) throw new CompanyError("Ce client n'a pas de personnage.");
    const d = requireDuty(a, actorId);
    if (current(client)) throw new CompanyError("Ce client a déjà une course en cours.");
    const t = trip(a.company, from, to);
    samePrice(t, total);
    const id = insertRide(a.company, t, { clientId: client, driverId: String(actorId), source: "driver", car: carOf(actorId, d.vehicle_id), status: "started" });
    return { ride: rideOut(getRide(id)), clientId: client };
}

function accept({ actorId, companyId, rideId }) {
    const a = requireWorker(actorId, companyId);
    const d = requireDuty(a, actorId);
    const r = rideOf(a, rideId);
    if (r.status !== "pending") throw new CompanyError(r.status === "cancelled" ? "Le client a annulé." : "Un autre chauffeur a pris cette course.");
    if (r.client_id === String(actorId)) throw new CompanyError("C'est ta propre commande : laisse-la à un collègue.");
    const car = carOf(actorId, d.vehicle_id);
    db.prepare("UPDATE taxi_rides SET status = 'accepted', driver_id = ?, car = ?, step_at = ? WHERE id = ?").run(String(actorId), car ? JSON.stringify(car) : "", Date.now(), r.id);
    return { ride: rideOut(getRide(r.id), { full: true }), clientId: r.client_id };
}

// Étape suivante de MA course. op : arrive | start | finish | release
const STEPS = {
    arrive: { from: ["accepted"], to: "arrived" },
    start: { from: ["accepted", "arrived"], to: "started" },
    finish: { from: ["started"], to: "billed" },
    release: { from: ["accepted", "arrived"], to: "pending" }
};
const isStep = (op) => Object.hasOwn(STEPS, op);

function step({ actorId, companyId, rideId, op }) {
    const a = requireWorker(actorId, companyId);
    settle();
    const r = rideOf(a, rideId);
    if (r.driver_id !== String(actorId)) throw new CompanyError("Cette course n'est pas la tienne.");
    const s = STEPS[op];
    if (!s.from.includes(r.status)) throw new CompanyError("Cette course n'en est pas là.");
    if (op === "release") release(r.id);
    else if (op === "finish") bill(a, r);
    else setStatus(r, s.to);
    return { ride: rideOut(getRide(r.id)), clientId: r.client_id };
}

function bill(a, r) {
    if (!inv.getCharacter(r.client_id)) {
        setStatus(r, "cancelled", { reason: "Le client n'a plus de personnage.", closed: true });
        return;
    }
    const [from, to] = [JSON.parse(r.start_spot), JSON.parse(r.end_spot)];
    const km = (r.meters / 1000).toLocaleString("fr-FR", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
    // Le patron n'a pas de part : la caisse est la sienne
    const share = r.driver_id === a.company.boss_id ? 0 : Math.floor(r.price * fares(a.company.id).share / 100);
    transaction(() => {
        const invoice = invoices.issue({
            company: a.company, actorId: r.driver_id, buyer: r.client_id, totalDollars: r.price, note: `Course de ${km} km`,
            lines: [{ itemId: "taxi", name: `Course : ${from.name} → ${to.name}`, quantity: 1, price: r.price }]
        });
        setStatus(r, "billed");
        db.prepare("UPDATE taxi_rides SET invoice_id = ?, share = ? WHERE id = ?").run(invoice.id, share, r.id);
    });
}

// Le chauffeur (la sienne) ou la direction : client absent, erreur, facture jamais payée…
function cancelByTeam({ actorId, companyId, rideId }) {
    const a = requireWorker(actorId, companyId);
    settle();
    const r = rideOf(a, rideId);
    if (!a.isLead && r.driver_id !== String(actorId)) throw new CompanyError("Seuls le chauffeur et la direction peuvent annuler cette course.");
    if (["paid", "cancelled"].includes(r.status)) throw new CompanyError("Cette course est déjà close.");
    if (r.status === "billed") invoices.cancel({ actorId, companyId, invoiceId: r.invoice_id });
    else setStatus(r, "cancelled", { reason: "Annulée par Rydeme.", closed: true });
    return { ride: rideOut(getRide(r.id)), clientId: r.client_id };
}

/* ---------- Factures ---------- */

const billedBy = (invoice) => db.prepare("SELECT * FROM taxi_rides WHERE invoice_id = ? AND status = 'billed'").get(invoice.id);

// Payée (même transaction) : la part du chauffeur part de la caisse vers son compte Buckme.
// Sans compte, compte plein ou chauffeur parti : elle reste dans la caisse.
function paid(invoice) {
    const r = billedBy(invoice);
    if (!r) return;
    setStatus(r, "paid", { closed: true });
    const c = company.getCompany(r.company_id);
    const row = bank.getPlayer(r.driver_id);
    const target = row?.buckme_unlocked ? { kind: "player", row } : null;
    // La taxe de l'État vient de sortir : la part ne dépasse jamais ce qui reste en caisse
    const share = Math.min(r.share, c ? Math.floor(invoices.balanceOf(c.id) / 100) : 0);
    const cents = share * 100;
    if (cents && c && target && isMember(r.driver_id, c.id) && !bank.ceilingError(target, cents)) {
        invoices.moveFunds(c.id, -cents, "wage", `Part de ${company.nameOf(r.driver_id) || "chauffeur"}, course n° ${r.id}`, r.driver_id);
        bank.applyMovement(target, cents, { type: "farm", label: `Course ${c.name}`, counterpartName: c.name, note: `Course n° ${r.id}`, byId: r.driver_id });
        if (share !== r.share) db.prepare("UPDATE taxi_rides SET share = ? WHERE id = ?").run(share, r.id);
    } else if (r.share) db.prepare("UPDATE taxi_rides SET share = 0 WHERE id = ?").run(r.id);
}

function cancelled(invoice) {
    const r = billedBy(invoice);
    if (r) setStatus(r, "cancelled", { reason: "Facture annulée.", closed: true });
}

invoices.onInvoice({ paid, cancelled });

/* ---------- Classement ---------- */

const PERIODS = { week: weekStart, month: monthStart, all: () => 0 };

function driverStats(companyId, since) {
    return db.prepare(`SELECT driver_id AS id, COUNT(*) AS rides, SUM(meters) AS meters, SUM(price) AS total, SUM(share) AS earned, AVG(stars) AS stars, COUNT(stars) AS votes
        FROM taxi_rides WHERE company_id = ? AND status = 'paid' AND closed_at >= ? GROUP BY driver_id`).all(Number(companyId), since)
        .map((s) => ({ ...s, stars: s.votes ? Math.round(s.stars * 10) / 10 : null }));
}

// Du meilleur au moins bon : ce qu'il rapporte, puis le nombre de courses, puis la note
const better = (a, b) => b.total - a.total || b.rides - a.rides || (b.stars || 0) - (a.stars || 0);

function board(c, period, now = Date.now()) {
    const stats = driverStats(c.id, PERIODS[period](now));
    const team = [c.boss_id, ...company.getEmployees(c.id).map((e) => e.discord_id)];
    const idle = team.filter((id) => !stats.some((s) => s.id === id)).map((id) => ({ id, rides: 0, meters: 0, total: 0, earned: 0, stars: null, votes: 0 }));
    return [...stats, ...idle].sort(better).map((s) => ({ ...s, name: company.nameOf(s.id) || "Ancien chauffeur", boss: s.id === c.boss_id, gone: !team.includes(s.id) }));
}

function ranking({ actorId, companyId }) {
    const { company: c } = requireLead(actorId, companyId);
    const now = Date.now();
    return Object.fromEntries(Object.keys(PERIODS).map((p) => [p, board(c, p, now)]));
}

/* ---------- Ce que la tablette affiche ---------- */

const waitingFor = (companyId) => db.prepare("SELECT COUNT(*) AS n FROM taxi_rides WHERE company_id = ? AND status = 'pending'").get(Number(companyId)).n;

// Pour l'accueil de la tablette : courses à prendre et, pour la direction, le meilleur de la semaine
function summary(a) {
    if (a.company.sector !== SECTOR) return null;
    settle();
    const best = a.isLead ? driverStats(a.company.id, weekStart()).sort(better)[0] : null;
    return {
        waiting: waitingFor(a.company.id),
        best: best ? { name: company.nameOf(best.id) || "Ancien chauffeur", rides: best.rides, total: best.total } : null
    };
}

function workView(actorId, companyId) {
    const a = requireWorker(actorId, companyId);
    settle();
    const id = String(actorId);
    const c = a.company;
    const duty = onDuty(c.id);
    const mine = duty.find((d) => d.discord_id === id);
    const hand = rideInHand(id);
    const list = (where, ...args) => db.prepare(`SELECT * FROM taxi_rides WHERE company_id = ? AND ${where}`).all(c.id, ...args);
    const blank = { rides: 0, meters: 0, total: 0, earned: 0, stars: null, votes: 0 };
    return {
        now: Date.now(), isLead: a.isLead,
        fares: fares(c.id), limits: a.isLead ? Object.entries(FARES).map(([key, f]) => ({ key, ...f })) : null,
        duty: { on: Boolean(mine), vehicleId: mine?.vehicle_id || null },
        cars: vehicles.mine(id).map((v) => ({ id: v.id, label: v.label, plate: v.plate, modelId: v.modelId, category: v.category })),
        drivers: duty.map((d) => ({ id: d.discord_id, name: company.nameOf(d.discord_id) || "Inconnu", car: carOf(d.discord_id, d.vehicle_id), busy: Boolean(rideInHand(d.discord_id)) })),
        ride: hand ? rideOut(hand, { full: true }) : null,
        waiting: list("status = 'pending' ORDER BY id LIMIT 20").map((r) => rideOut(r, { full: true })),
        // La direction voit toutes les courses, un chauffeur les siennes
        others: a.isLead ? list(`status IN ${OPEN} AND driver_id != ? ORDER BY id`, id).map((r) => rideOut(r)) : [],
        past: (a.isLead ? list("status IN ('billed', 'paid', 'cancelled') ORDER BY status = 'billed' DESC, id DESC LIMIT 40")
            : list("status IN ('billed', 'paid', 'cancelled') AND driver_id = ? ORDER BY status = 'billed' DESC, id DESC LIMIT 40", id)).map((r) => ({ ...rideOut(r), mine: r.driver_id === id })),
        me: { ...blank, ...driverStats(c.id, weekStart()).find((s) => s.id === id) }
    };
}

module.exports = {
    SECTOR, FARES, WAIT_MS, isStep, fares, setFares, quote, order, cancelByClient, pay, rate, clientView,
    setDuty, driverQuote, startAtMeter, accept, step, cancelByTeam, ranking, summary, waitingFor, workView, onDuty
};
