// =========================================
// FERME — règles des mini-jeux de l'élevage (score rejoué par le serveur)
// -----------------------------------------
// COPIE IDENTIQUE côté panel : AfterPhone src/panel/farm/animalRules.js
// (seules les lignes d'import et d'export changent). Modifier les deux en même temps.
//
//   Œufs    : des œufs apparaissent dans les nids, parfois une poule couve.
//             Ramasser un œuf = +1, déranger une poule = -0,7 (règles de la Récolte).
//             Gestes : [t, id].
//   Traite  : un rythme gauche / droite ; tirer sur le bon trayon au bon moment.
//             Gestes : [t, côté] (0 = gauche, 1 = droite).
//   Tonte   : la tondeuse traverse la toison, bande par bande ; appuyer quand elle
//             entre dans la laine, relâcher quand elle en sort. Gestes : [[appui, relâche], …].
//   Découpe : un repère va et vient sur chaque trait de coupe ; couper quand il est
//             sur la marque. Gestes : [t, …] (une coupe par appui, dans l'ordre).
// =========================================

const { makeHarvest, scoreHarvest, harvestMinDuration } = require("./fieldRules");

const MILK = { beats: 20, interval: 920, jitter: 70, lead: 2000, perfect: 100, tolerance: 300, extraPenalty: 0.25 };
const SHEAR = { strips: 6, lead: 1300, gap: 1100, perfect: 110, tolerance: 480 };
const CUT = { cuts: 5, lead: 900, gap: 800, timeout: 10000, amp: 0.42, perfect: 0.045, tolerance: 0.2 };

function clamp(n, a = 0, b = 100) {
    return Math.max(a, Math.min(b, n));
}
const r3 = (n) => Math.round(n * 1000) / 1000;

/* ---------- Œufs (mêmes règles que la Récolte) ---------- */

function makeEggs(random = Math.random) {
    return makeHarvest(random);
}
const scoreEggs = scoreHarvest;
const eggsMinDuration = harvestMinDuration;

/* ---------- Traite ---------- */

function makeMilk(random = Math.random) {
    const list = [];
    let side = random() < 0.5 ? 0 : 1;
    for (let i = 0; i < MILK.beats; i++) {
        list.push({ t: Math.round(MILK.lead + i * MILK.interval + (random() - 0.5) * 2 * MILK.jitter), side });
        // Le plus souvent on alterne ; parfois deux fois du même côté
        if (random() < 0.8) side = 1 - side;
    }
    return { ...MILK, list };
}

function cleanPairs(gestures, max) {
    return (Array.isArray(gestures) ? gestures : [])
        .filter((g) => Array.isArray(g) && g.length === 2)
        .map(([a, b]) => [Number(a), Number(b)])
        .filter(([a, b]) => Number.isFinite(a) && Number.isFinite(b))
        .sort((x, y) => x[0] - y[0])
        .slice(0, max);
}

// Points de chaque battement (0 à 1) et nombre d'appuis en trop
function milkHits(p, gestures) {
    const presses = cleanPairs(gestures, 200).map(([t, side]) => ({ t, side: side ? 1 : 0, used: false }));
    const points = p.list.map((beat) => {
        let best = null;
        for (const g of presses) {
            if (g.used || g.side !== beat.side) continue;
            const err = Math.abs(g.t - beat.t);
            if (err <= p.tolerance && (!best || err < Math.abs(best.t - beat.t))) best = g;
        }
        if (!best) return 0;
        best.used = true;
        const err = Math.abs(best.t - beat.t);
        return err <= p.perfect ? 1 : Math.max(0, 1 - (err - p.perfect) / (p.tolerance - p.perfect));
    });
    return { points, extra: presses.filter((g) => !g.used).length };
}

function scoreMilk(p, gestures) {
    const { points, extra } = milkHits(p, gestures);
    const pts = points.reduce((s, x) => s + x, 0) - extra * p.extraPenalty;
    return clamp(Math.round((pts / p.list.length) * 100));
}

function milkMinDuration(p) {
    return p.list[p.list.length - 1].t - 400;
}

/* ---------- Tonte ---------- */

