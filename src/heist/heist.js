// =========================================
// BRAQUAGES : banques, bijouteries, épiceries
// -----------------------------------------
// Le RP se joue sur GTA Online : l'équipe est VRAIMENT sur place (sinon sanction du staff).
//   1. start    un pistolet sur soi, un lieu ; les autres rejoignent avec le code d'équipe
//   2. alarme   ALARM_MS après le début, le VCPD en jeu est prévenu, quoi qu'il arrive
//   3. search   fouiller une cachette quelques secondes : l'une d'elles a le post-it des codes
//   4. open     ouvrir une caisse, un coffre, une vitrine… : objet vérifié, puis mini-jeu
//   5. finish   le butin tombe dans l'inventaire de celui qui a ouvert, au hasard selon le lieu
// Cambriolage : même moteur, mais le logement est donné par un contact (contacts.js), sans pistolet, et sans
// alarme fixe : alarm_at est l'heure où les voisins appelleront. Chaque geste bruyant l'avance. Partis avant :
// personne n'est prévenu.
// Fin : tout le monde est parti, ou la durée du lieu est passée. Le lieu ferme ensuite un moment.
//
// Les joueurs ne connaissent jamais les montants ni la cachette du post-it à l'avance :
// tout ce qui part au panel passe par view().
// Règles et montants : rules.js. Lieux : places.js.
// =========================================

const crypto = require("crypto");
const { db, transaction } = require("../database/db");
const inv = require("../inventory/inventory");
const { getItem } = require("../inventory/catalogue");
const illegal = require("../illegal/illegal");
const { PLACES, PAWNS, HOMES, placeOf, pawnOf } = require("./places");
const { MIN, TYPES, SPOTS, KINDS, HANDGUNS, WAY_IN, SIREN_MS } = require("./rules");

const { IllegalError, nameOf, getSetting } = illegal;

const ALARM_MS = 20_000;
const SEARCH_MS = 5_000;
const TORCH_MS = 3_000;         // avec une lampe de poche
const BUSY_MS = 3 * MIN;        // une ouverture abandonnée se libère toute seule
const MARGIN_MS = 300;          // l'horloge du navigateur n'est pas celle du serveur
const CREW_MAX = 4;
const CODE_TRIES = 5;           // ensuite le clavier du coffre est bloqué
const JOIN_TRIES = 5;           // codes d'équipe faux, par joueur et par 10 minutes
const ALERT_MS = 10 * MIN;      // durée de la carte du VCPD
const TORCH = "lampe_torche";
const JEWEL = "bijoux";
const GOODS = "electronique_volee";
const RESALE = { [JEWEL]: [110, 190], [GOODS]: [130, 310] }; // rachat à l'unité chez un prêteur sur gages
const SLIP_NOISE = 20_000;      // cambriolage : un geste raté s'entend

db.exec(`
    CREATE TABLE IF NOT EXISTS heists (
        id         INTEGER PRIMARY KEY AUTOINCREMENT,
        place      TEXT NOT NULL,
        leader     TEXT NOT NULL,
        crew_code  TEXT NOT NULL,
        started_at INTEGER NOT NULL,
        ends_at    INTEGER NOT NULL,
        closed_at  INTEGER NOT NULL DEFAULT 0,      -- tout le monde est parti (0 : en cours, ou fini à ends_at)
        door_at    INTEGER NOT NULL DEFAULT 0,      -- salle des coffres ouverte
        cash       INTEGER NOT NULL DEFAULT 0,
        jewels     INTEGER NOT NULL DEFAULT 0,
        state      TEXT NOT NULL                    -- JSON : { targets, spots, noteFound }
    );
    CREATE INDEX IF NOT EXISTS idx_heists_place ON heists(place, id DESC);
    CREATE TABLE IF NOT EXISTS heist_crew (
        heist_id   INTEGER NOT NULL,
        discord_id TEXT NOT NULL,
        left_at    INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (heist_id, discord_id)
    );
    CREATE INDEX IF NOT EXISTS idx_heist_crew_p ON heist_crew(discord_id, heist_id DESC);
    -- Lieux rouverts par le staff avant la fin du délai
    CREATE TABLE IF NOT EXISTS heist_reopened (place TEXT PRIMARY KEY, at INTEGER NOT NULL);
`);
for (const column of ["alarm_at", "goods"]) {
    if (!db.prepare("PRAGMA table_info(heists)").all().some((c) => c.name === column)) db.exec(`ALTER TABLE heists ADD COLUMN ${column} INTEGER NOT NULL DEFAULT 0`);
}

