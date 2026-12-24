// =========================================
// FAST-FOOD — règles des gestes de cuisine (score rejoué par le serveur)
// -----------------------------------------
// COPIE IDENTIQUE côté panel : AfterPhone src/panel/fastfood/kitchenRules.js
// (seule la ligne d'export change). Modifier les deux en même temps.
//
//   Plaque (grill) : quatre pièces cuisent, chacune à sa vitesse. Un premier clic
//     la retourne, un second la sort. Bien cuite à 1,0 de chaque côté, brûlée à 1,55.
//     Gestes : [t, n° de la pièce] (ms).
//   Friteuse, en 2 temps :
//     fry    trois paniers dans l'huile : sortir chacun quand il est doré. Gestes : [t, n° du panier]
//     shake  égoutter et saler : taper quand l'anneau se referme. Gestes : t de chaque coup
//   Assemblage : suivre le ticket. Prendre le bon bac, puis lâcher l'ingrédient quand il
//     passe au-dessus du burger. Gestes : [t, n° du bac] pour prendre, [t, -1] pour lâcher.
// Le rythme est volontairement calme : plusieurs secondes de marge à chaque geste.
// =========================================

const GRILL = { pieces: 4, gap: 1700, perfect: 0.08, tolerance: 0.4, burn: 1.55 };
const FRY = { baskets: 3, gap: 1500, perfect: 0.06, tolerance: 0.34, burn: 1.5 };
const SHAKE = { beats: 6, lead: 1800, interval: 1150, perfect: 110, tolerance: 420 };
const STACK = { limit: 90000, period: 3800, amp: 0.95, hand: 450, pause: 650, perfect: 0.13, tolerance: 0.8, wrong: 5 };
const WEIGHTS = { fry: 0.7, shake: 0.3 };

function clamp(n, a = 0, b = 100) {
    return Math.max(a, Math.min(b, n));
}
// 1 au plus juste, 0 à la limite de la tolérance
function nearness(err, perfect, tolerance) {
    return err <= perfect ? 1 : Math.max(0, 1 - (err - perfect) / (tolerance - perfect));
}
const rate = (random, low, high) => Math.round((low + random() * (high - low)) * 10000) / 10000;

// Couples [t, n°] valides, dans l'ordre
function cleanPairs(gestures, max) {
    return (Array.isArray(gestures) ? gestures : [])
        .filter((g) => Array.isArray(g) && g.length === 2)
        .map(([t, i]) => [Number(t), Number(i)])
        .filter(([t, i]) => Number.isFinite(t) && t >= 0 && Number.isInteger(i))
        .sort((a, b) => a[0] - b[0])
        .slice(0, max);
}

/* ---------- Plaque ---------- */

function makeGrill(random = Math.random) {
    return {
        ...GRILL,
        list: Array.from({ length: GRILL.pieces }, (_, i) => ({ at: 500 + i * GRILL.gap, rates: [rate(random, 0.085, 0.115), rate(random, 0.095, 0.125)] }))
    };
}

// État d'une pièce à l'instant t, selon les clics : side 0 → 1 → sortie ; done = cuisson de chaque côté
function pieceState(p, i, clicks, t) {
    const s = p.list[i];
    const flip = clicks[0] ?? null;
    const out = clicks[1] ?? null;
    const first = Math.max(0, ((flip ?? t) - s.at) / 1000) * s.rates[0];
    const second = flip === null ? 0 : (Math.max(0, (out ?? t) - flip) / 1000) * s.rates[1];
    return { side: flip === null ? 0 : out === null ? 1 : 2, done: [first, second], burnt: first > p.burn || second > p.burn };
}

// Clics gardés pour chaque pièce : [retournée, sortie]. Une pièce brûlée ne bouge plus.
function grillClicks(p, gestures) {
    const out = p.list.map(() => []);
    for (const [t, i] of cleanPairs(gestures, 60)) {
        const s = p.list[i];
        if (!s || t < s.at || out[i].length >= 2) continue;
        if (!pieceState(p, i, out[i], t).burnt) out[i].push(t);
    }
    return out;
}

function piecePoints(p, i, clicks) {
    if (clicks.length < 2) return 0;
    const { done } = pieceState(p, i, clicks, clicks[1]);
    return (nearness(Math.abs(done[0] - 1), p.perfect, p.tolerance) + nearness(Math.abs(done[1] - 1), p.perfect, p.tolerance)) / 2;
}

function scoreGrill(p, gestures) {
    const clicks = grillClicks(p, gestures);
    return clamp(Math.round((p.list.reduce((s, _, i) => s + piecePoints(p, i, clicks[i]), 0) / p.pieces) * 100));
}

// Plus rien à faire sur la plaque : tout est sorti ou brûlé
function grillOver(p, clicks, t) {
    return p.list.every((_, i) => clicks[i].length === 2 || pieceState(p, i, clicks[i], t).burnt);
}

// Le plus vite qu'une pièce bien cuite puisse sortir
function grillMinDuration(p) {
    return Math.min(...p.list.map((s) => s.at + ((1 - p.tolerance) / s.rates[0] + (1 - p.tolerance) / s.rates[1]) * 1000)) - 500;
}

/* ---------- Friteuse ---------- */

function makeFry(random = Math.random) {
    return {
        fry: { ...FRY, list: Array.from({ length: FRY.baskets }, (_, i) => ({ at: 500 + i * FRY.gap, rate: rate(random, 0.075, 0.11) })) },
        shake: { ...SHAKE }
    };
}

