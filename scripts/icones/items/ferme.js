// Ferme : graines, engrais, fumier, légumes, blé, œufs, lait, laine, cuir, viandes
const { P, couleur, label, mulberry32, cannabisLeaf } = require("../lib");
const { sack, bottle, leaf, speckles } = require("../formes");
const { Path2D } = require("@napi-rs/canvas");

// Graine ovale (chanvre : gris-brun marbré)
function graine(x, y, a, s = 1) {
    return { group: [
        { d: P.ellipse(x, y, 7 * s, 5 * s), mat: couleur("#8a7a5c", { spec: 0.5 }), radial: { x: 0.35, y: 0.3, r: 0.9 }, rimWidth: 0.6, texture: (ctx, b) => {
            const rnd = mulberry32(Math.round(x * 7 + y));
            ctx.strokeStyle = "rgba(60,45,25,0.6)"; ctx.lineWidth = 0.5;
            for (let k = 0; k < 4; k++) { ctx.beginPath(); ctx.moveTo(b.x + rnd() * b.w, b.y); ctx.lineTo(b.x + rnd() * b.w, b.y + b.h); ctx.stroke(); }
        } }
    ], rotate: a, at: [x, y] };
}

// Persillé / gras d'une viande crue
function persille(seed, n = 26) {
    return (ctx, b) => {
        const rnd = mulberry32(seed);
        ctx.strokeStyle = "rgba(255,235,225,0.55)";
        ctx.lineCap = "round";
        for (let i = 0; i < n; i++) {
            const x = b.x + rnd() * b.w, y = b.y + rnd() * b.h;
            ctx.lineWidth = 0.6 + rnd() * 1.4;
            ctx.beginPath(); ctx.moveTo(x, y);
            ctx.quadraticCurveTo(x + rnd() * 16 - 8, y + rnd() * 10 - 5, x + rnd() * 24 - 12, y + rnd() * 12 - 6);
            ctx.stroke();
        }
    };
}
const viande = couleur("#b8323a", { clair: 0.3, fonce: -0.45, spec: 0.45 });
const gras = couleur("#f4e6d6", { spec: 0.3 });

// Œuf
function oeuf(cx, cy, w, h, a = 0, col = "#e9d2b0") {
    const d = `M${cx} ${cy - h}C${cx + w * 0.9} ${cy - h} ${cx + w} ${cy + h * 0.55} ${cx} ${cy + h * 0.95}C${cx - w} ${cy + h * 0.55} ${cx - w * 0.9} ${cy - h} ${cx} ${cy - h}Z`;
    return { group: [{ d, mat: couleur(col, { clair: 0.5, fonce: -0.3, spec: 0.35 }), radial: { x: 0.36, y: 0.3, r: 0.95 }, rimWidth: 0.7 }], rotate: a, at: [cx, cy] };
}