const between = ([min, max], random) => min + random() * (max - min);
const digits = () => String(crypto.randomInt(0, 10_000)).padStart(4, "0");
const wrapInv = (fn) => {
    try {
        return fn();
    } catch (error) {
        if (error instanceof inv.InventoryError) throw new IllegalError(error.message);
        throw error;
    }
};

/* ---------- Lecture ---------- */

const parse = (row) => row && { ...row, state: JSON.parse(row.state) };
const byId = (id) => parse(db.prepare("SELECT * FROM heists WHERE id = ?").get(Number(id)));
const isRunning = (h, now) => !h.closed_at && now < h.ends_at;
const crewOf = (id) => db.prepare("SELECT * FROM heist_crew WHERE heist_id = ? ORDER BY rowid").all(id);
const save = (h) => db.prepare("UPDATE heists SET state = ?, closed_at = ?, door_at = ?, cash = ?, jewels = ?, goods = ?, alarm_at = ? WHERE id = ?")
    .run(JSON.stringify(h.state), h.closed_at, h.door_at, h.cash, h.jewels, h.goods, h.alarm_at, h.id);
const isHome = (h) => Boolean(placeOf(h.place)?.home);
const alarmOf = (h) => h.alarm_at || h.started_at + ALARM_MS;
// L'alerte est-elle partie ? Un cambriolage fini avant l'appel des voisins reste inconnu du VCPD
const alarmed = (h, now = Date.now()) => now >= alarmOf(h) && !(isHome(h) && alarmOf(h) >= (h.closed_at || h.ends_at));
// Cambriolage : le bruit rapproche l'appel des voisins
function noisy(h, ms, now) {
    if (!isHome(h) || !ms || now >= h.alarm_at) return;
    h.alarm_at = Math.max(now, h.alarm_at - ms);
    if (h.state.calm) h.state.calm -= ms; // l'heure à retrouver si l'alarme de la villa est coupée
}

function running(now = Date.now()) {
    return db.prepare("SELECT * FROM heists WHERE closed_at = 0 AND ends_at > ?").all(now).map(parse);
}

// Le braquage en cours du joueur
function currentOf(discordId, now = Date.now()) {
    return parse(db.prepare(`SELECT h.* FROM heists h JOIN heist_crew c ON c.heist_id = h.id
        WHERE c.discord_id = ? AND c.left_at = 0 AND h.closed_at = 0 AND h.ends_at > ? ORDER BY h.id DESC LIMIT 1`).get(String(discordId), now)) || null;
}

function mine(discordId, heistId, now) {
    const h = currentOf(discordId, now);
    if (!h || h.id !== Number(heistId)) throw new IllegalError("Ce braquage est terminé.");
    return h;
}

const WAIT = { vault: "bank", villa: "home" };
const cooldownOf = (type) => getSetting(`heist_wait_${WAIT[type] || type}`) * MIN;
const policeNeeded = (type) => (type === "shop" || TYPES[type].quiet ? 0 : getSetting("heist_police_min"));

// free | busy (en cours) | closed (braqué il y a peu)
function statusOf(place, now) {
    const last = db.prepare("SELECT * FROM heists WHERE place = ? ORDER BY id DESC LIMIT 1").get(place.id);
    if (!last) return "free";
    if (isRunning(last, now)) return "busy";
    const reopened = db.prepare("SELECT at FROM heist_reopened WHERE place = ?").get(place.id)?.at || 0;
    const end = last.closed_at || last.ends_at;
    return reopened < end && now < end + cooldownOf(place.type) ? "closed" : "free";
}

/* ---------- Départ, équipe ---------- */

const gunOf = (discordId) => HANDGUNS.find((id) => inv.countOf(discordId, id) > 0) || null;

