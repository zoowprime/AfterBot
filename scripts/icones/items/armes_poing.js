// Armes de poing : vues de profil, canon vers la droite (comme la roue d'armes du jeu)
const { P, couleur } = require("../lib");
const { pontet, poignee, chargeur, tube, trous, stries: stries2, goupille } = require("../armes_kit");

// Points en relief (texture de poignée)
function stipple(color = "rgba(255,255,255,0.08)", step = 3) {
    return (ctx, b) => {
        ctx.fillStyle = color;
        for (let y = b.y; y < b.y + b.h; y += step) {
            for (let x = b.x + ((y / step) % 2) * (step / 2); x < b.x + b.w; x += step) ctx.fillRect(x, y, 0.8, 0.8);
        }
    };
}
// Stries verticales (crantage de culasse)
function serrations(x0, x1, y0, y1, step = 3.2) {
    const out = [];
    for (let x = x0; x <= x1; x += step) out.push({ line: [[x, y0], [x, y1]], color: "rgba(0,0,0,0.55)", width: 1.1 });
    return out;
}

module.exports = {
    // Klose K17 : pistolet de service, polymère noir
    klose_k17: {
        parts: [
            // carcasse + poignée
            { d: "M44 108 L212 108 L212 120 Q211 125 205 125 L118 125 L114 130 Q106 160 101 200 Q100 208 92 208 L58 205 Q50 204 51 196 L62 140 Q64 126 52 120 Q43 116 44 108 Z", mat: "polymere", texture: stipple(), specY: 0.1 },
            // pontet
            { d: "M110 124 L158 124 L159 136 Q158 156 140 157 L114 156 Q108 155 108 149 Z M116 127 L150 127 Q152 129 152 137 Q151 149 140 150 L118 150 Q114 149 114 144 Z", mat: "polymere", rule: "evenodd", specY: 0.15 },
            // détente
            { d: "M129 128 Q136 136 132 148 L127 148 Q130 138 124 128 Z", mat: "acier_noir" },
            // talon de chargeur
            { d: "M52 203 L94 206 L93 213 Q92 215 89 215 L53 212 Q50 211 50 208 Z", mat: "polymere" },
            // culasse
            { d: "M44 78 L214 78 Q220 78 221 84 L222 106 Q222 110 217 110 L44 110 Q39 110 39 105 L39 84 Q40 78 44 78 Z", mat: "acier_noir", specY: 0.18, specH: 0.1 },
            ...serrations(46, 66, 82, 106),
            // fenêtre d'éjection
            { d: P.rrect(122, 82, 34, 9, 1.5), mat: "acier", noRim: true },
            // organes de visée
            { d: "M207 72 L215 72 L215 78 L207 78 Z", mat: "acier_noir" },
            { d: "M45 72 L57 72 L57 78 L45 78 Z", mat: "acier_noir" },
            // arrêtoir de culasse et axe
            { d: P.rrect(100, 110, 16, 4, 1.5), mat: "acier_noir" },
            { d: P.circle(150, 117, 2.2), mat: "acier" },
            // rail
            ...[166, 174, 182, 190, 198].map((x) => ({ line: [[x, 113], [x, 123]], color: "rgba(0,0,0,0.6)", width: 1.2 }))
        ]
    },

    // Duke 1922 : pistolet lourd type 1911, acier bronzé et plaquettes en bois
    duke_1922: {
        parts: [
            // carcasse
            { d: "M48 106 L208 106 L208 118 L120 118 L116 124 Q108 156 104 196 Q103 204 95 204 L62 202 Q55 201 55 194 L64 140 Q66 128 54 122 Q44 117 48 106 Z", mat: "acier", specY: 0.08 },
            // plaquette bois
            { d: "M68 132 Q71 124 80 124 L104 126 Q107 127 106 132 L100 188 Q99 194 93 194 L70 192 Q64 191 65 185 Z", mat: "bois", grainAngle: 1.3, grainSeed: 3 },
            { d: P.circle(84, 136, 2.4), mat: "acier" },
            { d: P.circle(81, 182, 2.4), mat: "acier" },
            // pontet
            { d: "M114 117 L156 117 L156 130 Q154 150 138 150 L116 150 Q110 150 110 144 Z M119 121 L149 121 L149 131 Q148 143 137 143 L120 143 Q116 143 116 139 Z", mat: "acier", rule: "evenodd" },
            { d: "M128 121 Q133 129 131 140 L126 140 Q127 131 123 121 Z", mat: "acier_noir" },
            // chien
            { d: "M46 82 L38 76 Q34 74 33 79 L36 92 L48 94 Z", mat: "acier_noir" },
            // culasse
            { d: "M46 78 L212 78 Q217 78 217 83 L217 104 Q217 108 212 108 L46 108 Q42 108 42 104 L42 82 Q42 78 46 78 Z", mat: "acier", specY: 0.2, specH: 0.1 },
            ...serrations(50, 70, 82, 104),
            { d: P.rrect(128, 82, 30, 8, 1.5), mat: "acier_noir", noRim: true },
            { d: "M204 72 L210 72 L211 78 L203 78 Z", mat: "acier_noir" },
            { d: "M48 72 L58 72 L58 78 L48 78 Z", mat: "acier_noir" },
            // arrêtoir + sûreté
            { d: P.rrect(96, 108, 22, 5, 2), mat: "acier_noir" },
            { d: P.circle(112, 112, 3), mat: "acier" },
            { d: P.rrect(58, 106, 16, 5, 2), mat: "acier_noir" },
            // talon de chargeur
            { d: "M60 200 L100 203 L99 208 L59 205 Z", mat: "acier_noir" }
        ]
    }
};

