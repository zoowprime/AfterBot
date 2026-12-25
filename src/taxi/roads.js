// =========================================
// TAXI — le trajet par la route entre deux points de la carte, en vrais mètres de GTA 6
// -----------------------------------------
// roads.json : le réseau routier de Leonida (fabriqué par scripts/carte/routes.py,
// données « Open GTA 6 Map », CC BY 4.0). Coordonnées de 0 à 1024, comme la carte du panel.
// Échelle du jeu : 1 unité de la carte = 18 mètres.
// Le trajet choisi est le plus logique, comme un GPS : les grands axes sont préférés aux
// petites rues et aux chemins. La distance rendue, elle, est toujours la vraie.
// Les sens uniques ne sont pas connus : ils ne comptent pas.
// =========================================

const { unit, nodes, edges } = require("./roads.json");

const METERS = 18;                      // mètres par unité de carte
const MAX_OFF_ROAD = 400;               // mètres : plus loin d'une route, aucun taxi n'y va
const COST = [0.8, 0.9, 1, 1.6];        // autoroute, grand axe, rue, chemin
// On ne monte pas dans un taxi au milieu de l'autoroute : à distance presque égale, une rue est préférée
const STOP_PENALTY = [2, 0, 0, 0.5];
const CELL = 8;                         // cases de recherche, en unités

const X = (n) => nodes[n * 2] / unit;
const Y = (n) => nodes[n * 2 + 1] / unit;

const ways = Array.from({ length: nodes.length / 2 }, () => []);   // carrefour -> tronçons
const cells = new Map();                                           // case -> tronçons
edges.forEach(([a, b], e) => {
    ways[a].push(e);
    if (b !== a) ways[b].push(e);
    const line = lineOf(e);
    const seen = new Set();
    for (let i = 1; i < line.length; i++) {
        const [p, q] = [line[i - 1], line[i]];
        for (let x = Math.floor(Math.min(p[0], q[0]) / CELL); x <= Math.floor(Math.max(p[0], q[0]) / CELL); x++) {
            for (let y = Math.floor(Math.min(p[1], q[1]) / CELL); y <= Math.floor(Math.max(p[1], q[1]) / CELL); y++) seen.add(`${x}:${y}`);
        }
    }
    for (const key of seen) cells.has(key) ? cells.get(key).push(e) : cells.set(key, [e]);
});

// Le tracé d'un tronçon, de a vers b
function lineOf(e) {
    const [a, b, , , middle] = edges[e];
    const line = [[X(a), Y(a)]];
    for (let i = 0; i < middle.length; i += 2) line.push([middle[i] / unit, middle[i + 1] / unit]);
    line.push([X(b), Y(b)]);
    return line;
}

const dist = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]);
const lengthOf = (line) => line.reduce((s, p, i) => (i ? s + dist(line[i - 1], p) : 0), 0);

// Le point de la route le plus proche : { edge, point, off, share, before, after } ou null
function snap(spot) {
    const p = [spot.x, spot.y];
    const reach = MAX_OFF_ROAD / METERS;
    const r = Math.ceil(reach / CELL);
    const [cx, cy] = [Math.floor(p[0] / CELL), Math.floor(p[1] / CELL)];
    const near = new Set();
    for (let x = cx - r; x <= cx + r; x++) for (let y = cy - r; y <= cy + r; y++) for (const e of cells.get(`${x}:${y}`) || []) near.add(e);
    let best = null;
    for (const e of near) {
        const line = lineOf(e);
        for (let i = 1; i < line.length; i++) {
            const [a, b] = [line[i - 1], line[i]];
            const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
            const size = dx * dx + dy * dy;
            const t = size ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / size)) : 0;
            const point = [a[0] + dx * t, a[1] + dy * t];
            const off = dist(p, point);
            const score = off + STOP_PENALTY[edges[e][2]];
            if (off <= reach && (!best || score < best.score)) best = { edge: e, i, point, off, score };
        }
    }
    if (!best) return null;
    const line = lineOf(best.edge);
    const before = [...line.slice(0, best.i), best.point];
    const after = [best.point, ...line.slice(best.i)];
    // Les tracés sont allégés : la part du tronçon s'applique à sa vraie longueur
    const total = lengthOf(line);
    return { edge: best.edge, point: best.point, off: best.off, share: total ? lengthOf(before) / total : 0, before, after };
}

// File d'attente triée (tas binaire)
class Queue {
    items = [];
    push(cost, node) {
        const h = this.items;
        let i = h.push([cost, node]) - 1;
        while (i && h[(i - 1) >> 1][0] > h[i][0]) {
            const up = (i - 1) >> 1;
            [h[i], h[up]] = [h[up], h[i]];
            i = up;
        }
    }
    pop() {
        const h = this.items;
        const top = h[0];
        const last = h.pop();
        if (!h.length) return top;
        h[0] = last;
        for (let i = 0; ;) {
            let low = i;
            for (const c of [2 * i + 1, 2 * i + 2]) if (c < h.length && h[c][0] < h[low][0]) low = c;
            if (low === i) return top;
            [h[i], h[low]] = [h[low], h[i]];
            i = low;
        }
    }
}

