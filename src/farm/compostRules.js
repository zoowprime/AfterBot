// =========================================
// FERME — règles du mini-jeu « Compostage » (score rejoué par le serveur)
// -----------------------------------------
// COPIE IDENTIQUE côté panel : AfterPhone src/panel/farm/compostRules.js
// (seule la ligne d'export change). Modifier les deux en même temps.
//
//   1. Mélanger    : maintenir = le fumier coule, relâcher = les déchets verts.
//                    La part de fumier doit rester dans la zone verte (qui bouge).
//                    Gestes : intervalles d'appui [début, fin] (ms).
//   2. Retourner   : le tas chauffe tout seul ; tourner la fourche l'aère et le
//                    refroidit. La température doit rester entre 55 et 65 °C.
//                    Gestes : échantillons [t, angle] de la fourche.
//   3. Ensacher    : chaque sac se remplit ; on le ferme quand il touche la ligne.
//                    Gestes : instants des appuis (ms).
//   Score = 35 % mélange + 35 % retournement + 30 % ensachage.
// =========================================

const PHASES = {
    mix: { duration: 12000, step: 20, up: 0.32, down: 0.32, width: 0.25, warmup: 1500 },
    turn: { duration: 12000, step: 50, start: 60, low: 55, high: 65, min: 30, max: 85, cool: 7, window: 300, warmup: 1000 },
    bag: { sacks: 6, lead: 900, gap: 900, overflow: 1.35, perfect: 0.03, tolerance: 0.18 }
};
const WEIGHTS = { mix: 0.35, turn: 0.35, bag: 0.3 };

/* ---------- Paramètres d'une partie (tirés par le serveur) ---------- */

function makeParams(random = Math.random) {
    const r = (a, b) => Math.round((a + random() * (b - a)) * 1000) / 1000;
    return {
        mix: { ...PHASES.mix, centre: r(0.42, 0.52), swing: r(0.1, 0.16), period: Math.round(6000 + random() * 2000), phase: r(0, 6.28) },
        turn: { ...PHASES.turn, heat: r(3.4, 4.6), heatSwing: r(0.45, 0.7), heatPeriod: Math.round(3000 + random() * 2000), heatPhase: r(0, 6.28), target: r(3.4, 4.3) },
        bag: { ...PHASES.bag, rates: Array.from({ length: PHASES.bag.sacks }, () => r(0.22, 0.38)) }
    };
}

function clamp(n, a = 0, b = 100) {
    return Math.max(a, Math.min(b, n));
}

/* ---------- 1. Mélanger ---------- */

function mixZone(p, t) {
    return p.centre + p.swing * Math.sin((2 * Math.PI * t) / p.period + p.phase);
}

function cleanHolds(holds) {
    return (Array.isArray(holds) ? holds : [])
        .filter((h) => Array.isArray(h) && h.length === 2)
        .map(([a, b]) => [Number(a), Number(b)])
        .filter(([a, b]) => Number.isFinite(a) && Number.isFinite(b) && b >= a)
        .slice(0, 300);
}

// Part de fumier à chaque pas : [[t, part], …]
function mixTrace(p, holds) {
    const list = cleanHolds(holds);
    const holding = (t) => list.some(([a, b]) => t >= a && t < b);
    const out = [];
    let g = 0.5;
    for (let t = 0; t < p.duration; t += p.step) {
        g += (holding(t) ? p.up : -p.down) * (p.step / 1000);
        g = clamp(g, 0, 1);
        out.push([t, g]);
    }
    return out;
}

function scoreMix(p, holds) {
    let inside = 0;
    let total = 0;
    for (const [t, g] of mixTrace(p, holds)) {
        if (t < p.warmup) continue;
        total++;
        if (Math.abs(g - mixZone(p, t)) <= p.width / 2) inside++;
    }
    return clamp(Math.round(((inside / (total || 1)) / 0.85) * 100));
}

/* ---------- 2. Retourner le tas ---------- */

function cleanSamples(samples, duration) {
    return (Array.isArray(samples) ? samples : [])
        .filter((s) => Array.isArray(s) && s.length === 2)
        .map(([t, a]) => [Number(t), Number(a)])
        .filter(([t, a]) => Number.isFinite(t) && Number.isFinite(a) && t >= 0 && t <= duration + 500)
        .sort((x, y) => x[0] - y[0])
        .slice(0, 3000);
}

