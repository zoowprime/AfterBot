// Objets illégaux : drogue (bien reconnaissable en RP), matériel de labo, tablette
const { P, cannabisLeaf, budCluster, powderPile, label, couleur } = require("../lib");
const { leaf, box } = require("../formes");

// Sachet zip transparent (avec bande de fermeture rouge) : x, y, l, h
function zipBag(x, y, w, h, opts = {}) {
    const bag = `M${x + 4} ${y} H${x + w - 4} Q${x + w} ${y} ${x + w} ${y + 4} L${x + w + 2} ${y + h - 6} Q${x + w + 2} ${y + h} ${x + w - 4} ${y + h} H${x + 4} Q${x - 2} ${y + h} ${x - 2} ${y + h - 6} L${x} ${y + 4} Q${x} ${y} ${x + 4} ${y} Z`;
    return {
        back: { d: bag, mat: "plastique_transp", flat: true, alpha: 0.9, rimWidth: 1.2 },
        front: [
            // reflets du plastique
            (ctx) => {
                ctx.save();
                ctx.clip(new (require("@napi-rs/canvas").Path2D)(bag));
                const g = ctx.createLinearGradient(x, y, x + w, y + h);
                g.addColorStop(0, "rgba(255,255,255,0.35)");
                g.addColorStop(0.35, "rgba(255,255,255,0.05)");
                g.addColorStop(0.6, "rgba(255,255,255,0.18)");
                g.addColorStop(1, "rgba(255,255,255,0.02)");
                ctx.fillStyle = g;
                ctx.fillRect(x - 4, y, w + 8, h);
                ctx.strokeStyle = "rgba(255,255,255,0.55)";
                ctx.lineWidth = 1.4;
                ctx.beginPath();
                ctx.moveTo(x + w * 0.12, y + h * 0.3);
                ctx.lineTo(x + w * 0.16, y + h * 0.85);
                ctx.stroke();
                ctx.restore();
            },
            { d: P.rrect(x + 1, y + 6, w - 2, 5, 2), mat: couleur(opts.zip || "#c4302b", { hi: 0.5 }), rimWidth: 0.8 },
            { line: [[x + 2, y + 14], [x + w - 2, y + 14]], color: "rgba(255,255,255,0.5)", width: 0.8 }
        ]
    };
}

const bigBag = zipBag(64, 54, 128, 156);

// Plis de film plastique
function wrinkles(seed) {
    return (ctx, b) => {
        let a = seed * 9301;
        const r = () => ((a = (a * 16807) % 2147483647) / 2147483647);
        ctx.lineCap = "round";
        for (let i = 0; i < 14; i++) {
            const x = b.x + r() * b.w, y = b.y + r() * b.h;
            ctx.strokeStyle = r() > 0.5 ? "rgba(255,255,255,0.8)" : "rgba(120,130,140,0.35)";
            ctx.lineWidth = 0.8 + r();
            ctx.beginPath();
            ctx.moveTo(x, y);
            ctx.quadraticCurveTo(x + r() * 14 - 7, y + r() * 8 - 4, x + r() * 26 - 13, y + r() * 10 - 5);
            ctx.stroke();
        }
    };
}
const smallBag1 = zipBag(46, 84, 84, 104, { zip: "#2f6fd6" });
const smallBag2 = zipBag(124, 70, 84, 104, { zip: "#2f6fd6" });

// Bout de papier froissé avec un nom et un numéro : contacts achetés en RP
const contact = (name, number, color, mark) => ({ parts: [
    { d: P.poly([[42, 58], [206, 40], [218, 196], [152, 214], [54, 210]]), mat: couleur(color, { spec: 0.15 }) },
    { d: P.poly([[152, 214], [160, 176], [218, 196]]), mat: couleur("#d9cfb8", { spec: 0.1 }) },
    ...[92, 126, 160].map((y) => ({ line: [[56, y + 6], [204, y - 8]], color: "rgba(60,70,110,0.28)", width: 1.6 })),
    ...mark,
    (ctx) => {
        ctx.save();
        ctx.translate(130, 128);
        ctx.rotate(-0.09);
        label(ctx, name, 0, -30, 44, "#2b2440");
        label(ctx, number, 0, 18, 27, "#2b2440");
        ctx.restore();
    }
] });

