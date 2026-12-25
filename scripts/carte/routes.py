"""ROUTES DE LEONIDA : prépare src/taxi/roads.json, le réseau routier qui sert à mesurer les courses de taxi.

    git clone --depth 1 https://github.com/fbritoferreira/gta6 /tmp/gta6
    python3 scripts/carte/routes.py /tmp/gta6/public/data/roads.json

Source : « Open GTA 6 Map » (fbritoferreira), licence CC BY 4.0. Les routes y sont tracées sur la carte du jeu.
Coordonnées de 0 à 1024, comme la carte du panel. 1 unité = 18 mètres du jeu : le jeu donne à sa carte
24 576 m de côté, et le carré de 1024 en fait les trois quarts (24 576 × 0,75 / 1024 = 18).

Ce que fait le script :
- coupe chaque route là où une autre la rejoint : ce sont les carrefours (nodes) ;
- relie les bouts de route qui s'arrêtent juste avant une autre (tracé d'origine un peu court) ;
- relie les morceaux restés à part (îles, pont manquant) au point le plus proche du réseau ;
- allège les tracés, les longueurs restant celles d'avant.

Résultat : { unit, nodes: [x, y, …], edges: [[a, b, type, longueur, [x, y, …]], …] }, en centièmes d'unité.
Les points du tracé sont ceux entre a et b. type : 0 autoroute, 1 grand axe, 2 rue, 3 chemin.
"""

import json
import math
import sys
from collections import defaultdict
from pathlib import Path

OUT = Path(__file__).resolve().parents[2] / "src" / "taxi" / "roads.json"
KINDS = {"highway": 0, "main": 1, "street": 2, "minor": 3}
JOIN = 0.5  # un bout de route à moins de 9 m d'une autre la rejoint
BRIDGE = 14  # un morceau à part est relié s'il est à moins de 250 m
SMALL = 4  # plus petit que ça (72 m) et isolé : une allée, on l'oublie
SIMPLE = 0.06  # tracé allégé à 1 m près


def project(p, a, b):
    """Le point de [a, b] le plus proche de p : (distance, position de 0 à 1)."""
    dx, dy = b[0] - a[0], b[1] - a[1]
    size = dx * dx + dy * dy
    t = max(0, min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / size)) if size else 0
    return math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy), t


class Grid:
    """Les segments de toutes les routes, rangés par cases de 1 unité."""

    def __init__(self, lines):
        self.lines, self.cells = lines, defaultdict(set)
        for i, line in enumerate(lines):
            for j, (a, b) in enumerate(zip(line, line[1:])):
                for x in range(int(min(a[0], b[0])), int(max(a[0], b[0])) + 1):
                    for y in range(int(min(a[1], b[1])), int(max(a[1], b[1])) + 1):
                        self.cells[x, y].add((i, j))

    def nearest(self, p, reach, keep):
        """(distance, route, segment, position) ou None. keep(route) : celles qui comptent."""
        best = None
        r = math.ceil(reach)
        for x in range(int(p[0]) - r, int(p[0]) + r + 1):
            for y in range(int(p[1]) - r, int(p[1]) + r + 1):
                for i, j in self.cells.get((x, y), ()):
                    if keep(i):
                        d, t = project(p, self.lines[i][j], self.lines[i][j + 1])
                        if d <= reach and (best is None or d < best[0]):
                            best = (d, i, j, t)
        return best


def simplify(line):
    if len(line) < 3:
        return line
    far, at = max((project(p, line[0], line[-1])[0], i) for i, p in enumerate(line[1:-1], 1))
    return simplify(line[: at + 1])[:-1] + simplify(line[at:]) if far > SIMPLE else [line[0], line[-1]]


def main(source):
    roads = json.loads(Path(source).read_text())["features"]
    lines = [[tuple(p) for p in f["geometry"]["coordinates"]] for f in roads]
    kinds = [KINDS[f["properties"]["kind"]] for f in roads]
    grid = Grid(lines)
    size = [sum(map(math.dist, line, line[1:])) for line in lines]

    # Morceaux du réseau : quelles routes se touchent
    group = list(range(len(lines)))

    def root(i):
        while group[i] != i:
            group[i] = i = group[group[i]]
        return i

    cuts = defaultdict(list)  # route -> [(segment, position, carrefour)]
    links = []  # (point du bout, carrefour visé, type)

    def join(i, p, hit):
        _, k, j, t = hit
        a, b = lines[k][j], lines[k][j + 1]
        q = (a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t)
        cuts[k].append((j, t, q))
        links.append((p, q, kinds[i]))
        group[root(i)] = root(k)

    for i, line in enumerate(lines):
        for p in (line[0], line[-1]):
            hit = grid.nearest(p, JOIN, lambda k: k != i)
            if hit:
                join(i, p, hit)

    # Morceaux à part : reliés au réseau principal, du plus grand au plus petit
    weight = defaultdict(float)
    for i in range(len(lines)):
        weight[root(i)] += size[i]
    biggest = max(weight, key=weight.get)
    for g in sorted(weight, key=weight.get, reverse=True):
        if root(g) == root(biggest) or weight[g] < SMALL:
            continue
        members = [i for i in range(len(lines)) if root(i) == root(g)]
        best = None
        for i in members:
            for p in (lines[i][0], lines[i][-1]):
                hit = grid.nearest(p, best[0][0] if best else BRIDGE, lambda k: root(k) == root(biggest))
                if hit and (best is None or hit[0] < best[0][0]):
                    best = (hit, i, p)
        where = "x %.0f, y %.0f" % lines[members[0]][0]
        if best:
            join(best[1], best[2], best[0])
            if weight[g] > 50:
                print(f"relié à {best[0][0] * 18:.0f} m : {weight[g] * 0.018:.1f} km de routes ({where})")
        else:
            print(f"laissé de côté : {weight[g] * 0.018:.1f} km de routes ({where})")

    # Le graphe
    ids, edges = {}, []

    def node(p):
        return ids.setdefault((round(p[0] * 100), round(p[1] * 100)), len(ids))

    def edge(line, kind):
        a, b, length = node(line[0]), node(line[-1]), sum(map(math.dist, line, line[1:]))
        if a != b or length > 0.5:
            middle = [round(v * 100) for p in simplify(line)[1:-1] for v in p]
            edges.append([a, b, kind, round(length * 100), middle])

    for i, line in enumerate(lines):
        if root(i) != root(biggest):
            continue
        part, start = [line[0]], 0
        for j, t, q in sorted(cuts[i]):
            part += line[start + 1 : j + 1] + [q]
            edge(part, kinds[i])
            part, start = [q], j
        edge(part + line[start + 1 :], kinds[i])
    for p, q, kind in links:
        if (round(p[0] * 100), round(p[1] * 100)) in ids and node(p) != node(q):
            edge([p, q], kind)

    out = {"unit": 100, "nodes": [v for p in ids for v in p], "edges": edges}
    OUT.write_text(json.dumps(out, separators=(",", ":")))
    print(f"{len(ids)} carrefours, {len(edges)} tronçons, {sum(e[3] for e in edges) * 0.00018:.0f} km, {OUT.stat().st_size // 1024} Ko")


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    main(sys.argv[1])
