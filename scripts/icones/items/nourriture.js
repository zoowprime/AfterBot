// Nourriture et boissons : pain, burger, sandwich, chips, donut, eau, soda, café, bière
const { P, couleur, label, mulberry32 } = require("../lib");
const { bottle, ribs } = require("../formes");

// Graines de sésame
function sesame(cx, cy, rx, ry, n, seed) {
    return (ctx) => {
        const rnd = mulberry32(seed);
        for (let i = 0; i < n; i++) {
            const a = rnd() * Math.PI * 2, r = Math.sqrt(rnd());
            const x = cx + Math.cos(a) * rx * r, y = cy + Math.sin(a) * ry * r * 0.8 - ry * 0.15;
            ctx.save(); ctx.translate(x, y); ctx.rotate(rnd() * 3);
            ctx.fillStyle = "#fbf0d2"; ctx.beginPath(); ctx.ellipse(0, 0, 2.4, 1.2, 0, 0, 7); ctx.fill();
            ctx.strokeStyle = "rgba(120,80,30,0.5)"; ctx.lineWidth = 0.4; ctx.stroke();
            ctx.restore();
        }
    };
}
const croute = couleur("#c98436", { clair: 0.35, fonce: -0.5, spec: 0.35 });

// Canette (soda, bière)
function canette(cx, top, bottom, w, color, txt, txtColor = "#ffffff", sub) {
    return [
        { d: `M${cx - w / 2} ${top + 14}Q${cx - w / 2} ${top + 4} ${cx - w / 2 + 8} ${top}H${cx + w / 2 - 8}Q${cx + w / 2} ${top + 4} ${cx + w / 2} ${top + 14}V${bottom - 10}Q${cx + w / 2} ${bottom - 2} ${cx + w / 2 - 8} ${bottom}H${cx - w / 2 + 8}Q${cx - w / 2} ${bottom - 2} ${cx - w / 2} ${bottom - 10}Z`, mat: couleur(color, { clair: 0.4, fonce: -0.55, spec: 0.8 }), cyl: true },
        { d: P.rect(cx - w / 2, top + 6, w, 9), mat: "inox", cyl: true, noShadow: true },
        { d: P.rect(cx - w / 2, bottom - 12, w, 9), mat: "inox", cyl: true, noShadow: true },
        { d: P.ellipse(cx, top + 2, w / 2 - 8, 4), mat: "inox", noShadow: true },
        { d: P.rrect(cx - 7, top - 2, 14, 6, 3), mat: "inox", noShadow: true },
        (ctx) => {
            ctx.save(); ctx.translate(cx, (top + bottom) / 2); ctx.rotate(-Math.PI / 2);
            label(ctx, txt, 0, 0, Math.min(w * 0.42, 150 / txt.length), txtColor);
            ctx.restore();
            if (sub) label(ctx, sub, cx, bottom - 20, 7, txtColor);
        }
    ];
}