const real = (e) => edges[e][3] / unit;

// Tracé allégé avant de l'enregistrer : aucun point retiré n'était à plus de 2 mètres du trait
function lighten(line) {
    const keep = new Set([0, line.length - 1]);
    const todo = [[0, line.length - 1]];
    while (todo.length) {
        const [a, b] = todo.pop();
        const [p, q] = [line[a], line[b]];
        const long = dist(p, q);
        let far = 0.11;
        let at = 0;
        for (let i = a + 1; i < b; i++) {
            const off = long ? Math.abs((q[0] - p[0]) * (p[1] - line[i][1]) - (p[0] - line[i][0]) * (q[1] - p[1])) / long : dist(p, line[i]);
            if (off > far) [far, at] = [off, i];
        }
        if (at) {
            keep.add(at);
            todo.push([a, at], [at, b]);
        }
    }
    return line.filter((p, i) => keep.has(i));
}

// { meters, line: [[x, y], …] } ou null si l'un des deux points est loin de toute route
function route(from, to) {
    const start = snap(from);
    const end = snap(to);
    if (!start || !end) return null;
    const off = start.off + end.off;
    const done = (units, line) => ({
        meters: Math.round((units + off) * METERS),
        line: lighten([[from.x, from.y], ...line, [to.x, to.y]].filter((p, i, all) => !i || dist(p, all[i - 1]) > 0.02).map((p) => p.map((v) => Math.round(v * 100) / 100)))
    });

    const cost = (e) => real(e) * COST[edges[e][2]];
    // Départ et arrivée sur le même tronçon : tout droit
    let best = Infinity;
    let straight = false;
    if (start.edge === end.edge) {
        best = Math.abs(start.share - end.share) * cost(start.edge);
        straight = true;
    }
    const goal = new Map();             // carrefour d'où l'on finit -> ce qu'il reste à payer
    const [ga, gb] = edges[end.edge];
    goal.set(ga, end.share * cost(end.edge));
    goal.set(gb, Math.min(goal.get(gb) ?? Infinity, (1 - end.share) * cost(end.edge)));

    const least = COST[0] * 0.98;       // jamais plus que le vrai coût : le trajet trouvé est le meilleur
    const guess = (n) => Math.hypot(X(n) - end.point[0], Y(n) - end.point[1]) * least;
    const spent = new Map();
    const came = new Map();             // carrefour -> tronçon qui y mène
    const closed = new Set();
    const queue = new Queue();
    const [sa, sb] = edges[start.edge];
    const enter = (n, c, by) => {
        if (c >= (spent.get(n) ?? Infinity)) return;
        spent.set(n, c);
        came.set(n, by);
        queue.push(c + guess(n), n);
    };
    enter(sa, start.share * cost(start.edge), "a");
    enter(sb, (1 - start.share) * cost(start.edge), "b");
    let last = null;
    while (queue.items.length) {
        const [bound, n] = queue.pop();
        if (bound >= best) break;
        if (closed.has(n)) continue;
        closed.add(n);
        const c = spent.get(n);
        if (goal.has(n) && c + goal.get(n) < best) {
            best = c + goal.get(n);
            last = n;
            straight = false;
        }
        for (const e of ways[n]) enter(edges[e][0] === n ? edges[e][1] : edges[e][0], c + cost(e), e);
    }

    if (straight) {
        const line = lineOf(start.edge);
        const [low, high] = start.share <= end.share ? [start, end] : [end, start];
        const between = line.slice(low.before.length - 1, line.length - high.after.length + 1);
        const path = [low.point, ...between, high.point];
        return done(Math.abs(start.share - end.share) * real(start.edge), start === low ? path : path.reverse());
    }
    if (last === null) return null;

    // On remonte de l'arrivée au départ
    const byA = last === ga && end.share * cost(end.edge) <= (goal.get(last) ?? Infinity) + 1e-9;
    let units = (byA ? end.share : 1 - end.share) * real(end.edge);
    const parts = [byA ? end.before : [...end.after].reverse()];
    let n = last;
    while (typeof came.get(n) === "number") {
        const e = came.get(n);
        const line = lineOf(e);
        units += real(e);
        parts.push(edges[e][1] === n ? line : line.reverse());
        n = edges[e][1] === n ? edges[e][0] : edges[e][1];
    }
    const toA = came.get(n) === "a";
    units += (toA ? start.share : 1 - start.share) * real(start.edge);
    parts.push(toA ? [...start.before].reverse() : start.after);
    return done(units, parts.reverse().flat());
}

module.exports = { METERS, MAX_OFF_ROAD, route };
