// =========================================
// CONTACTS : cambriolages et vols de véhicules
// -----------------------------------------
// Un contact est un objet : un numéro qu'on achète en RP. Tant qu'on l'a sur soi, on peut
// lui envoyer de l'argent (liquide), et il donne un coup au hasard :
//   Tito   un logement de Vice City ou Vice Beach : le cambriolage se joue dans heist.js
//   Marla  un véhicule à voler (moyenne gamme ou luxe), garé quelque part, à livrer à un garage
// GTA Online n'a pas d'intérieur à soi : le joueur est VRAIMENT devant (sinon sanction du staff),
// et le panel raconte le reste.
//
// Vol de véhicule :
//   1. begin    sur place ; 2. door (portière) puis wires (fils), un mini-jeu à chaque fois
//   3. luxe : un traceur donne la destination au VDPD toutes les PING_MS, sauf si on le grille
//   4. deliver  au garage indiqué, dans les temps, et pas plus vite que la route ne le permet
// Le prix de vente n'est jamais annoncé : il dépend du modèle, de l'état et du traceur.
// Lieux (repérés sur la vue aérienne de la carte) : targets.json.
// =========================================

const { db, transaction } = require("../database/db");
const inv = require("../inventory/inventory");
const { getItem } = require("../inventory/catalogue");
const vehicles = require("../dealership/vehicles");
const { MODELS, getModel, labelOf } = require("../dealership/models");
const illegal = require("../illegal/illegal");
const npcFund = require("../npc/fund");
const heist = require("./heist");
const { HOMES, placeOf } = require("./places");
const { MIN, HANDGUNS, SMASHERS } = require("./rules");
const { spots: SPOTS, buyers: BUYERS } = require("./targets.json");

const { IllegalError, nameOf, getSetting } = illegal;

const CONTACTS = {
    home: { item: "contact_cambriolage", name: "Tito", tiers: { home: "tip_home" } },
    car: { item: "contact_vehicules", name: "Marla", tiers: { mid: "tip_car_mid", lux: "tip_car_lux" } }
};
// Modèles visés, et part du prix neuf versée à la livraison (base + pct du prix), en $
const TIERS = {
    mid: { categories: ["berline", "coupe", "suv", "muscle", "sportive", "pickup", "compacte"], price: [22_000, 80_000], base: 600, pct: 0.05 },
    lux: { categories: ["sportive", "supercar", "coupe", "suv", "berline"], price: [105_000, 750_000], base: 4_500, pct: 0.018 }
};
// Teinte de la carrosserie dans les mini-jeux, sans plus
const COLORS = ["noir", "blanc", "gris", "rouge", "bleu", "jaune", "vert", "orange", "rose", "violet"];

const CAR_MS = 25 * MIN;        // du début du vol à la livraison
const PING_MS = 2 * MIN;        // le traceur d'un véhicule de luxe
const ALERT_MS = 10 * MIN;
const SLIP_MS = 20_000;         // un geste raté attire l'attention
const MARGIN_MS = 300;
const TRACKER_CUT = 0.6;        // traceur encore actif à la livraison : l'acheteur prend sa marge
const UNIT_M = 31.6;            // une unité de la carte, en mètres
const FASTEST = 32;             // m/s à vol d'oiseau : personne ne livre plus vite

// alarm : dans combien de temps le vol est signalé, une fois la portière ouverte
const DOOR = [
    { id: "pick", name: "Crocheter la serrure", tools: ["crochet"], only: "mid", game: "lock", min: 5_000, pass: 40, alarm: 150_000, breaks: (s) => (s < 50 ? 1 : 0.3) },
    { id: "hack", name: "Copier la clé sans contact", tools: ["boitier_piratage"], use: 1, only: "lux", game: "hack", min: 7_000, pass: 40, alarm: 150_000 },
    { id: "glass", name: "Casser la vitre", tools: [...SMASHERS, "pied_de_biche", ...HANDGUNS], toolText: "Marteau, pied-de-biche, batte ou arme de poing", game: "glass", min: 2_500, pass: 0, alarm: 20_000, damage: 15 }
];
const WIRES = [{ id: "wires", name: "Brancher les fils", tools: ["tournevis"], game: "wires", min: 5_000, pass: 40, breaks: () => 0.1 }];
const TRACKER = [{ id: "tracker", name: "Griller le traceur", tools: ["boitier_piratage"], use: 1, game: "hack", min: 7_000, pass: 40 }];
const STEPS = { door: DOOR, wires: WIRES, tracker: TRACKER };

