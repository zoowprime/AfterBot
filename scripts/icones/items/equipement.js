// Vêtements, équipement et outils : sac, parachute, casquette, lunettes, gilet, jumelles, lampe, canne,
// kit de réparation, tournevis, crochets, bandage, chargeur, couteau, matraque, batte, taser
const { P, couleur, label, mulberry32 } = require("../lib");
const { weave, ribs } = require("../formes");

// Couture en pointillés
function couture(pts, color = "rgba(255,255,255,0.35)") {
    return (ctx) => {
        ctx.save();
        ctx.setLineDash([3, 2.5]);
        ctx.strokeStyle = color; ctx.lineWidth = 0.9;
        ctx.beginPath();
        pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
        ctx.stroke();
        ctx.restore();
    };
}

// Trame de tissu technique (nylon)
function nylon(alpha = 0.12) {
    return (ctx, b) => {
        ctx.strokeStyle = `rgba(0,0,0,${alpha})`; ctx.lineWidth = 0.5;
        for (let x = b.x - b.h; x < b.x + b.w; x += 2.4) { ctx.beginPath(); ctx.moveTo(x, b.y); ctx.lineTo(x + b.h, b.y + b.h); ctx.stroke(); }
    };
}

module.exports = {
    // AfterPad : tablette couchée, même fond d'écran que l'AfterPhone, icônes et barre du bas
    afterpad: {
        parts: [
            { d: P.rrect(40, 47, 26, 5, 2), mat: "acier", rimWidth: 0.6 },
            { d: P.rrect(18, 50, 220, 158, 17), mat: "acier_noir", spec: 0.3 },
            { d: P.rrect(24, 56, 208, 146, 12), mat: couleur("#0a0610", { spec: 0 }), flat: true, rimWidth: 0.8 },
            (ctx) => {
                const screen = new (require("@napi-rs/canvas").Path2D)(P.rrect(30, 62, 196, 134, 8));
                ctx.save();
                ctx.clip(screen);
                const g = ctx.createLinearGradient(30, 62, 226, 196);
                g.addColorStop(0, "#ff4fb8"); g.addColorStop(0.5, "#7a2be0"); g.addColorStop(1, "#02c4e0");
                ctx.fillStyle = g; ctx.fillRect(30, 62, 196, 134);
                ctx.fillStyle = "rgba(255,224,150,0.9)";
                ctx.beginPath(); ctx.arc(74, 122, 26, 0, 7); ctx.fill();
                ctx.fillStyle = "rgba(122,43,224,0.75)";
                for (let i = 0; i < 4; i++) ctx.fillRect(44, 122 + i * 7, 60, 1.8 + i);
                ["#34c759", "#0a84ff", "#ff9f0a", "#ff375f", "#ffffff", "#5e5ce6", "#30b0c7", "#1c1c1e"].forEach((c, i) => {
                    ctx.fillStyle = c;
                    ctx.beginPath(); ctx.roundRect(120 + (i % 4) * 25, 82 + Math.floor(i / 4) * 27, 18, 18, 5); ctx.fill();
                });
                ctx.fillStyle = "rgba(255,255,255,0.3)";
                ctx.beginPath(); ctx.roundRect(72, 164, 112, 26, 9); ctx.fill();
                ["#34c759", "#0a84ff", "#ff2d78", "#f4f4f6", "#af52de"].forEach((c, i) => {
                    ctx.fillStyle = c;
                    ctx.beginPath(); ctx.roundRect(79 + i * 20.5, 169, 16, 16, 4.5); ctx.fill();
                });
                ctx.fillStyle = "rgba(255,255,255,0.13)";
                ctx.beginPath(); ctx.moveTo(30, 62); ctx.lineTo(130, 62); ctx.lineTo(76, 196); ctx.lineTo(30, 196); ctx.fill();
                ctx.restore();
            }
        ]
    },
    // Sac de sport : polochon noir avec bandes, poignées et fermeture éclair
    // AfterPhone : téléphone debout, écran allumé aux couleurs After Story (rose → violet → cyan)
    afterphone: {
        parts: [
            { d: P.rrect(180, 84, 5, 30, 2), mat: "acier", rimWidth: 0.6 },
            { d: P.rrect(71, 72, 5, 14, 2), mat: "acier", rimWidth: 0.6 },
            { d: P.rrect(71, 94, 5, 22, 2), mat: "acier", rimWidth: 0.6 },
            { d: P.rrect(74, 24, 108, 208, 20), mat: "acier_noir", spec: 0.3 },
            { d: P.rrect(80, 30, 96, 196, 15), mat: couleur("#0a0610", { spec: 0 }), flat: true, rimWidth: 0.8 },
            (ctx) => {
                const screen = new (require("@napi-rs/canvas").Path2D)(P.rrect(82, 32, 92, 192, 13));
                ctx.save();
                ctx.clip(screen);
                const g = ctx.createLinearGradient(82, 32, 174, 224);
                g.addColorStop(0, "#ff4fb8"); g.addColorStop(0.5, "#7a2be0"); g.addColorStop(1, "#02c4e0");
                ctx.fillStyle = g; ctx.fillRect(82, 32, 92, 192);
                // soleil couchant et bandes
                ctx.fillStyle = "rgba(255,224,150,0.9)";
                ctx.beginPath(); ctx.arc(128, 118, 24, 0, 7); ctx.fill();
                ctx.fillStyle = "rgba(122,43,224,0.75)";
                for (let i = 0; i < 4; i++) ctx.fillRect(100, 118 + i * 6.5, 56, 1.6 + i * 0.9);
                // icônes de la barre du bas
                ctx.fillStyle = "rgba(255,255,255,0.28)";
                ctx.beginPath(); ctx.roundRect(88, 190, 80, 26, 9); ctx.fill();
                ["#34c759", "#0a84ff", "#ff2d78", "#f4f4f6"].forEach((c, i) => {
                    ctx.fillStyle = c;
                    ctx.beginPath(); ctx.roundRect(92.5 + i * 18.5, 195.5, 15, 15, 4.5); ctx.fill();
                });
                // reflet du verre
                ctx.fillStyle = "rgba(255,255,255,0.13)";
                ctx.beginPath(); ctx.moveTo(82, 32); ctx.lineTo(146, 32); ctx.lineTo(96, 224); ctx.lineTo(82, 224); ctx.fill();
                ctx.restore();
                label(ctx, "09:41", 128, 68, 19, "#ffffff");
            },
            { d: P.rrect(113, 37, 30, 8, 4), mat: couleur("#050407", { spec: 0 }), flat: true, noShadow: true, rimWidth: 0.3 }
        ]
    },
    sac_sport: {
        parts: [
            // sangle d'épaule
            { stroke: "M44 120 C40 40 216 40 212 120", color: "#1b1c1f", width: 7 },
            { stroke: "M44 120 C40 40 216 40 212 120", color: "rgba(255,255,255,0.12)", width: 1.5 },
            // corps
            { d: "M40 112 Q40 96 60 96 H196 Q216 96 216 112 L222 192 Q222 206 206 206 H50 Q34 206 34 192 Z", mat: "tissu_noir", texture: nylon(), radial: { x: 0.4, y: 0.25, r: 0.9 } },
            // fonds ronds
            { d: P.ellipse(40, 152, 12, 50), mat: couleur("#2a2b2e"), noShadow: true },
            { d: P.ellipse(216, 152, 12, 50), mat: couleur("#2a2b2e"), noShadow: true },
            // bande colorée
            { d: "M37 160 H219 L220 172 H36 Z", mat: couleur("#d23b2f", { spec: 0.2 }), noRim: true },
            // fermeture éclair
            { line: [[58, 104], [198, 104]], color: "#8d9096", width: 2.4 },
            (ctx) => { ctx.strokeStyle = "rgba(0,0,0,0.6)"; ctx.lineWidth = 0.6; for (let x = 60; x < 198; x += 2.5) { ctx.beginPath(); ctx.moveTo(x, 102.5); ctx.lineTo(x, 105.5); ctx.stroke(); } },
            { d: P.rrect(170, 100, 10, 16, 2), mat: "inox" },
            // poignées
            { d: "M96 98 Q100 76 116 76 Q124 76 126 98 L120 98 Q118 84 114 84 Q104 84 102 98 Z", mat: couleur("#222326") },
            { d: "M132 98 Q134 76 142 76 Q158 76 160 98 L154 98 Q152 84 142 84 Q138 84 138 98 Z", mat: couleur("#222326") },
            couture([[50, 186], [206, 186]]),
            couture([[54, 116], [202, 116]]),
            // logo
            { d: P.rrect(104, 128, 48, 18, 3), mat: couleur("#f2f2f2", { spec: 0.2 }), rimWidth: 0.6 },
            (ctx) => label(ctx, "SPORT", 128, 137, 10, "#1b1c1f")
        ]
    },

    // Parachute : sac-harnais plié, sangles et poignée d'ouverture
    parachute: {
        parts: [
            // sangles d'épaule
            { d: "M74 40 Q70 30 82 30 H96 L100 120 H82 Z", mat: couleur("#2f3a2a"), texture: nylon() },
            { d: "M182 40 Q186 30 174 30 H160 L156 120 H174 Z", mat: couleur("#2f3a2a"), texture: nylon() },
            // conteneur
            { d: P.rrect(56, 58, 144, 168, 22), mat: "olive", texture: nylon(0.15), radial: { x: 0.38, y: 0.3, r: 0.85 } },
            { d: P.rrect(70, 72, 116, 70, 14), mat: couleur("#646a45"), texture: nylon(0.15) },
            { d: P.rrect(70, 150, 116, 64, 14), mat: couleur("#646a45"), texture: nylon(0.15) },
            couture([[78, 80], [178, 80], [178, 134], [78, 134], [78, 80]]),
            couture([[78, 158], [178, 158], [178, 206], [78, 206], [78, 158]]),
            // sangles de poitrine
            { d: P.rect(44, 118, 168, 12), mat: couleur("#1f1f22"), texture: nylon(0.2) },
            { d: P.rrect(118, 112, 20, 24, 3), mat: "acier", spec: 0.5 },
            { d: P.rrect(122, 118, 12, 12, 2), mat: couleur("#1f1f22"), noShadow: true },
            // poignée d'ouverture rouge
            { d: P.rrect(186, 168, 26, 14, 6), mat: couleur("#d32f2f", { spec: 0.5 }) },
            { stroke: "M186 175 Q176 178 172 190", color: "#b0b4ba", width: 1.6 }
        ]
    },

    // Casquette : visière vers la droite, six pans, bouton, logo
    casquette: {
        parts: [
            // visière
            { d: "M150 150 Q200 140 236 158 Q232 174 196 176 Q160 176 132 168 Z", mat: couleur("#1d3557"), texture: couture([[156, 160], [198, 154], [228, 162]], "rgba(255,255,255,0.3)") },
            // calotte
            { d: "M36 166 Q30 92 104 74 Q170 64 186 132 Q190 154 176 166 Q110 182 36 166 Z", mat: couleur("#24406a", { clair: 0.3, fonce: -0.55, spec: 0.25 }), radial: { x: 0.45, y: 0.2, r: 0.9 }, texture: nylon(0.08) },
            // coutures des pans
            { stroke: "M110 74 Q96 120 92 174", color: "rgba(0,0,0,0.35)", width: 1.1 },
            { stroke: "M110 74 Q142 110 150 170", color: "rgba(0,0,0,0.35)", width: 1.1 },
            { stroke: "M110 74 Q64 100 50 168", color: "rgba(0,0,0,0.3)", width: 1.1 },
            couture([[40, 164], [110, 174], [176, 164]]),
            // bouton
            { d: P.ellipse(110, 74, 8, 4), mat: couleur("#24406a") },
            // logo brodé
            { d: P.ellipse(124, 124, 22, 18), mat: couleur("#f1f1f1", { spec: 0.2 }), rimWidth: 0.7, noShadow: true },
            (ctx) => label(ctx, "LS", 124, 125, 15, "#c62828")
        ]
    },

    // Lunettes de soleil : monture noire type aviateur, verres dégradés avec reflet
    lunettes_soleil: {
        parts: [
            // branches (vers l'arrière)
            { stroke: "M40 112 L18 98", color: "#1b1b1b", width: 4 },
            { stroke: "M216 112 L238 98", color: "#1b1b1b", width: 4 },
            // verres
            ...[[78, 1], [178, -1]].flatMap(([cx, s]) => {
                const d = `M${cx - 46} ${112}Q${cx - 48} ${102} ${cx - 36} ${100}H${cx + 36}Q${cx + 48} ${102} ${cx + 46} ${118}Q${cx + 40} ${168} ${cx} ${168}Q${cx - 44} ${168} ${cx - 46} ${112}Z`;
                return [
                    { d, mat: { stops: ["#3c4a5a", "#1b232c", "#0b0f13"], hi: 0.3, rim: "#050505", spec: 0.6 }, rimWidth: 4, rim: "#151515" },
                    (ctx) => {
                        ctx.save(); ctx.clip(new (require("@napi-rs/canvas").Path2D)(d));
                        const g = ctx.createLinearGradient(cx - 40, 100, cx + 30, 168);
                        g.addColorStop(0, "rgba(255,170,90,0.35)"); g.addColorStop(0.5, "rgba(255,255,255,0)"); g.addColorStop(1, "rgba(120,180,255,0.15)");
                        ctx.fillStyle = g; ctx.fillRect(cx - 50, 96, 100, 76);
                        ctx.fillStyle = "rgba(255,255,255,0.35)";
                        ctx.beginPath(); ctx.moveTo(cx - 30, 104); ctx.lineTo(cx - 10, 104); ctx.lineTo(cx - 34, 150); ctx.lineTo(cx - 44, 140); ctx.fill();
                        ctx.restore();
                    }
                ];
            }),
            // pont
            { stroke: "M124 108 Q128 100 132 108", color: "#151515", width: 4 },
            { d: P.rect(30, 98, 196, 6), mat: couleur("#202020", { spec: 0.4 }), noRim: true, noShadow: true }
        ]
    },

    // Gilet pare-balles : gilet tactique noir, plaques, poches et bande « POLICE » non : bande neutre
    gilet_pare_balles: {
        parts: [
            { d: "M70 40 H104 Q110 62 128 62 Q146 62 152 40 H186 L190 92 Q214 100 214 120 L210 214 Q210 226 196 226 H60 Q46 226 46 214 L42 120 Q42 100 66 92 Z", mat: couleur("#2b2e33", { spec: 0.15 }), texture: nylon(0.18), radial: { x: 0.45, y: 0.3, r: 0.9 } },
            // sangles d'épaule
            { d: P.rect(70, 40, 34, 14), mat: couleur("#1d1f23"), texture: nylon(0.25) },
            { d: P.rect(152, 40, 34, 14), mat: couleur("#1d1f23"), texture: nylon(0.25) },
            // plaque avant
            { d: P.rrect(72, 92, 112, 76, 10), mat: couleur("#34383e"), texture: nylon(0.15) },
            couture([[78, 98], [178, 98], [178, 162], [78, 162], [78, 98]]),
            // velcro / identification
            { d: P.rrect(92, 104, 72, 22, 3), mat: couleur("#1a1c1f"), texture: weave(1.2, 0.3) },
            (ctx) => label(ctx, "SECURITY", 128, 115, 10, "#d8dadd"),
            // poches chargeurs
            ...[66, 104, 142].flatMap((x) => [
                { d: P.rrect(x, 176, 34, 40, 4), mat: couleur("#30343a"), texture: nylon(0.15) },
                { d: P.rrect(x, 176, 34, 13, 4), mat: couleur("#25282d") }
            ]),
            // sangles MOLLE
            ...[134, 146, 158].map((y) => ({ line: [[76, y], [180, y]], color: "rgba(0,0,0,0.35)", width: 1.4 }))
        ]
    },

    // Jumelles : compactes grises, deux fûts, oculaires caoutchouc
    jumelles: {
        parts: [
            ...[70, 150].flatMap((x) => [
                { d: P.rrect(x, 98, 46, 104, 12), mat: couleur("#555b63", { spec: 0.3 }), cyl: true, texture: (ctx, b) => {
                    ctx.fillStyle = "rgba(0,0,0,0.18)";
                    const rnd = mulberry32(x);
                    for (let i = 0; i < 260; i++) ctx.fillRect(b.x + rnd() * b.w, b.y + 22 + rnd() * (b.h - 44), 1, 1);
                } },
                { d: P.rrect(x - 2, 84, 50, 22, 6), mat: "caoutchouc", cyl: true, texture: ribs(2.6) },
                { d: P.ellipse(x + 23, 86, 20, 5), mat: couleur("#0f1114"), noShadow: true },
                { d: P.rrect(x + 2, 188, 42, 22, 6), mat: "caoutchouc", cyl: true },
                // lentille avant (vue en bas)
                { d: P.ellipse(x + 23, 208, 18, 5), mat: { stops: ["#7aa6c9", "#2c4a6a", "#0b1622"], hi: 0.5, rim: "#000", spec: 0.8 }, noShadow: true }
            ]),
            // pont central + molette
            { d: P.rrect(112, 112, 42, 22, 6), mat: couleur("#40454c"), cyl: true },
            { d: P.rrect(122, 92, 22, 24, 4), mat: "caoutchouc", cyl: true, texture: ribs(2) }
        ]
    },

    // Lampe torche : fine, noire, tête évasée, bouton, faisceau
    lampe_torche: {
        parts: [
            (ctx) => {
                const g = ctx.createLinearGradient(196, 0, 252, 0);
                g.addColorStop(0, "rgba(255,245,200,0.55)"); g.addColorStop(1, "rgba(255,245,200,0)");
                ctx.fillStyle = g;
                ctx.beginPath(); ctx.moveTo(196, 112); ctx.lineTo(256, 80); ctx.lineTo(256, 176); ctx.lineTo(196, 144); ctx.fill();
            },
            { d: P.rrect(30, 114, 120, 28, 6), mat: "acier_noir", texture: (ctx, b) => {
                ctx.strokeStyle = "rgba(0,0,0,0.5)"; ctx.lineWidth = 0.7;
                for (let x = b.x + 30; x < b.x + 100; x += 3) { ctx.beginPath(); ctx.moveTo(x, b.y); ctx.lineTo(x + 3, b.y + b.h); ctx.stroke(); ctx.beginPath(); ctx.moveTo(x + 3, b.y); ctx.lineTo(x, b.y + b.h); ctx.stroke(); }
            } },
            { d: "M148 114 L176 104 H198 V152 H176 L148 142 Z", mat: "acier_noir" },
            { d: P.rect(196, 100, 6, 56), mat: "chrome", horizontal: true },
            { d: P.rrect(22, 116, 12, 24, 4), mat: "caoutchouc" },
            { d: P.rrect(70, 108, 18, 8, 3), mat: "caoutchouc" }
        ]
    },

    // Canne à pêche : canne fine avec moulinet et ligne
    canne_peche: {
        parts: [
            { stroke: "M30 228 L232 30", color: "#1d1d1f", width: 5 },
            { stroke: "M30 228 L232 30", color: "rgba(255,255,255,0.25)", width: 1.2 },
            // poignée liège
            { d: "M24 236 L66 194 L76 204 L34 246 Z", mat: couleur("#c9a26b", { spec: 0.1 }), texture: (ctx, b) => {
                const rnd = mulberry32(7); ctx.fillStyle = "rgba(90,60,25,0.45)";
                for (let i = 0; i < 160; i++) ctx.fillRect(b.x + rnd() * b.w, b.y + rnd() * b.h, 1.2, 1.2);
            } },
            // anneaux
            ...[0.42, 0.58, 0.72, 0.85, 0.96].map((t) => ({ d: P.circle(30 + 202 * t + 3, 228 - 198 * t + 3, 3.2), mat: "chrome", rule: "evenodd", noShadow: true })),
            // ligne
            { stroke: "M232 30 Q240 90 228 150", color: "rgba(230,230,230,0.7)", width: 0.8 },
            { d: P.circle(228, 154, 4), mat: couleur("#e53935"), noShadow: true },
            // moulinet
            { d: P.rect(84, 182, 6, 18), mat: "acier" },
            { d: P.circle(87, 210, 16), mat: couleur("#3b3f45", { spec: 0.5 }), radial: { x: 0.35, y: 0.3, r: 0.9 } },
            { d: P.circle(87, 210, 7), mat: "inox" },
            { stroke: "M87 210 L106 220", color: "#9aa0a6", width: 2.4 },
            { d: P.ellipse(108, 221, 5, 3.5), mat: couleur("#202124") }
        ]
    },

    // Kit de réparation : caisse à outils rouge métallique
    kit_reparation: {
        parts: [
            { d: P.rrect(32, 110, 192, 106, 8), mat: couleur("#c62828", { clair: 0.3, fonce: -0.55, spec: 0.5 }) },
            { d: "M40 110 L56 82 H200 L216 110 Z", mat: couleur("#d84040", { spec: 0.4 }) },
            { d: P.rect(32, 140, 192, 6), mat: couleur("#8e1c1c"), noRim: true },
            // poignée
            { d: "M96 82 V66 Q96 58 104 58 H152 Q160 58 160 66 V82 H150 V70 H106 V82 Z", mat: "acier_noir" },
            // fermoirs
            { d: P.rrect(50, 132, 18, 22, 3), mat: "inox" },
            { d: P.rrect(188, 132, 18, 22, 3), mat: "inox" },
            // clé plate qui dépasse
            { d: "M150 98 L206 52 L212 58 L158 104 Z", mat: "chrome", bevel: 0.6 },
            { d: "M204 42 Q222 38 222 56 L214 56 L210 50 L204 50 Z", mat: "chrome" }
        ]
    },

    // Tournevis : manche bi-matière, tige chromée
    tournevis: {
        parts: [
            { d: "M126 132 L212 46 L218 52 L132 138 Z", mat: "chrome", bevel: 0.6 },
            { d: "M210 42 L226 34 L222 50 Z", mat: "acier" },
            { d: "M40 230 Q28 218 40 206 L112 134 Q124 124 134 134 Q144 144 134 156 L62 228 Q50 240 40 230 Z", mat: couleur("#f4c20d", { spec: 0.5 }) },
            { d: "M60 210 L110 160 L120 170 L70 220 Z", mat: couleur("#1d1d1f", { spec: 0.2 }), texture: ribs(3) }
        ]
    },

    // Kit de crochetage : étui cuir + crochets
    crochet: {
        parts: [
            { d: P.rrect(40, 96, 176, 104, 10), mat: couleur("#4a2f1c", { spec: 0.15 }), texture: nylon(0.1) },
            couture([[48, 104], [208, 104], [208, 192], [48, 192], [48, 104]], "rgba(240,210,160,0.5)"),
            ...[0, 1, 2, 3, 4].flatMap((i) => {
                const x = 62 + i * 30;
                return [
                    { d: P.rrect(x, 70, 8, 106, 2), mat: "inox", bevel: 0.5 },
                    { d: i % 2 ? `M${x} 70 L${x + 8} 70 L${x + 8} 60 Q${x + 4} 54 ${x} 60 Z` : `M${x} 70 L${x + 14} 62 L${x + 14} 56 L${x} 60 Z`, mat: "inox", bevel: 0.4 },
                    { d: P.rrect(x - 3, 150, 14, 34, 3), mat: couleur(["#1e88e5", "#43a047", "#e53935", "#fb8c00", "#8e24aa"][i], { spec: 0.4 }) }
                ];
            }),
            { d: P.rect(40, 140, 176, 12), mat: couleur("#3b2516"), noShadow: true }
        ]
    },

    // Bandage : rouleau de bande + agrafe
    bandage: {
        parts: [
            { d: "M40 180 Q90 200 150 176 L214 150 Q224 160 214 170 L150 200 Q90 222 40 200 Z", mat: couleur("#f3efe6", { spec: 0 }), texture: weave(1.8, 0.12) },
            { d: P.ellipse(110, 128, 62, 62), mat: couleur("#f6f2ea", { spec: 0.1 }), radial: { x: 0.35, y: 0.3, r: 0.9 }, texture: weave(1.8, 0.1) },
            { d: P.ellipse(110, 128, 24, 24), mat: couleur("#d9d3c6", { spec: 0 }), noShadow: true },
            { d: P.ellipse(110, 128, 16, 16), mat: couleur("#a39a88", { spec: 0 }), noShadow: true },
            (ctx) => { ctx.strokeStyle = "rgba(150,140,120,0.35)"; for (let r = 30; r < 62; r += 5) { ctx.beginPath(); ctx.arc(110, 128, r, 0, 7); ctx.stroke(); } },
            { d: P.rrect(166, 160, 22, 10, 2), mat: "inox", noShadow: true }
        ]
    },

    // Chargeur : chargeur de pistolet noir avec cartouches visibles
    chargeur: {
        parts: [
            { d: "M98 52 H150 L166 214 Q166 222 158 222 H104 Q96 222 96 214 Z", mat: "polymere", texture: (ctx, b) => {
                ctx.fillStyle = "rgba(0,0,0,0.35)";
                for (let k = 0; k < 7; k++) { ctx.beginPath(); ctx.arc(b.x + b.w * 0.75, b.y + 40 + k * 18, 2.4, 0, 7); ctx.fill(); }
            } },
            { d: P.rrect(90, 206, 82, 20, 4), mat: "polymere" },
            // cartouches en haut
            { d: "M104 52 Q104 40 116 38 L148 38 Q150 46 150 52 Z", mat: "laiton" },
            { d: "M148 38 Q164 40 166 46 Q164 52 148 52 Z", mat: "cuivre" },
            { d: P.rect(100, 50, 50, 6), mat: "acier_noir", noShadow: true }
        ]
    },

    // Couteau pliant EDC : lame satinée, manche G10 noir, clip
    couteau_edc: {
        parts: [
            { d: "M122 116 H214 Q236 116 240 124 Q220 140 196 142 H122 Z", mat: "inox", spec: 0.7 },
            { line: [[124, 130], [204, 130]], color: "rgba(0,0,0,0.25)", width: 1 },
            { d: P.circle(134, 124, 4), mat: "acier", rule: "evenodd" },
            { d: "M20 124 Q18 112 32 110 H130 Q138 110 138 120 V140 Q138 152 126 152 H36 Q20 152 20 140 Z", mat: "polymere", texture: (ctx, b) => {
                ctx.strokeStyle = "rgba(255,255,255,0.08)"; ctx.lineWidth = 0.6;
                for (let x = b.x; x < b.x + b.w + b.h; x += 3) { ctx.beginPath(); ctx.moveTo(x, b.y); ctx.lineTo(x - b.h, b.y + b.h); ctx.stroke(); }
            } },
            { d: P.circle(128, 124, 5), mat: "inox" },
            { d: P.circle(34, 136, 4), mat: "inox" },
            { d: P.rrect(38, 104, 70, 9, 3), mat: "acier" }
        ]
    },

    // Matraque télescopique : trois sections acier, poignée mousse
    matraque_telescopique: {
        parts: [
            { d: P.rrect(18, 116, 84, 26, 8), mat: "caoutchouc", texture: (ctx, b) => {
                const rnd = mulberry32(4); ctx.fillStyle = "rgba(255,255,255,0.08)";
                for (let i = 0; i < 200; i++) ctx.fillRect(b.x + rnd() * b.w, b.y + rnd() * b.h, 1, 1);
            } },
            { d: P.rect(100, 119, 58, 20), mat: "acier_noir", cyl: false },
            { d: P.rect(156, 122, 50, 14), mat: "acier_noir" },
            { d: P.rect(204, 124, 26, 10), mat: "acier_noir" },
            { d: P.ellipse(232, 129, 9, 8), mat: "acier_noir", radial: { x: 0.4, y: 0.3, r: 0.9 } },
            { d: P.rrect(12, 118, 10, 22, 3), mat: "acier" }
        ]
    },

    // Batte de baseball en bois
    batte: {
        parts: [
            { d: "M30 216 L40 226 L44 222 Q96 186 150 128 Q196 84 226 60 Q238 46 224 34 Q210 24 196 36 Q166 64 124 112 Q72 170 36 210 Z", mat: "bois_clair", grainAngle: -0.75 },
            { d: P.ellipse(36, 220, 11, 6), mat: "bois_clair", noShadow: true },
            // grip scotch noir
            { d: "M38 206 Q60 182 86 156 L100 168 Q76 194 52 220 Z", mat: couleur("#1d1d1f", { spec: 0.15 }), texture: (ctx, b) => {
                ctx.strokeStyle = "rgba(255,255,255,0.12)"; for (let k = 0; k < 10; k++) { ctx.beginPath(); ctx.moveTo(b.x + k * 6, b.y + b.h); ctx.lineTo(b.x + k * 6 + 18, b.y + b.h - 20); ctx.stroke(); }
            } }
        ]
    },

    // Taser : pistolet à impulsion jaune et noir
    taser: {
        parts: [
            { d: "M40 92 H196 Q210 92 210 106 V128 Q210 136 202 136 H112 L104 150 L96 150 L88 204 Q86 214 76 214 H56 Q46 214 48 204 L58 136 Q40 134 40 118 Z", mat: "polymere" },
            { d: "M150 92 H196 Q210 92 210 106 V128 Q210 136 202 136 H150 Z", mat: couleur("#f2c00d", { spec: 0.5 }) },
            { d: P.rrect(210, 96, 14, 36, 3), mat: couleur("#f2c00d") },
            ...[104, 122].map((y) => ({ d: P.rrect(222, y - 3, 6, 6, 1), mat: "inox", noShadow: true })),
            { d: "M96 136 Q90 160 104 166 L112 136 Z", mat: "polymere", rule: "evenodd" },
            { d: P.rrect(98, 140, 6, 14, 2), mat: couleur("#d32f2f") },
            (ctx) => label(ctx, "⚡", 178, 114, 16, "#1b1b1b"),
            { d: P.rect(60, 100, 80, 4), mat: "acier", noShadow: true }
        ]
    }
};
