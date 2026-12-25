// Métallurgie : minerais, charbon, métal traité, outils de garage, kit de custom et caisses
const { P, couleur, label, mulberry32 } = require("../lib");
const { box, ribs } = require("../formes");

/* ---------- Matières ---------- */

// Morceau de roche à facettes : contour irrégulier, arêtes claires, veines du minerai
function rocher(cx, cy, r, seed, color, vein) {
    const rnd = mulberry32(seed);
    const pts = Array.from({ length: 9 }, (_, i) => {
        const a = (i / 9) * Math.PI * 2 + rnd() * 0.3;
        const k = r * (0.82 + rnd() * 0.28);
        return [Math.round(cx + Math.cos(a) * k * 1.12), Math.round(cy + Math.sin(a) * k * 0.86)];
    });
    const heart = [cx - r * 0.18, cy - r * 0.22];
    return { d: P.poly(pts), mat: couleur(color, { spec: 0.05, hi: 0.3 }), radial: { x: 0.34, y: 0.26, r: 0.95 }, texture: (ctx, b) => {
        // Facettes : une sur deux plus sombre
        pts.forEach((p, i) => {
            const q = pts[(i + 1) % pts.length];
            ctx.fillStyle = q[1] > cy ? `rgba(0,0,0,${0.12 + rnd() * 0.22})` : `rgba(255,255,255,${rnd() * 0.16})`;
            ctx.beginPath(); ctx.moveTo(...heart); ctx.lineTo(...p); ctx.lineTo(...q); ctx.fill();
        });
        for (let i = 0; i < 240; i++) {
            ctx.fillStyle = rnd() > 0.5 ? "rgba(255,255,255,0.13)" : "rgba(0,0,0,0.2)";
            ctx.fillRect(b.x + rnd() * b.w, b.y + rnd() * b.h, 1.3, 1.3);
        }
        if (!vein) return;
        for (let i = 0; i < 9; i++) {
            const x = b.x + b.w * (0.12 + rnd() * 0.7), y = b.y + b.h * (0.12 + rnd() * 0.7), s = r * (0.08 + rnd() * 0.15);
            const g = ctx.createLinearGradient(x - s, y - s, x + s, y + s);
            vein.forEach((c, k) => g.addColorStop(k / (vein.length - 1), c));
            ctx.fillStyle = g;
            ctx.beginPath(); ctx.moveTo(x - s, y); ctx.lineTo(x - s * 0.2, y - s * 0.9); ctx.lineTo(x + s * 1.2, y - s * 0.3); ctx.lineTo(x + s * 0.7, y + s * 0.8); ctx.lineTo(x - s * 0.4, y + s * 0.7); ctx.fill();
        }
    } };
}
const tas = (color, vein) => [rocher(88, 172, 46, 3, color, vein), rocher(170, 168, 50, 8, color, vein), rocher(128, 112, 52, 21, color, vein), rocher(208, 208, 20, 5, color, vein), rocher(50, 208, 17, 12, color, vein)];

// Lingot : dessus, face, côté, poinçon sur le dessus
function lingot(x, y, mat, text) {
    return [
        { d: P.poly([[x + 14, y], [x + 104, y], [x + 118, y + 34], [x, y + 34]]), mat, texture: (ctx) => label(ctx, text, x + 59, y + 18, 13, "rgba(0,0,0,0.42)") },
        { d: P.poly([[x, y + 34], [x + 118, y + 34], [x + 112, y + 62], [x + 6, y + 62]]), mat, specY: 0.12 }
    ];
}
const pile = (mat, text) => [...lingot(16, 150, mat, text), ...lingot(122, 150, mat, text), ...lingot(69, 84, mat, text)];

/* ---------- Outils ---------- */