db.exec(`
    CREATE TABLE IF NOT EXISTS contact_jobs (
        id         INTEGER PRIMARY KEY AUTOINCREMENT,
        kind       TEXT NOT NULL,                      -- home | car
        discord_id TEXT NOT NULL,
        tier       TEXT NOT NULL,                      -- home | mid | lux
        price      INTEGER NOT NULL,                   -- $ envoyés au contact
        at         INTEGER NOT NULL,
        expires_at INTEGER NOT NULL,                   -- open : fin de l'info ; running : fin de la livraison
        status     TEXT NOT NULL DEFAULT 'open',       -- open | running | done | lost | dropped
        started_at INTEGER NOT NULL DEFAULT 0,
        ended_at   INTEGER NOT NULL DEFAULT 0,
        earned     INTEGER NOT NULL DEFAULT 0,
        data       TEXT NOT NULL                       -- JSON : { place } ou le véhicule et son avancement
    );
    CREATE INDEX IF NOT EXISTS idx_contact_jobs ON contact_jobs(discord_id, kind, id DESC);
`);

const between = ([min, max], random) => min + random() * (max - min);
const pick = (list, random) => list[Math.floor(random() * list.length)];
const wrapInv = (fn) => {
    try {
        return fn();
    } catch (error) {
        if (error instanceof inv.InventoryError) throw new IllegalError(error.message);
        throw error;
    }
};

/* ---------- Lecture ---------- */

const parse = (row) => row && { ...row, data: JSON.parse(row.data) };
const byId = (id) => parse(db.prepare("SELECT * FROM contact_jobs WHERE id = ?").get(Number(id)));
const save = (j) => db.prepare("UPDATE contact_jobs SET status = ?, started_at = ?, ended_at = ?, expires_at = ?, earned = ?, data = ? WHERE id = ?")
    .run(j.status, j.started_at, j.ended_at, j.expires_at, j.earned, JSON.stringify(j.data), j.id);

// Le coup en cours avec ce contact (null si l'info a expiré ou si la livraison a échoué)
function currentOf(discordId, kind, now = Date.now()) {
    return parse(db.prepare(`SELECT * FROM contact_jobs WHERE discord_id = ? AND kind = ? AND status IN ('open', 'running') AND expires_at > ?
        ORDER BY id DESC LIMIT 1`).get(String(discordId), kind, now)) || null;
}
const spotOf = (j) => SPOTS.find((s) => s.id === j.data.spot);
const buyerOf = (j) => BUYERS.find((b) => b.id === j.data.buyer);
const travelMs = (j) => {
    const [a, b] = [spotOf(j), buyerOf(j)];
    return Math.max(45_000, Math.round((Math.hypot(a.x - b.x, a.y - b.y) * UNIT_M / FASTEST) * 1000));
};

/* ---------- Acheter une info ---------- */

function pickHome(now, random) {
    const reserved = new Set(db.prepare("SELECT data FROM contact_jobs WHERE kind = 'home' AND status = 'open' AND expires_at > ?").all(now).map((r) => JSON.parse(r.data).place));
    const free = HOMES.filter((h) => !reserved.has(h.id) && heist.statusOf(h, now) === "free");
    // Autant de maisons que de villas, même si la liste en compte moins
    const type = random() < 0.5 ? "home" : "villa";
    const list = free.filter((h) => h.type === type);
    return list.length || free.length ? pick(list.length ? list : free, random) : null;
}

function pickCar(tier, random) {
    const t = TIERS[tier];
    const model = pick(MODELS.filter((m) => t.categories.includes(m.category) && m.price >= t.price[0] && m.price <= t.price[1]), random);
    const spot = pick(SPOTS.filter((s) => s.tier === tier), random);
    const far = BUYERS.filter((b) => Math.hypot(b.x - spot.x, b.y - spot.y) > 25);
    const letters = "BCDFGHJKLMNPRSTVWXZ"; // sans voyelle : la plaque ne forme jamais un mot
    let plate;
    do plate = `${Array.from({ length: 3 }, () => letters[Math.floor(Math.random() * letters.length)]).join("")} ${String(Math.floor(Math.random() * 1000)).padStart(3, "0")}`;
    while (vehicles.plateTaken(plate));
    return {
        model: model.id, color: pick(COLORS, random), plate, spot: spot.id, buyer: pick(far, random).id,
        value: Math.round((t.base + model.price * t.pct) * between([0.85, 1.2], random)),
        care: 100, door: 0, engine: 0, alarmAt: 0, tracker: tier === "lux", trackerOff: 0, job: null
    };
}