// Rotation cumulée (dans un sens ou dans l'autre) : [[t, radians], …]
function rotation(samples, duration) {
    const list = cleanSamples(samples, duration);
    const out = [];
    let acc = 0;
    for (let i = 0; i < list.length; i++) {
        if (i > 0) {
            let d = list[i][1] - list[i - 1][1];
            while (d > Math.PI) d -= 2 * Math.PI;
            while (d < -Math.PI) d += 2 * Math.PI;
            acc += Math.abs(d);
        }
        out.push([list[i][0], acc]);
    }
    return out;
}

function rotationAt(rot, t) {
    if (!rot.length || t <= rot[0][0]) return rot.length ? rot[0][1] : 0;
    if (t >= rot[rot.length - 1][0]) return rot[rot.length - 1][1];
    let lo = 0;
    let hi = rot.length - 1;
    while (hi - lo > 1) {
        const mid = (lo + hi) >> 1;
        if (rot[mid][0] <= t) lo = mid;
        else hi = mid;
    }
    const [t0, a0] = rot[lo];
    const [t1, a1] = rot[hi];
    return t1 === t0 ? a1 : a0 + ((a1 - a0) * (t - t0)) / (t1 - t0);
}

function heatAt(p, t) {
    return p.heat * (1 + p.heatSwing * Math.sin((2 * Math.PI * t) / p.heatPeriod + p.heatPhase));
}

// Température à chaque pas : [[t, °C], …]
function turnTrace(p, samples) {
    const rot = rotation(samples, p.duration);
    const out = [];
    let temp = p.start;
    for (let t = 0; t < p.duration; t += p.step) {
        const speed = (rotationAt(rot, t) - rotationAt(rot, t - p.window)) / (p.window / 1000);
        const cooling = p.cool * Math.min(speed / p.target, 1.5);
        temp += (heatAt(p, t) - cooling) * (p.step / 1000);
        temp = clamp(temp, p.min, p.max);
        out.push([t, temp]);
    }
    return out;
}

function scoreTurn(p, samples) {
    let inside = 0;
    let total = 0;
    for (const [t, temp] of turnTrace(p, samples)) {
        if (t < p.warmup) continue;
        total++;
        if (temp >= p.low && temp <= p.high) inside++;
        else if (temp >= p.low - 3 && temp <= p.high + 3) inside += 0.4;
    }
    return clamp(Math.round(((inside / (total || 1)) / 0.85) * 100));
}

/* ---------- 3. Ensacher ---------- */

// Déroulé des sacs : [{ start, end, fill, points }]. Un sac non fermé déborde.
function bagRun(p, presses) {
    const list = (Array.isArray(presses) ? presses : []).map(Number).filter(Number.isFinite).sort((a, b) => a - b).slice(0, 80);
    const sacks = [];
    let start = p.lead;
    for (let i = 0; i < p.sacks; i++) {
        const rate = p.rates[i] / 1000;            // part du sac par ms
        const burst = start + p.overflow / rate;
        const press = list.find((t) => t > start && t <= burst);
        const end = press ?? burst;
        const fill = (end - start) * rate;
        const err = Math.abs(fill - 1);
        const points = press === undefined ? 0 : err <= p.perfect ? 1 : Math.max(0, 1 - (err - p.perfect) / (p.tolerance - p.perfect));
        sacks.push({ start, end, fill, points });
        start = end + p.gap;
    }
    return sacks;
}

function scoreBag(p, presses) {
    const sacks = bagRun(p, presses);
    return clamp(Math.round((sacks.reduce((s, x) => s + x.points, 0) / p.sacks) * 100));
}

/* ---------- Total ---------- */

function scoreAll(params, gestures = {}) {
    const mix = scoreMix(params.mix, gestures.mix);
    const turn = scoreTurn(params.turn, gestures.turn);
    const bag = scoreBag(params.bag, gestures.bag);
    const score = Math.round(mix * WEIGHTS.mix + turn * WEIGHTS.turn + bag * WEIGHTS.bag);
    return { score, detail: { mix, turn, bag } };
}

// Durée minimale d'une partie honnête (ms), avec de la marge pour les écrans entre phases
function minDuration(params) {
    const b = params.bag;
    const bag = b.lead + b.rates.reduce((s, r) => s + (0.85 / r) * 1000, 0) + (b.sacks - 1) * b.gap;
    return params.mix.duration + params.turn.duration + bag - 2000;
}

module.exports = { PHASES, WEIGHTS, makeParams, mixZone, mixTrace, scoreMix, heatAt, rotation, rotationAt, turnTrace, scoreTurn, bagRun, scoreBag, scoreAll, minDuration };
