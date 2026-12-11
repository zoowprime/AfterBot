// Armes d'épaule et mitraillettes : vues de profil, bouche du canon à droite (comme la roue d'armes du jeu)
// Dessins originaux, inspirés des armes réelles qui servent de modèles aux armes du jeu.
const { P, couleur } = require("../lib");
const { stipple, stries, pontet, poignee, chargeur, chargeurCourbe, tube, rail, trous, fentes, lunette, goupille } = require("../armes_kit");

const gris = couleur("#4a4e54", { spec: 0.3 });
const fente = (x, y, w, h) => ({ d: P.rrect(x, y, w, h, 1.5), mat: couleur("#0b0c0e"), noRim: true, noShadow: true, flat: true });

// Cache-flamme fendu
function cacheFlamme(x, y, len = 14, r = 4.5) {
    return [{ d: P.rect(x, y - r, len, r * 2), mat: "acier_noir" }, ...[0.3, 0.55, 0.8].map((t) => fente(x + len * t - 1, y - r + 1.5, 2, r * 2 - 3)), { d: P.ellipse(x + len, y, 1.4, r * 0.8), mat: couleur("#0b0c0e"), noShadow: true }];
}

// Crosse bois de fusil de chasse / carabine (talon à gauche, poignée qui descend sous l'action)
function crosseBois(xEnd, yTop, mat = "bois", seed = 3) {
    return { d: `M8 ${yTop + 6}Q40 ${yTop} ${xEnd} ${yTop - 4}L${xEnd + 4} ${yTop + 16}Q${xEnd - 6} ${yTop + 22} ${xEnd - 12} ${yTop + 36}Q${xEnd - 16} ${yTop + 44} ${xEnd - 26} ${yTop + 38}L${xEnd - 34} ${yTop + 30}L18 ${yTop + 52}Q6 ${yTop + 54} 8 ${yTop + 42}Z`, mat, grainSeed: seed, grainAngle: -0.15 };
}

// Talon de crosse caoutchouc
function talon(yTop, h = 48) {
    return { d: P.rrect(4, yTop + 4, 7, h, 3), mat: "caoutchouc" };
}

