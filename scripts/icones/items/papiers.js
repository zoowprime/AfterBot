// Papiers et argent : cartes plastifiées, documents tamponnés, facture, liasse de billets
const { P, couleur, label, mulberry32 } = require("../lib");
const { redCross } = require("../formes");

// Silhouette de photo d'identité
function photo(x, y, w, h, bg = "#cfd8e3") {
    return [
        { d: P.rrect(x, y, w, h, 2), mat: couleur(bg, { spec: 0 }), flat: true, rimWidth: 0.7, noShadow: true },
        (ctx) => {
            ctx.save();
            ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip();
            ctx.fillStyle = "#5b6470";
            ctx.beginPath(); ctx.ellipse(x + w / 2, y + h * 0.4, w * 0.2, h * 0.22, 0, 0, 7); ctx.fill();
            ctx.beginPath(); ctx.ellipse(x + w / 2, y + h * 1.02, w * 0.42, h * 0.38, 0, 0, 7); ctx.fill();
            ctx.restore();
        }
    ];
}

// Lignes de texte grisées (faux texte)
function fauxTexte(x, y, widths, gap = 7, color = "rgba(40,50,60,0.45)", h = 2.6) {
    return (ctx) => {
        ctx.fillStyle = color;
        widths.forEach((w, i) => { ctx.beginPath(); ctx.roundRect(x, y + i * gap, w, h, 1.2); ctx.fill(); });
    };
}

// Carte plastifiée (format carte bancaire) avec motif de sécurité
function carte(x, y, w, h, base, opts = {}) {
    return [
        { d: P.rrect(x, y, w, h, 10), mat: couleur(base, { clair: 0.45, fonce: -0.25, spec: 0.5 }), radial: { x: 0.3, y: 0.2, r: 1.1 }, texture: (ctx, b) => {
            const rnd = mulberry32(opts.seed || 3);
            ctx.strokeStyle = opts.guilloche || "rgba(255,255,255,0.25)";
            ctx.lineWidth = 0.5;
            for (let k = 0; k < 14; k++) {
                ctx.beginPath();
                for (let t = 0; t <= b.w; t += 3) {
                    const yy = b.y + b.h * (0.1 + k * 0.07) + Math.sin(t * 0.06 + k) * 4 + rnd() * 0.3;
                    t ? ctx.lineTo(b.x + t, yy) : ctx.moveTo(b.x, yy);
                }
                ctx.stroke();
            }
        } },
        // reflet du plastique
        (ctx) => {
            ctx.save();
            ctx.clip(new (require("@napi-rs/canvas").Path2D)(P.rrect(x, y, w, h, 10)));
            const g = ctx.createLinearGradient(x, y, x + w, y + h);
            g.addColorStop(0, "rgba(255,255,255,0)"); g.addColorStop(0.45, "rgba(255,255,255,0.18)"); g.addColorStop(0.55, "rgba(255,255,255,0)");
            ctx.fillStyle = g; ctx.fillRect(x, y, w, h);
            ctx.restore();
        }
    ];
}

// Hologramme rond irisé
function hologramme(cx, cy, r) {
    return (ctx) => {
        const g = ctx.createLinearGradient(cx - r, cy - r, cx + r, cy + r);
        ["#ff9ad5", "#9ad7ff", "#b6ffb0", "#fff3a0", "#d2a6ff"].forEach((c, i, a) => g.addColorStop(i / (a.length - 1), c));
        ctx.save();
        ctx.globalAlpha = 0.85;
        ctx.fillStyle = g;
        ctx.beginPath(); ctx.arc(cx, cy, r, 0, 7); ctx.fill();
        ctx.strokeStyle = "rgba(255,255,255,0.8)"; ctx.lineWidth = 0.6;
        for (let k = 1; k < 4; k++) { ctx.beginPath(); ctx.arc(cx, cy, r * k / 4, 0, 7); ctx.stroke(); }
        ctx.restore();
    };
}

// Tampon encreur rond
function tampon(cx, cy, r, color, text) {
    return (ctx) => {
        ctx.save();
        ctx.translate(cx, cy); ctx.rotate(-0.25);
        ctx.strokeStyle = color; ctx.globalAlpha = 0.8;
        ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(0, 0, r, 0, 7); ctx.stroke();
        ctx.lineWidth = 0.8; ctx.beginPath(); ctx.arc(0, 0, r - 4, 0, 7); ctx.stroke();
        ctx.restore();
        label(ctx, text, cx, cy, r * 0.42, color, { rotate: -0.25 });
    };
}

// Feuille de papier légèrement inclinée
function feuille(x, y, w, h, a, inner) {
    return [{ group: [{ d: P.rect(x, y, w, h), mat: "papier", flat: true, rimWidth: 0.8 }, ...inner], rotate: a, at: [x + w / 2, y + h / 2] }];
}