const boulon = (x, y, r) => [
    { d: P.poly(Array.from({ length: 6 }, (_, i) => [x + Math.cos(i * Math.PI / 3) * r, y + Math.sin(i * Math.PI / 3) * r])), mat: "inox" },
    { d: P.circle(x, y, r * 0.62), mat: "chrome", noShadow: true, rimWidth: 0.6 }
];
const ecrou = (x, y, r, a = 0) => ({ rotate: a, at: [x, y], group: [
    { d: `${P.poly(Array.from({ length: 6 }, (_, i) => [x + Math.cos(i * Math.PI / 3) * r, y + Math.sin(i * Math.PI / 3) * r]))}${P.circle(x, y, r * 0.5)}`, mat: "inox", rule: "evenodd" }
] });
const visLongue = (x, y, a) => ({ rotate: a, at: [x, y], group: [
    { d: P.rect(x - 30, y - 7, 66, 14), mat: "inox", texture: (ctx, b) => ribs(4)(ctx, b) },
    { d: P.rrect(x - 46, y - 14, 18, 28, 3), mat: "chrome" }
] });

// Clé plate : mâchoire ouverte en haut, œil en bas
const cle = (x, a, k) => ({ rotate: a, at: [x, 128], scale: k, group: [
    { d: `M${x - 8} 74H${x + 8}V188H${x - 8}Z`, mat: "chrome", cyl: true },
    { d: `M${x - 12} 34L${x - 24} 46V66L${x - 8} 82H${x + 8}L${x + 24} 66V46L${x + 12} 34V56L${x} 62L${x - 12} 56Z`, mat: "chrome" },
    { d: `${P.circle(x, 200, 20)}${P.circle(x, 200, 10)}`, mat: "chrome", rule: "evenodd" }
] });

/* ---------- Caisses ---------- */

// Caisse en bois cerclée de métal : planches, coins, bande de couleur avec le contenu
function caisse(color, text, sub) {
    const planches = (ctx, b) => {
        ctx.fillStyle = "rgba(20,10,4,0.55)";
        for (let k = 1; k < 4; k++) ctx.fillRect(b.x, b.y + (b.h * k) / 4, b.w, 1.6);
    };
    return { parts: [
        ...box(26, 92, 172, 120, 34, 34, { front: "bois", side: "bois", top: "bois_clair" }, { front: { texture: planches }, side: { texture: planches } }),
        { d: P.rect(26, 92, 14, 120), mat: "acier", noShadow: true }, { d: P.rect(184, 92, 14, 120), mat: "acier", noShadow: true },
        { d: P.rect(26, 92, 172, 8), mat: "acier", noShadow: true }, { d: P.rect(26, 204, 172, 8), mat: "acier", noShadow: true },
        ...[[33, 106], [33, 198], [191, 106], [191, 198]].map(([x, y]) => ({ d: P.circle(x, y, 2.6), mat: "chrome", noShadow: true, rimWidth: 0.5 })),
        { d: P.rect(40, 124, 144, 54), mat: couleur(color, { spec: 0.12 }), noShadow: true },
        (ctx) => { label(ctx, text, 112, 144, Math.min(22, 150 / (text.length * 0.66)), "#ffffff"); label(ctx, sub, 112, 165, 10, "rgba(255,255,255,0.85)"); }
    ] };
}