module.exports = {
    // Duke 556 : carabine type M4, crosse télescopique, garde-main à rails, chargeur courbe
    duke_556: {
        parts: [
            { d: P.rect(52, 104, 46, 12), mat: "acier_noir" },
            { d: "M14 102 L60 98 L62 116 L56 140 Q54 146 48 146 L22 150 Q14 150 14 142 Z", mat: "polymere", texture: stipple("rgba(255,255,255,0.05)") },
            fente(24, 110, 28, 5),
            chargeurCourbe(128, 126, 20, 60, 10),
            poignee(94, 124, 16, 48, 12),
            ...pontet(108, 124, 20, 16),
            { d: "M90 114 H154 V126 H150 L148 134 H128 L126 126 H90 Z", mat: "acier_noir" },
            { d: P.rect(90, 100, 66, 16), mat: "acier_noir", specY: 0.2 },
            { d: P.rect(82, 102, 10, 6), mat: "acier_noir" },
            fente(118, 106, 22, 6),
            { d: P.circle(146, 110, 3), mat: "acier_noir" },
            { d: P.rrect(154, 98, 56, 26, 3), mat: "polymere" },
            fentes(160, 200, 108, 8, 3.4, 12),
            fentes(160, 200, 116, 8, 3.4, 12),
            ...rail(90, 208, 93),
            ...tube(208, 232, 111, 3.4, "acier_noir", { open: false }),
            ...cacheFlamme(230, 111),
            { d: "M96 86 H108 V93 H96 Z", mat: "acier_noir" },
            { d: "M196 86 H204 V93 H196 Z", mat: "acier_noir" },
            goupille(100, 118, 1.6), goupille(140, 118, 1.6)
        ]
    },

    // Vom Feuer VF-G1 : fusil d'assaut moderne anguleux, boîtier gris, crosse repliable
    vom_feuer_vfg1: {
        parts: [
            { d: "M14 98 L62 96 L64 130 L52 148 L20 150 Q12 150 12 142 Z" + "M24 108 L52 106 L52 128 L44 138 L24 138 Z", mat: "polymere", rule: "evenodd" },
            chargeurCourbe(140, 126, 20, 56, 8, "polymere"),
            poignee(100, 124, 17, 48, 12),
            ...pontet(116, 124, 22, 16),
            { d: "M60 94 H172 L178 102 V126 H160 L156 132 H138 L134 126 H60 Z", mat: gris, specY: 0.18 },
            { d: P.rect(64, 116, 90, 4), mat: couleur("#3b3e43"), noRim: true, noShadow: true },
            fente(108, 104, 24, 7),
            { d: "M174 96 H210 V124 H180 Z", mat: "polymere" },
            fentes(184, 204, 104, 7, 3, 10),
            fentes(184, 204, 114, 7, 3, 10),
            ...rail(62, 208, 89),
            ...tube(208, 230, 110, 3.4, "acier_noir", { open: false }),
            { d: P.rect(228, 104, 16, 12), mat: "acier_noir" },
            fente(232, 106, 2, 8), fente(237, 106, 2, 8),
            { d: P.rrect(160, 98, 8, 10, 2), mat: "acier_noir" }
        ]
    },

    // ADB FRA : fusil de combat long, crosse fixe, chargeur droit
    adb_fra: {
        parts: [
            { d: "M10 110 L78 102 L80 126 L62 132 L16 150 Q8 152 8 142 Z", mat: "polymere", texture: stipple("rgba(255,255,255,0.05)") },
            talon(104, 44),
            chargeur(124, 124, 22, 50, 5),
            poignee(90, 122, 16, 46, 12),
            ...pontet(104, 122, 20, 16),
            { d: "M78 100 H150 V124 H78 Z", mat: "acier_noir", specY: 0.2 },
            { d: "M82 94 H148 Q150 94 150 98 V102 H80 V98 Q80 94 82 94 Z", mat: "acier" },
            fente(104, 106, 24, 6),
            { d: "M150 102 H198 Q202 102 202 106 V124 H150 Z", mat: "polymere" },
            trous(158, 194, 112, 2.4, 9),
            ...tube(198, 230, 110, 3.4, "acier_noir", { open: false }),
            ...cacheFlamme(228, 110, 16, 4.5),
            { d: "M218 94 H224 V106 H218 Z", mat: "acier_noir" },
            { d: "M150 98 H160 V102 H150 Z", mat: "acier_noir" },
            { d: P.rrect(136, 86, 26, 6, 3), mat: "acier_noir" }
        ]
    },

    // Kozlov Hind : fusil d'assaut court sans crosse, bois et acier, chargeur courbe
    kozlov_hind: {
        parts: [
            chargeurCourbe(122, 122, 22, 62, 22, couleur("#2c2a28", { spec: 0.35 })),
            poignee(84, 120, 17, 48, 12, "bois", { texture: null, part: { grainSeed: 4 } }),
            ...pontet(100, 120, 22, 14),
            { d: "M64 100 Q64 94 72 94 H162 V122 H70 Q64 122 64 116 Z", mat: "acier", specY: 0.2 },
            { d: "M72 94 Q76 88 92 88 H158 L162 94 Z", mat: "acier", bevel: 0.6 },
            { d: "M100 102 L150 102 L148 106 L100 106 Z", mat: "acier_noir", noShadow: true },
            { d: P.rrect(104, 108, 6, 10, 2), mat: "acier_noir" },
            { d: P.rrect(160, 112, 48, 16, 5), mat: "bois", grainSeed: 6 },
            { d: P.rrect(162, 96, 44, 12, 5), mat: "bois", grainSeed: 8 },
            { d: P.rect(206, 98, 10, 22), mat: "acier" },
            ...tube(216, 234, 112, 3.4, "acier", { open: false }),
            { d: P.rrect(232, 107, 10, 10, 2), mat: "acier_noir" },
            { d: "M210 88 H216 V98 H210 Z", mat: "acier" },
            { d: "M156 88 H164 V96 H156 Z", mat: "acier" },
            goupille(80, 112, 1.6), goupille(150, 116, 1.6)
        ]
    },

    // Wortham W-14 : fusil de bataille, longue crosse bois, garde-main noir
    wortham_w14: {
        parts: [
            ...pontet(98, 126, 22, 14),
            chargeur(124, 124, 24, 34, 3),
            { d: "M8 112 Q30 108 92 110 L202 110 L202 124 L122 126 Q106 130 100 146 Q96 154 88 150 L78 134 L20 152 Q8 156 8 144 Z", mat: "bois", grainSeed: 9, grainAngle: -0.05 },
            talon(106, 44),
            { d: P.rect(86, 98, 66, 14), mat: "acier", specY: 0.25 },
            { d: P.rrect(132, 92, 14, 8, 2), mat: "acier" },
            { d: P.rrect(150, 98, 50, 12, 3), mat: "polymere" },
            fentes(156, 194, 102, 6, 3, 9),
            ...tube(150, 232, 106, 3.2, "acier", { open: false }),
            { d: P.rect(200, 108, 16, 8), mat: "acier" },
            ...cacheFlamme(228, 106, 16, 4.5),
            { d: "M222 94 H226 V102 H222 Z", mat: "acier" },
            { d: "M90 90 H100 V98 H90 Z", mat: "acier" }
        ]
    },

    // Fortune & Son Laird 350 : carabine de chasse à verrou, bois, lunette
    fortune_son_laird_350: {
        parts: [
            ...pontet(98, 126, 22, 12),
            crosseBois(110, 112, "bois", 11),
            talon(114, 44),
            { d: "M110 110 L212 110 L212 122 L110 124 Z", mat: "bois", grainSeed: 12 },
            { d: P.rect(88, 102, 56, 12), mat: "acier_noir", specY: 0.25 },
            ...tube(144, 244, 106, 3, "acier_noir"),
            { stroke: "M104 108 L98 126", color: "#2a2c30", width: 3.4 },
            { d: P.circle(97, 128, 4.2), mat: "acier_noir" },
            ...lunette(80, 176, 84, 8)
        ]
    },

    // Hawk & Little Mediator : carabine noire semi-automatique, crosse pleine
    hawk_little_mediator: {
        parts: [
            { d: "M10 108 L86 104 L88 124 Q82 132 74 132 L20 152 Q10 154 10 144 Z", mat: "polymere", texture: stipple("rgba(255,255,255,0.05)") },
            talon(104, 46),
            chargeur(124, 122, 15, 46, 2),
            poignee(86, 120, 17, 46, 12),
            ...pontet(102, 120, 20, 14),
            { d: P.rrect(84, 100, 70, 22, 3), mat: "acier_noir", specY: 0.2 },
            fente(110, 104, 22, 6),
            { d: P.rrect(152, 100, 56, 22, 4), mat: "polymere" },
            fentes(158, 200, 104, 8, 3, 12),
            fentes(158, 200, 113, 8, 3, 12),
            ...rail(86, 206, 95),
            ...tube(208, 234, 110, 3.4, "acier_noir", { open: false }),
            { d: P.rect(232, 105, 10, 10), mat: "acier_noir" }
        ]
    },

    // Goodwin Comshot 12 : fusil de combat semi-auto, accessoires olive
    goodwin_comshot_12: {
        parts: [
            { d: "M10 104 L66 100 L68 124 L56 146 L18 150 Q10 150 10 142 Z", mat: "olive" },
            talon(102, 46),
            poignee(82, 122, 18, 48, 12, "olive"),
            ...pontet(100, 122, 22, 16),
            { d: P.rrect(66, 98, 86, 26, 4), mat: "acier_noir", specY: 0.2 },
            // cartouches sur le côté (rouges)
            ...[0, 1, 2, 3].map((i) => ({ d: P.rrect(76 + i * 9, 103, 7, 14, 2), mat: couleur("#b3261e", { spec: 0.4 }), noShadow: true, rimWidth: 0.5 })),
            ...[0, 1, 2, 3].map((i) => ({ d: P.rect(76 + i * 9, 114, 7, 3), mat: "laiton", noShadow: true, noRim: true })),
            ...tube(150, 228, 118, 5, "acier_noir", { open: false }),
            ...tube(150, 240, 106, 4.4, "acier_noir"),
            { d: P.rrect(152, 100, 46, 26, 5), mat: "olive" },
            ...stries(158, 192, 104, 122, 4, "rgba(0,0,0,0.3)"),
            { d: P.rrect(226, 112, 8, 12, 2), mat: "acier_noir" },
            { d: "M224 96 H232 V102 H224 Z", mat: "acier_noir" },
            { d: "M74 90 H84 V98 H74 Z", mat: "acier_noir" },
            ...rail(88, 140, 93)
        ]
    },

    // Fortune & Son Gorse 425 : fusil à pompe scié, poignée pistolet, pompe bois
    fortune_son_gorse_425: {
        parts: [
            poignee(62, 120, 20, 52, 14, "bois", { texture: null, part: { grainSeed: 5 } }),
            ...pontet(82, 122, 24, 16),
            { d: P.rrect(56, 98, 86, 26, 4), mat: "acier_noir", specY: 0.2 },
            fente(92, 104, 26, 8),
            ...tube(140, 212, 119, 5, "acier", { open: false }),
            ...tube(140, 218, 106, 5.4, "acier_noir"),
            { d: P.rrect(150, 112, 48, 16, 5), mat: "bois", grainSeed: 7 },
            ...stries(156, 192, 114, 126, 4, "rgba(40,20,5,0.4)"),
            { d: "M210 98 H216 V101 H210 Z", mat: "acier" }
        ]
    },

    // Shrewsbury Hobo : fusil à canons juxtaposés scié, bois
    shrewsbury_hobo: {
        parts: [
            ...pontet(90, 124, 20, 14, "acier"),
            { d: "M30 116 Q60 108 88 106 L94 124 Q82 132 76 148 Q72 158 60 156 L40 150 Q30 146 34 136 Z", mat: "bois", grainSeed: 13, grainAngle: 0.4 },
            { d: P.rrect(86, 100, 40, 26, 4), mat: "inox", specY: 0.25, texture: (ctx, b) => {
                ctx.strokeStyle = "rgba(60,60,60,0.35)"; ctx.lineWidth = 0.5;
                for (let k = 0; k < 5; k++) { ctx.beginPath(); ctx.arc(b.x + 14 + k * 4, b.y + 14, 4 + k * 1.5, 0, 4); ctx.stroke(); }
            } },
            { d: "M90 100 L84 90 Q82 86 86 86 L94 98 Z", mat: "acier_noir" },
            { d: "M100 100 L94 90 Q92 86 96 86 L104 98 Z", mat: "acier_noir" },
            ...tube(124, 214, 106, 6.2, "acier_noir"),
            ...tube(124, 214, 118, 6.2, "acier"),
            { d: P.rrect(126, 120, 50, 10, 4), mat: "bois", grainSeed: 15 }
        ]
    },

    // Mason & Keen Longshot : fusil superposé de chasse, crosse bois, bascule argentée
    mason_keen_longshot: {
        parts: [
            ...pontet(96, 126, 20, 14, "acier"),
            crosseBois(98, 110, "bois", 17),
            talon(112, 44),
            { d: P.rrect(92, 98, 34, 30, 5), mat: "inox", specY: 0.25, texture: (ctx, b) => {
                ctx.strokeStyle = "rgba(60,60,60,0.35)"; ctx.lineWidth = 0.5;
                for (let k = 0; k < 6; k++) { ctx.beginPath(); ctx.arc(b.x + 12 + k * 3, b.y + 16, 3 + k * 1.5, 0.5, 4.5); ctx.stroke(); }
            } },
            ...tube(124, 244, 104, 4.6, "acier_noir"),
            ...tube(124, 244, 114, 4.6, "acier_noir"),
            { d: P.rect(126, 97, 116, 3), mat: "acier_noir", noShadow: true },
            { d: P.rrect(126, 116, 62, 14, 5), mat: "bois", grainSeed: 19 }
        ]
    },

    // Mason & Keen Shortstraw : superposé scié, poignée bois, bascule argentée
    mason_keen_shortstraw: {
        parts: [
            ...pontet(96, 126, 20, 14, "acier"),
            { d: "M50 116 Q70 108 94 106 L98 126 Q88 136 82 152 Q78 162 66 160 L52 156 Q44 152 48 142 L60 128 Z", mat: "bois", grainSeed: 21, grainAngle: 0.5 },
            { d: P.rrect(92, 98, 34, 30, 5), mat: "inox", specY: 0.25 },
            ...tube(124, 206, 104, 4.8, "acier_noir"),
            ...tube(124, 206, 114, 4.8, "acier_noir"),
            { d: P.rrect(126, 116, 46, 14, 5), mat: "bois", grainSeed: 23 }
        ]
    },

    // Girardi AZ1200 : fusil semi-automatique noir, crosse pleine, bande ventilée
    girardi_az1200: {
        parts: [
            ...pontet(98, 126, 22, 14),
            crosseBois(90, 110, "polymere", 1),
            talon(112, 44),
            { d: "M86 104 Q86 96 96 96 H146 Q152 96 152 102 V128 H88 Z", mat: "acier_noir", specY: 0.2 },
            fente(104, 114, 30, 6),
            ...tube(150, 242, 104, 4, "acier_noir"),
            { d: P.rect(150, 97, 90, 3), mat: "acier_noir", noShadow: true },
            (ctx) => { ctx.fillStyle = "#0b0c0e"; for (let x = 154; x < 236; x += 8) ctx.fillRect(x, 98, 4, 1.5); },
            { d: P.rrect(150, 110, 58, 16, 5), mat: "polymere", texture: stipple("rgba(255,255,255,0.08)") },
            ...tube(208, 222, 118, 5, "acier_noir", { open: false })
        ]
    },

    // Girardi Verro : fusil semi-auto scié à poignée pistolet, noir
    girardi_verro: {
        parts: [
            poignee(64, 124, 20, 50, 14),
            ...pontet(84, 126, 22, 14),
            { d: "M56 104 Q56 96 66 96 H132 Q138 96 138 102 V128 H58 Z", mat: "acier_noir", specY: 0.2 },
            fente(86, 114, 30, 6),
            ...tube(136, 210, 104, 4.6, "acier_noir"),
            { d: P.rrect(136, 110, 52, 16, 5), mat: "polymere", texture: stipple("rgba(255,255,255,0.08)") },
            ...tube(188, 200, 118, 5, "acier_noir", { open: false })
        ]
    },

    // Girardi Super400 : fusil semi-auto lourd, crosse à poignée pistolet, rail
    girardi_super400: {
        parts: [
            { d: "M10 104 L64 100 L66 124 L54 146 L18 150 Q10 150 10 142 Z", mat: "polymere" },
            talon(102, 46),
            poignee(80, 124, 18, 48, 12),
            ...pontet(98, 124, 22, 16),
            { d: P.rrect(64, 96, 86, 30, 4), mat: "acier_noir", specY: 0.2 },
            fente(100, 112, 32, 7),
            ...rail(70, 144, 91),
            ...tube(148, 222, 119, 5.4, "acier_noir", { open: false }),
            ...tube(148, 242, 106, 4.6, "acier_noir"),
            { d: P.rrect(150, 100, 52, 26, 4), mat: "polymere" },
            ...stries(156, 196, 104, 122, 4, "rgba(255,255,255,0.08)"),
            { d: P.rrect(220, 112, 8, 13, 2), mat: "acier_noir" },
            { d: "M232 96 H238 V102 H232 Z", mat: "acier_noir" }
        ]
    },

    // BZI Vatra : pistolet-mitrailleur cubique, chargeur dans la poignée, crosse repliée
    bzi_vatra: {
        parts: [
            { stroke: "M60 124 L30 128 L28 150 L58 150", color: "#4b4f56", width: 5 },
            chargeur(106, 168, 20, 50, -1),
            poignee(100, 122, 28, 50, 4),
            ...pontet(128, 122, 22, 16),
            { d: P.rrect(52, 94, 140, 30, 4), mat: "acier_noir", specY: 0.18 },
            ...[0, 1, 2, 3].map((i) => ({ d: P.rrect(64 + i * 28, 112, 22, 6, 3), mat: couleur("#202226"), noShadow: true, bevel: 0.4, rimWidth: 0.6 })),
            { d: P.rrect(84, 88, 12, 8, 2), mat: "acier_noir" },
            ...tube(192, 214, 110, 4.6, "acier", { open: true }),
            { d: P.rrect(190, 104, 8, 12, 2), mat: "acier" },
            { d: "M184 84 L188 84 L188 94 L184 94 Z", mat: "acier_noir" },
            { d: "M178 84 L182 84 L182 94 L178 94 Z", mat: "acier_noir" }
        ]
    },

    // Vom Feuer VF5 : mitraillette, crosse rétractable, garde-main arrondi, chargeur courbe
    vom_feuer_vf5: {
        parts: [
            { stroke: "M60 102 L26 102", color: "#4b4f56", width: 4 },
            { stroke: "M60 122 L26 122", color: "#4b4f56", width: 4 },
            { d: P.rrect(16, 94, 12, 44, 4), mat: "caoutchouc" },
            chargeurCourbe(124, 120, 16, 54, 12),
            poignee(90, 120, 18, 46, 12),
            ...pontet(106, 120, 18, 16),
            { d: "M58 98 H162 Q168 98 168 104 V122 H58 Z", mat: "acier_noir", specY: 0.22 },
            ...tube(160, 206, 94, 3, "acier_noir", { open: false }),
            { d: P.rrect(160, 100, 42, 28, 11), mat: "polymere", texture: stipple("rgba(255,255,255,0.08)") },
            ...tube(200, 230, 110, 3.4, "acier_noir", { open: false }),
            { d: P.rect(228, 106, 8, 8), mat: "acier_noir" },
            { d: "M206 88 H218 V110 H206 Z" + "M209 92 H215 V104 H209 Z", mat: "acier_noir", rule: "evenodd" },
            { d: P.rrect(64, 88, 16, 10, 4), mat: "acier_noir" },
            fente(118, 104, 18, 6)
        ]
    },

    // Schlamm DW-9 : mitraillette compacte, poignée avant, sans crosse
    schlamm_dw9: {
        parts: [
            chargeurCourbe(122, 120, 16, 52, 10),
            poignee(88, 120, 18, 46, 12),
            ...pontet(104, 120, 18, 16),
            { d: P.rrect(64, 96, 104, 26, 4), mat: "acier_noir", specY: 0.22 },
            ...rail(70, 164, 91),
            { d: P.rrect(150, 120, 16, 40, 4), mat: "polymere", texture: stipple() },
            { d: P.rrect(164, 98, 20, 22, 6), mat: "polymere" },
            ...tube(184, 206, 110, 3.4, "acier_noir", { open: false }),
            { d: P.rect(204, 105, 8, 10), mat: "acier_noir" },
            { d: P.rrect(56, 98, 10, 22, 3), mat: "polymere" },
            fente(114, 102, 18, 6)
        ]
    },

    // Deever Tech DSG : pistolet-mitrailleur compact, chargeur dans la poignée, crosse repliée sur le côté
    deever_tech_dsg: {
        parts: [
            chargeur(100, 166, 20, 46, -2, "polymere"),
            poignee(96, 120, 26, 50, 6),
            { d: "M122 120 H160 L158 150 Q156 156 150 156 H132 L130 136 Q128 128 122 128 Z", mat: "polymere" },
            { d: "M126 124 H142 Q146 124 146 130 V142 Q146 146 142 146 H132 Q128 146 128 140 Z", mat: couleur("#000000"), noRim: true, noShadow: true, flat: true, alpha: 0.85 },
            { d: "M133 124 Q140 132 136 142 L132 142 Q134 132 129 124 Z", mat: "acier_noir" },
            { d: P.rrect(60, 94, 128, 28, 4), mat: "polymere", specY: 0.2 },
            { d: P.rrect(64, 100, 112, 14, 4) + P.rrect(70, 103, 100, 8, 3), mat: couleur("#2a2c30", { spec: 0.2 }), rule: "evenodd" },
            ...rail(64, 184, 89),
            ...tube(188, 214, 108, 3.4, "acier_noir", { open: false }),
            { d: P.rect(212, 103, 8, 10), mat: "acier_noir" }
        ]
    }
};