// ---- Revolvers ----
// o = { x1: bout du canon, mat: matière du métal, grip: matière de la crosse, lug: masselotte sous le canon, rib: bande ventilée, gripSeed }
function revolver(o) {
    const m = o.mat || "acier";
    const x1 = o.x1;
    const parts = [
        // crosse bois
        { d: "M76 112 Q66 140 52 176 Q46 192 60 194 L82 196 Q92 196 95 186 L104 130 L100 112 Z", mat: o.grip || "bois", grainAngle: 1.1, grainSeed: o.gripSeed || 2, texture: (ctx, b) => { ctx.strokeStyle = "rgba(0,0,0,0.25)"; ctx.lineWidth = 0.6; for (let k = 0; k < 9; k++) { ctx.beginPath(); ctx.moveTo(b.x + 18 + k * 4, b.y + 30); ctx.lineTo(b.x + 6 + k * 4, b.y + 60); ctx.stroke(); } } },
        { d: P.circle(80, 150, 2.4), mat: "acier", noShadow: true },
        // pontet
        ...pontet(100, 116, 30, 28, m, 3.2),
        // carcasse
        { d: "M74 84 L130 84 L132 92 L132 120 L100 120 L78 118 Q68 106 72 92 Z", mat: m, specY: 0.15 },
        // chien
        { d: "M74 86 L62 72 Q58 68 62 66 L70 70 L82 84 Z", mat: "acier_noir" },
        // barillet
        { d: P.rrect(88, 80, 44, 40, 7), mat: m, specY: 0.3 },
        ...[89, 100, 111].map((y) => ({ d: P.rrect(93, y - 2.5, 34, 5, 2.5), mat: "acier_noir", noShadow: true, bevel: 0.4, rimWidth: 0.5 })),
        // canon
        { d: P.rect(130, 88, x1 - 130, 14), mat: m, specY: 0.25, specH: 0.15 },
        { d: P.ellipse(x1, 95, 2.6, 6.4), mat: couleur("#0d0d0f"), noShadow: true, rimWidth: 0.5 }
    ];
    if (o.lug) parts.push({ d: `M126 102 H${x1} V110 Q${x1} 114 ${x1 - 4} 114 H138 Q132 114 128 108 Z`, mat: m, specY: 0.2 });
    else parts.push({ d: P.rect(126, 102, 22, 6), mat: m });
    if (o.rib) {
        parts.push({ d: P.rect(126, 82, x1 - 128, 6), mat: m, bevel: 0.6 });
        parts.push((ctx) => { ctx.fillStyle = "#0c0d0f"; for (let x = 132; x < x1 - 8; x += 10) ctx.fillRect(x, 83.5, 6, 3); });
    }
    // guidon + hausse
    parts.push({ d: `M${x1 - 12} ${o.rib ? 76 : 80} L${x1 - 2} ${o.rib ? 76 : 80} L${x1 - 2} ${o.rib ? 82 : 88} L${x1 - 16} ${o.rib ? 82 : 88} Z`, mat: m });
    parts.push(goupille(110, 120, 1.6));
    return parts;
}