module.exports = {
    // Pain : baguette dorée avec grignes
    pain: {
        parts: [
            { d: "M30 186 C20 170 40 150 70 136 L186 78 C214 64 238 74 232 96 C228 110 212 120 196 128 L80 186 C56 198 38 198 30 186 Z", mat: croute, texture: (ctx, b) => {
                const rnd = mulberry32(3); ctx.fillStyle = "rgba(255,240,210,0.25)";
                for (let i = 0; i < 260; i++) ctx.fillRect(b.x + rnd() * b.w, b.y + rnd() * b.h, 1.2, 1.2);
            } },
            ...[0, 1, 2, 3].map((i) => {
                const x = 64 + i * 40, y = 160 - i * 20;
                return { d: `M${x} ${y}Q${x + 18} ${y - 22} ${x + 34} ${y - 22}Q${x + 22} ${y - 6} ${x} ${y}Z`, mat: couleur("#f1d39a", { spec: 0.2 }), rimWidth: 0.7, noShadow: true };
            })
        ]
    },

    // Burger : pain brioché, steak, cheddar, salade, tomate
    burger: {
        parts: [
            { d: "M40 176 H216 Q220 206 196 212 H60 Q36 206 40 176 Z", mat: croute },
            { d: "M34 160 Q60 150 90 162 Q120 150 150 162 Q180 150 222 160 L214 176 H42 Z", mat: couleur("#5a2e17", { spec: 0.3 }), texture: (ctx, b) => {
                const rnd = mulberry32(4); ctx.fillStyle = "rgba(0,0,0,0.3)"; for (let i = 0; i < 200; i++) ctx.fillRect(b.x + rnd() * b.w, b.y + rnd() * b.h, 1.4, 1.4);
            } },
            { d: "M38 150 L218 150 L206 164 L184 176 L172 160 L96 164 L80 178 L60 160 Z", mat: couleur("#f5b326", { spec: 0.4 }) },
            { d: "M40 142 H216 L208 150 H48 Z", mat: couleur("#d7261e", { spec: 0.5 }) },
            { d: "M32 138 Q50 128 66 140 Q84 128 100 140 Q118 128 134 140 Q152 128 168 140 Q186 128 202 140 Q216 130 226 140 L218 148 H38 Z", mat: couleur("#5fae3a", { spec: 0.3 }) },
            { d: "M40 138 C40 82 216 82 216 138 Z", mat: croute, radial: { x: 0.4, y: 0.25, r: 0.9 } },
            sesame(128, 118, 62, 20, 26, 7)
        ]
    },

    // Sandwich : triangle de pain de mie, jambon, fromage, salade
    sandwich: {
        parts: [
            { d: "M40 196 L210 196 L210 210 L40 210 Z", mat: couleur("#f0dcb2", { spec: 0 }) },
            { d: "M40 184 Q80 176 120 186 Q160 176 210 184 L210 196 H40 Z", mat: couleur("#f0a3a0", { spec: 0.3 }) },
            { d: "M40 176 L210 176 L216 186 L196 190 L180 182 L120 188 L60 190 L36 186 Z", mat: couleur("#f6c445", { spec: 0.3 }) },
            { d: "M34 172 Q54 162 74 174 Q94 162 114 174 Q134 162 154 174 Q174 162 194 174 Q210 164 222 174 L214 180 H40 Z", mat: couleur("#6bbf3f") },
            { d: "M40 172 L210 172 L196 62 Q194 52 184 56 L48 160 Q40 166 40 172 Z", mat: couleur("#f4e4c0", { spec: 0 }), texture: (ctx, b) => {
                const rnd = mulberry32(6); ctx.fillStyle = "rgba(170,120,60,0.25)"; for (let i = 0; i < 200; i++) ctx.fillRect(b.x + rnd() * b.w, b.y + rnd() * b.h, 1.2, 1.2);
            } },
            { stroke: "M40 172 L210 172 L196 62 Q194 52 184 56 L48 160 Q40 166 40 172", color: "#c08a46", width: 5 }
        ]
    },

    // Chips : paquet métallisé gonflé + chips
    chips: {
        parts: [
            { d: "M64 42 L192 42 L184 56 Q206 130 186 210 L194 222 L62 222 L70 210 Q50 130 72 56 Z", mat: couleur("#e53935", { clair: 0.45, fonce: -0.5, spec: 0.8 }), cyl: true },
            { d: "M64 42 L192 42 L188 54 H68 Z", mat: couleur("#b71c1c"), texture: ribs(3) },
            { d: "M62 222 L194 222 L190 210 H66 Z", mat: couleur("#b71c1c"), texture: ribs(3) },
            { d: P.ellipse(128, 116, 46, 26), mat: couleur("#fdd835", { spec: 0.4 }), noShadow: true },
            (ctx) => { label(ctx, "CHIPS", 128, 116, 20, "#b71c1c"); label(ctx, "salées", 128, 158, 11, "#ffffff"); },
            ...[[170, 196, -0.3], [200, 178, 0.5]].map(([x, y, a]) => ({ rotate: a, at: [x, y], group: [
                { d: `M${x - 22} ${y}Q${x - 18} ${y - 16} ${x} ${y - 16}Q${x + 22} ${y - 14} ${x + 22} ${y + 2}Q${x + 10} ${y + 14} ${x - 4} ${y + 12}Q${x - 20} ${y + 10} ${x - 22} ${y}Z`, mat: couleur("#f2c14e", { spec: 0.5 }), rimWidth: 0.7 }
            ] }))
        ]
    },

    // Donut glacé rose avec vermicelles
    donut: {
        parts: [
            { d: P.ellipse(128, 140, 92, 70) + P.ellipse(128, 132, 24, 16), mat: couleur("#d49a52", { spec: 0.3 }), rule: "evenodd", radial: { x: 0.4, y: 0.3, r: 0.9 } },
            { d: "M48 126 C44 84 90 64 128 66 C170 64 214 86 208 126 C212 142 196 150 186 140 C176 160 156 148 146 158 C130 168 112 156 100 162 C84 166 76 150 64 152 C50 152 44 140 48 126 Z" + P.ellipse(128, 128, 26, 17), mat: couleur("#f06292", { clair: 0.4, fonce: -0.35, spec: 0.7 }), rule: "evenodd", radial: { x: 0.4, y: 0.3, r: 0.9 } },
            (ctx) => {
                const rnd = mulberry32(5);
                const cols = ["#ffffff", "#ffeb3b", "#4fc3f7", "#81c784", "#ff7043", "#ba68c8"];
                for (let i = 0; i < 70; i++) {
                    const a = rnd() * Math.PI * 2, r = 34 + rnd() * 40;
                    const x = 128 + Math.cos(a) * r, y = 118 + Math.sin(a) * r * 0.55;
                    ctx.save(); ctx.translate(x, y); ctx.rotate(rnd() * 3);
                    ctx.fillStyle = cols[Math.floor(rnd() * cols.length)];
                    ctx.beginPath(); ctx.roundRect(-4, -1.2, 8, 2.4, 1.2); ctx.fill();
                    ctx.restore();
                }
            }
        ]
    },

    // Eau : bouteille plastique transparente, bouchon bleu
    eau: {
        parts: [
            ...bottle({ cx: 128, top: 26, bottom: 228, bw: 74, nw: 30, neckH: 12, shoulderH: 34, glass: "plastique_transp", liquid: "#9fd4ff", level: 72, liquidAlpha: 0.45, cap: couleur("#1e6fd6", { spec: 0.5 }), capH: 16, label: { color: "#e3f2fd", stripe: "#1e88e5", text: "EAU", textColor: "#0d47a1", sub: "de source", size: 18 } }),
            ...[150, 172, 194].map((y) => ({ line: [[92, y], [164, y]], color: "rgba(255,255,255,0.35)", width: 1.2 }))
        ]
    },

    // Soda : canette rouge
    soda: { parts: canette(128, 40, 220, 96, "#d32f2f", "SODA", "#ffffff", "COLA 33 cl") },

    // Bière : canette dorée + mousse ? : bouteille brune avec étiquette
    biere: {
        parts: bottle({ cx: 128, top: 20, bottom: 228, bw: 70, nw: 26, neckH: 44, shoulderH: 30, glass: { stops: ["#a8641e", "#6a3a0c", "#2e1704"], hi: 0.6, rim: "#1a0c02", spec: 0.8 }, liquid: false, cap: couleur("#d4a017", { spec: 0.7 }), capH: 12, label: { color: "#f6e7c1", stripe: "#b71c1c", text: "BIÈRE", textColor: "#4a1f00", sub: "blonde 5°", size: 16 } })
    },

    // Café : gobelet à emporter avec manchon et couvercle
    cafe: {
        parts: [
            { d: "M74 70 H182 L166 226 Q164 232 158 232 H98 Q92 232 90 226 Z", mat: couleur("#f6f3ee", { spec: 0.3 }), cyl: true },
            { d: "M80 120 H176 L170 182 H86 Z", mat: couleur("#8d5a34", { spec: 0.1 }), cyl: true, texture: ribs(3) },
            (ctx) => label(ctx, "CAFÉ", 128, 152, 16, "#f6f3ee"),
            { d: "M66 56 Q66 46 78 46 H178 Q190 46 190 56 V70 H66 Z", mat: couleur("#3e2a1e", { spec: 0.4 }) },
            { d: P.rrect(108, 36, 40, 12, 4), mat: couleur("#3e2a1e") },
            // vapeur
            ...[110, 128, 146].map((x, i) => ({ stroke: `M${x} 30 Q${x - 8} 18 ${x} 8 Q${x + 8} -2 ${x} -10`, color: "rgba(255,255,255,0.35)", width: 2.4 }))
        ]
    }
};
