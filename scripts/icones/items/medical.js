// Hôpital : médicaments (pharmacie) et ingrédients médicaux
const { P, couleur, label, mulberry32 } = require("../lib");
const F = require("../formes");

// Fleur à pétales (vue de face) : centre (cx, cy), nb pétales, longueur, largeur, couleurs
function flower(cx, cy, n, len, wid, petal, heart, rot = 0, heartR = null) {
    const parts = [];
    for (let i = 0; i < n; i++) {
        const a = rot + (i / n) * Math.PI * 2;
        parts.push({ d: F.leaf(cx, cy, a, len, wid), mat: couleur(petal, { hi: 0.3 }), bevel: 0.6, rimWidth: 0.6, spec: 0.1 });
    }
    parts.push({ d: P.circle(cx, cy, heartR ?? len * 0.32), mat: couleur(heart), radial: { x: 0.4, y: 0.35, r: 1 }, rimWidth: 0.6 });
    return parts;
}

// Feuille dentelée (ortie, menthe) : base (x,y), angle, longueur, largeur
function serratedLeaf(x, y, a, len, wid, teeth = 7) {
    const c = Math.cos(a), s = Math.sin(a);
    const pt = (u, v) => `${(x + u * c - v * s).toFixed(2)} ${(y + u * s + v * c).toFixed(2)}`;
    const up = [], down = [];
    for (let i = 1; i <= teeth * 2; i++) {
        const t = i / (teeth * 2 + 1);
        const w = wid * Math.sin(Math.PI * Math.pow(t, 0.7)) * (i % 2 ? 1.12 : 0.86);
        up.push(pt(len * t, -w));
        down.unshift(pt(len * t, w));
    }
    return `M${pt(0, 0)}L${up.join("L")}L${pt(len, 0)}L${down.join("L")}Z`;
}

