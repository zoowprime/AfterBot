// Pièces d'armes : carcasses, canons, mécanisme, lunette, douilles, poudre
const { P, couleur, label, mulberry32 } = require("../lib");
const { ribs } = require("../formes");

// Canon : tube horizontal avec chambre plus épaisse à gauche
function canon(x0, x1, y, r, opts = {}) {
    const parts = [
        { d: P.rrect(x0, y - r * 1.5, (x1 - x0) * 0.22, r * 3, 3), mat: "acier", cyl: false, specY: 0.3 },
        { d: P.rect(x0 + (x1 - x0) * 0.2, y - r, (x1 - x0) * 0.8, r * 2), mat: opts.mat || "acier", specY: 0.3, specH: 0.18 },
        { d: P.ellipse(x1, y, r * 0.35, r), mat: "acier_noir", noShadow: true },
        { d: P.ellipse(x1, y, r * 0.18, r * 0.55), mat: couleur("#050505"), noShadow: true, noRim: true }
    ];
    if (opts.rib) parts.push({ d: P.rect(x0 + (x1 - x0) * 0.22, y - r - 3, (x1 - x0) * 0.78, 3), mat: "acier_noir", noShadow: true });
    return parts;
}

// Petite vis / goupille
const vis = (x, y, r = 2.2) => ({ d: P.circle(x, y, r), mat: "inox", noShadow: true, rimWidth: 0.5 });