// Braquages et cambriolages ont chacun leur délai
function checkFree(discordId, now, home = false) {
    if (currentOf(discordId, now)) throw new IllegalError("Tu es déjà sur un coup.");
    const last = db.prepare(`SELECT h.started_at FROM heists h JOIN heist_crew c ON c.heist_id = h.id
        WHERE c.discord_id = ? AND (h.place LIKE 'home:%') = ? ORDER BY h.id DESC LIMIT 1`).get(String(discordId), home ? 1 : 0);
    const wait = last ? last.started_at + getSetting(home ? "burglary_wait_player" : "heist_wait_player") * MIN - now : 0;
    if (wait > 0) throw new IllegalError(`Fais-toi oublier : prochain ${home ? "cambriolage" : "braquage"} possible dans ${Math.ceil(wait / MIN)} min.`);
}

function buildState(type, random) {
    const targets = [];
    for (const [kind, n] of Object.entries(TYPES[type].content)) {
        for (let i = 1; i <= n; i++) {
            const t = { id: `${kind}${i}`, kind, name: n > 1 ? `${KINDS[kind].name} ${i}` : KINDS[kind].name, open: false, job: null };
            if (kind === "safe") Object.assign(t, { code: digits(), tries: 0 });
            targets.push(t);
        }
    }
    const spots = SPOTS[type].map(([id, name]) => ({ id, name, done: false, job: null, note: false }));
    spots[Math.floor(random() * spots.length)].note = true;
    return { targets, spots, noteFound: false };
}

// invited : logement donné par un contact (contacts.js), jamais choisi par le joueur
function start({ discordId, place: placeId, police = 0, invited = false, now = Date.now(), random = Math.random }) {
    const place = placeOf(placeId);
    if (!place || Boolean(place.home) !== invited) throw new IllegalError("Choisis le lieu où tu te trouves.");
    const { quiet } = TYPES[place.type];
    if (!quiet && !gunOf(discordId)) throw new IllegalError("Il te faut un pistolet ou un revolver dans ton inventaire.");
    const need = policeNeeded(place.type);
    if (police < need) throw new IllegalError(`Pas assez de policiers en jeu pour ce lieu (${need} minimum).`);
    return transaction(() => {
        checkFree(discordId, now, place.home);
        const status = statusOf(place, now);
        if (status === "busy") throw new IllegalError("Un braquage est déjà en cours ici. Rejoins l'équipe avec son code.");
        if (status === "closed") throw new IllegalError("Ce lieu a été braqué il y a peu : il n'y a plus rien à prendre pour l'instant.");
        const taken = new Set(running(now).map((h) => h.crew_code));
        let code = digits();
        while (taken.has(code)) code = digits();
        const id = Number(db.prepare("INSERT INTO heists (place, leader, crew_code, started_at, ends_at, alarm_at, state) VALUES (?, ?, ?, ?, ?, ?, ?)")
            .run(place.id, String(discordId), code, now, now + TYPES[place.type].minutes * MIN, now + (quiet || ALARM_MS), JSON.stringify(buildState(place.type, random))).lastInsertRowid);
        db.prepare("INSERT INTO heist_crew (heist_id, discord_id) VALUES (?, ?)").run(id, String(discordId));
        illegal.log(quiet ? "burglary_start" : "heist_start", { actorId: discordId, note: place.name });
        return byId(id);
    });
}

const misses = new Map(); // joueur → dates des codes d'équipe faux

function join({ discordId, code, now = Date.now() }) {
    const recent = (misses.get(String(discordId)) || []).filter((at) => at > now - 10 * MIN);
    if (recent.length >= JOIN_TRIES) throw new IllegalError("Trop de codes faux. Réessaie dans quelques minutes.");
    return transaction(() => {
        const h = running(now).find((x) => x.crew_code === String(code || "").trim());
        if (!h) {
            misses.set(String(discordId), [...recent, now]);
            throw new IllegalError("Aucune équipe avec ce code.");
        }
        const crew = crewOf(h.id);
        const me = crew.find((c) => c.discord_id === String(discordId));
        if (me) {
            // Parti trop vite : il revient dans son équipe
            db.prepare("UPDATE heist_crew SET left_at = 0 WHERE heist_id = ? AND discord_id = ?").run(h.id, String(discordId));
            return h;
        }
        checkFree(discordId, now, isHome(h));
        if (crew.length >= CREW_MAX) throw new IllegalError(`L'équipe est complète (${CREW_MAX} au plus).`);
        db.prepare("INSERT INTO heist_crew (heist_id, discord_id) VALUES (?, ?)").run(h.id, String(discordId));
        return h;
    });
}