module.exports = {
    // Pochon de weed : sachet zip rempli de têtes, avec la feuille imprimée
    pochon_weed: {
        parts: [
            bigBag.back,
            (ctx) => {
                budCluster(ctx, 102, 160, 30, 2);
                budCluster(ctx, 154, 162, 28, 5);
                budCluster(ctx, 128, 176, 26, 4);
                budCluster(ctx, 126, 140, 24, 9);
            },
            ...bigBag.front,
            { d: cannabisLeaf(128, 104, 40), mat: couleur("#35a845", { hi: 0.35 }), rimWidth: 0.9, rim: "#123d18" }
        ]
    },

    // Cocaïne pure : pain de poudre blanche compressée, filmé et scotché, avec un tas de poudre
    cocaine_pure: {
        parts: [
            { d: "M34 118 L146 84 L224 110 L112 146 Z", mat: "plastique_blanc", specY: 0.35, texture: wrinkles(3) },
            { d: "M34 118 L112 146 L112 184 L34 156 Z", mat: couleur("#d9dde2", { clair: 0.5, fonce: -0.35 }), texture: wrinkles(5) },
            { d: "M112 146 L224 110 L224 148 L112 184 Z", mat: couleur("#c3c8ce", { clair: 0.4, fonce: -0.4 }), texture: wrinkles(8) },
            // bande de scotch marron
            { d: "M84 102 L112 93 L190 120 L190 158 L162 168 L162 130 Z", mat: couleur("#b07a3a", { hi: 0.5, spec: 0.4 }), alpha: 0.85 },
            // tampon rouge
            (ctx) => label(ctx, "★ 92", 92, 118, 13, "rgba(170,20,30,0.9)", { rotate: 0.3 }),
            // tas de poudre et deux lignes
            (ctx) => powderPile(ctx, 188, 196, 56, 22, 3),
            { line: [[56, 196], [120, 204]], color: "rgba(250,250,250,0.95)", width: 3.2 },
            { line: [[60, 210], [118, 217]], color: "rgba(250,250,250,0.95)", width: 3.2 }
        ]
    },

    // Cocaïne synthétisée (coupée) : petits sachets de poudre blanche, prêts à vendre
    cocaine_coupee: {
        parts: [
            smallBag1.back,
            (ctx) => powderPile(ctx, 88, 178, 70, 46, 2),
            ...smallBag1.front,
            smallBag2.back,
            (ctx) => powderPile(ctx, 166, 164, 70, 44, 5),
            ...smallBag2.front,
            (ctx) => powderPile(ctx, 128, 214, 60, 9, 11)
        ]
    },

    // Crack : petits cailloux jaunâtres dans un sachet, quelques-uns à côté
    crack: {
        parts: (() => {
            const rockAt = (x, y, r, k = 0) => ({
                d: P.poly([[0, -1], [0.75, -0.7], [1, 0.1], [0.55, 0.85], [-0.35, 0.95], [-1, 0.35], [-0.8, -0.55]].map(([a, b], i) => [x + a * r * (i % 2 ? 1 : 0.88 + k), y + b * r * 0.82])),
                mat: couleur(k ? "#efe0b4" : "#f7eed2", { clair: 0.5, fonce: -0.38, hi: 0.5, spec: 0.35 }), bevel: 1, rimWidth: 0.9
            });
            return [
                bigBag.back,
                rockAt(98, 178, 23), rockAt(142, 184, 25, 0.08), rockAt(170, 164, 19), rockAt(118, 152, 21, 0.08), rockAt(150, 146, 18), rockAt(90, 142, 15, 0.08),
                ...bigBag.front,
                rockAt(206, 204, 17, 0.08), rockAt(48, 206, 14), rockAt(66, 216, 9, 0.08)
            ];
        })()
    },

    // Ecstasy : comprimés de couleur, marqués d'une étoile
    ecstasy: {
        parts: [[84, 92, "#ff6fae"], [168, 84, "#5cc8f2"], [122, 142, "#ffd34d"], [74, 184, "#7ddc7a"], [178, 178, "#b98cf5"]].flatMap(([x, y, color]) => [
            { d: P.ellipse(x, y + 11, 42, 33), mat: couleur(color, { clair: 0, fonce: -0.55, spec: 0.1 }) },
            { d: P.ellipse(x, y, 42, 33), mat: couleur(color, { clair: 0.45, fonce: -0.12, hi: 0.5, spec: 0.3 }), bevel: 1 },
            (ctx) => label(ctx, "★", x, y + 1, 34, "rgba(40,20,60,0.38)")
        ])
    },

    // Purple Drank : bouteille transparente remplie de liquide violet
    purple_drank: {
        parts: [
            { d: P.rrect(108, 22, 40, 26, 6), mat: couleur("#f2f2f5", { spec: 0.4 }), cyl: true },
            { d: "M112 48 H144 V70 Q144 82 160 94 Q174 105 174 122 V216 Q174 234 156 234 H100 Q82 234 82 216 V122 Q82 105 96 94 Q112 82 112 70 Z", mat: couleur("#8a2be2", { clair: 0.35, fonce: -0.45, hi: 0.6, spec: 0.8 }), cyl: true },
            { d: "M112 48 H144 V70 Q144 78 153 87 H103 Q112 78 112 70 Z", mat: "plastique_transp", rimWidth: 0.8 },
            { d: P.rect(83, 134, 90, 56), mat: couleur("#1c1030", { clair: 0.2, spec: 0.2 }), cyl: true, rimWidth: 0.6 },
            (ctx) => {
                label(ctx, "PURPLE", 128, 154, 18, "#e3b8ff");
                label(ctx, "DRANK", 128, 174, 18, "#ff7ad6");
            },
            { line: [[95, 120], [95, 214]], color: "rgba(255,255,255,0.5)", width: 4 }
        ]
    },

    // Poudre de synthèse : bocal de laboratoire plein de poudre rosée
    poudre_synthese: {
        parts: [
            { d: P.rrect(76, 78, 104, 150, 16), mat: couleur("#f3c6dc", { clair: 0.5, fonce: -0.3, hi: 0.5, spec: 0.6 }), cyl: true },
            { d: P.rrect(78, 74, 100, 30, 10), mat: "plastique_transp", rimWidth: 0.8 },
            { d: P.rrect(70, 40, 116, 38, 8), mat: couleur("#2b2f36", { spec: 0.3 }), cyl: true },
            { d: P.rect(77, 126, 102, 62), mat: couleur("#f6f7f9", { spec: 0.1 }), cyl: true, rimWidth: 0.6 },
            (ctx) => {
                label(ctx, "SYNTHÈSE", 128, 148, 16, "#1b1b1b");
                label(ctx, "LOT 86", 128, 170, 12, "#c2185b");
            }
        ]
    },

    // Sirop violet : flacon de verre brun, étiquette violette
    sirop_violet: {
        parts: [
            { d: P.rrect(104, 28, 48, 34, 5), mat: couleur("#f0f0f2", { spec: 0.3 }), cyl: true },
            { d: "M110 62 H146 V82 Q146 90 160 98 Q172 106 172 120 V216 Q172 230 158 230 H98 Q84 230 84 216 V120 Q84 106 96 98 Q110 90 110 82 Z", mat: couleur("#5a2a12", { clair: 0.4, fonce: -0.5, hi: 0.6, spec: 0.8 }), cyl: true },
            { d: P.rect(85, 126, 86, 74), mat: couleur("#7b3fd1", { spec: 0.2 }), cyl: true, rimWidth: 0.6 },
            { d: P.rect(85, 144, 86, 34), mat: couleur("#faf6ff", { spec: 0.1 }), cyl: true, noRim: true },
            (ctx) => label(ctx, "SIROP", 128, 162, 20, "#4a1d8f"),
            { line: [[97, 114], [97, 216]], color: "rgba(255,255,255,0.4)", width: 4 }
        ]
    },

    // Tablette du réseau : tablette noire, écran sombre avec une carte et un point rouge
    tablette_illegale: {
        parts: [
            { d: P.rrect(40, 52, 176, 152, 14), mat: "polymere", spec: 0.2 },
            { d: P.rrect(50, 62, 156, 132, 6), mat: couleur("#0c1418", { clair: 0.15, fonce: -0.4, spec: 0 }), flat: true, rimWidth: 0.8 },
            (ctx) => {
                ctx.save();
                ctx.beginPath(); ctx.rect(50, 62, 156, 132); ctx.clip();
                const g = ctx.createLinearGradient(50, 62, 206, 194);
                g.addColorStop(0, "#10242a"); g.addColorStop(1, "#071014");
                ctx.fillStyle = g; ctx.fillRect(50, 62, 156, 132);
                ctx.strokeStyle = "rgba(60,200,170,0.25)"; ctx.lineWidth = 0.6;
                for (let x = 50; x < 206; x += 12) { ctx.beginPath(); ctx.moveTo(x, 62); ctx.lineTo(x, 194); ctx.stroke(); }
                for (let y = 62; y < 194; y += 12) { ctx.beginPath(); ctx.moveTo(50, y); ctx.lineTo(206, y); ctx.stroke(); }
                ctx.strokeStyle = "rgba(90,230,190,0.7)"; ctx.lineWidth = 2;
                ctx.beginPath(); ctx.moveTo(50, 150); ctx.bezierCurveTo(100, 140, 120, 100, 206, 92); ctx.stroke();
                ctx.beginPath(); ctx.moveTo(110, 62); ctx.lineTo(130, 194); ctx.stroke();
                ctx.fillStyle = "rgba(230,40,40,0.25)"; ctx.beginPath(); ctx.arc(150, 128, 16, 0, 7); ctx.fill();
                ctx.fillStyle = "#ff3b30"; ctx.beginPath(); ctx.arc(150, 128, 5, 0, 7); ctx.fill();
                ctx.fillStyle = "rgba(0,0,0,0.6)"; ctx.fillRect(50, 62, 156, 18);
                ctx.restore();
                label(ctx, "DARK·NET", 96, 72, 9, "#ff3b30");
                label(ctx, "● EN LIGNE", 172, 72, 7, "#4cd964");
                ctx.save();
                ctx.beginPath(); ctx.rect(50, 62, 156, 132); ctx.clip();
                ctx.fillStyle = "rgba(255,255,255,0.07)";
                ctx.beginPath(); ctx.moveTo(50, 62); ctx.lineTo(140, 62); ctx.lineTo(70, 194); ctx.lineTo(50, 194); ctx.fill();
                ctx.restore();
            },
            { d: P.circle(128, 57, 1.6), mat: couleur("#111111"), noShadow: true, rimWidth: 0.4 }
        ]
    },

    // Sachets vides : pile de petits sachets zip transparents
    sachets_vides: {
        parts: [
            ...[[60, 116, -0.25], [100, 92, 0.12], [128, 124, -0.05]].flatMap(([x, y, a]) => {
                const w = 70, h = 84;
                const b = zipBag(x, y, w, h, { zip: "#2f6fd6" });
                return [{ rotate: a, at: [x + w / 2, y + h / 2], group: [b.back, ...b.front] }];
            })
        ]
    },

    // Feuilles de coca : branche de feuilles ovales vert vif
    feuilles_coca: {
        parts: (() => {
            const parts = [{ line: [[60, 214], [128, 150], [196, 60]], color: "#5b4a2a", width: 3.2 }];
            const L = [[84, 192, -2.4, 58, 18], [84, 192, -0.6, 56, 17], [108, 168, -2.2, 64, 20], [110, 168, -0.2, 62, 19], [134, 140, -2.0, 66, 21], [136, 140, 0.0, 64, 20], [158, 110, -1.8, 62, 19], [162, 108, 0.1, 60, 18], [184, 78, -1.4, 50, 16], [190, 72, -0.4, 46, 15]];
            for (const [x, y, a, l, w] of L) {
                parts.push({ d: leaf(x, y, a, l, w), mat: couleur("#3f9a3a", { hi: 0.3, spec: 0.35 }), bevel: 0.8, rimWidth: 0.8 });
                const c = Math.cos(a), s = Math.sin(a);
                parts.push({ line: [[x, y], [x + c * l * 0.92, y + s * l * 0.92]], color: "rgba(230,255,200,0.55)", width: 0.9 });
                for (const k of [-1, 1]) parts.push({ line: [[x + c * l * 0.12 - s * k * w * 0.35, y + s * l * 0.12 + c * k * w * 0.35], [x + c * l * 0.5 - s * k * w * 0.45, y + s * l * 0.5 + c * k * w * 0.45], [x + c * l * 0.88 - s * k * w * 0.12, y + s * l * 0.88 + c * k * w * 0.12]], color: "rgba(230,255,200,0.3)", width: 0.6 });
            }
            return parts;
        })()
    },

    // Solvant : bidon métallique rouge « INFLAMMABLE »
    solvant: {
        parts: [
            { d: "M64 70 L172 70 L192 90 L192 222 Q192 228 186 228 L70 228 Q64 228 64 222 Z", mat: couleur("#c62828", { clair: 0.3, fonce: -0.55, spec: 0.5 }), cyl: true },
            { d: "M64 70 L172 70 L192 90 L80 90 Z", mat: couleur("#e53935", { spec: 0.3 }) },
            { d: "M84 46 H148 Q156 46 156 54 V70 H144 V58 H88 V70 H76 V54 Q76 46 84 46 Z", mat: couleur("#b71c1c"), rimWidth: 1 },
            { d: P.rrect(164, 54, 20, 18, 3), mat: "acier", cyl: true },
            { d: P.rect(74, 116, 108, 82), mat: couleur("#f5f2e8", { spec: 0.1 }), cyl: true, rimWidth: 0.6 },
            { d: P.poly([[128, 122], [150, 160], [106, 160]]), mat: couleur("#f9a825"), flat: true, rimWidth: 1.2, rim: "#1b1b1b" },
            (ctx) => {
                ctx.fillStyle = "#1b1b1b";
                ctx.beginPath(); ctx.moveTo(128, 134); ctx.quadraticCurveTo(138, 146, 133, 155); ctx.quadraticCurveTo(128, 149, 123, 155); ctx.quadraticCurveTo(118, 146, 128, 134); ctx.fill();
                label(ctx, "ACÉTONE", 128, 174, 14, "#1b1b1b");
                label(ctx, "INFLAMMABLE", 128, 189, 9, "#c62828");
            }
        ]
    },

    // Produit de coupe : boîte de poudre blanche (bicarbonate) + tas + cuillère
    produit_coupe: {
        parts: [
            ...box(48, 104, 96, 104, 34, 26, { front: couleur("#e8eef5", { spec: 0.2 }), side: couleur("#b9c3cf"), top: couleur("#f6f9fc") }),
            { d: P.rect(48, 134, 96, 40), mat: couleur("#1e6fc4", { spec: 0.3 }), noRim: true },
            (ctx) => { label(ctx, "BICARBONATE", 96, 148, 10.5, "#ffffff"); label(ctx, "de soude · 500 g", 96, 163, 7.5, "#dbe9ff"); },
            (ctx) => powderPile(ctx, 186, 206, 66, 28, 7),
            { d: "M150 222 L206 192 L210 198 L154 228 Z", mat: "inox", bevel: 0.6 },
            { d: P.ellipse(214, 190, 12, 8), mat: "inox" },
            (ctx) => powderPile(ctx, 214, 190, 16, 6, 9)
        ]
    },

    // Boîtier de piratage : coque durcie, écran de code, antennes et pinces
    boitier_piratage: {
        parts: [
            { d: P.rrect(66, 14, 12, 58, 5), mat: "polymere" }, { d: P.rrect(88, 26, 12, 46, 5), mat: "polymere" },
            { stroke: "M176 206 Q190 240 214 232 Q236 224 228 196", color: "#8f1d18", width: 9 }, { stroke: "M176 206 Q190 240 214 232 Q236 224 228 196", color: "#e8463c", width: 4 },
            { d: P.poly([[218, 200], [238, 200], [234, 166], [222, 166]]), mat: "laiton" },
            { d: P.rrect(34, 60, 172, 160, 18), mat: "polymere", spec: 0.3 },
            { d: P.rrect(48, 74, 144, 84, 8), mat: couleur("#0b1512", { clair: 0.15, fonce: -0.4, spec: 0 }), flat: true, rimWidth: 0.8 },
            (ctx) => {
                label(ctx, "7 F 0 3", 120, 98, 20, "#46f5b0");
                label(ctx, "A 9 · ·", 120, 122, 20, "#2aa47a");
                ctx.fillStyle = "rgba(70,245,176,0.2)"; ctx.fillRect(60, 140, 120, 7);
                ctx.fillStyle = "#46f5b0"; ctx.fillRect(60, 140, 74, 7);
            },
            ...[0, 1, 2, 3].map((i) => ({ d: P.rrect(50 + i * 28, 172, 20, 14, 4), mat: "caoutchouc", noShadow: true })),
            ...[0, 1, 2, 3].map((i) => ({ d: P.rrect(50 + i * 28, 194, 20, 14, 4), mat: "caoutchouc", noShadow: true })),
            { d: P.circle(180, 190, 11), mat: couleur("#e8322a", { spec: 0.8 }), noShadow: true }
        ]
    },

    // Bijoux volés : collier d'or, bague au diamant et pierres
    bijoux: {
        parts: [
            { stroke: "M40 48 Q48 168 128 178 Q208 168 216 48", color: "#7a5410", width: 13 },
            { stroke: "M40 48 Q48 168 128 178 Q208 168 216 48", color: "#f3c64b", width: 8 },
            ...[[43, 76], [52, 108], [70, 138], [96, 160], [160, 160], [186, 138], [204, 108], [213, 76]].map(([x, y]) => ({ d: P.circle(x, y, 8), mat: "laiton", spec: 0.8, rimWidth: 0.8 })),
            { d: P.poly([[128, 166], [156, 186], [146, 222], [128, 240], [110, 222], [100, 186]]), mat: "laiton", spec: 0.7 },
            { d: P.poly([[128, 176], [146, 190], [139, 216], [128, 228], [117, 216], [110, 190]]), mat: couleur("#d61f4b", { spec: 0.9 }), noShadow: true },
            { d: P.poly([[128, 176], [146, 190], [128, 200], [110, 190]]), mat: couleur("#ff6f91", { spec: 0.9 }), noShadow: true, noRim: true },
            { d: `${P.circle(128, 104, 34)}${P.circle(128, 104, 25)}`, mat: "laiton", rule: "evenodd", spec: 0.8 },
            { d: P.poly([[106, 44], [150, 44], [162, 58], [128, 88], [94, 58]]), mat: couleur("#bfeaff", { spec: 1 }) },
            { d: P.poly([[106, 44], [150, 44], [162, 58], [94, 58]]), mat: couleur("#eefaff", { spec: 1 }), noShadow: true, noRim: true },
            { line: [[116, 58], [128, 86]], color: "rgba(60,130,170,0.6)", width: 1.6 }, { line: [[140, 58], [128, 86]], color: "rgba(60,130,170,0.6)", width: 1.6 }
        ]
    },
    contact_cambriolage: contact("TITO", "555-0148", "#f6e27a", [{ stroke: "M94 184 L122 164 L150 180 M102 182 V200 H142 V178", color: "#b3243c", width: 5 }]),
    contact_vehicules: contact("MARLA", "555-0193", "#f7b6d6", [{ stroke: "M84 190 Q88 176 104 174 L116 162 H142 L154 172 Q168 174 168 186 Z", color: "#5b2bb0", width: 5 }]),
    // Console, tablette et manette
    electronique_volee: { parts: [
        { d: P.rrect(34, 62, 148, 112, 12), mat: "acier_noir", spec: 0.6 },
        { d: P.rrect(43, 71, 130, 94, 6), mat: couleur("#3a2a86", { spec: 0.9 }), noShadow: true },
        { d: P.poly([[43, 130], [90, 100], [128, 126], [173, 92], [173, 165], [43, 165]]), mat: couleur("#e0489f", { spec: 0.7 }), noShadow: true, noRim: true },
        { d: P.circle(140, 92, 12), mat: couleur("#ffd27a"), noShadow: true, noRim: true },
        { d: "M98 146 Q112 130 138 138 H176 Q204 130 216 146 Q232 178 226 206 Q214 224 198 204 L186 190 H128 L116 204 Q98 224 88 206 Q82 176 98 146 Z", mat: couleur("#e9ebf0", { spec: 0.7 }) },
        { d: P.rrect(108, 162, 26, 8, 3), mat: "polymere", noShadow: true }, { d: P.rrect(117, 153, 8, 26, 3), mat: "polymere", noShadow: true },
        ...[[194, 152, "#35c6b0"], [206, 165, "#e0489f"], [182, 165, "#5a7dff"], [194, 178, "#ffb02e"]].map(([x, y, c]) => ({ d: P.circle(x, y, 6), mat: couleur(c), noShadow: true }))
    ] }
};