module.exports = {
    minerai_fer: { parts: tas("#6b5a55", ["#ffb07a", "#b4532a", "#6e2c14"]) },
    minerai_cuivre: { parts: tas("#5b625f", ["#7fe3c4", "#d98a4e", "#8a4a22"]) },
    charbon: { parts: tas("#26282c", ["#8b9099", "#3b3e44", "#121316"]) },

    fer_traite: { parts: pile(couleur("#9aa3ad", { spec: 0.6, hi: 0.6 }), "FER") },
    cuivre_traite: { parts: pile("cuivre", "CUIVRE") },

    jeu_cles: { parts: [cle(74, -0.34, 0.92), cle(182, 0.34, 0.92), cle(128, 0, 1.06)] },

    boulonnerie: { parts: [visLongue(92, 92, -0.5), visLongue(170, 118, 0.7), ...boulon(66, 160, 24), ecrou(122, 170, 26, 0.3), ...boulon(178, 188, 27), ecrou(206, 74, 20, 0.5), ecrou(126, 214, 17, 0.1)] },

    // Cric rouleur : châssis rouge, bras levé, roulettes, manche
    cric: { parts: [
        { line: [[176, 150], [238, 42]], color: "#1b1c1f", width: 13 }, { line: [[174, 150], [236, 42]], color: "#8c939c", width: 7 },
        { line: [[222, 66], [237, 40]], color: "#17181a", width: 15 },
        { d: P.poly([[58, 100], [80, 94], [176, 154], [160, 176]]), mat: couleur("#a81e1e", { spec: 0.4 }) },
        { d: P.rrect(40, 82, 52, 16, 5), mat: "acier", texture: ribs(5) },
        { d: "M22 172 Q22 160 36 160 H196 Q218 160 218 178 V194 H22 Z", mat: couleur("#d42a2a", { spec: 0.5 }), texture: (ctx) => label(ctx, "3 T", 118, 178, 17, "#ffffff") },
        { d: P.circle(50, 198, 20), mat: "acier_noir" }, { d: P.circle(50, 198, 8), mat: "inox", noShadow: true },
        { d: P.circle(190, 200, 18), mat: "acier_noir" }, { d: P.circle(190, 200, 7), mat: "inox", noShadow: true }
    ] },

    // Clé à choc : corps, poignée, batterie, carré d'entraînement
    cle_choc: { parts: [
        { d: P.rect(16, 88, 26, 16), mat: "chrome" },
        { d: "M36 76 L72 62 V130 L36 116 Z", mat: "acier" },
        { d: "M70 54 H190 Q214 54 214 78 V114 Q214 136 190 136 H70 Z", mat: couleur("#e8a51c", { spec: 0.4 }), texture: (ctx) => { ctx.fillStyle = "rgba(0,0,0,0.6)"; for (let k = 0; k < 5; k++) ctx.fillRect(176 + k * 7, 72, 3, 46); label(ctx, "CHOC", 122, 96, 17, "#1b1b1b"); } },
        { d: "M122 134 H172 L178 202 H134 Z", mat: "polymere", texture: ribs(5) },
        { d: "M108 136 H124 L128 160 Q112 158 108 136 Z", mat: "acier_noir" },
        { d: P.rrect(110, 198, 88, 30, 6), mat: "acier_noir", texture: (ctx) => { ctx.fillStyle = "#e8a51c"; ctx.fillRect(118, 208, 26, 5); } }
    ] },

    // Pistolet à peinture : godet, corps chromé, gâchette
    pistolet_peinture: { parts: [
        { d: "M84 26 H158 L148 88 H94 Z", mat: couleur("#d81b7a", { spec: 0.6 }) }, { d: P.rrect(78, 18, 86, 13, 5), mat: "plastique_blanc" },
        { d: P.rect(110, 86, 22, 18), mat: "inox" },
        { d: "M46 102 H186 Q202 102 202 118 Q202 134 186 134 H46 Z", mat: "chrome" },
        { d: P.poly([[46, 98], [46, 138], [24, 128], [24, 108]]), mat: "laiton" },
        { d: "M148 132 H190 L206 220 Q206 228 196 228 H176 Q168 228 166 220 Z", mat: "inox" },
        { stroke: "M112 134 Q108 172 132 188", color: "#2a2d31", width: 10 }, { stroke: "M112 134 Q108 172 132 188", color: "#c3c9cf", width: 5 },
        { d: P.rect(178, 226, 18, 14), mat: "laiton" }
    ] },

    // Perceuse à coffre : corps orange, mandrin, foret au carbure, batterie
    pied_de_biche: { parts: [
        { stroke: "M58 214 L184 74 Q204 48 180 36 Q160 28 146 46", color: "#6d1119", width: 24 },
        { stroke: "M58 214 L184 74 Q204 48 180 36 Q160 28 146 46", color: "#c4252b", width: 18 },
        { stroke: "M64 202 L180 72", color: "rgba(255,190,190,0.55)", width: 4 },
        { d: P.poly([[158, 30], [172, 42], [140, 74], [124, 78], [128, 60]]), mat: "inox", spec: 0.8 },
        { line: [[134, 72], [148, 52]], color: "rgba(20,20,26,0.8)", width: 4 },
        { d: P.poly([[50, 200], [72, 218], [40, 238], [26, 228]]), mat: "inox", spec: 0.8 }
    ] },
    perceuse: { parts: [
        { d: P.poly([[14, 86], [30, 79], [84, 79], [84, 93], [30, 93]]), mat: "inox", spec: 0.7 },
        ...[36, 50, 64].map((x) => ({ line: [[x, 93], [x + 10, 79]], color: "rgba(20,25,30,0.6)", width: 2.4 })),
        { d: P.poly([[78, 66], [106, 58], [106, 114], [78, 106]]), mat: "acier_noir", spec: 0.5 },
        { d: P.rrect(102, 44, 128, 84, 20), mat: couleur("#f0741a", { spec: 0.6 }) },
        { d: P.rrect(196, 44, 36, 84, 16), mat: "polymere", noShadow: true },
        ...[60, 74, 88, 102].map((y) => ({ d: P.rrect(204, y, 20, 6, 3), mat: "acier_noir", noShadow: true, noRim: true })),
        { d: "M140 122 H196 L208 200 H150 Z", mat: couleur("#d85f0e", { spec: 0.4 }) },
        { d: "M152 134 H186 L196 192 H160 Z", mat: "caoutchouc", noShadow: true },
        { d: P.rrect(126, 126, 18, 32, 7), mat: "acier_noir" },
        { d: P.rrect(126, 194, 106, 44, 9), mat: "polymere", spec: 0.3 },
        { d: P.rect(126, 206, 106, 6), mat: couleur("#f0741a"), noShadow: true, noRim: true },
        (ctx) => label(ctx, "36V", 160, 86, 22, "#ffffff")
    ] },

    // Kit de custom : mallette violette
    kit_custom: { parts: [
        { stroke: "M92 82 V60 Q92 50 102 50 H154 Q164 50 164 60 V82", color: "#101114", width: 14 }, { stroke: "M92 82 V60 Q92 50 102 50 H154 Q164 50 164 60 V82", color: "#4a4d53", width: 7 },
        { d: P.rrect(24, 78, 208, 134, 13), mat: couleur("#6a34c9", { spec: 0.35 }) },
        { d: P.rect(24, 124, 208, 7), mat: "acier_noir", noShadow: true },
        { d: P.rrect(56, 112, 28, 30, 4), mat: "chrome" }, { d: P.rrect(172, 112, 28, 30, 4), mat: "chrome" },
        (ctx) => { label(ctx, "CUSTOM", 128, 166, 28, "#ffffff"); label(ctx, "CLÉ À CHOC · PEINTURE", 128, 190, 10, "rgba(255,255,255,0.8)"); }
    ] },

    caisse_garage: caisse("#1f6fb8", "GARAGE", "KITS + CRIC"),
    caisse_pistolet: caisse("#a13030", "PISTOLETS", "PIÈCES × 3"),
    caisse_smg: caisse("#8a3f8f", "MITRAILL.", "PIÈCES × 2"),
    caisse_pompe: caisse("#b5651d", "POMPE", "PIÈCES × 2"),
    caisse_fusil: caisse("#4d5b2c", "FUSILS", "PIÈCES × 2"),
    caisse_precision: caisse("#2c3e50", "PRÉCISION", "AVEC LUNETTE"),
    caisse_munitions: caisse("#8d6b12", "MUNITIONS", "DOUILLES + POUDRE")
};