// Un joueur s'en va ; le dernier ferme le braquage. Renvoie { heist, over }
function leave({ discordId, heistId, now = Date.now() }) {
    return transaction(() => {
        const h = mine(discordId, heistId, now);
        dropJobs(h, discordId);
        db.prepare("UPDATE heist_crew SET left_at = ? WHERE heist_id = ? AND discord_id = ?").run(now, h.id, String(discordId));
        const over = crewOf(h.id).every((c) => c.left_at);
        if (over) h.closed_at = now;
        save(h);
        return { heist: h, over };
    });
}

/* ---------- Fouille et ouvertures ---------- */

// Une seule chose à la fois : ce que le joueur faisait est abandonné
function dropJobs(h, discordId) {
    for (const x of [...h.state.targets, ...h.state.spots]) if (x.job?.by === String(discordId)) x.job = null;
}
const takenBy = (x, discordId, now) => (x.job && x.job.by !== String(discordId) && now < x.job.at + BUSY_MS ? x.job.by : null);

function search({ discordId, heistId, spot: spotId, now = Date.now() }) {
    return transaction(() => {
        const h = mine(discordId, heistId, now);
        const spot = h.state.spots.find((s) => s.id === spotId);
        if (!spot) throw new IllegalError("Cachette inconnue.");
        if (isHome(h) && !doorOpen(h)) throw new IllegalError("Entre d'abord.");
        if (h.state.noteFound) throw new IllegalError("Vous avez déjà le post-it.");
        if (spot.done) throw new IllegalError("Déjà fouillé : il n'y a rien ici.");
        if (takenBy(spot, discordId, now)) throw new IllegalError("Un coéquipier fouille déjà ici.");
        dropJobs(h, discordId);
        const ms = inv.countOf(discordId, TORCH) > 0 ? TORCH_MS : SEARCH_MS;
        spot.job = { by: String(discordId), at: now, ms };
        save(h);
        return { heist: h, ms };
    });
}

function searchEnd({ discordId, heistId, spot: spotId, now = Date.now() }) {
    return transaction(() => {
        const h = mine(discordId, heistId, now);
        const spot = h.state.spots.find((s) => s.id === spotId);
        if (spot?.job?.by !== String(discordId)) throw new IllegalError("Tu as arrêté de fouiller ici.");
        if (now < spot.job.at + spot.job.ms - MARGIN_MS) throw new IllegalError("La fouille n'est pas terminée.");
        spot.job = null;
        spot.done = true;
        if (spot.note) h.state.noteFound = true;
        save(h);
        return { heist: h, found: spot.note };
    });
}

const doorOpen = (h) => h.state.targets.every((t) => !WAY_IN.has(t.kind) || t.open);
// Banque : seuls les casiers et les chariots sont derrière la porte blindée. Logement : tout est à l'intérieur
const lockedIn = (h, t) => !WAY_IN.has(t.kind) && (KINDS[t.kind].behindDoor || isHome(h)) && !doorOpen(h);

function targetOf(h, targetId) {
    const t = h.state.targets.find((x) => x.id === targetId);
    if (!t) throw new IllegalError("Il n'y a rien à ouvrir ici.");
    if (t.open) throw new IllegalError("C'est déjà vide.");
    if (lockedIn(h, t)) throw new IllegalError(isHome(h) ? "La porte d'entrée est encore fermée." : "La porte blindée est encore fermée.");
    return t;
}
const toolOf = (discordId, m) => m.tools.find((id) => inv.countOf(discordId, id) >= (m.use || 1)) || null;
// « Marteau, Batte ou Machette » ; un pistolet se dit « un pistolet »
const toolText = (m) => (m.tools === HANDGUNS ? "Pistolet ou revolver" : `${m.use > 1 ? `${m.use} × ` : ""}${m.tools.map((id) => getItem(id).name).join(", ")}`);