// Un billet (dollar vert générique, motif inventé)
function billet(x, y, w, h, a) {
    return [{ rotate: a, at: [x + w / 2, y + h / 2], group: [
        { d: P.rect(x, y, w, h), mat: couleur("#c9d6bb", { clair: 0.3, fonce: -0.2, spec: 0 }), flat: true, rimWidth: 0.6, rim: "#56664a" },
        { d: P.rect(x + 5, y + 5, w - 10, h - 10), mat: couleur("#a9bd98", { spec: 0 }), flat: true, rimWidth: 0.8, rim: "#3f5236", noShadow: true },
        { d: P.ellipse(x + w / 2, y + h / 2, h * 0.3, h * 0.36), mat: couleur("#e5ecd9", { spec: 0 }), flat: true, rimWidth: 1, rim: "#3f5236", noShadow: true },
        (ctx) => {
            // portrait stylisé
            ctx.fillStyle = "#4f6544";
            ctx.beginPath(); ctx.ellipse(x + w / 2, y + h * 0.44, h * 0.1, h * 0.13, 0, 0, 7); ctx.fill();
            ctx.beginPath(); ctx.ellipse(x + w / 2, y + h * 0.78, h * 0.2, h * 0.14, 0, 0, 7); ctx.fill();
            label(ctx, "100", x + 18, y + 15, 10, "#2f4228");
            label(ctx, "100", x + w - 18, y + h - 13, 10, "#2f4228");
            ctx.strokeStyle = "rgba(47,66,40,0.35)"; ctx.lineWidth = 0.5;
            for (let k = 0; k < 6; k++) { ctx.beginPath(); ctx.moveTo(x + 8, y + 12 + k * (h - 24) / 5); ctx.lineTo(x + w * 0.3, y + 12 + k * (h - 24) / 5); ctx.stroke(); }
            for (let k = 0; k < 6; k++) { ctx.beginPath(); ctx.moveTo(x + w * 0.7, y + 12 + k * (h - 24) / 5); ctx.lineTo(x + w - 8, y + 12 + k * (h - 24) / 5); ctx.stroke(); }
        },
    ] }];
}

module.exports = {};

// Argent liquide : liasse de billets avec bande + billets en éventail
module.exports.argent = {
    parts: [
        ...billet(60, 128, 136, 62, -0.32),
        ...billet(70, 116, 136, 62, -0.12),
        ...billet(54, 106, 136, 62, 0.08),
        // bande papier de la liasse
        { rotate: 0.08, at: [122, 137], group: [
            { d: P.rect(110, 105, 24, 64), mat: couleur("#d8a740", { spec: 0.2 }), rimWidth: 0.7 },
            (ctx) => label(ctx, "$10K", 122, 137, 8, "#5a3c06", { rotate: -Math.PI / 2 })
        ] },
        // billets en éventail devant
        ...billet(108, 168, 112, 52, 0.28),
        ...billet(116, 176, 112, 52, 0.12)
    ]
};