function order({ discordId, kind, tier, now = Date.now(), random = Math.random }) {
    const c = Object.hasOwn(CONTACTS, kind) ? CONTACTS[kind] : null;
    if (!c || !Object.hasOwn(c.tiers, tier)) throw new IllegalError("Ce contact ne propose pas ça.");
    if (!inv.countOf(discordId, c.item)) throw new IllegalError(`Il te faut le numéro de ${c.name} sur toi.`);
    return transaction(() => {
        if (currentOf(discordId, kind, now)) throw new IllegalError(`Termine d'abord le coup que ${c.name} t'a donné.`);
        if (kind === "home") heist.checkFree(discordId, now, true);
        else {
            const last = db.prepare("SELECT started_at FROM contact_jobs WHERE discord_id = ? AND kind = 'car' AND started_at > 0 ORDER BY id DESC LIMIT 1").get(String(discordId));
            const wait = last ? last.started_at + getSetting("car_wait_player") * MIN - now : 0;
            if (wait > 0) throw new IllegalError(`Fais-toi oublier : prochain véhicule possible dans ${Math.ceil(wait / MIN)} min.`);
        }
        const price = getSetting(c.tiers[tier]);
        const home = kind === "home" ? pickHome(now, random) : null;
        if (kind === "home" && !home) throw new IllegalError(`${c.name} n'a rien pour toi en ce moment. Réessaie plus tard.`);
        if (price > 0) {
            wrapInv(() => inv.removeByItem(discordId, "argent", price, `${c.name} veut ${price.toLocaleString("fr-FR")} $ en liquide. Tu n'as pas assez sur toi.`));
            inv.logHistory(discordId, "contact_pay", "argent", price);
            npcFund.contrabandRaw(price);
        }
        const id = Number(db.prepare("INSERT INTO contact_jobs (kind, discord_id, tier, price, at, expires_at, data) VALUES (?, ?, ?, ?, ?, ?, ?)")
            .run(kind, String(discordId), tier, price, now, now + getSetting("tip_minutes") * MIN, JSON.stringify(home ? { place: home.id } : pickCar(tier, random))).lastInsertRowid);
        illegal.log("contact_pay", { actorId: discordId, amount: price, note: c.name });
        return byId(id);
    });
}

function running(discordId, kind, status, now) {
    const j = currentOf(discordId, kind, now);
    if (!j || j.status !== status) throw new IllegalError(status === "open" ? "Cette info n'est plus valable." : "Ce coup est terminé.");
    return j;
}

// Laisser tomber : l'argent envoyé est perdu
function abandon({ discordId, kind, now = Date.now() }) {
    return transaction(() => {
        const j = currentOf(discordId, kind, now);
        if (!j) throw new IllegalError("Tu n'as rien en cours.");
        Object.assign(j, { status: "dropped", ended_at: now });
        save(j);
        return j;
    });
}

/* ---------- Cambriolage : devant la porte ---------- */

function burgle({ discordId, now = Date.now(), random = Math.random }) {
    const j = running(discordId, "home", "open", now);
    const h = heist.start({ discordId, place: j.data.place, invited: true, now, random });
    save(Object.assign(j, { status: "done", started_at: now, ended_at: now }));
    return h;
}

/* ---------- Vol de véhicule ---------- */

function begin({ discordId, now = Date.now() }) {
    return transaction(() => {
        const j = running(discordId, "car", "open", now);
        Object.assign(j, { status: "running", started_at: now, expires_at: now + CAR_MS });
        save(j);
        illegal.log("car_start", { actorId: discordId, note: `${labelOf(getModel(j.data.model))}, ${spotOf(j).name}` });
        return j;
    });
}

const stepOf = (j) => (!j.data.door ? "door" : !j.data.engine ? "wires" : j.data.tracker && !j.data.trackerOff ? "tracker" : "");
const methodsOf = (j, step) => STEPS[step].filter((m) => !m.only || m.only === j.tier);
const toolOf = (discordId, m) => m.tools.find((id) => inv.countOf(discordId, id) > 0) || null;
const toolText = (m) => m.toolText || getItem(m.tools[0]).name;

