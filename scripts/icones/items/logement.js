// =========================================
// ICÔNES : clé de logement, clé vierge, serrure (src/realestate/), menottes (src/police/)
// =========================================

const { P, couleur } = require("../lib");

// Clé plate : tête ronde percée, tige, panneton. cuts : dents taillées
const cle = (mat, cuts) => [
    { d: `${P.circle(128, 66, 50)}${P.circle(128, 46, 15)}`, mat, rule: "evenodd", spec: 0.6 },
    { d: cuts
        ? "M112 110 H144 V150 L156 158 L144 168 V176 L158 186 L144 196 V204 L154 212 L140 234 H128 L112 220 Z"
        : "M112 110 H158 V222 L146 234 H124 L112 222 Z", mat, spec: 0.6 },
    { line: [[122, 116], [122, 218]], color: "rgba(40,30,10,0.4)", width: 4 },
    { d: P.circle(128, 80, 14), mat, noShadow: true, rimWidth: 0.8 }
];

module.exports = {
    // Laiton, avec un porte-clés rouge en forme de maison
    cle_propriete: { parts: [
        { rotate: 0.5, at: [128, 128], group: cle("laiton", true) },
        { stroke: "M156 60 Q196 62 196 116", color: "#8c939c", width: 6 },
        { rotate: -0.12, at: [196, 168], group: [
            { d: "M196 112 L242 152 V212 Q242 220 234 220 H158 Q150 220 150 212 V152 Z", mat: couleur("#c4262e", { spec: 0.45 }) },
            { d: P.circle(196, 134, 7), mat: "acier_noir", noShadow: true },
            { d: P.rrect(184, 176, 24, 44, 3), mat: "plastique_blanc", noShadow: true }
        ] }
    ] },
    // Acier brut, panneton pas encore taillé
    cle_vierge: { parts: [{ rotate: 0.62, at: [128, 128], group: cle("inox", false) }] },
    // Serrure : plaque, barillet en laiton, pênes
    serrure: { parts: [
        { d: P.rrect(180, 78, 48, 26, 5), mat: "laiton" }, { d: P.rrect(180, 150, 48, 26, 5), mat: "laiton" },
        { d: P.rrect(52, 26, 136, 204, 16), mat: "inox", spec: 0.5 },
        { d: P.rrect(64, 38, 112, 180, 10), mat: "acier", noShadow: true },
        ...[[78, 52], [162, 52], [78, 204], [162, 204]].map(([x, y]) => ({ d: P.circle(x, y, 6), mat: "chrome", noShadow: true, rimWidth: 0.6 })),
        { d: P.circle(120, 128, 46), mat: "laiton", spec: 0.6 },
        { d: P.circle(120, 128, 30), mat: "laiton", noShadow: true },
        { d: `${P.circle(120, 118, 9)}M115 122 H125 L129 150 H111 Z`, mat: "acier_noir", noShadow: true }
    ] },
    // Menottes : deux bracelets ouverts à la charnière, une chaîne de trois maillons
    menottes: { parts: [
        ...[[74, 92, -0.35], [182, 164, 2.8]].map(([x, y, angle]) => ({ rotate: angle, at: [x, y], group: [
            { d: `${P.circle(x, y, 54)}${P.circle(x, y, 38)}`, mat: "inox", rule: "evenodd", spec: 0.7 },
            { d: P.rrect(x + 30, y - 24, 34, 48, 8), mat: "acier", spec: 0.5 },
            { d: P.circle(x + 47, y, 7), mat: "acier_noir", noShadow: true },
            ...[-26, -14, -2, 10, 22].map((dx) => ({ line: [[x - 52 + (dx * dx) / 60, y + dx], [x - 42 + (dx * dx) / 60, y + dx]], color: "rgba(30,34,40,0.55)", width: 3 }))
        ] })),
        { stroke: "M118 108 Q124 126 128 130", color: "#5b626b", width: 13 },
        { stroke: "M120 112 Q126 128 138 146", color: "#c9ced4", width: 6 }
    ] }
};