Object.assign(module.exports, {
    // Hawk & Little Morgan : gros revolver magnum, long canon, crosse bois
    hawk_little_morgan: { parts: revolver({ x1: 236, mat: "acier", grip: "bois", lug: false }) },
    // Hawk & Little .38 : revolver classique, canon 4 pouces, crosse bois clair
    hawk_little_38: { parts: revolver({ x1: 186, mat: "acier_noir", grip: "bois_clair", gripSeed: 5 }) },
    // Duke Mustang .357 : revolver à bande ventilée et masselotte pleine, bois
    duke_mustang_357: { parts: revolver({ x1: 216, mat: "inox", grip: "bois", lug: true, rib: true, gripSeed: 7 }) },

    // Schlamm DRX : pistolet moderne, culasse biseautée, carcasse grise
    schlamm_drx: {
        parts: [
            { d: "M46 108 L208 108 L208 120 Q207 125 201 125 L120 125 L116 130 Q108 160 102 200 Q101 208 93 208 L60 205 Q52 204 53 196 L63 140 Q64 128 54 122 Q45 117 46 108 Z", mat: couleur("#3a3d42", { spec: 0.15 }), texture: stipple(), specY: 0.1 },
            { d: "M60 140 L100 142 L96 176 L56 172 Z", mat: couleur("#2b2d31"), texture: stipple("rgba(255,255,255,0.12)", 2.4), noShadow: true },
            ...pontet(110, 124, 48, 30, couleur("#3a3d42", { spec: 0.15 })),
            { d: "M52 203 L95 206 L94 213 L53 211 Z", mat: "polymere" },
            // culasse : avant biseauté
            { d: "M44 80 L200 80 L218 90 L218 106 Q218 110 213 110 L44 110 Q39 110 39 105 L39 85 Q40 80 44 80 Z", mat: "acier_noir", specY: 0.18, specH: 0.1 },
            ...[0, 1, 2, 3, 4, 5].map((i) => ({ line: [[48 + i * 4, 108], [54 + i * 4, 84]], color: "rgba(0,0,0,0.6)", width: 1.3 })),
            ...[0, 1, 2, 3].map((i) => ({ line: [[186 + i * 4, 106], [192 + i * 4, 86]], color: "rgba(0,0,0,0.6)", width: 1.3 })),
            { d: P.rrect(124, 84, 32, 9, 1.5), mat: "acier", noRim: true },
            { d: "M206 74 L213 74 L213 80 L206 80 Z", mat: "acier_noir" },
            { d: "M46 73 L58 73 L58 80 L46 80 Z", mat: "acier_noir" },
            { d: P.rrect(100, 110, 16, 4, 1.5), mat: "acier_noir" },
            ...[166, 174, 182, 190].map((x) => ({ line: [[x, 113], [x, 123]], color: "rgba(0,0,0,0.6)", width: 1.2 }))
        ]
    },

    // Scorpio Nipper .38 : petit pistolet compact, culasse inox, crosse noire
    scorpio_nipper_38: {
        parts: [
            { d: "M64 116 L184 116 L184 126 L120 126 L116 132 Q110 158 106 186 Q105 194 97 194 L74 192 Q66 191 67 184 L76 140 Q76 128 66 124 Z", mat: "inox", specY: 0.1 },
            { d: "M78 134 L108 134 L102 184 L72 182 Z", mat: "polymere", texture: stipple("rgba(255,255,255,0.1)", 2.6) },
            ...pontet(112, 126, 40, 26, "inox"),
            { d: "M60 88 L186 88 Q194 88 194 96 L194 112 Q194 118 188 118 L60 118 Q54 118 54 112 L54 94 Q54 88 60 88 Z", mat: "inox", specY: 0.22, specH: 0.12 },
            ...stries2(60, 76, 92, 114, 3, "rgba(0,0,0,0.35)"),
            { d: P.rrect(126, 92, 26, 8, 1.5), mat: "acier_noir", noRim: true },
            { d: "M54 92 L46 86 Q42 84 42 90 L46 100 L56 100 Z", mat: "acier_noir" },
            { d: P.circle(80, 104, 3.2), mat: "acier_noir" },
            { d: P.ellipse(194, 104, 2, 5), mat: couleur("#0d0d0f"), noShadow: true }
        ]
    },

    // Zhang Wu Type 9 : pistolet-mitrailleur à manchon perforé, chargeur devant le pontet
    zhang_wu_type9: {
        parts: [
            chargeur(118, 122, 18, 96, 4),
            poignee(62, 116, 30, 74, 14, "polymere"),
            ...pontet(88, 120, 30, 26),
            // boîtier
            { d: "M48 92 L150 92 L150 124 L56 124 Q46 124 46 114 Z", mat: "acier_noir", specY: 0.2 },
            // manchon perforé
            { d: P.rrect(146, 94, 72, 26, 4), mat: "acier_noir", specY: 0.25 },
            trous(156, 210, 107, 3.4, 10),
            ...tube(218, 236, 107, 4, "acier"),
            { d: P.rrect(60, 84, 20, 8, 2), mat: "acier_noir" },
            { d: P.rect(100, 98, 30, 6), mat: couleur("#0c0d0f"), noRim: true, noShadow: true },
            { d: P.circle(150, 90, 3), mat: "acier_noir" }
        ]
    },

    // Wortham W-10 : pistolet-mitrailleur cubique, chargeur dans la poignée, crosse filaire repliée
    wortham_w10: {
        parts: [
            // crosse filaire repliée (par-dessus)
            { stroke: "M40 84 H168", color: "#4b4f56", width: 4 },
            { stroke: "M40 84 L36 96", color: "#4b4f56", width: 4 },
            chargeur(90, 176, 24, 50, -1),
            poignee(84, 126, 34, 54, 4, "polymere"),
            ...pontet(118, 128, 34, 24),
            // boîtier
            { d: P.rrect(40, 90, 150, 40, 3), mat: "acier_noir", specY: 0.18 },
            { d: P.rect(52, 100, 100, 6), mat: couleur("#0c0d0f"), noRim: true, noShadow: true },
            { d: P.rrect(130, 86, 12, 8, 2), mat: "acier_noir" },
            // canon fileté
            ...tube(190, 222, 106, 6, "acier"),
            ...[194, 198, 202, 206, 210, 214, 218].map((x) => ({ line: [[x, 100], [x, 112]], color: "rgba(0,0,0,0.45)", width: 0.8 })),
            // sangle
            { d: P.rrect(186, 124, 10, 6, 2), mat: "acier" },
            goupille(60, 118), goupille(170, 118)
        ]
    }
});