function open({ discordId, method, now = Date.now() }) {
    return transaction(() => {
        const j = running(discordId, "car", "running", now);
        const step = stepOf(j);
        const m = step && methodsOf(j, step).find((x) => x.id === method);
        if (!m) throw new IllegalError("Ce n'est pas possible maintenant.");
        const tool = toolOf(discordId, m);
        if (!tool) throw new IllegalError(`Il te faut sur toi : ${toolText(m)}.`);
        if (m.use) {
            wrapInv(() => inv.removeByItem(discordId, tool, m.use));
            inv.logHistory(discordId, "heist_use", tool, m.use);
        }
        j.data.job = { at: now, method: m.id, tool };
        save(j);
        return { target: step, kind: "car", name: labelOf(getModel(j.data.model)), method: m.id, game: m.game, tool, color: j.data.color };
    });
}

// Fin du mini-jeu : { score } de 0 à 100. Renvoie { ok, step, broken }
function finish({ discordId, score, now = Date.now(), random = Math.random }) {
    return transaction(() => {
        const j = running(discordId, "car", "running", now);
        const d = j.data;
        const step = stepOf(j);
        const m = d.job && step && methodsOf(j, step).find((x) => x.id === d.job.method);
        if (!m) throw new IllegalError("Tu as lâché ce que tu faisais.");
        if (now < d.job.at + m.min - MARGIN_MS) throw new IllegalError("Pas si vite.");
        const s = Math.max(0, Math.min(100, Math.round(Number(score) || 0)));
        const out = { ok: s >= m.pass, step, broken: "" };
        if (m.breaks && random() < m.breaks(s) && inv.countOf(discordId, d.job.tool) > 0) {
            inv.removeByItem(discordId, d.job.tool, 1);
            inv.logHistory(discordId, "heist_use", d.job.tool, 1);
            out.broken = getItem(d.job.tool).name;
        }
        d.job = null;
        if (!out.ok) {
            // Portière qui résiste : un passant finit par appeler
            if (step !== "tracker") d.alarmAt = Math.max(now, (d.alarmAt || now + 150_000) - SLIP_MS);
        } else if (step === "door") {
            d.door = now;
            d.care -= (m.damage || 0) + Math.round((100 - s) / 10);
            d.alarmAt = Math.min(d.alarmAt || Infinity, now + m.alarm);
        } else if (step === "wires") {
            d.engine = now;
            d.care -= Math.round((100 - s) / 6);
        } else d.trackerOff = now;
        save(j);
        return out;
    });
}

function drop({ discordId, now = Date.now() }) {
    return transaction(() => {
        const j = running(discordId, "car", "running", now);
        j.data.job = null;
        save(j);
        return j;
    });
}

function deliver({ discordId, now = Date.now() }) {
    return transaction(() => {
        const j = running(discordId, "car", "running", now);
        const d = j.data;
        if (!d.engine) throw new IllegalError("Démarre d'abord le véhicule.");
        const early = d.engine + travelMs(j) - now;
        if (early > 0) throw new IllegalError(`Tu n'as pas pu arriver si vite. Fais la route en jeu, et reviens dans ${Math.ceil(early / 1000)} s.`);
        const hot = d.tracker && !d.trackerOff;
        const total = Math.max(1, Math.round(d.value * (d.care / 100) * (hot ? TRACKER_CUT : 1) * getSetting("heist_money") / 100));
        wrapInv(() => inv.addRaw(discordId, "argent", total));
        inv.logHistory(discordId, "heist_in", "argent", total);
        Object.assign(j, { status: "done", ended_at: now, earned: total });
        save(j);
        illegal.log("car_sold", { actorId: discordId, amount: total, note: labelOf(getModel(d.model)) });
        return { job: j, total, hot, care: d.care };
    });
}

/* ---------- VDPD ---------- */

const alarmed = (j, now) => Boolean(j.data.alarmAt) && now >= j.data.alarmAt && !(j.ended_at && j.data.alarmAt >= j.ended_at);