module.exports = {
    // Carcasse de pistolet : bloc inférieur polymère (sans culasse), rail, pontet
    carcasse_pistolet: {
        parts: [
            { d: "M44 92 H206 V116 H118 L114 126 Q112 136 104 138 L96 140 L84 214 Q82 224 70 224 H44 Q34 224 36 212 L50 132 Q38 126 40 110 Z", mat: "polymere", texture: (ctx) => {
                // texture de grip
                const rnd = mulberry32(2); ctx.fillStyle = "rgba(255,255,255,0.07)";
                for (let i = 0; i < 420; i++) ctx.fillRect(42 + rnd() * 50, 140 + rnd() * 80, 1, 1);
            } },
            // rails de glissière (acier)
            { d: P.rect(52, 86, 150, 6), mat: "acier", bevel: 0.5 },
            // pontet
            { d: "M118 116 H160 Q166 116 164 124 Q156 150 128 150 L110 148 L114 138 L126 140 Q148 140 152 124 H118 Z", mat: "polymere" },
            { d: "M124 118 Q130 120 128 136 L122 136 Q122 124 118 118 Z", mat: "acier_noir" },
            // rail picatinny sous le canon
            ...[0, 1, 2, 3].map((i) => ({ d: P.rect(168 + i * 9, 116, 5, 5), mat: "polymere", noShadow: true })),
            vis(96, 106), vis(150, 104)
        ]
    },

    // Carcasse de mitraillette : boîtier compact, poignée et puits de chargeur
    carcasse_smg: {
        parts: [
            { d: P.rrect(30, 84, 196, 46, 8), mat: "acier_noir", texture: (ctx) => { ctx.fillStyle = "rgba(0,0,0,0.5)"; ctx.fillRect(70, 92, 90, 6); } },
            { d: "M100 130 H138 L132 212 Q130 222 120 222 H104 Q96 222 96 212 Z", mat: "acier_noir" },
            { d: "M156 130 H196 L188 172 Q184 182 172 182 H162 Q150 182 152 170 Z", mat: "polymere" },
            { d: "M138 130 H156 Q158 150 146 156 Q136 156 136 146 Z", mat: "acier_noir", rule: "evenodd" },
            { d: P.rect(40, 76, 120, 8), mat: "acier", bevel: 0.5 },
            vis(52, 108), vis(206, 108), vis(118, 140)
        ]
    },

    // Carcasse de fusil à pompe : boîte de culasse, pontet, crosse pistolet
    carcasse_pompe: {
        parts: [
            { d: "M60 88 H196 Q206 88 206 98 V134 H60 Z", mat: "acier_noir", texture: (ctx) => { ctx.fillStyle = "rgba(0,0,0,0.45)"; ctx.fillRect(110, 98, 60, 18); } },
            { d: "M22 120 L60 96 V134 L34 172 Q24 182 16 172 Z", mat: "polymere" },
            { d: "M100 134 H148 Q152 162 124 164 L104 160 L108 150 L120 152 Q138 152 140 140 H100 Z", mat: "acier_noir" },
            { d: "M196 100 H236 V122 H196 Z", mat: "acier", bevel: 0.6 },
            vis(76, 112), vis(186, 112)
        ]
    },

    // Carcasse de fusil (AR) : boîtier inférieur aluminium avec puits de chargeur et poignée
    carcasse_fusil: {
        parts: [
            { d: "M40 96 H214 V122 H164 L156 150 H112 L104 122 H40 Z", mat: couleur("#3a3d42", { spec: 0.35 }) },
            { d: "M112 150 H156 L150 172 H118 Z", mat: couleur("#34373b") },
            { d: "M60 122 H96 L84 200 Q82 210 70 210 H58 Q48 210 50 198 Z", mat: "polymere", texture: ribs(4) },
            { d: "M96 122 H112 L118 150 Q112 158 100 156 L96 150 Z", mat: couleur("#3a3d42"), rule: "evenodd" },
            { d: P.rrect(18, 98, 26, 20, 4), mat: "acier" },
            vis(70, 110), vis(170, 108), vis(196, 108),
            { line: [[150, 104], [160, 104]], color: "#d8d8d8", width: 2 }
        ]
    },

    // Canon court
    canon_court: { parts: canon(56, 200, 128, 10) },

    // Canon lisse (fusil de chasse, deux canons superposés)
    canon_lisse: { parts: [...canon(24, 232, 116, 9, { rib: true }), ...canon(24, 232, 138, 9)] },

    // Canon long (fusil) avec frein de bouche
    canon_long: {
        parts: [
            ...canon(14, 216, 128, 7),
            { d: P.rect(212, 120, 28, 16), mat: "acier_noir" },
            ...[0, 1, 2].map((i) => ({ d: P.rect(218 + i * 7, 120, 3, 16), mat: couleur("#050505"), noRim: true, noShadow: true }))
        ]
    },

    // Mécanisme : culasse mobile + ressort récupérateur
    mecanisme_arme: {
        parts: [
            { stroke: "M30 186 " + Array.from({ length: 22 }, (_, i) => `L${36 + i * 8} ${i % 2 ? 174 : 198}`).join(" "), color: "#b0b6bd", width: 3 },
            { stroke: "M30 186 " + Array.from({ length: 22 }, (_, i) => `L${36 + i * 8} ${i % 2 ? 174 : 198}`).join(" "), color: "rgba(255,255,255,0.5)", width: 1 },
            { d: "M40 88 H190 Q206 88 206 104 V132 Q206 146 190 146 H40 Q30 146 30 136 V98 Q30 88 40 88 Z", mat: couleur("#3e4248", { spec: 0.5 }) },
            { d: P.rect(206, 104, 26, 22), mat: "chrome" },
            { d: P.rect(110, 96, 60, 14), mat: couleur("#202226"), noShadow: true },
            { d: P.rrect(70, 70, 22, 22, 4), mat: "acier" },
            vis(56, 130), vis(150, 132)
        ]
    },

    // Lunette de visée : tube noir, tourelles, objectif bleuté
    lunette: {
        parts: [
            { d: "M20 116 Q20 104 32 104 H64 L84 116 H168 L190 100 H228 Q238 100 238 110 V146 Q238 156 228 156 H190 L168 140 H84 L64 152 H32 Q20 152 20 140 Z", mat: "acier_noir", specY: 0.28 },
            { d: P.rrect(112, 92, 24, 24, 3), mat: "acier_noir", texture: ribs(2.4) },
            { d: P.rrect(116, 140, 18, 18, 3), mat: "acier_noir", texture: ribs(2.4) },
            { d: P.rrect(140, 106, 14, 12, 2), mat: "acier_noir" },
            { d: P.ellipse(238, 128, 6, 26), mat: { stops: ["#8fc2ff", "#2b5ea8", "#0a1830"], hi: 0.6, rim: "#000", spec: 0.9 }, noShadow: true },
            { d: P.ellipse(20, 128, 4, 22), mat: { stops: ["#8fc2ff", "#2b5ea8", "#0a1830"], hi: 0.6, rim: "#000", spec: 0.9 }, noShadow: true },
            // colliers de montage
            { d: P.rect(90, 140, 12, 24), mat: "acier" },
            { d: P.rect(156, 140, 12, 24), mat: "acier" }
        ]
    },

    // Lot de douilles : douilles en laiton éparpillées
    douilles: {
        parts: (() => {
            const parts = [];
            const pos = [[70, 150, -0.6], [120, 120, 0.4], [168, 160, -0.2], [104, 186, 1.1], [150, 204, 0.2], [196, 120, -1.0], [62, 200, 0.6], [136, 156, -1.3]];
            for (const [x, y, a] of pos) {
                parts.push({ rotate: a, at: [x, y], group: [
                    { d: P.rrect(x - 26, y - 9, 46, 18, 2), mat: "laiton", specY: 0.3 },
                    { d: P.rect(x + 18, y - 10, 5, 20), mat: "laiton" },
                    { d: P.ellipse(x - 26, y, 4, 9), mat: couleur("#6b4a14"), noShadow: true },
                    { d: P.ellipse(x - 26, y, 2, 4), mat: couleur("#c0c4c8"), noShadow: true, rimWidth: 0.4 }
                ] });
            }
            return parts;
        })()
    },

    // Poudre : boîte métallique de poudre noire + petit tas
    poudre: {
        parts: [
            { d: P.rrect(60, 56, 112, 160, 10), mat: couleur("#3d3f44", { spec: 0.5 }), cyl: true },
            { d: P.rrect(56, 44, 120, 20, 6), mat: "acier", cyl: true, texture: ribs(2.5) },
            { d: P.rect(60, 96, 112, 84), mat: couleur("#d84315", { spec: 0.3 }), cyl: true, noRim: true },
            (ctx) => { label(ctx, "POUDRE", 116, 124, 17, "#ffffff"); label(ctx, "NOIRE", 116, 144, 12, "#ffe0b2"); label(ctx, "⚠ EXPLOSIF", 116, 166, 8, "#1b1b1b"); },
            (ctx) => {
                const rnd = mulberry32(14);
                for (let i = 0; i < 500; i++) {
                    const a = rnd() * Math.PI, r = Math.sqrt(rnd());
                    const x = 196 + Math.cos(a) * r * 40 * (rnd() > 0.5 ? 1 : -1), y = 220 - Math.sin(a) * r * 14;
                    ctx.fillStyle = rnd() > 0.7 ? "#4a4d52" : "#141517";
                    ctx.fillRect(x, y, 1.4, 1.4);
                }
            }
        ]
    }
};