// Couleur d'un panier à l'instant t (1 = doré parfait)
function goldness(p, i, t) {
    return Math.max(0, (t - p.list[i].at) / 1000) * p.list[i].rate;
}

// Instant où chaque panier sort de l'huile (premier clic avant qu'il ne brûle), ou null
function fryOut(p, gestures) {
    const out = p.list.map(() => null);
    for (const [t, i] of cleanPairs(gestures, 60)) {
        if (!p.list[i] || out[i] !== null || t < p.list[i].at) continue;
        if (goldness(p, i, t) <= p.burn) out[i] = t;
    }
    return out;
}

function basketPoints(p, i, t) {
    return t === null ? 0 : nearness(Math.abs(goldness(p, i, t) - 1), p.perfect, p.tolerance);
}

function scoreFry(p, gestures) {
    const out = fryOut(p, gestures);
    return clamp(Math.round((out.reduce((s, t, i) => s + basketPoints(p, i, t), 0) / p.baskets) * 100));
}

const beatAt = (p, i) => p.lead + i * p.interval;
const shakeEnd = (p) => beatAt(p, p.beats - 1) + p.tolerance + 500;
const shakePoints = (p, err) => nearness(err, p.perfect, p.tolerance);

// Chaque coup compte pour le temps le plus proche ; un coup dans le vide coûte un peu
function scoreShake(p, gestures) {
    const hits = (Array.isArray(gestures) ? gestures : []).map(Number).filter((t) => Number.isFinite(t) && t >= 0).sort((a, b) => a - b).slice(0, 60);
    const best = Array(p.beats).fill(0);
    let wild = 0;
    for (const t of hits) {
        const i = clamp(Math.round((t - p.lead) / p.interval), 0, p.beats - 1);
        const pts = shakePoints(p, Math.abs(t - beatAt(p, i)));
        if (pts <= 0 || best[i] > 0) wild++;
        else best[i] = pts;
    }
    return clamp(Math.round(((best.reduce((s, x) => s + x, 0) - wild * 0.3) / p.beats) * 100));
}

function scoreFrying(p, gestures) {
    const g = gestures && typeof gestures === "object" ? gestures : {};
    const detail = { fry: scoreFry(p.fry, g.fry), shake: scoreShake(p.shake, g.shake) };
    // Rien de sorti de l'huile : rien à servir, même bien salé
    return { detail, score: detail.fry ? Math.round(detail.fry * WEIGHTS.fry + detail.shake * WEIGHTS.shake) : 0 };
}

function fryingMinDuration(p) {
    return Math.min(...p.fry.list.map((s) => s.at + ((1 - p.fry.tolerance) / s.rate) * 1000)) + shakeEnd(p.shake) - 1000;
}

/* ---------- Assemblage ---------- */

// layers : ingrédients dans l'ordre du ticket ; trays : bacs proposés (le ticket, plus des intrus), mélangés
function makeStack(layers, extras = [], random = Math.random) {
    const trays = [...new Set(layers), ...extras.filter((x) => !layers.includes(x))];
    for (let i = trays.length - 1; i > 0; i--) {
        const j = Math.floor(random() * (i + 1));
        [trays[i], trays[j]] = [trays[j], trays[i]];
    }
    return { ...STACK, layers, trays, phases: layers.map(() => Math.round(random() * 628) / 100) };
}

// Écart entre l'ingrédient tenu et le centre du burger, « held » ms après la prise (-amp à amp)
function swing(p, layer, held) {
    return p.amp * Math.sin((held / p.period) * Math.PI * 2 + p.phases[layer]);
}

// Rejoue la partie : couches posées [{ x, points }], erreurs de bac, ingrédient en main
function stackState(p, gestures) {
    const placed = [];
    let wrong = 0;
    let held = null;
    let free = 0;
    for (const [t, tray] of cleanPairs(gestures, 200)) {
        if (t > p.limit || placed.length >= p.layers.length) break;
        if (tray >= 0) {
            if (held !== null || t < free) continue;
            if (p.trays[tray] === p.layers[placed.length]) held = t;
            else wrong++;
        } else if (held !== null && t - held >= p.hand) {
            const x = swing(p, placed.length, t - held);
            placed.push({ x: Math.round(x * 1000) / 1000, points: nearness(Math.abs(x), p.perfect, p.tolerance) });
            held = null;
            free = t + p.pause;
        }
    }
    return { placed, wrong, held, free };
}

function scoreStack(p, gestures) {
    const { placed, wrong } = stackState(p, gestures);
    return clamp(Math.round((placed.reduce((s, l) => s + l.points, 0) / p.layers.length) * 100 - wrong * p.wrong));
}

// Dernier geste compté : une vraie partie dure au moins jusque-là
function stackMinDuration(p, gestures) {
    return Math.max(0, ...cleanPairs(gestures, 200).map(([t]) => t).filter((t) => t <= p.limit)) - 1000;
}

module.exports = {
    makeGrill, pieceState, grillClicks, piecePoints, scoreGrill, grillOver, grillMinDuration,
    makeFry, goldness, fryOut, basketPoints, scoreFry, beatAt, shakeEnd, shakePoints, scoreShake, scoreFrying, fryingMinDuration,
    makeStack, swing, stackState, scoreStack, stackMinDuration
};