Object.assign(module.exports, {
    // Carte d'identité : carte bleu-gris, photo, puce, hologramme
    carte_identite: {
        parts: [
            ...carte(28, 66, 200, 126, "#9fb8d0", { seed: 2 }),
            { d: P.rect(28, 66, 200, 22), mat: couleur("#2c4f7c", { spec: 0.3 }), noRim: true, noShadow: true },
            (ctx) => label(ctx, "CARTE D'IDENTITÉ", 128, 77, 10, "#ffffff"),
            ...photo(40, 98, 50, 64),
            { d: P.rrect(104, 100, 26, 20, 3), mat: "or", spec: 0.5, rimWidth: 0.6, noShadow: true },
            { line: [[104, 110], [130, 110]], color: "rgba(90,60,10,0.6)", width: 0.6 },
            { line: [[117, 100], [117, 120]], color: "rgba(90,60,10,0.6)", width: 0.6 },
            fauxTexte(104, 128, [86, 60, 74, 52], 8),
            hologramme(198, 160, 14),
            (ctx) => { ctx.fillStyle = "rgba(30,40,60,0.6)"; ctx.font = "7px IconFont"; ctx.fillText("IDUSA<<<<<<<<<<<<<<<<<<", 40, 182); }
        ]
    },

    // Permis de conduire : carte rose, photo, catégories
    permis: {
        parts: [
            ...carte(28, 66, 200, 126, "#e9b9c6", { seed: 5, guilloche: "rgba(170,60,100,0.2)" }),
            { d: P.rect(28, 66, 200, 22), mat: couleur("#b0305a", { spec: 0.3 }), noRim: true, noShadow: true },
            (ctx) => label(ctx, "PERMIS DE CONDUIRE", 128, 77, 10, "#ffffff"),
            ...photo(40, 98, 50, 64, "#e3d5db"),
            fauxTexte(102, 100, [90, 64, 78], 8, "rgba(90,30,50,0.45)"),
            // catégories A B C
            ...["A", "B", "C"].flatMap((c, i) => [
                { d: P.rrect(102 + i * 26, 130, 22, 18, 3), mat: couleur(i === 1 ? "#2e7d32" : "#ffffff", { spec: 0 }), flat: true, rimWidth: 0.6, noShadow: true },
                (ctx) => label(ctx, c, 113 + i * 26, 139, 10, i === 1 ? "#ffffff" : "#7a2a46")
            ]),
            hologramme(198, 162, 13),
            // petite voiture en silhouette
            (ctx) => {
                ctx.fillStyle = "rgba(122,42,70,0.55)";
                ctx.beginPath(); ctx.moveTo(104, 172); ctx.lineTo(110, 164); ctx.lineTo(132, 162); ctx.lineTo(140, 168); ctx.lineTo(150, 170); ctx.lineTo(150, 176); ctx.lineTo(104, 176); ctx.fill();
                ctx.beginPath(); ctx.arc(113, 177, 3.5, 0, 7); ctx.arc(141, 177, 3.5, 0, 7); ctx.fill();
            }
        ]
    },

    // Licence médicale : carte blanche, bandeau vert médical, caducée (croix), photo
    licence_medecin: {
        parts: [
            ...carte(28, 66, 200, 126, "#f1f5f4", { seed: 8, guilloche: "rgba(40,140,110,0.18)" }),
            { d: P.rect(28, 66, 200, 22), mat: couleur("#1f8a6a", { spec: 0.3 }), noRim: true, noShadow: true },
            (ctx) => label(ctx, "LICENCE MÉDICALE", 128, 77, 10, "#ffffff"),
            ...photo(40, 98, 50, 64, "#dbe9e4"),
            (ctx) => { label(ctx, "Dr", 116, 106, 12, "#1f5a48"); },
            fauxTexte(132, 102, [64], 8, "rgba(30,70,60,0.5)"),
            fauxTexte(104, 120, [90, 70, 80], 8, "rgba(30,70,60,0.45)"),
            // bâton d'Asclépios stylisé dans une pastille
            { d: P.circle(196, 160, 18), mat: couleur("#1f8a6a", { spec: 0.4 }), rimWidth: 0.8, noShadow: true },
            (ctx) => {
                ctx.strokeStyle = "#ffffff"; ctx.lineWidth = 2.4; ctx.lineCap = "round";
                ctx.beginPath(); ctx.moveTo(196, 146); ctx.lineTo(196, 174); ctx.stroke();
                ctx.lineWidth = 1.8;
                ctx.beginPath(); ctx.moveTo(191, 170); ctx.bezierCurveTo(204, 166, 204, 160, 196, 158); ctx.bezierCurveTo(188, 156, 188, 150, 201, 149); ctx.stroke();
            }
        ]
    },

    // Autorisation infirmier (IDE) : document officiel tamponné sous une pince
    autorisation_infirmier: {
        parts: [
            // planchette
            { d: P.rrect(52, 36, 152, 196, 8), mat: couleur("#8b6a45", { spec: 0.1, grain: "#4e3519" }), grainAngle: 1.57 },
            ...feuille(62, 56, 132, 168, 0, [
                (ctx) => { label(ctx, "AUTORISATION", 128, 80, 12, "#1b3a5c"); label(ctx, "D'EXERCICE · IDE", 128, 95, 9, "#1b3a5c"); },
                { line: [[76, 104], [180, 104]], color: "rgba(27,58,92,0.6)", width: 1 },
                fauxTexte(76, 114, [100, 92, 104, 84, 96, 60], 9),
                ...redCross(92, 196, 11),
                tampon(158, 192, 20, "#1e5fbf", "IDE"),
                { line: [[118, 212], [138, 206], [126, 214], [146, 208]], color: "rgba(20,30,80,0.8)", width: 1 }
            ]),
            // pince métallique
            { d: "M96 28 H160 Q166 28 166 34 V52 Q166 58 160 58 H96 Q90 58 90 52 V34 Q90 28 96 28 Z", mat: "inox", spec: 0.6 },
            { d: P.rrect(116, 22, 24, 12, 6), mat: "inox", rule: "evenodd" }
        ]
    },

    // Carte grise : certificat saumon, plaque en grand, tampon
    carte_grise: {
        parts: [
            ...carte(28, 60, 200, 138, "#ecd0ba", { seed: 11, guilloche: "rgba(170,80,50,0.22)" }),
            { d: P.rect(28, 60, 200, 22), mat: couleur("#24467a", { spec: 0.3 }), noRim: true, noShadow: true },
            (ctx) => label(ctx, "CARTE GRISE", 128, 71, 11, "#ffffff"),
            { d: P.rrect(42, 94, 104, 34, 5), mat: couleur("#ffffff", { spec: 0 }), flat: true, rimWidth: 1.4, rim: "#24467a", noShadow: true },
            (ctx) => label(ctx, "VC 6219", 94, 111, 18, "#24467a"),
            fauxTexte(160, 96, [54, 40, 50, 34], 9, "rgba(90,50,30,0.5)"),
            fauxTexte(42, 142, [96, 74, 88, 60], 10, "rgba(90,50,30,0.45)"),
            tampon(190, 164, 20, "#c4472a", "LEONIDA")
        ]
    },

    // Clé de voiture : boîtier télécommande noir, panneton métallique, anneau et étiquette
    cle_vehicule: {
        parts: [{ rotate: 0.62, at: [128, 128], group: [
            { d: "M116 124 H140 V214 L133 224 H123 L116 214 Z", mat: "inox", spec: 0.7 },
            { line: [[128, 134], [128, 212]], color: "rgba(40,46,54,0.55)", width: 3 },
            (ctx) => {
                ctx.fillStyle = "rgba(30,36,44,0.75)";
                [[140, 150], [140, 168], [140, 186]].forEach(([x, y]) => { ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x - 7, y + 5); ctx.lineTo(x, y + 10); ctx.fill(); });
            },
            { d: P.circle(128, 26, 17), mat: "inox", spec: 0.6 },
            { d: P.circle(128, 26, 11), mat: couleur("#3a4048", { spec: 0 }), flat: true, noShadow: true },
            { d: P.rrect(94, 36, 68, 100, 24), mat: couleur("#23272e", { clair: 0.35, fonce: -0.4, spec: 0.7 }) },
            { d: P.rrect(106, 52, 44, 20, 8), mat: couleur("#3f4650", { spec: 0.4 }), rimWidth: 0.8, noShadow: true },
            { d: P.rrect(106, 77, 44, 20, 8), mat: couleur("#3f4650", { spec: 0.4 }), rimWidth: 0.8, noShadow: true },
            { d: P.rrect(106, 102, 44, 18, 8), mat: couleur("#b3261e", { spec: 0.4 }), rimWidth: 0.8, noShadow: true },
            (ctx) => {
                ctx.strokeStyle = "#eef2f6"; ctx.lineWidth = 2; ctx.lineCap = "round";
                // cadenas fermé, cadenas ouvert
                ctx.strokeRect(123.5, 61, 9, 6.5); ctx.beginPath(); ctx.arc(128, 61, 3, Math.PI, 0); ctx.stroke();
                ctx.strokeRect(123.5, 86, 9, 6.5); ctx.beginPath(); ctx.arc(131, 85, 3, Math.PI, 0); ctx.stroke();
            }
        ] }]
    },

    // Facture : ticket papier avec en-tête, lignes, total et bord déchiré
    facture: {
        parts: [
            ...feuille(64, 30, 128, 196, -0.06, [
                (ctx) => {
                    // bord déchiré en bas
                    ctx.save();
                    ctx.fillStyle = "rgba(0,0,0,0)";
                    ctx.restore();
                    label(ctx, "FACTURE", 128, 52, 15, "#202428");
                    label(ctx, "N° 004217", 128, 67, 7.5, "#6b7076");
                },
                { line: [[76, 76], [180, 76]], color: "rgba(0,0,0,0.35)", width: 0.8 },
                fauxTexte(76, 86, [60, 48, 66, 40, 56, 52], 12),
                (ctx) => {
                    ctx.fillStyle = "rgba(40,50,60,0.5)";
                    for (let i = 0; i < 6; i++) { ctx.beginPath(); ctx.roundRect(156, 86 + i * 12, 24, 2.6, 1.2); ctx.fill(); }
                },
                { line: [[76, 162], [180, 162]], color: "rgba(0,0,0,0.5)", width: 1, },
                (ctx) => { label(ctx, "TOTAL", 98, 174, 10, "#202428"); label(ctx, "$ 248", 162, 174, 11, "#202428"); },
                (ctx) => {
                    // code-barres
                    const rnd = mulberry32(42);
                    ctx.fillStyle = "#202428";
                    let x = 86;
                    while (x < 170) { const w = 0.6 + rnd() * 2; ctx.fillRect(x, 192, w, 20); x += w + 0.8 + rnd() * 1.6; }
                },
                tampon(164, 136, 17, "#c62828", "PAYÉ")
            ])
        ]
    }
});