module.exports = {
    // Graines de chanvre : sachet kraft avec feuille + graines
    graines_cannabis: {
        parts: [
            { d: "M60 40 H176 L182 200 H54 Z", mat: couleur("#c9a46a", { spec: 0 }), texture: (ctx, b) => {
                const rnd = mulberry32(3); ctx.fillStyle = "rgba(90,60,20,0.18)";
                for (let i = 0; i < 300; i++) ctx.fillRect(b.x + rnd() * b.w, b.y + rnd() * b.h, 1, 1);
            } },
            { d: "M60 40 H176 L176 52 L168 46 L160 52 L152 46 L144 52 L136 46 L128 52 L120 46 L112 52 L104 46 L96 52 L88 46 L80 52 L72 46 L64 52 L60 46 Z", mat: couleur("#b58f55"), noShadow: true },
            { d: cannabisLeaf(118, 112, 34), mat: couleur("#2f8f3a", { hi: 0.3 }), rimWidth: 0.8 },
            (ctx) => { label(ctx, "CHANVRE", 118, 162, 14, "#3b2a10"); label(ctx, "graines · 50 g", 118, 180, 8, "#5a4320"); },
            graine(176, 206, 0.4, 1.3), graine(198, 196, -0.6, 1.3), graine(190, 220, 1.2, 1.3), graine(214, 214, 0.1, 1.3), graine(160, 224, -0.3, 1.3)
        ]
    },

    // Sac d'engrais : sac plastique vert, étiquette avec pousse
    engrais: {
        parts: [
            ...sack(128, 36, 226, 176, couleur("#2e7d32", { spec: 0.35 }), {
                texture: (ctx, b) => { ctx.strokeStyle = "rgba(255,255,255,0.12)"; ctx.lineWidth = 1.2; for (let k = 0; k < 4; k++) { ctx.beginPath(); ctx.moveTo(b.x, b.y + b.h * (0.3 + k * 0.15)); ctx.quadraticCurveTo(b.x + b.w / 2, b.y + b.h * (0.33 + k * 0.15), b.x + b.w, b.y + b.h * (0.3 + k * 0.15)); ctx.stroke(); } },
                tie: "#d6c38a",
                label: {
                    color: "#f7f3e3", text: "ENGRAIS NPK", size: 11,
                    icon: (cx, cy, s) => [
                        { line: [[cx, cy + s], [cx, cy - s * 0.4]], color: "#3d7a24", width: 2 },
                        { d: leaf(cx, cy - s * 0.2, -2.6, s * 1.1, s * 0.45), mat: couleur("#55a630"), rimWidth: 0.6 },
                        { d: leaf(cx, cy - s * 0.3, -0.55, s * 1.1, s * 0.45), mat: couleur("#55a630"), rimWidth: 0.6 },
                        { d: P.ellipse(cx, cy + s, s * 1.1, s * 0.25), mat: couleur("#6b4a2b"), rimWidth: 0.6 }
                    ]
                }
            })
        ]
    },

    // Sac de fumier : sac de jute brun avec fumier qui dépasse
    fumier: {
        parts: [
            ...sack(128, 52, 226, 170, "toile", { label: { color: "#e7dcc0", text: "FUMIER", size: 14, textColor: "#4a2f12" } }),
            { d: "M96 58 Q104 34 128 38 Q152 34 160 58 Q128 66 96 58 Z", mat: couleur("#4a3420", { spec: 0.1 }), texture: (ctx, b) => {
                const rnd = mulberry32(9);
                for (let i = 0; i < 120; i++) { ctx.fillStyle = rnd() > 0.5 ? "rgba(30,18,8,0.6)" : "rgba(160,130,60,0.5)"; ctx.fillRect(b.x + rnd() * b.w, b.y + rnd() * b.h, 1.6, 1); }
            } }
        ]
    },

    // Tomate
    tomate: {
        parts: [
            { d: "M128 74 C178 70 214 100 212 148 C210 196 170 218 128 218 C86 218 46 196 44 148 C42 100 78 70 128 74 Z", mat: couleur("#d7261e", { clair: 0.35, fonce: -0.5, spec: 0.7 }), radial: { x: 0.36, y: 0.32, r: 0.85 } },
            { stroke: "M128 80 Q112 140 122 214", color: "rgba(90,0,0,0.18)", width: 3 },
            { stroke: "M128 80 Q160 140 150 212", color: "rgba(90,0,0,0.14)", width: 3 },
            { d: "M128 84 L110 70 L124 74 L118 58 L130 72 L142 58 L138 74 L152 68 L136 84 L146 92 L128 88 L112 94 Z", mat: couleur("#3d8b2f", { spec: 0.2 }), rimWidth: 0.7 },
            { d: P.rrect(125, 50, 6, 24, 3), mat: couleur("#4f8a32"), rimWidth: 0.6 },
            { d: P.ellipse(98, 112, 14, 9), mat: couleur("#ffffff"), flat: true, noRim: true, alpha: 0.35, noShadow: true }
        ]
    },

    // Salade (laitue) : feuilles concentriques vert clair
    salade: {
        parts: (() => {
            const parts = [];
            const rnd = mulberry32(12);
            const couches = [[96, "#3f8f2c"], [80, "#55a838"], [62, "#72bf48"], [42, "#9ad35f"], [22, "#c3e48a"]];
            for (const [r, c] of couches) {
                const n = 9;
                let d = "";
                for (let i = 0; i <= n * 4; i++) {
                    const t = (i / (n * 4)) * Math.PI * 2;
                    const rr = r * (0.88 + 0.12 * Math.abs(Math.sin(t * n / 2)) + rnd() * 0.04);
                    const x = 128 + Math.cos(t) * rr, y = 140 + Math.sin(t) * rr * 0.78;
                    d += (i ? "L" : "M") + x.toFixed(1) + " " + y.toFixed(1);
                }
                parts.push({ d: d + "Z", mat: couleur(c, { spec: 0.25 }), radial: { x: 0.45, y: 0.4, r: 0.8 }, rimWidth: 0.8, texture: (ctx, b) => {
                    ctx.strokeStyle = "rgba(240,255,220,0.35)"; ctx.lineWidth = 0.8;
                    for (let k = 0; k < 12; k++) { const a = k / 12 * Math.PI * 2; ctx.beginPath(); ctx.moveTo(128, 140); ctx.lineTo(128 + Math.cos(a) * r, 140 + Math.sin(a) * r * 0.78); ctx.stroke(); }
                } });
            }
            return parts;
        })()
    },

    // Oignon jaune : bulbe doré, pelure, racines, tige sèche
    oignon: {
        parts: [
            { stroke: "M118 214 Q110 226 102 230 M128 216 L128 232 M138 214 Q146 226 154 230", color: "#c9b28a", width: 1.4 },
            { d: "M128 62 C136 86 206 104 206 156 C206 196 172 216 128 216 C84 216 50 196 50 156 C50 104 120 86 128 62 Z", mat: couleur("#c98a3a", { clair: 0.4, fonce: -0.5, spec: 0.5 }), radial: { x: 0.38, y: 0.35, r: 0.85 }, texture: (ctx, b) => {
                ctx.strokeStyle = "rgba(110,55,10,0.35)"; ctx.lineWidth = 1;
                for (let k = -3; k <= 3; k++) { ctx.beginPath(); ctx.moveTo(128, 64); ctx.bezierCurveTo(128 + k * 30, 110, 128 + k * 26, 190, 128 + k * 6, 216); ctx.stroke(); }
            } },
            { d: "M122 66 Q120 40 130 30 Q134 44 134 66 Z", mat: couleur("#b9935a", { spec: 0 }), rimWidth: 0.7 }
        ]
    },

    // Botte de blé : épis dorés liés par une ficelle
    ble: {
        parts: (() => {
            const parts = [];
            const tiges = [];
            for (let i = 0; i < 9; i++) {
                const a = -Math.PI / 2 + (i - 4) * 0.09;
                const x0 = 128 + (i - 4) * 3, y0 = 228;
                const x1 = 128 + Math.cos(a) * 120 + (i - 4) * 6, y1 = 228 + Math.sin(a) * 120;
                tiges.push([x0, y0, x1, y1, a]);
                parts.push({ line: [[x0, y0], [x1, y1]], color: "#c9a548", width: 2.2 });
            }
            for (const [, , x1, y1, a] of tiges) {
                // épi : grains en chevrons
                for (let k = 0; k < 7; k++) {
                    const t = k * 7;
                    const cx = x1 + Math.cos(a) * (t + 4), cy = y1 + Math.sin(a) * (t + 4);
                    for (const s of [-1, 1]) {
                        parts.push({ d: leaf(cx - Math.cos(a) * 8, cy - Math.sin(a) * 8, a + s * 0.45, 13, 4.2), mat: couleur("#e2b84f", { spec: 0.4 }), rimWidth: 0.5, bevel: 0.5 });
                    }
                }
                parts.push({ line: [[x1 + Math.cos(a) * 50, y1 + Math.sin(a) * 50], [x1 + Math.cos(a) * 66, y1 + Math.sin(a) * 66]], color: "rgba(220,190,110,0.8)", width: 0.6 });
            }
            parts.push({ d: P.rrect(112, 170, 32, 10, 3), mat: couleur("#9c6b2f"), rimWidth: 0.7 });
            return parts;
        })()
    },

    // Œufs : trois œufs roux dans un fond de boîte en carton
    oeuf: {
        parts: [
            { d: "M30 170 H226 L214 214 Q212 222 202 222 H54 Q44 222 42 214 Z", mat: couleur("#b7a993", { spec: 0 }), texture: (ctx, b) => {
                const rnd = mulberry32(5); ctx.fillStyle = "rgba(80,70,50,0.2)";
                for (let i = 0; i < 300; i++) ctx.fillRect(b.x + rnd() * b.w, b.y + rnd() * b.h, 1, 1);
            } },
            oeuf(78, 146, 34, 40, -0.15),
            oeuf(178, 146, 34, 40, 0.15, "#f1e6d4"),
            oeuf(128, 140, 36, 44, 0),
            { d: "M30 170 H226 L222 184 Q128 196 34 184 Z", mat: couleur("#c9bba3", { spec: 0 }) }
        ]
    },

    // Bouteille de lait en verre, capsule rouge
    lait: {
        parts: [
            ...bottle({ cx: 128, top: 30, bottom: 226, bw: 88, nw: 46, neckH: 18, shoulderH: 40, liquid: "#fbfbf6", level: 44, liquidAlpha: 0.95, cap: couleur("#d32f2f", { spec: 0.5 }), capH: 14, label: { color: "#2a6fc4", text: "LAIT", textColor: "#ffffff", sub: "de la ferme", size: 18, h: 56 } })
        ]
    },

    // Toison de laine : pelote bouclée blanc crème
    laine: {
        parts: [
            { d: "M40 160 C30 120 70 92 104 104 C116 74 168 72 182 104 C220 96 236 140 214 166 C226 196 186 220 160 206 C140 226 100 224 88 206 C56 216 26 192 40 160 Z", mat: couleur("#efe7d6", { spec: 0.1 }), radial: { x: 0.4, y: 0.3, r: 0.9 }, texture: (ctx, b) => {
                const rnd = mulberry32(21);
                ctx.lineWidth = 1.4;
                for (let i = 0; i < 160; i++) {
                    const x = b.x + rnd() * b.w, y = b.y + rnd() * b.h, r = 3 + rnd() * 5;
                    ctx.strokeStyle = rnd() > 0.5 ? "rgba(170,150,120,0.45)" : "rgba(255,255,255,0.7)";
                    ctx.beginPath(); ctx.arc(x, y, r, rnd() * 6, rnd() * 6 + 3.5); ctx.stroke();
                }
            } }
        ]
    },

    // Peau de cuir : peau tannée étalée
    cuir: {
        parts: [
            { d: "M60 60 Q90 40 110 58 Q128 44 146 58 Q166 40 196 60 Q190 90 206 110 Q226 130 210 156 Q196 176 204 206 Q176 224 150 208 Q128 226 106 208 Q80 224 52 206 Q60 176 46 156 Q30 130 50 110 Q66 90 60 60 Z", mat: couleur("#8a5530", { spec: 0.15 }), radial: { x: 0.45, y: 0.4, r: 0.8 }, texture: (ctx, b) => {
                const rnd = mulberry32(31); ctx.fillStyle = "rgba(40,20,5,0.18)";
                for (let i = 0; i < 500; i++) ctx.fillRect(b.x + rnd() * b.w, b.y + rnd() * b.h, 1.2, 1.2);
                ctx.strokeStyle = "rgba(255,220,180,0.12)"; ctx.lineWidth = 1;
                for (let i = 0; i < 12; i++) { const x = b.x + rnd() * b.w, y = b.y + rnd() * b.h; ctx.beginPath(); ctx.moveTo(x, y); ctx.quadraticCurveTo(x + 10, y + 6, x + 22, y + 2); ctx.stroke(); }
            } }
        ]
    },

    // Volaille : cuisse de poulet crue
    viande_volaille: {
        parts: [
            { d: "M150 176 L204 222 Q214 232 222 222 Q232 216 222 206 L172 154 Z", mat: couleur("#f0e2cf", { spec: 0.4 }) },
            { d: P.ellipse(220, 216, 12, 9), mat: couleur("#f6efe3", { spec: 0.5 }) },
            { d: "M70 84 C112 50 186 78 188 130 C190 172 156 196 116 194 C70 192 38 120 70 84 Z", mat: couleur("#f1c3a6", { clair: 0.3, fonce: -0.3, spec: 0.5 }), radial: { x: 0.4, y: 0.3, r: 0.9 }, texture: (ctx, b) => {
                const rnd = mulberry32(8); ctx.fillStyle = "rgba(200,140,110,0.35)";
                for (let i = 0; i < 160; i++) { ctx.beginPath(); ctx.arc(b.x + rnd() * b.w, b.y + rnd() * b.h, 1 + rnd(), 0, 7); ctx.fill(); }
            } }
        ]
    },

    // Porc : côte de porc crue avec os et bordure de gras
    viande_porc: {
        parts: [
            { d: "M48 120 C50 72 120 54 170 70 C214 84 224 140 196 176 C170 210 98 214 66 190 C50 176 46 150 48 120 Z", mat: couleur("#f1e1d0", { spec: 0.3 }) },
            { d: "M60 122 C62 84 122 70 166 82 C202 94 210 140 186 168 C164 196 102 200 76 180 C62 168 58 146 60 122 Z", mat: couleur("#e59a9a", { clair: 0.3, fonce: -0.35, spec: 0.5 }), radial: { x: 0.4, y: 0.35, r: 0.85 }, texture: persille(5, 10) },
            // section d'os en T
            { d: "M150 84 Q170 88 176 104 L160 150 Q150 156 142 148 L154 108 Q146 96 150 84 Z", mat: couleur("#f3eadc", { spec: 0.4 }), noShadow: true, rimWidth: 0.8 },
            { d: P.ellipse(162, 92, 14, 10), mat: couleur("#f6efe3", { spec: 0.5 }), noShadow: true, rimWidth: 0.8 }
        ]
    },

    // Bœuf : steak cru persillé (entrecôte)
    viande_boeuf: {
        parts: [
            { d: "M44 130 C40 80 110 56 160 66 C214 76 228 130 206 170 C186 206 120 218 80 198 C54 186 46 160 44 130 Z", mat: gras },
            { d: "M52 130 C50 86 112 66 158 74 C208 84 222 132 202 166 C182 202 122 210 86 194 C62 182 54 158 52 130 Z", mat: viande, radial: { x: 0.4, y: 0.35, r: 0.85 }, texture: persille(11, 34) },
            { stroke: "M70 150 Q110 120 150 140 Q176 152 196 130", color: "rgba(255,235,225,0.6)", width: 3 }
        ]
    },

    // Agneau : carré de côtelettes avec os apparents
    viande_mouton: {
        parts: [
            ...[0, 1, 2, 3].map((i) => ({ d: `M${92 + i * 26} ${118}L${110 + i * 26} ${40}Q${116 + i * 26} ${30} ${122 + i * 26} ${40}L${108 + i * 26} ${120}Z`, mat: couleur("#f6efe3", { spec: 0.5 }), rimWidth: 0.8 })),
            { d: "M40 140 C44 108 92 100 128 104 C180 108 218 116 220 150 C222 190 180 216 130 214 C80 212 36 186 40 140 Z", mat: couleur("#c8464f", { clair: 0.3, fonce: -0.45, spec: 0.45 }), radial: { x: 0.4, y: 0.3, r: 0.85 }, texture: persille(17, 18) },
            { d: "M40 140 C44 108 92 100 128 104 C180 108 218 116 220 150 C200 128 150 120 120 122 C80 124 56 132 40 140 Z", mat: gras },
            ...[0, 1, 2].map((i) => ({ line: [[110 + i * 28, 126], [104 + i * 28, 206]], color: "rgba(90,10,20,0.35)", width: 1.6 }))
        ]
    }
};