function open({ discordId, heistId, target: targetId, method, now = Date.now() }) {
    return transaction(() => {
        const h = mine(discordId, heistId, now);
        const t = targetOf(h, targetId);
        const m = KINDS[t.kind].methods.find((x) => x.id === method);
        if (!m) throw new IllegalError("Choisis comment l'ouvrir.");
        if (takenBy(t, discordId, now)) throw new IllegalError("Un coéquipier s'en occupe déjà.");
        if (m.id === "code" && t.tries >= CODE_TRIES) throw new IllegalError("Le clavier est bloqué. Il faut percer ou faire sauter ce coffre.");
        if (t.kind === "panel" && now >= h.alarm_at) throw new IllegalError("Trop tard : le VCPD est déjà prévenu.");
        const tool = toolOf(discordId, m);
        if (m.tools.length && !tool) throw new IllegalError(`Il te faut sur toi : ${toolText(m)}.`);
        if (m.use) {
            wrapInv(() => inv.removeByItem(discordId, tool, m.use));
            inv.logHistory(discordId, "heist_use", tool, m.use);
        }
        dropJobs(h, discordId);
        t.job = { by: String(discordId), at: now, method: m.id, tool };
        noisy(h, m.noise, now);
        save(h);
        return { heist: h, game: { quiet: isHome(h), target: t.id, kind: t.kind, name: t.name, method: m.id, game: m.game, tool } };
    });
}

function jobOf(h, discordId, targetId) {
    const t = targetOf(h, targetId);
    if (t.job?.by !== String(discordId)) throw new IllegalError("Tu as lâché ce que tu faisais.");
    return { t, m: KINDS[t.kind].methods.find((x) => x.id === t.job.method) };
}

// Fin du mini-jeu. Coffre à code : { code } ; sinon { score } de 0 à 100.
// Inventaire plein : rien n'est perdu, le joueur fait de la place et recommence l'appel.
// Renvoie { heist, ok, cash, jewels, goods, broken, wrong, door }
function finish({ discordId, heistId, target: targetId, score, code, now = Date.now(), random = Math.random }) {
    return transaction(() => {
        const h = mine(discordId, heistId, now);
        const { t, m } = jobOf(h, discordId, targetId);
        if (now < t.job.at + m.min - MARGIN_MS) throw new IllegalError("Pas si vite.");
        const out = { ok: false, cash: 0, jewels: 0, goods: 0, broken: "", wrong: false, door: false, silenced: false };

        if (m.id === "code") {
            if (String(code || "") !== t.code) {
                t.tries += 1;
                if (t.tries >= CODE_TRIES) t.job = null;
                save(h);
                return { ...out, heist: h, wrong: true, left: CODE_TRIES - t.tries };
            }
        }
        const s = m.id === "code" ? 100 : Math.max(0, Math.min(100, Math.round(Number(score) || 0)));
        if (m.breaks && random() < m.breaks(s) && inv.countOf(discordId, t.job.tool) > 0) {
            inv.removeByItem(discordId, t.job.tool, 1);
            inv.logHistory(discordId, "heist_use", t.job.tool, 1);
            out.broken = getItem(t.job.tool).name;
        }
        t.job = null;
        if (s < m.pass) {
            noisy(h, SLIP_NOISE, now);
            save(h);
            return { ...out, heist: h };
        }

        out.ok = true;
        const place = placeOf(h.place);
        const kind = KINDS[t.kind];
        const factor = place.rich * m.keep * (0.8 + s / 500);          // un travail soigné rapporte jusqu'à 20 points de plus
        if (kind.loot) out.cash = Math.round(between(kind.loot[place.type], random) * factor * getSetting("heist_money") / 100);
        if (kind.jewels) out.jewels = Math.max(1, Math.round(between(kind.jewels, random) * factor));
        if (kind.goods) out.goods = Math.max(1, Math.round(between(kind.goods[place.type], random) * factor));
        wrapInv(() => {
            if (out.cash) inv.addRaw(discordId, "argent", out.cash);
            if (out.goods) inv.addRaw(discordId, GOODS, out.goods);
            if (out.jewels) inv.addRaw(discordId, JEWEL, out.jewels);
        });
        if (out.cash) inv.logHistory(discordId, "heist_in", "argent", out.cash);
        if (out.jewels) inv.logHistory(discordId, "heist_in", JEWEL, out.jewels);
        if (out.goods) inv.logHistory(discordId, "heist_in", GOODS, out.goods);
        t.open = true;
        h.goods += out.goods;
        h.cash += out.cash;
        h.jewels += out.jewels;
        if (t.kind === "door") {
            h.door_at = now;
            out.door = true;
        }
        if (t.kind === "entry") {
            out.door = true;
            // Villa : la sirène part bientôt, sauf si quelqu'un coupe l'alarme
            if (h.state.targets.some((x) => x.kind === "panel")) {
                h.state.calm = h.alarm_at;
                h.alarm_at = Math.min(h.alarm_at, now + SIREN_MS);
            }
        }
        if (t.kind === "panel") {
            out.silenced = now < h.alarm_at;
            if (out.silenced) h.alarm_at = Math.max(h.alarm_at, h.state.calm);
            h.state.calm = 0;
        }
        save(h);
        return { ...out, heist: h };
    });
}

