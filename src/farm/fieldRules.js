// =========================================
// FERME — règles des mini-jeux « Récolte » et « Fournil » (score rejoué par le serveur)
// -----------------------------------------
// COPIE IDENTIQUE côté panel : AfterPhone src/panel/farm/fieldRules.js
// (seule la ligne d'export change). Modifier les deux en même temps.
//
//   Récolte : des fruits/légumes mûrs et pas mûrs apparaissent dans les rangs.
//             Cueillir un mûr = +1, un pas mûr = -0,7. Gestes : [t, id] (ms, n° du fruit).
//   Fournil : les pains dorent chacun à sa vitesse ; on sort chaque pain quand il
//             est doré (1,0). Brûlé à 1,4. Gestes : [t, n° du pain].
// =========================================

const HARVEST = { duration: 25000, items: 21, ripeShare: 0.68, lifeMin: 2700, lifeMax: 3700, lanes: 3, unripePenalty: 0.7 };
const BAKE = { loaves: 4, perfect: 0.05, tolerance: 0.18, burn: 1.4, lead: 600 };

function clamp(n, a = 0, b = 100) {
    return Math.max(a, Math.min(b, n));
}

/* ---------- Récolte ---------- */

function makeHarvest(random = Math.random) {
    const items = [];
    const span = HARVEST.duration - HARVEST.lifeMax - 600;
    for (let i = 0; i < HARVEST.items; i++) {
        const at = Math.round(500 + (span * i) / HARVEST.items + random() * 400);
        items.push({
            id: i,
            lane: Math.floor(random() * HARVEST.lanes),
            x: Math.round((0.1 + random() * 0.8) * 1000) / 1000,
            at,
            life: Math.round(HARVEST.lifeMin + random() * (HARVEST.lifeMax - HARVEST.lifeMin)),
            ripe: random() < HARVEST.ripeShare
        });
    }
    // Au moins quelques fruits mûrs
    if (!items.some((it) => it.ripe)) items[0].ripe = true;
    return { ...HARVEST, list: items };
}

// Fruits cueillis : Map id → t (premier clic valide, pendant qu'il est visible)
function picked(p, gestures) {
    const out = new Map();
    const list = (Array.isArray(gestures) ? gestures : [])
        .filter((g) => Array.isArray(g) && g.length === 2)
        .map(([t, id]) => [Number(t), Number(id)])
        .filter(([t, id]) => Number.isFinite(t) && Number.isInteger(id))
        .sort((a, b) => a[0] - b[0])
        .slice(0, 200);
    for (const [t, id] of list) {
        const it = p.list[id];
        if (!it || out.has(id)) continue;
        if (t >= it.at && t <= it.at + it.life) out.set(id, t);
    }
    return out;
}

function scoreHarvest(p, gestures) {
    const got = picked(p, gestures);
    const ripeTotal = p.list.filter((it) => it.ripe).length || 1;
    let pts = 0;
    for (const id of got.keys()) pts += p.list[id].ripe ? 1 : -p.unripePenalty;
    return clamp(Math.round((pts / ripeTotal) * 100));
}

function harvestMinDuration(p) {
    return p.duration - 1500;
}

/* ---------- Fournil ---------- */

function makeBake(random = Math.random) {
    const rates = Array.from({ length: BAKE.loaves }, () => Math.round((0.06 + random() * 0.04) * 1000) / 1000);
    return { ...BAKE, rates };
}

// Dorure d'un pain à l'instant t (1 = doré parfait)
function browning(p, i, t) {
    return Math.max(0, (t - p.lead) / 1000) * p.rates[i];
}

// Instant où un pain sort du four (premier clic avant qu'il ne brûle), ou null
function bakeOut(p, gestures) {
    const out = Array(p.loaves).fill(null);
    const list = (Array.isArray(gestures) ? gestures : [])
        .filter((g) => Array.isArray(g) && g.length === 2)
        .map(([t, i]) => [Number(t), Number(i)])
        .filter(([t, i]) => Number.isFinite(t) && Number.isInteger(i) && i >= 0 && i < p.loaves)
        .sort((a, b) => a[0] - b[0])
        .slice(0, 50);
    for (const [t, i] of list) {
        if (out[i] !== null) continue;
        if (browning(p, i, t) <= p.burn) out[i] = t;
    }
    return out;
}

function loafPoints(p, i, t) {
    if (t === null) return 0;
    const err = Math.abs(browning(p, i, t) - 1);
    if (err <= p.perfect) return 1;
    return Math.max(0, 1 - (err - p.perfect) / (p.tolerance - p.perfect));
}

function scoreBake(p, gestures) {
    const out = bakeOut(p, gestures);
    return clamp(Math.round((out.reduce((s, t, i) => s + loafPoints(p, i, t), 0) / p.loaves) * 100));
}

// Temps qu'il faut au pain le plus lent pour presque dorer
function bakeMinDuration(p) {
    return p.lead + (0.85 / Math.min(...p.rates)) * 1000 - 500;
}

// Fin de la fournée (tous les pains brûlés au plus tard)
function bakeEnd(p) {
    return p.lead + (p.burn / Math.min(...p.rates)) * 1000;
}

module.exports = { HARVEST, BAKE, makeHarvest, picked, scoreHarvest, harvestMinDuration, makeBake, browning, bakeOut, loafPoints, scoreBake, bakeMinDuration, bakeEnd };