// Fiche du véhicule volé. Traceur actif : destination, remise à jour toutes les PING_MS
function alertOut(j, now = Date.now()) {
    const d = j.data;
    const end = Math.min(now, j.ended_at || j.expires_at, d.trackerOff || Infinity);
    const from = Math.max(d.alarmAt, d.engine);
    const pings = d.tracker && d.engine && end >= from ? Math.floor((end - from) / PING_MS) : -1;
    const at = pings >= 0 ? from + pings * PING_MS : d.alarmAt;
    const spot = spotOf(j);
    return {
        kind: "car", sector: `car:${j.id}`, sectorName: labelOf(getModel(d.model)), plate: d.plate, area: `${spot.name}, ${spot.area}`,
        toward: pings >= 0 ? buyerOf(j).area : "", tracking: pings >= 0 && !d.trackerOff && !j.ended_at,
        at, startedAt: j.started_at, expiresAt: at + ALERT_MS
    };
}
function alarms(now = Date.now()) {
    return db.prepare("SELECT * FROM contact_jobs WHERE kind = 'car' AND started_at > ? ORDER BY id DESC").all(now - CAR_MS - ALERT_MS).map(parse)
        .filter((j) => alarmed(j, now)).map((j) => alertOut(j, now)).filter((a) => now < a.expiresAt);
}

/* ---------- Ce que voit le joueur ---------- */

const placeOut = (p) => ({ key: p.key || p.id, name: p.name, area: p.area, x: p.x, y: p.y });

function jobOut(j, discordId, now) {
    if (!j) return null;
    const out = { id: j.id, tier: j.tier, status: j.status, price: j.price, at: j.at, expiresAt: j.expires_at };
    if (j.kind === "home") {
        const home = placeOf(j.data.place);
        return { ...out, place: { ...placeOut(home), type: home.type } };
    }
    const d = j.data;
    const step = j.status === "running" ? stepOf(j) : "";
    return {
        ...out, place: placeOut(spotOf(j)), car: { id: d.model, label: labelOf(getModel(d.model)), plate: d.plate, care: d.care },
        // L'adresse du garage arrive quand le moteur tourne
        buyer: d.engine ? placeOut(buyerOf(j)) : null, readyAt: d.engine ? d.engine + travelMs(j) : 0,
        step, doorAt: d.door, engineAt: d.engine, tracker: d.tracker, trackerOff: Boolean(d.trackerOff), reported: alarmed(j, now), alarmAt: d.alarmAt,
        methods: step ? methodsOf(j, step).map((m) => {
            const tool = toolOf(discordId, m);
            return { id: m.id, name: m.name, need: toolText(m), icon: tool || m.tools[0], uses: m.use || 0, loud: Boolean(m.damage), ready: Boolean(tool) };
        }) : []
    };
}

function view(discordId, now = Date.now()) {
    const h = heist.currentOf(discordId, now);
    return {
        now, burgling: Boolean(h && heist.isHome(h)), cash: inv.countOf(discordId, "argent"), minutes: getSetting("tip_minutes"),
        contacts: Object.entries(CONTACTS).map(([kind, c]) => ({
            kind, name: c.name, item: c.item, owned: inv.countOf(discordId, c.item) > 0,
            offers: Object.entries(c.tiers).map(([tier, key]) => ({ tier, price: getSetting(key) })),
            job: jobOut(currentOf(discordId, kind, now), discordId, now)
        }))
    };
}

/* ---------- Staff ---------- */

function staffView(limit = 30, now = Date.now()) {
    return db.prepare("SELECT * FROM contact_jobs WHERE kind = 'car' AND started_at > 0 ORDER BY id DESC LIMIT ?").all(limit).map(parse).map((j) => ({
        id: j.id, car: labelOf(getModel(j.data.model)), plate: j.data.plate, from: spotOf(j).name, to: buyerOf(j).name, at: j.started_at,
        live: j.status === "running" && now < j.expires_at, sold: j.status === "done", earned: j.earned, by: { id: j.discord_id, name: nameOf(j.discord_id) }
    }));
}

function staffStop({ jobId, staffId, now = Date.now() }) {
    return transaction(() => {
        const j = byId(jobId);
        if (!j || j.kind !== "car" || j.status !== "running" || now >= j.expires_at) throw new IllegalError("C'est déjà terminé.");
        Object.assign(j, { status: "dropped", ended_at: now });
        save(j);
        illegal.log("car_stop", { actorId: staffId, targetId: j.discord_id, note: labelOf(getModel(j.data.model)) });
        return labelOf(getModel(j.data.model));
    });
}

module.exports = {
    CONTACTS, TIERS, COLORS, SPOTS, BUYERS, CAR_MS, PING_MS, byId, currentOf, order, abandon, burgle, begin, open, finish, drop, deliver, travelMs,
    alarmed, alertOut, alarms, spotOf, view, staffView, staffStop
};
