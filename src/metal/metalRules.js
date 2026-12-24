// =========================================
// MÉTALLURGIE — règles des étapes (score rejoué par le serveur)
// -----------------------------------------
// COPIE IDENTIQUE côté panel : AfterPhone src/panel/metal/metalRules.js
// (seule la ligne d'export change). Modifier les deux en même temps.
//
//   Chargement (récolte, traitement) : la barre avance toute seule ; des éclats
//     brillent un court instant, les cliquer augmente le rendement.
//     Gestes : [t, n° de l'éclat] (ms).
//   Fonte, en 3 temps :
//     heat   garder la température dans la zone en maintenant le soufflet
//            Gestes : [début, fin] de chaque appui
//     pour   trois moules : maintenir pour verser, relâcher au trait
//            Gestes : [début, fin], un appui par moule
//     strike frapper quand l'anneau touche la pièce. Gestes : t de chaque coup
// =========================================

const LOAD = { sparks: 6, life: 3300 };
const HEAT = { duration: 11000, step: 50, start: 0.3, up: 0.34, down: 0.26, width: 0.25, grace: 2200, goal: 0.8 };
const POUR = { moulds: 3, limit: 20000, perfect: 0.05, tolerance: 0.3, max: 1.2 };
const STRIKE = { beats: 6, lead: 1700, perfect: 100, tolerance: 350 };
const WEIGHTS = { heat: 0.35, pour: 0.35, strike: 0.3 };

function clamp(n, a = 0, b = 100) {
    return Math.max(a, Math.min(b, n));
}

// Appuis valides [début, fin], dans l'ordre, sans chevauchement
function cleanHolds(list, max) {
    let last = 0;
    return (Array.isArray(list) ? list : [])
        .filter((g) => Array.isArray(g) && g.length === 2)
        .map(([a, b]) => [Number(a), Number(b)])
        .filter(([a, b]) => Number.isFinite(a) && Number.isFinite(b) && b > a && a >= 0)
        .sort((x, y) => x[0] - y[0])
        .slice(0, max)
        .filter(([a, b]) => {
            if (a < last) return false;
            last = b;
            return true;
        });
}

/* ---------- Récolte et traitement : chargement ---------- */

function makeLoad(seconds, random = Math.random) {
    const duration = Math.round(seconds * 1000);
    const life = Math.min(LOAD.life, Math.round(duration / 4));
    const span = duration - life - 1200;
    const sparks = Array.from({ length: LOAD.sparks }, (_, id) => ({
        id,
        at: Math.round(800 + (span * (id + random() * 0.6)) / LOAD.sparks),
        life,
        x: Math.round((0.08 + random() * 0.84) * 1000) / 1000,
        y: Math.round((0.1 + random() * 0.8) * 1000) / 1000
    }));
    return { duration, sparks };
}

// Éclats cliqués à temps
function caught(p, gestures) {
    const out = new Set();
    for (const g of (Array.isArray(gestures) ? gestures : []).slice(0, 200)) {
        if (!Array.isArray(g) || g.length !== 2) continue;
        const [t, id] = g.map(Number);
        const s = p.sparks[id];
        if (s && t >= s.at && t <= s.at + s.life) out.add(s.id);
    }
    return out;
}

function scoreLoad(p, gestures) {
    return Math.round((caught(p, gestures).size / p.sparks.length) * 100);
}

function loadMinDuration(p) {
    return p.duration - 1000;
}

/* ---------- Fonte ---------- */

function makeSmelt(random = Math.random) {
    const interval = Math.round(1100 + random() * 250);
    return {
        heat: { ...HEAT, period: Math.round(7200 + random() * 2400), phase: Math.round(random() * 628) / 100 },
        pour: { ...POUR, rates: Array.from({ length: POUR.moulds }, () => Math.round((0.3 + random() * 0.14) * 100) / 100) },
        strike: { ...STRIKE, interval }
    };
}

// Milieu de la zone à garder (0 à 1)
function heatZone(p, t) {
    return 0.6 + 0.14 * Math.sin((t / p.period) * Math.PI * 2 + p.phase);
}

function heatNext(p, value, hold) {
    return clamp(value + (hold ? p.up : -p.down) * (p.step / 1000), 0, 1);
}

function scoreHeat(p, gestures) {
    const holds = cleanHolds(gestures, 200);
    let value = p.start;
    let inside = 0;
    let total = 0;
    for (let t = 0; t < p.duration; t += p.step) {
        value = heatNext(p, value, holds.some(([a, b]) => t >= a && t < b));
        if (t < p.grace) continue;
        total++;
        if (Math.abs(value - heatZone(p, t)) <= p.width / 2) inside++;
    }
    return clamp(Math.round((inside / total / p.goal) * 100));
}

// Remplissage d'un moule après ms d'appui (1 = au trait)
function pourFill(p, i, ms) {
    return Math.min(p.max, (Math.max(0, ms) / 1000) * p.rates[i]);
}

function pourPoints(p, fill) {
    const err = Math.abs(fill - 1);
    if (err <= p.perfect) return 1;
    return Math.max(0, 1 - (err - p.perfect) / (p.tolerance - p.perfect));
}

function scorePour(p, gestures) {
    const holds = cleanHolds(gestures, p.moulds).filter(([, b]) => b <= p.limit + 200);
    return clamp(Math.round((holds.reduce((s, [a, b], i) => s + pourPoints(p, pourFill(p, i, b - a)), 0) / p.moulds) * 100));
}

const beatAt = (p, i) => p.lead + i * p.interval;
const strikeEnd = (p) => beatAt(p, p.beats - 1) + p.tolerance + 500;

function strikePoints(p, err) {
    if (err <= p.perfect) return 1;
    return Math.max(0, 1 - (err - p.perfect) / (p.tolerance - p.perfect));
}

// Chaque coup compte pour le temps le plus proche ; un coup dans le vide coûte un peu
function scoreStrike(p, gestures) {
    const hits = (Array.isArray(gestures) ? gestures : []).map(Number).filter((t) => Number.isFinite(t) && t >= 0).sort((a, b) => a - b).slice(0, 60);
    const best = Array(p.beats).fill(0);
    let wild = 0;
    for (const t of hits) {
        const i = clamp(Math.round((t - p.lead) / p.interval), 0, p.beats - 1);
        const pts = strikePoints(p, Math.abs(t - beatAt(p, i)));
        if (pts <= 0 || best[i] > 0) wild++;
        else best[i] = pts;
    }
    return clamp(Math.round(((best.reduce((s, x) => s + x, 0) - wild * 0.3) / p.beats) * 100));
}

function scoreSmelt(p, gestures) {
    const g = gestures && typeof gestures === "object" ? gestures : {};
    const detail = { heat: scoreHeat(p.heat, g.heat), pour: scorePour(p.pour, g.pour), strike: scoreStrike(p.strike, g.strike) };
    return { detail, score: Math.round(Object.keys(WEIGHTS).reduce((s, k) => s + detail[k] * WEIGHTS[k], 0)) };
}

// Le plus vite qu'une vraie partie puisse finir
function smeltMinDuration(p) {
    return p.heat.duration + strikeEnd(p.strike) - 1000;
}

module.exports = { makeLoad, caught, scoreLoad, loadMinDuration, makeSmelt, heatZone, heatNext, scoreHeat, pourFill, pourPoints, scorePour, beatAt, strikeEnd, strikePoints, scoreStrike, scoreSmelt, smeltMinDuration };