// Lâcher ce qu'on fait (l'explosif ou le boîtier déjà posé est perdu)
function drop({ discordId, heistId, now = Date.now() }) {
    return transaction(() => {
        const h = mine(discordId, heistId, now);
        dropJobs(h, discordId);
        save(h);
        return h;
    });
}

/* ---------- Prêteur sur gages ---------- */

function pawn({ discordId, pawn: pawnId, item = JEWEL, quantity, random = Math.random }) {
    const shop = pawnOf(pawnId);
    if (!shop) throw new IllegalError("Choisis le prêteur sur gages où tu te trouves.");
    if (!Object.hasOwn(RESALE, item)) throw new IllegalError("Il n'achète pas ça.");
    const n = Number(quantity);
    if (!Number.isInteger(n) || n < 1) throw new IllegalError("Quantité invalide.");
    return transaction(() => {
        if (currentOf(discordId)) throw new IllegalError("Termine d'abord ton coup.");
        let total = 0;
        for (let i = 0; i < Math.min(n, 1000); i++) total += Math.max(1, Math.round(between(RESALE[item], random) * getSetting("heist_money") / 100));
        wrapInv(() => {
            inv.removeByItem(discordId, item, n, "Tu n'en as pas autant sur toi.");
            inv.addRaw(discordId, "argent", total);
        });
        inv.logHistory(discordId, "heist_pawn", item, n);
        inv.logHistory(discordId, "heist_in", "argent", total);
        illegal.log("heist_pawn", { actorId: discordId, itemId: item, quantity: n, amount: total, note: shop.name });
        return { total, quantity: n, shop, name: getItem(item).name };
    });
}

/* ---------- VCPD ---------- */

const alertOut = (h) => {
    const place = placeOf(h.place);
    return {
        kind: place.home ? "burglary" : "heist", sector: `heist:${h.id}`, sectorName: place.name, area: place.area, type: TYPES[place.type].name, door: Boolean(h.door_at),
        at: h.door_at || alarmOf(h), startedAt: h.started_at, expiresAt: alarmOf(h) + ALERT_MS
    };
};
// Alarmes en cours (le droit de les voir est vérifié par street.alertsFor)
function alarms(now = Date.now()) {
    return db.prepare("SELECT * FROM heists WHERE started_at > ? ORDER BY id DESC").all(now - 30 * MIN)
        .filter((h) => alarmed(h, now) && now < alarmOf(h) + ALERT_MS)
        .map((h) => ({ ...alertOut(h), at: Math.max(h.door_at, alarmOf(h)) }));
}

/* ---------- Ce que voit le joueur ---------- */