module.exports = {
    // ---- Médicaments ----
    antalgique: {
        parts: [
            ...F.box(54, 118, 108, 70, 40, 26, { front: couleur("#f4f6f8"), side: couleur("#d9dee4"), top: couleur("#ffffff") }),
            { d: P.rect(54, 150, 108, 14), mat: couleur("#2a7de1"), noRim: true },
            (ctx) => label(ctx, "PARACÉTAMOL", 108, 135, 10, "#1d3f73"),
            (ctx) => label(ctx, "500 mg", 108, 157, 9, "#ffffff"),
            ...F.blister(96, 168, 122, 52, 2, 4, "#fbfbfb")
        ]
    },
    sirop_febrifuge: {
        parts: F.bottle({ cx: 128, top: 34, bottom: 220, bw: 86, nw: 30, neckH: 16, shoulderH: 28, glass: couleur("#a0561a", { clair: 0.3, fonce: -0.55 }), liquid: "#d9541e", level: 100, cap: couleur("#f5f5f5"), capH: 22, label: { color: "#fffaf0", text: "SIROP", sub: "fébrifuge · enfant", stripe: "#e46b1f", size: 18 } })
    },
    serum: {
        parts: [
            // poche de perfusion
            { d: "M78 40 Q78 32 86 32 L170 32 Q178 32 178 40 L182 176 Q182 192 166 196 L142 202 L114 202 L90 196 Q74 192 74 176 Z", mat: "plastique_transp", flat: false },
            F.fillBelow("M78 40 Q78 32 86 32 L170 32 Q178 32 178 40 L182 176 Q182 192 166 196 L142 202 L114 202 L90 196 Q74 192 74 176 Z", 70, "#dcecf7", { x0: 74, x1: 182, alpha: 0.6 }),
            { d: P.rrect(98, 92, 60, 62, 3), mat: couleur("#ffffff", { spec: 0 }), flat: true, rimWidth: 0.6 },
            { d: P.rect(98, 92, 60, 16), mat: couleur("#1f6fd1"), flat: true, noRim: true },
            (ctx) => label(ctx, "NaCl", 128, 100, 11, "#ffffff"),
            (ctx) => label(ctx, "0,9 %", 128, 122, 16, "#1f4f99"),
            (ctx) => label(ctx, "500 ml", 128, 142, 9, "#333"),
            { d: P.circle(128, 42, 6), mat: "plastique_blanc", rimWidth: 0.8 },
            { d: P.rrect(120, 200, 16, 14, 3), mat: couleur("#1f6fd1") },
            { line: [[128, 214], [128, 232], [150, 240]], color: "rgba(230,240,250,0.9)", width: 3 },
            { line: [[128, 214], [128, 232], [150, 240]], color: "rgba(90,110,130,0.6)", width: 0.8 }
        ]
    },
    antibiotique: {
        parts: [
            ...F.bottle({ cx: 116, top: 44, bottom: 214, bw: 92, nw: 86, neckH: 4, shoulderH: 4, r: 8, glass: couleur("#e8862c", { clair: 0.25, fonce: -0.45 }), liquid: null, cap: "plastique_blanc", capH: 24, label: { color: "#ffffff", text: "Rx", sub: "AMOXICILLINE", size: 22, subSize: 8, y: 96, h: 86 } }),
            // gélules posées devant
            { d: "M150 200 L186 186 Q196 183 199 192 Q201 200 192 204 L156 218 Q146 220 144 212 Q142 204 150 200 Z", mat: couleur("#d33a2c"), rimWidth: 0.7 },
            { d: "M170 193 L186 186 Q196 183 199 192 Q201 200 192 204 L176 210 Z", mat: couleur("#f4f4f0"), rimWidth: 0.7 },
            { d: "M178 214 L212 206 Q221 205 222 213 Q223 221 214 222 L180 228 Q171 229 170 221 Q170 215 178 214 Z", mat: couleur("#d33a2c"), rimWidth: 0.7 },
            { d: "M196 210 L212 206 Q221 205 222 213 Q223 221 214 222 L198 225 Z", mat: couleur("#f4f4f0"), rimWidth: 0.7 }
        ]
    },
    hemostatique: {
        parts: [
            // sachet de gaze hémostatique scellé
            { d: "M48 66 L196 50 L210 186 L62 204 Z", mat: couleur("#e9edf1", { clair: 0.6 }), texture: F.weave(3, 0.06) },
            { d: "M48 66 L196 50 L198 66 L50 82 Z", mat: couleur("#c8cfd6"), noRim: true },
            { d: "M60 186 L208 170 L210 186 L62 204 Z", mat: couleur("#c8cfd6"), noRim: true },
            { d: "M56 100 L202 84 L204 108 L58 124 Z", mat: couleur("#2e7d32"), noRim: true },
            (ctx) => label(ctx, "HÉMOSTATIQUE", 130, 105, 12, "#ffffff", { rotate: -0.11 }),
            ...F.redCross(128, 150, 20),
            (ctx) => label(ctx, "GAZE STÉRILE", 132, 182, 9, "#444", { rotate: -0.11 })
        ]
    },
    morphine: {
        parts: [
            ...F.ampoule(96, 40, 214, 52, "#e9f3fb", "#ffffff"),
            (ctx) => label(ctx, "MORPHINE", 96, 132, 7.5, "#b71c1c", { rotate: -Math.PI / 2 }),
            ...F.syringe(110, 196, 130, "rgba(225,240,250,0.9)")
        ]
    },
    anesthesiant: {
        parts: [
            // flacon à capsule (sertie aluminium + bouchon caoutchouc)
            { d: "M86 70 L170 70 L170 78 Q186 82 186 96 L186 204 Q186 216 174 216 L82 216 Q70 216 70 204 L70 96 Q70 82 86 78 Z", mat: "verre", cyl: true },
            F.fillBelow("M86 70 L170 70 L170 78 Q186 82 186 96 L186 204 Q186 216 174 216 L82 216 Q70 216 70 204 L70 96 Q70 82 86 78 Z", 108, "#eef4f8", { x0: 70, x1: 186, alpha: 0.7 }),
            { d: P.rect(70.5, 124, 115, 66), mat: couleur("#ffffff", { clair: 0.2, fonce: -0.25 }), cyl: true, noRim: true },
            { d: P.rect(70.5, 124, 115, 16), mat: couleur("#6a1b9a"), cyl: true, noRim: true },
            (ctx) => label(ctx, "KÉTAMINE", 128, 158, 15, "#4a148c"),
            (ctx) => label(ctx, "50 mg/ml · IV", 128, 178, 8, "#333"),
            { d: P.rrect(80, 44, 96, 30, 4), mat: "inox", cyl: true },
            { d: P.rrect(90, 36, 76, 12, 4), mat: couleur("#7b1fa2"), cyl: true }
        ]
    },
    substitut: {
        parts: [
            ...F.box(40, 98, 120, 76, 44, 30, { front: couleur("#ffffff"), side: couleur("#dfe3e8"), top: couleur("#f7f9fb") }),
            { d: P.rect(40, 98, 120, 18), mat: couleur("#00897b"), noRim: true },
            (ctx) => label(ctx, "MÉTHADONE", 100, 107, 10, "#ffffff"),
            (ctx) => label(ctx, "sevrage", 100, 132, 11, "#00695c"),
            (ctx) => label(ctx, "40 mg", 100, 152, 10, "#333"),
            ...F.blister(100, 160, 116, 54, 2, 4, "#26a69a", { capsule: "#f5f5f5" })
        ]
    },
    adrenaline: {
        parts: [
            // stylo auto-injecteur
            { d: P.rrect(34, 106, 160, 40, 18), mat: couleur("#f3c623", { clair: 0.45 }), cyl: false, specY: 0.25 },
            { d: P.rrect(34, 106, 44, 40, 18), mat: couleur("#1e5bc6"), specY: 0.25 },
            { d: P.rrect(184, 110, 38, 32, 14), mat: couleur("#f57c00"), specY: 0.25 },
            { d: P.rrect(96, 114, 72, 24, 4), mat: couleur("#ffffff", { spec: 0 }), flat: true, rimWidth: 0.6 },
            (ctx) => label(ctx, "ADRÉNALINE", 132, 121, 8.5, "#c62828"),
            (ctx) => label(ctx, "0,3 mg", 132, 132, 8, "#333"),
            { d: P.rrect(170, 118, 10, 16, 2), mat: "plastique_transp", flat: true, noRim: true }
        ]
    },

    // ---- Ingrédients médicaux ----
    ecorce_saule: {
        parts: [0, 1, 2].flatMap((k) => {
            const y = 96 + k * 34, x = 46 + k * 10;
            const d = `M${x} ${y} Q${x + 80} ${y - 14} ${x + 160} ${y + 2} L${x + 158} ${y + 24} Q${x + 80} ${y + 12} ${x + 2} ${y + 26} Z`;
            return [
                { d, mat: couleur("#7a5636", { clair: 0.3 }), texture: (ctx, b) => {
                    const rnd = mulberry32(k + 3);
                    ctx.strokeStyle = "rgba(30,18,8,0.55)";
                    for (let i = 0; i < 18; i++) {
                        const xx = b.x + rnd() * b.w;
                        ctx.lineWidth = 0.6 + rnd();
                        ctx.beginPath(); ctx.moveTo(xx, b.y); ctx.lineTo(xx + rnd() * 6 - 3, b.y + b.h); ctx.stroke();
                    }
                } },
                { d: `M${x + 2} ${y + 20} Q${x + 80} ${y + 7} ${x + 158} ${y + 18} L${x + 158} ${y + 24} Q${x + 80} ${y + 12} ${x + 2} ${y + 26} Z`, mat: couleur("#d8b27a"), noRim: true }
            ];
        })
    },
    menthe: {
        parts: [
            { line: [[128, 226], [128, 60]], color: "#5b7d2e", width: 3 },
            ...[[128, 70, -1.57, 40, 16], [126, 104, -2.6, 58, 24], [130, 104, -0.54, 58, 24], [126, 146, -2.85, 66, 27], [130, 146, -0.29, 66, 27], [126, 186, -2.95, 60, 24], [130, 186, -0.2, 60, 24]].flatMap(([x, y, a, l, w]) => [
                { d: serratedLeaf(x, y, a, l, w, 8), mat: couleur("#3fa34d", { clair: 0.4 }), bevel: 0.8, rimWidth: 0.7, rim: "#1f5a26", spec: 0.15 },
                F.vein(x, y, a, l)
            ])
        ]
    },
    eau_sterile: {
        parts: F.bottle({ cx: 128, top: 34, bottom: 222, bw: 84, nw: 28, neckH: 10, shoulderH: 26, glass: "plastique_transp", liquid: "#dff1fb", level: 92, cap: couleur("#1e88e5"), capH: 20, liquidAlpha: 0.55, label: { color: "#ffffff", text: "EAU", sub: "STÉRILE · PPI", stripe: "#1e88e5", size: 20 } })
    },
    echinacee: {
        parts: [
            { line: [[128, 228], [124, 150]], color: "#4d6b2a", width: 3.5 },
            { d: F.leaf(126, 200, -2.4, 50, 10), mat: couleur("#4f7d32"), rimWidth: 0.6 },
            // pétales tombants roses
            ...Array.from({ length: 13 }, (_, i) => {
                const a = Math.PI * (0.05 + (i / 12) * 0.9);
                return { d: F.leaf(124, 112, a, 62, 11), mat: couleur(i % 2 ? "#d65a9a" : "#e06aa8", { hi: 0.3 }), bevel: 0.6, rimWidth: 0.6 };
            }),
            ...Array.from({ length: 8 }, (_, i) => {
                const a = -Math.PI * (0.1 + (i / 7) * 0.8);
                return { d: F.leaf(124, 112, a, 46, 10), mat: couleur("#c94f8e"), bevel: 0.6, rimWidth: 0.6 };
            }),
            // cœur conique orange
            { d: "M96 116 Q98 78 124 70 Q150 78 152 116 Q124 128 96 116 Z", mat: couleur("#c4571b", { clair: 0.35 }), radial: { x: 0.4, y: 0.3, r: 0.9 }, texture: (ctx, b) => {
                const rnd = mulberry32(5);
                for (let i = 0; i < 120; i++) { ctx.fillStyle = rnd() > 0.5 ? "rgba(255,190,90,0.7)" : "rgba(80,30,5,0.5)"; ctx.fillRect(b.x + rnd() * b.w, b.y + rnd() * b.h, 1.3, 1.3); }
            } }
        ]
    },
    miel: {
        parts: [
            { d: "M64 92 L192 92 L196 110 Q204 120 200 150 L196 206 Q194 222 178 222 L78 222 Q62 222 60 206 L56 150 Q52 120 60 110 Z", mat: "verre", cyl: true },
            F.fillBelow("M64 92 L192 92 L196 110 Q204 120 200 150 L196 206 Q194 222 178 222 L78 222 Q62 222 60 206 L56 150 Q52 120 60 110 Z", 112, "#e3a21a", { x0: 54, x1: 202, alpha: 0.92 }),
            { d: P.rrect(70, 140, 116, 50, 4), mat: couleur("#fff3d6", { spec: 0 }), cyl: true, rimWidth: 0.6 },
            (ctx) => label(ctx, "MIEL", 128, 160, 20, "#7a4a00"),
            (ctx) => label(ctx, "de fleurs", 128, 178, 9, "#7a4a00"),
            { d: P.rrect(58, 70, 140, 26, 5), mat: couleur("#d8a64a", { clair: 0.4 }), cyl: true, texture: F.ribs(3) },
            // tissu à carreaux sur le couvercle
            { d: "M52 78 Q128 52 204 78 L198 92 Q128 80 58 92 Z", mat: couleur("#c62828"), texture: (ctx, b) => {
                ctx.fillStyle = "rgba(255,255,255,0.55)";
                for (let x = b.x; x < b.x + b.w; x += 8) for (let y = b.y; y < b.y + b.h; y += 8) if (((x + y) / 8) % 2 < 1) ctx.fillRect(x, y, 4, 4);
            } },
            // cuillère à miel
            { d: "M176 40 L214 6 L220 12 L184 48 Z", mat: "bois_clair" },
            { d: P.ellipse(178, 52, 13, 11), mat: "bois_clair", texture: F.ribs(3) }
        ]
    },
    sel: {
        parts: [
            { d: P.ellipse(128, 196, 92, 22), mat: couleur("#8b6a45"), noShadow: false },
            { d: "M36 150 Q40 206 128 212 Q216 206 220 150 Z", mat: "bois_clair", texture: F.ribs(6) },
            { d: P.ellipse(128, 150, 92, 24), mat: couleur("#6e4b28") },
            (ctx) => { const { powderPile } = require("../lib"); powderPile(ctx, 128, 158, 150, 50, 4, [250, 250, 248]); },
            (ctx) => {
                const rnd = mulberry32(9);
                for (let i = 0; i < 40; i++) {
                    const x = 70 + rnd() * 116, y = 118 + rnd() * 34;
                    ctx.fillStyle = "rgba(255,255,255,0.95)";
                    ctx.fillRect(x, y, 2.2, 2.2);
                    ctx.fillStyle = "rgba(160,170,180,0.6)";
                    ctx.fillRect(x + 1.2, y + 1.2, 1, 1);
                }
            }
        ]
    },
    penicilline: {
        parts: [
            // boîte de Petri avec moisissure (penicillium)
            { d: P.ellipse(128, 150, 104, 56), mat: "verre", flat: false },
            { d: P.ellipse(128, 150, 94, 48), mat: couleur("#e8d9a0", { clair: 0.3 }), flat: true, noRim: true, alpha: 0.95 },
            ...[[100, 140, 26, 16], [156, 158, 22, 14], [130, 168, 14, 9], [86, 166, 10, 7], [168, 132, 12, 8]].flatMap(([x, y, rx, ry], i) => [
                { d: P.ellipse(x, y, rx, ry), mat: couleur("#f2f5ea"), flat: true, noRim: true },
                { d: P.ellipse(x, y, rx * 0.78, ry * 0.78), mat: couleur("#3a8f6a", { clair: 0.4 }), radial: { x: 0.45, y: 0.4, r: 0.9 }, noRim: true, texture: (ctx, b) => {
                    const rnd = mulberry32(i + 2);
                    for (let k = 0; k < 60; k++) { ctx.fillStyle = rnd() > 0.5 ? "rgba(190,230,200,0.7)" : "rgba(20,70,50,0.5)"; ctx.fillRect(b.x + rnd() * b.w, b.y + rnd() * b.h, 1.2, 1.2); }
                } }
            ]),
            { d: P.ellipse(128, 136, 104, 56), mat: "plastique_transp", flat: true, alpha: 0.45, noShadow: true },
            { d: "M60 112 Q90 96 126 94", mat: null }
        ].filter((p) => typeof p === "function" || p.mat !== null)
    },
    ail_sauvage: {
        parts: [
            ...[[-2.2, 120], [-1.85, 130], [-1.4, 128], [-1.05, 118]].flatMap(([a, l], i) => [
                { d: F.leaf(128, 188, a, l, 17), mat: couleur(i % 2 ? "#3b8a32" : "#48993c", { clair: 0.35 }), bevel: 0.8, rimWidth: 0.7 },
                F.vein(128, 188, a, l)
            ]),
            // fleurs blanches en ombelle
            { line: [[128, 188], [150, 80]], color: "#5b8a30", width: 2.2 },
            ...[[150, 66], [140, 72], [160, 72], [146, 58], [158, 58], [152, 80], [138, 62], [164, 64]].flatMap(([x, y]) => flower(x, y, 6, 6, 2.6, "#ffffff", "#f3e48a", 0, 1.6)),
            // bulbe
            { d: "M108 196 Q104 178 128 172 Q152 178 148 196 Q146 212 128 216 Q110 212 108 196 Z", mat: couleur("#f1ead8", { clair: 0.4 }), radial: { x: 0.4, y: 0.35, r: 0.9 } },
            { line: [[118, 182], [116, 208]], color: "rgba(150,130,100,0.5)", width: 0.8 },
            { line: [[138, 182], [140, 208]], color: "rgba(150,130,100,0.5)", width: 0.8 },
            ...[-8, -3, 2, 7].map((dx) => ({ line: [[128 + dx, 214], [128 + dx * 1.8, 230]], color: "#cdbf9c", width: 1 }))
        ]
    },
    ortie: {
        parts: [
            { line: [[128, 230], [128, 50]], color: "#3f6a24", width: 3.4 },
            ...[[128, 60, -1.57, 36, 14], [126, 96, -2.55, 60, 26], [130, 96, -0.59, 60, 26], [126, 144, -2.75, 72, 30], [130, 144, -0.39, 72, 30], [126, 194, -2.9, 66, 27], [130, 194, -0.24, 66, 27]].flatMap(([x, y, a, l, w]) => [
                { d: serratedLeaf(x, y, a, l, w, 9), mat: couleur("#2f7a2e", { clair: 0.35 }), bevel: 0.8, rimWidth: 0.7, rim: "#143d16", spec: 0.12 },
                F.vein(x, y, a, l)
            ]),
            // poils urticants
            (ctx) => {
                const rnd = mulberry32(4);
                ctx.strokeStyle = "rgba(230,245,220,0.6)";
                ctx.lineWidth = 0.5;
                for (let i = 0; i < 60; i++) { const y = 60 + rnd() * 170; ctx.beginPath(); ctx.moveTo(128, y); ctx.lineTo(128 + (rnd() > 0.5 ? 4 : -4), y - 2); ctx.stroke(); }
            }
        ]
    },
    aloe_vera: {
        parts: [
            ...[[-2.05, 150, 22], [-1.05, 150, 22], [-1.75, 170, 24], [-1.35, 170, 24], [-1.57, 120, 20], [-2.5, 110, 18], [-0.62, 110, 18]].map(([a, l, w], i) => {
                const x = 128, y = 214;
                const c = Math.cos(a), s = Math.sin(a);
                const pt = (u, v) => `${(x + u * c - v * s).toFixed(1)} ${(y + u * s + v * c).toFixed(1)}`;
                // feuille épaisse avec dents
                const up = [], dn = [];
                for (let k = 1; k <= 12; k++) { const t = k / 13; const ww = w * (1 - t) * (k % 2 ? 1 : 0.82); up.push(pt(l * t, -ww)); dn.unshift(pt(l * t, ww)); }
                return { d: `M${pt(0, -w)}L${up.join("L")}L${pt(l, 0)}L${dn.join("L")}L${pt(0, w)}Z`, mat: couleur(i % 2 ? "#5f9e62" : "#6aab6c", { clair: 0.35 }), rimWidth: 0.7, rim: "#24502a", texture: (ctx, b) => {
                    const rnd = mulberry32(i + 1);
                    for (let k = 0; k < 40; k++) { ctx.fillStyle = "rgba(235,245,230,0.55)"; ctx.fillRect(b.x + rnd() * b.w, b.y + rnd() * b.h, 1.6, 0.9); }
                } };
            }),
            // morceau coupé avec le gel
            { d: "M150 206 L214 190 L220 214 L156 230 Z", mat: couleur("#5f9e62") },
            { d: "M154 210 L212 196 L216 212 L158 226 Z", mat: couleur("#dff0d0", { clair: 0.5 }), alpha: 0.9 }
        ]
    },
    pavot: {
        parts: [
            { line: [[96, 228], [100, 118]], color: "#5e8a4a", width: 3 },
            { line: [[158, 228], [162, 150]], color: "#5e8a4a", width: 3 },
            // fleur rouge
            ...[0, 1, 2, 3].map((i) => ({ d: F.leaf(98, 98, -Math.PI / 2 + (i - 1.5) * 1.1, 56, 34), mat: couleur(i % 2 ? "#d7261e" : "#e5352a", { clair: 0.3 }), bevel: 0.8, rimWidth: 0.7, rim: "#6d0c08" })),
            { d: P.circle(98, 96, 13), mat: couleur("#1f1a14"), radial: { x: 0.4, y: 0.4, r: 0.9 } },
            { d: P.circle(98, 94, 6), mat: couleur("#7a8f3c") },
            // capsule (tête de pavot) incisée
            { d: P.ellipse(162, 130, 24, 28), mat: couleur("#7fa35a", { clair: 0.35 }), radial: { x: 0.35, y: 0.3, r: 0.9 } },
            { d: "M140 104 L184 104 L178 96 L170 102 L162 94 L154 102 L146 96 Z", mat: couleur("#6b8c4a") },
            ...[-10, -3, 4, 11].map((dx) => ({ line: [[162 + dx, 112], [162 + dx * 1.15, 150]], color: "rgba(255,255,255,0.75)", width: 1.1 })),
            ...[[152, 140], [166, 146], [174, 128]].map(([x, y]) => ({ d: P.ellipse(x, y, 2.4, 3.2), mat: couleur("#f5efe0"), flat: true, noRim: true }))
        ]
    },
    alcool_medical: {
        parts: F.bottle({ cx: 128, top: 30, bottom: 222, bw: 82, nw: 26, neckH: 14, shoulderH: 22, glass: "plastique_transp", liquid: "#d9ecff", level: 84, liquidAlpha: 0.5, cap: couleur("#e53935"), capH: 20, label: { color: "#ffffff", text: "70°", sub: "ALCOOL MODIFIÉ", stripe: "#e53935", size: 24, subSize: 7 } })
    },
    valeriane: {
        parts: [
            ...[[128, 230, 104, 90], [128, 230, 150, 84], [128, 230, 128, 70]].map(([x0, y0, x1, y1]) => ({ line: [[x0, y0], [x1, y1]], color: "#5a7d33", width: 2.4 })),
            ...[[128, 214, -2.5, 46, 9], [128, 214, -0.64, 46, 9], [128, 196, -2.3, 40, 8], [128, 196, -0.84, 40, 8]].map(([x, y, a, l, w]) => ({ d: F.leaf(x, y, a, l, w), mat: couleur("#4f8a32"), rimWidth: 0.6 })),
            // ombelles de petites fleurs rose pâle
            ...[[104, 80], [150, 74], [128, 60]].flatMap(([cx, cy], k) => {
                const rnd = mulberry32(k + 11);
                return Array.from({ length: 16 }, () => {
                    const a = rnd() * Math.PI * 2, r = Math.sqrt(rnd()) * 22;
                    return flower(cx + Math.cos(a) * r, cy + Math.sin(a) * r * 0.6, 5, 4.6, 2.2, rnd() > 0.5 ? "#f8e1ec" : "#f2c9dc", "#f7f3e8", rnd() * 2, 1.4);
                }).flat();
            })
        ]
    },
    ephedra: {
        parts: [
            ...[[128, 230, 96, 40], [128, 230, 112, 34], [128, 230, 132, 30], [128, 230, 150, 36], [128, 230, 166, 46], [128, 230, 84, 56], [128, 230, 178, 62]].flatMap(([x0, y0, x1, y1]) => {
                const segs = [];
                for (let k = 0; k < 6; k++) {
                    const t = k / 6, t2 = (k + 1) / 6;
                    const a = [x0 + (x1 - x0) * t, y0 + (y1 - y0) * t], b = [x0 + (x1 - x0) * t2, y0 + (y1 - y0) * t2];
                    segs.push({ line: [a, b], color: "#6a8f3a", width: 3.4 });
                    segs.push({ line: [[b[0] - 2.6, b[1]], [b[0] + 2.6, b[1]]], color: "#3e5a1e", width: 1.6 });
                }
                return segs;
            }),
            { d: P.rrect(110, 196, 36, 12, 4), mat: couleur("#b08a4a"), rimWidth: 0.7 },
            ...[[96, 40], [150, 36], [178, 62]].map(([x, y]) => ({ d: P.circle(x, y, 4.5), mat: couleur("#c94a2a"), radial: { x: 0.35, y: 0.3, r: 1 } }))
        ]
    },
    digitale: {
        parts: [
            { line: [[128, 232], [128, 28]], color: "#557a33", width: 3 },
            { d: F.leaf(126, 214, -2.7, 62, 16), mat: couleur("#4f7f37"), rimWidth: 0.7 },
            { d: F.leaf(130, 214, -0.44, 62, 16), mat: couleur("#4f7f37"), rimWidth: 0.7 },
            // clochettes violettes
            ...[[0, 40, 1], [1, 62, -1], [2, 84, 1], [3, 106, -1], [4, 128, 1], [5, 150, -1], [6, 170, 1]].flatMap(([k, y, side]) => {
                const x = 128 + side * (12 - k * 0.6), s = 1 - k * 0.04;
                const L = 34 * s, W = 13 * s;
                const ex = x + side * L;
                return [
                    { d: `M${x} ${y - W * 0.5} Q${x + side * L * 0.6} ${y - W * 0.8} ${ex} ${y - W} L${ex} ${y + W} Q${x + side * L * 0.6} ${y + W * 0.8} ${x} ${y + W * 0.5} Z`, mat: couleur("#a1479f", { clair: 0.35 }), rimWidth: 0.7, rim: "#4a1648" },
                    { d: P.ellipse(ex, y, 3.6 * s, W), mat: couleur("#f1d6ef"), flat: true, rimWidth: 0.6 },
                    ...[-0.4, 0, 0.4].map((f) => ({ d: P.circle(ex - side * 1, y + W * f, 1.1), mat: couleur("#5a1050"), flat: true, noRim: true }))
                ];
            }),
            { d: P.ellipse(128, 24, 5, 8), mat: couleur("#9f5aa0") }
        ]
    }
};