function makeShear(random = Math.random) {
    const list = [];
    let start = SHEAR.lead;
    for (let i = 0; i < SHEAR.strips; i++) {
        const dur = Math.round(2300 + random() * 1000);
        // Toison arrondie : les bandes du milieu sont les plus longues
        const v = ((i + 0.5) / SHEAR.strips) * 2 - 1;
        const hw = 0.4 * Math.sqrt(1 - 0.8 * v * v);
        const a = r3(0.5 - hw + (random() - 0.5) * 0.06);
        const b = r3(0.5 + hw + (random() - 0.5) * 0.06);
        list.push({ start, dur, a, b });
        start += dur + SHEAR.gap;
    }
    return { ...SHEAR, list };
}

// Entrée et sortie de la laine pour la bande i
const shearIn = (s) => s.start + s.a * s.dur;
const shearOut = (s) => s.start + s.b * s.dur;

function shearPoints(p, gestures) {
    const holds = cleanPairs(gestures, 60).filter(([d, u]) => u > d);
    return p.list.map((s) => {
        // L'appui qui recouvre le plus cette bande
        let best = null;
        let overlap = 0;
        for (const [d, u] of holds) {
            const o = Math.min(u, s.start + s.dur) - Math.max(d, s.start);
            if (o > overlap) {
                overlap = o;
                best = [d, u];
            }
        }
        if (!best) return 0;
        const err = Math.max(0, Math.abs(best[0] - shearIn(s)) - p.perfect) + Math.max(0, Math.abs(best[1] - shearOut(s)) - p.perfect);
        return Math.max(0, 1 - err / p.tolerance);
    });
}

function scoreShear(p, gestures) {
    const pts = shearPoints(p, gestures);
    return clamp(Math.round((pts.reduce((s, x) => s + x, 0) / p.list.length) * 100));
}

function shearEnd(p) {
    const last = p.list[p.list.length - 1];
    return last.start + last.dur;
}

function shearMinDuration(p) {
    return shearEnd(p) - 600;
}

/* ---------- Découpe ---------- */

function makeCut(random = Math.random) {
    const list = Array.from({ length: CUT.cuts }, () => ({
        speed: r3(1.3 + random() * 0.8), // rad/s
        phase: r3(random() * Math.PI * 2),
        target: r3(0.25 + random() * 0.5)
    }));
    return { ...CUT, list };
}

// Position du repère (0 à 1) sur le trait n° i, ms après le début de ce trait
function cutPos(p, i, dt) {
    const c = p.list[i];
    return 0.5 + p.amp * Math.sin((c.speed * dt) / 1000 + c.phase);
}

// Rejoue les coupes dans l'ordre : [{ start, t, pos, pts }]
function cutRun(p, gestures) {
    const presses = (Array.isArray(gestures) ? gestures : []).map(Number).filter(Number.isFinite).sort((a, b) => a - b).slice(0, 50);
    const out = [];
    let start = p.lead;
    let k = 0;
    for (let i = 0; i < p.list.length; i++) {
        while (k < presses.length && presses[k] < start) k++;
        const t = k < presses.length && presses[k] <= start + p.timeout ? presses[k++] : null;
        if (t === null) {
            out.push({ start, t: null, pos: null, pts: 0 });
            start += p.timeout + p.gap;
            continue;
        }
        const pos = cutPos(p, i, t - start);
        const err = Math.abs(pos - p.list[i].target);
        const pts = err <= p.perfect ? 1 : Math.max(0, 1 - (err - p.perfect) / (p.tolerance - p.perfect));
        out.push({ start, t, pos, pts });
        start = t + p.gap;
    }
    return out;
}

function scoreCut(p, gestures) {
    const run = cutRun(p, gestures);
    return clamp(Math.round((run.reduce((s, c) => s + c.pts, 0) / p.list.length) * 100));
}

function cutMinDuration(p) {
    return p.lead + p.list.length * (p.gap + 250) - 400;
}

module.exports = {
    MILK, SHEAR, CUT,
    makeEggs, scoreEggs, eggsMinDuration,
    makeMilk, milkHits, scoreMilk, milkMinDuration,
    makeShear, shearIn, shearOut, shearPoints, scoreShear, shearEnd, shearMinDuration,
    makeCut, cutPos, cutRun, scoreCut, cutMinDuration
};
