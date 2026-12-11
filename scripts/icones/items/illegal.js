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
    }
};