function view(discordId, now = Date.now()) {
    const h = currentOf(discordId, now);
    const base = { now, jewels: inv.countOf(discordId, JEWEL), goods: inv.countOf(discordId, GOODS), pawns: PAWNS };
    if (!h) {
        return {
            ...base, heist: null, armed: Boolean(gunOf(discordId)),
            types: Object.entries(TYPES).filter(([, t]) => !t.quiet).map(([id, t]) => ({ id, name: t.name })),
            places: PLACES.map((p) => ({ id: p.id, type: p.type, name: p.name, area: p.area, status: statusOf(p, now) }))
        };
    }
    const place = placeOf(h.place);
    const busy = (x) => (x.job && now < x.job.at + BUSY_MS ? { me: x.job.by === String(discordId), name: nameOf(x.job.by) } : null);
    return {
        ...base,
        heist: {
            id: h.id, place: { id: place.id, name: place.name, area: place.area, type: place.type, typeName: TYPES[place.type].name, home: Boolean(place.home), key: place.key, x: place.x, y: place.y },
            crewCode: h.crew_code, leader: h.leader === String(discordId), crewMax: CREW_MAX,
            crew: crewOf(h.id).map((c) => ({ id: c.discord_id, name: nameOf(c.discord_id), left: Boolean(c.left_at) })),
            alarmAt: alarmOf(h), quietMs: TYPES[place.type].quiet || 0, endsAt: h.ends_at, inside: doorOpen(h), torch: inv.countOf(discordId, TORCH) > 0,
            cash: h.cash, jewels: h.jewels, goods: h.goods, noteFound: h.state.noteFound,
            codes: h.state.noteFound ? h.state.targets.filter((t) => t.kind === "safe").map((t) => ({ name: t.name, code: t.code })) : null,
            spots: h.state.spots.map((s) => ({ id: s.id, name: s.name, done: s.done, busy: busy(s) })),
            targets: h.state.targets.map((t) => ({
                id: t.id, kind: t.kind, name: t.name, open: t.open, busy: busy(t), locked: lockedIn(h, t),
                methods: KINDS[t.kind].methods.map((m) => {
                    const tool = toolOf(discordId, m);
                    const blocked = m.id === "code" && t.tries >= CODE_TRIES;
                    return { id: m.id, name: m.name, loud: Boolean(place.home && m.noise), need: m.tools.length ? toolText(m) : "", icon: tool || m.tools[0] || "", uses: m.use || 0, ready: !blocked && (Boolean(tool) || !m.tools.length), blocked };
                })
            }))
        }
    };
}

/* ---------- Staff ---------- */

function staffView(limit = 30, now = Date.now()) {
    return {
        heists: db.prepare("SELECT * FROM heists ORDER BY id DESC LIMIT ?").all(limit).map((h) => ({
            id: h.id, place: placeOf(h.place)?.name || h.place, live: isRunning(h, now), at: h.started_at, home: isHome(h), cash: h.cash, jewels: h.jewels, goods: h.goods,
            crew: crewOf(h.id).map((c) => ({ id: c.discord_id, name: nameOf(c.discord_id) }))
        })),
        closed: [...PLACES, ...HOMES].filter((p) => statusOf(p, now) === "closed").map((p) => ({ id: p.id, name: p.home ? `${p.name}, ${p.area}` : p.name }))
    };
}

function staffStop({ heistId, staffId, now = Date.now() }) {
    return transaction(() => {
        const h = byId(heistId);
        if (!h || !isRunning(h, now)) throw new IllegalError("C'est déjà terminé.");
        h.closed_at = now;
        save(h);
        illegal.log("heist_stop", { actorId: staffId, targetId: h.leader, note: placeOf(h.place).name });
        return h;
    });
}

function staffReopen({ place: placeId, staffId, now = Date.now() }) {
    const place = placeOf(placeId);
    if (!place) throw new IllegalError("Lieu inconnu.");
    db.prepare("INSERT OR REPLACE INTO heist_reopened (place, at) VALUES (?, ?)").run(place.id, now);
    illegal.log("heist_reopen", { actorId: staffId, note: place.name });
    return place.name;
}

module.exports = {
    ALARM_MS, SEARCH_MS, TORCH_MS, CREW_MAX, CODE_TRIES, byId, crewOf, running, isRunning, isHome, alarmOf, alarmed, currentOf, checkFree, statusOf, start, join, leave, search, searchEnd, open, finish, drop,
    pawn, alarms, alertOut, view, staffView, staffStop, staffReopen
};
