// Fast-foods : burgers, frites, nuggets, milkshake, menus, ingrédients cuits ou préparés, pomme de terre
const { P, couleur, label, mulberry32 } = require("../lib");

const croute = couleur("#c9812f", { clair: 0.42, fonce: -0.5, spec: 0.45 });
const mie = couleur("#f3dcae", { spec: 0.05 });
const viande = couleur("#5f3019", { clair: 0.3, fonce: -0.5, spec: 0.35 });
const panure = couleur("#d8902f", { clair: 0.4, fonce: -0.5, spec: 0.25 });
const fromage = couleur("#f7b21f", { clair: 0.4, fonce: -0.3, spec: 0.5 });
const vert = couleur("#62b03a", { clair: 0.45, fonce: -0.45, spec: 0.3 });
const rouge = couleur("#d62f20", { clair: 0.35, fonce: -0.4, spec: 0.6 });

// Grain irrégulier (viande hachée, panure)
const grain = (seed, colors, n = 260, size = 2.2) => (ctx, b) => {
    const rnd = mulberry32(seed);
    for (let i = 0; i < n; i++) {
        ctx.fillStyle = colors[Math.floor(rnd() * colors.length)];
        ctx.beginPath();
        ctx.ellipse(b.x + rnd() * b.w, b.y + rnd() * b.h, size * (0.4 + rnd()), size * (0.3 + rnd() * 0.5), rnd() * 3, 0, 7);
        ctx.fill();
    }
};
const hache = (seed) => grain(seed, ["rgba(20,8,3,0.45)", "rgba(160,90,50,0.4)", "rgba(30,12,5,0.35)"]);
const croustille = (seed) => grain(seed, ["rgba(255,225,150,0.5)", "rgba(130,70,15,0.45)", "rgba(250,190,90,0.5)"], 320, 3);

// Graines de sésame sur le chapeau
const sesame = (cx, cy, rx, ry, n, seed) => (ctx) => {
    const rnd = mulberry32(seed);
    for (let i = 0; i < n; i++) {
        const a = rnd() * Math.PI * 2, r = Math.sqrt(rnd());
        ctx.save(); ctx.translate(cx + Math.cos(a) * rx * r, cy + Math.sin(a) * ry * r); ctx.rotate(rnd() * 3);
        ctx.fillStyle = "#fdf3d8"; ctx.strokeStyle = "rgba(120,75,25,0.55)"; ctx.lineWidth = 0.5;
        ctx.beginPath(); ctx.ellipse(0, 0, 3.4, 1.9, 0, 0, 7); ctx.fill(); ctx.stroke();
        ctx.restore();
    }
};

// Ruban ondulé (salade, bacon) entre x0 et x1
function wave(x0, x1, y, h, amp, n, phase = 0) {
    const pt = (i, dy) => `${(x0 + ((x1 - x0) * i) / (n * 4)).toFixed(1)} ${(y + dy + Math.sin(i * Math.PI / 2 + phase) * amp).toFixed(1)}`;
    const top = Array.from({ length: n * 4 + 1 }, (_, i) => pt(i, 0));
    const low = Array.from({ length: n * 4 + 1 }, (_, i) => pt(n * 4 - i, h + Math.cos(i * 1.7) * amp * 0.5));
    return `M${top.join("L")}L${low.join("L")}Z`;
}

/* Étages d'un burger, du bas vers le haut : [hauteur prise, dessin(y du dessous)] */
const L = 34, R = 222;
const LAYERS = {
    steak: [23, (y, s) => [{ d: P.rrect(L + 4, y - 26, R - L - 8, 27, 12), mat: viande, texture: hache(s) }]],
    poulet: [27, (y, s) => [{ d: `M${L - 2} ${y - 6}Q${L - 8} ${y - 26} ${L + 22} ${y - 28}Q70 ${y - 36} 100 ${y - 29}Q140 ${y - 37} 170 ${y - 29}Q${R + 4} ${y - 34} ${R + 4} ${y - 12}Q${R + 2} ${y + 3} 190 ${y}Q150 ${y + 6} 110 ${y}Q60 ${y + 6} ${L - 2} ${y - 6}Z`, mat: panure, texture: croustille(s) }]],
    cheddar: [8, (y) => [{ d: `M${L - 2} ${y - 10}H${R + 2}L${R - 10} ${y - 1}L190 ${y + 14}L166 ${y}H104L84 ${y + 17}L62 ${y}H${L + 6}Z`, mat: fromage }]],
    bacon: [12, (y) => [
        { d: wave(L - 6, R + 4, y - 14, 13, 3.4, 5), mat: couleur("#a83220", { clair: 0.3, spec: 0.5 }) },
        { stroke: wave(L, R, y - 8.5, 0.5, 3.2, 5), color: "rgba(250,205,170,0.85)", width: 2.6 }
    ]],
    salade: [11, (y) => [{ d: wave(L - 10, R + 10, y - 14, 15, 5, 7), mat: vert }, { stroke: wave(L - 8, R + 8, y - 12, 0.4, 4.6, 7), color: "rgba(225,250,170,0.7)", width: 1.6 }]],
    tomate: [11, (y) => [[L + 4, 88], [130, 88]].map(([x, w]) => ({ d: P.rrect(x, y - 12, w, 12, 5), mat: rouge }))],
    oignon: [6, (y) => [[L + 20, 70], [136, 66]].map(([x, w]) => ({ d: P.rrect(x, y - 7, w, 7, 3), mat: couleur("#efe3f2", { spec: 0.4 }) }))],
    sauce: [3, (y) => [{ d: `M${L + 8} ${y - 6}H${R - 8}Q${R - 2} ${y + 3} 204 ${y + 4}Q196 ${y + 16} 188 ${y + 4}H120Q112 ${y + 13} 104 ${y + 3}H${L + 14}Q${L} ${y + 3} ${L + 8} ${y - 6}Z`, mat: couleur("#e98a5b", { spec: 0.6 }) }]],
    oeuf: [10, (y) => [
        { d: `M${L - 4} ${y - 4}Q50 ${y - 14} 92 ${y - 11}H178Q${R + 8} ${y - 13} ${R + 4} ${y - 2}Q206 ${y + 9} 186 ${y + 2}Q160 ${y + 8} 130 ${y + 1}Q90 ${y + 10} 70 ${y + 3}Q46 ${y + 8} ${L - 4} ${y - 4}Z`, mat: couleur("#fbf8ef", { fonce: -0.2, spec: 0.5 }) },
        { d: `M98 ${y - 9}Q104 ${y - 27} 132 ${y - 27}Q158 ${y - 26} 162 ${y - 9}Q130 ${y - 2} 98 ${y - 9}Z`, mat: couleur("#ffb01c", { clair: 0.5, spec: 0.8 }) }
    ]]
};
function burger(layers, seed = 1) {
    const total = layers.reduce((s, l) => s + LAYERS[l][0], 0);
    let y = 128 + (total + 26 + 58) / 2;
    const parts = [
        { d: `M${L + 2} ${y - 26}H${R - 2}Q${R + 2} ${y - 2} ${R - 24} ${y}H${L + 24}Q${L - 2} ${y - 2} ${L + 2} ${y - 26}Z`, mat: croute },
        { d: P.rrect(L + 2, y - 29, R - L - 4, 7, 3), mat: mie, noShadow: true }
    ];
    y -= 27;
    layers.forEach((l, i) => {
        const [h, draw] = LAYERS[l];
        parts.push(...draw(y, seed * 10 + i));
        y -= h;
    });
    parts.push(
        { d: P.rrect(L + 2, y - 6, R - L - 4, 8, 3), mat: mie, noShadow: true },
        { d: `M${L} ${y - 4}C${L - 4} ${y - 78} ${R + 4} ${y - 78} ${R} ${y - 4}Q128 ${y + 3} ${L} ${y - 4}Z`, mat: croute, radial: { x: 0.38, y: 0.22, r: 0.95 } },
        sesame(126, y - 34, 66, 17, 30, seed + 3)
    );
    return { parts };
}

// Cornet de frites : bâtonnets derrière une boîte rouge
function friesBox(cx, top, bottom, w, seed = 2) {
    const rnd = mulberry32(seed);
    const sticks = [];
    const n = Math.round(w / 9);
    for (const row of [0, 1]) for (let i = 0; i < n; i++) {
        const x = cx - w * 0.42 + (w * 0.84 * i) / (n - 1);
        const h = (bottom - top) * (0.52 + rnd() * 0.26) * (row ? 0.82 : 1);
        const a = ((x - cx) / w) * 0.5 + (rnd() - 0.5) * 0.12;
        const y0 = top + (bottom - top) * 0.5;
        const t = w * 0.085;
        sticks.push({ rotate: a, at: [x, y0], group: [
            { d: P.rrect(x - t / 2, y0 - h * 0.72, t, h, 1.5), mat: couleur(["#f5c84a", "#eebb3a", "#f8d468"][Math.floor(rnd() * 3)], { clair: 0.5, fonce: -0.35, spec: 0.3 }), rimWidth: 0.6, noShadow: row === 1 },
            { d: P.rect(x - t / 2 + 0.6, y0 - h * 0.72, t - 1.2, 3), mat: couleur("#c98622"), flat: true, noRim: true, noShadow: true }
        ] });
    }
    const y0 = top + (bottom - top) * 0.42;
    const box = `M${cx - w / 2} ${y0}Q${cx} ${y0 + (bottom - y0) * 0.42} ${cx + w / 2} ${y0}L${cx + w * 0.38} ${bottom - 4}Q${cx} ${bottom + 5} ${cx - w * 0.38} ${bottom - 4}Z`;
    return [...sticks,
        { d: box, mat: couleur("#d3281f", { clair: 0.35, fonce: -0.45, spec: 0.35 }), cyl: true },
        { stroke: `M${cx - w * 0.46} ${y0 + 9}Q${cx} ${y0 + (bottom - y0) * 0.42 + 9} ${cx + w * 0.46} ${y0 + 9}`, color: "#ffd45a", width: w * 0.03 }
    ];
}

// Gobelet de milkshake : dôme, chantilly, paille
function shake(cx, top, bottom, w, color = "#f4a6bd", text = "") {
    const y = top + (bottom - top) * 0.36;
    const t = w / 2, b = w * 0.36;
    return [
        { rotate: 0.2, at: [cx + w * 0.1, y], group: [{ d: P.rrect(cx + w * 0.06, top - 4, w * 0.1, y - top + 20, 3), mat: couleur("#e23a3a", { spec: 0.6 }), cyl: true }] },
        ...[[0, 0.2, 0.42], [-0.06, 0.45, 0.32], [0.04, 0.66, 0.2]].map(([dx, up, r]) => ({ d: P.ellipse(cx + dx * w, y - (y - top) * up, w * r, w * r * 0.5), mat: couleur("#fffaf0", { fonce: -0.18, spec: 0.4 }), noShadow: true })),
        { d: `M${cx - t} ${y}Q${cx - t * 0.95} ${top + 6} ${cx} ${top + 4}Q${cx + t * 0.95} ${top + 6} ${cx + t} ${y}Z`, mat: "plastique_transp" },
        { d: `M${cx - t} ${y}H${cx + t}L${cx + b} ${bottom - 4}Q${cx} ${bottom + 4} ${cx - b} ${bottom - 4}Z`, mat: couleur(color, { clair: 0.45, fonce: -0.3, spec: 0.5 }), cyl: true },
        { d: P.rrect(cx - t - 4, y - 5, w + 8, 10, 4), mat: "plastique_blanc" },
        ...(text ? [(ctx) => label(ctx, text, cx, y + (bottom - y) * 0.48, w * 0.2, "#ffffff")] : [])
    ];
}

// Sac en papier du menu, avec ce qui dépasse et une vignette de couleur
function menu(color, text, extra) {
    return { parts: [
        ...extra,
        { d: "M44 104L58 98L72 104L86 98L100 104L114 98L128 104L142 98L156 104L170 98L184 104L198 98L212 104L206 236Q128 244 50 236Z", mat: couleur("#d9b27c", { clair: 0.4, fonce: -0.4, spec: 0.05 }), texture: grain(5, ["rgba(110,70,25,0.16)", "rgba(255,240,210,0.2)"], 300, 1.2) },
        { stroke: "M66 106L72 234M190 106L184 234", color: "rgba(90,55,20,0.28)", width: 2 },
        { d: P.circle(128, 168, 45), mat: couleur(color, { spec: 0.2 }), noShadow: true },
        { d: "M100 160C100 134 156 134 156 160Z", mat: couleur("#fff1d6"), flat: true, noRim: true, noShadow: true },
        { d: P.rrect(98, 163, 60, 6, 3), mat: couleur("#fff1d6"), flat: true, noRim: true, noShadow: true },
        { d: P.rrect(100, 172, 56, 11, 5), mat: couleur("#fff1d6"), flat: true, noRim: true, noShadow: true },
        (ctx) => label(ctx, text, 128, 224, 15, "#5b3310")
    ] };
}
const sideFries = friesBox(92, 14, 150, 74, 4);
const sideShake = shake(172, 20, 150, 52);

// Nugget
const nugget = (x, y, s, a, seed) => ({ rotate: a, at: [x, y], group: [
    { d: `M${x - 34 * s} ${y + 4 * s}Q${x - 38 * s} ${y - 20 * s} ${x - 10 * s} ${y - 22 * s}Q${x + 22 * s} ${y - 28 * s} ${x + 33 * s} ${y - 6 * s}Q${x + 38 * s} ${y + 18 * s} ${x + 12 * s} ${y + 20 * s}Q${x - 20 * s} ${y + 26 * s} ${x - 34 * s} ${y + 4 * s}Z`, mat: panure, radial: { x: 0.38, y: 0.28, r: 0.95 }, texture: croustille(seed) }
] });

// Tranche de bacon ondulée
const strip = (y, a, seed) => ({ rotate: a, at: [128, y], group: [
    { d: wave(26, 230, y - 18, 36, 9, 3, seed), mat: couleur("#a5301f", { clair: 0.35, fonce: -0.45, spec: 0.6 }) },
    { stroke: wave(30, 226, y - 7, 0.5, 9, 3, seed), color: "rgba(248,205,168,0.92)", width: 7 },
    { stroke: wave(30, 226, y + 9, 0.5, 8, 3, seed), color: "rgba(240,180,140,0.85)", width: 4 },
    { stroke: wave(26, 230, y - 17, 0.5, 9, 3, seed), color: "rgba(60,12,6,0.5)", width: 2.5 }
] });

module.exports = {
    cheeseburger: burger(["sauce", "steak", "cheddar", "oignon", "salade"], 1),
    burger_bacon: burger(["steak", "cheddar", "bacon", "steak", "cheddar", "salade"], 2),
    burger_poulet: burger(["salade", "poulet", "sauce", "tomate"], 3),
    burger_oeuf: burger(["sauce", "steak", "bacon", "tomate", "oeuf"], 4),

    frites: { parts: friesBox(128, 20, 236, 142) },

    nuggets: { parts: [
        nugget(92, 92, 1, -0.3, 1), nugget(166, 84, 1, 0.35, 2), nugget(130, 118, 1.05, 0.1, 3),
        { d: "M34 128H222L204 222Q128 232 52 222Z", mat: couleur("#d3281f", { clair: 0.35, fonce: -0.45, spec: 0.35 }) },
        { d: "M34 128H222L220 140H36Z", mat: couleur("#ffd45a"), noShadow: true },
        (ctx) => label(ctx, "NUGGETS", 128, 184, 27, "#fff3d8")
    ] },

    milkshake: { parts: shake(128, 18, 238, 112, "#f4a6bd", "SHAKE") },

    menu_classique: menu("#d3281f", "CLASSIQUE", [...sideShake, ...sideFries]),
    menu_cheese: menu("#e39a12", "CHEESE", [...sideShake, ...sideFries]),
    menu_bacon: menu("#6d2a1b", "DOUBLE BACON", [...sideShake, ...sideFries]),
    menu_poulet: menu("#3f8a3a", "POULET", [...sideShake, nugget(82, 84, 0.85, -0.4, 5), nugget(112, 74, 0.85, 0.5, 6), nugget(98, 98, 0.85, 0, 7)]),

    steak_grille: { parts: [
        { d: "M28 140C24 88 78 62 132 64C188 64 232 92 228 140C226 184 180 206 128 206C74 206 30 184 28 140Z", mat: couleur("#4a2412", { spec: 0.1 }) },
        { d: "M28 130C24 80 78 54 132 56C188 56 232 84 228 130C226 174 180 194 128 194C74 194 30 174 28 130Z", mat: viande, radial: { x: 0.4, y: 0.3, r: 0.9 }, texture: hache(3) },
        ...["M62 116L122 80", "M66 146L172 82", "M88 166L196 100", "M132 170L200 130"].map((stroke) => ({ stroke, color: "rgba(22,9,4,0.7)", width: 9 }))
    ] },

    bacon_grille: { parts: [strip(82, -0.16, 0), strip(128, -0.12, 1.5), strip(176, -0.16, 0.6)] },

    poulet_croustillant: { parts: [
        { d: "M30 142Q22 98 64 82Q96 52 138 64Q186 50 212 90Q242 124 220 162Q200 204 150 196Q108 212 74 190Q36 182 30 142Z", mat: panure, radial: { x: 0.4, y: 0.28, r: 0.9 }, texture: grain(9, ["rgba(255,228,160,0.6)", "rgba(125,65,12,0.5)", "rgba(250,190,90,0.6)", "rgba(90,45,8,0.35)"], 620, 5) }
    ] },

    crudites: { parts: [
        { d: wave(26, 230, 92, 60, 12, 5), mat: vert },
        { stroke: wave(34, 222, 104, 0.5, 11, 5), color: "rgba(230,250,180,0.6)", width: 2.5 },
        ...[[92, 142, 46], [166, 150, 46]].flatMap(([x, y, r]) => [
            { d: P.ellipse(x, y, r, r * 0.86), mat: rouge, radial: { x: 0.4, y: 0.3, r: 0.95 } },
            ...[0, 1, 2, 3, 4].map((i) => { const a = i * 1.257 + 0.3; return { d: P.ellipse(x + Math.cos(a) * r * 0.52, y + Math.sin(a) * r * 0.44, r * 0.2, r * 0.17), mat: couleur("#f39a62", { spec: 0.5 }), noShadow: true, rimWidth: 0.4 }; })
        ]),
        { d: P.ellipse(128, 188, 38, 23), mat: couleur("#f6eaf6", { fonce: -0.2 }) },
        ...[[128, 188, 40], [128, 188, 27]].map(([x, y, r]) => ({ d: P.ellipse(x, y, r, r * 0.62) + P.ellipse(x, y, r - 9, r * 0.62 - 7), rule: "evenodd", mat: couleur("#ead2ee", { fonce: -0.35, spec: 0.5 }) }))
    ] },

    cheddar: { parts: [0, 1, 2].map((i) => ({ rotate: (i - 1) * 0.16, at: [128, 128], group: [
        { d: P.rrect(48, 62 + (2 - i) * 13, 160, 122, 7), mat: fromage }
    ] })) },

    sauce_burger: { parts: [
        { d: "M44 116H212Q208 206 176 214H80Q48 206 44 116Z", mat: couleur("#f4f1ea", { fonce: -0.3, spec: 0.5 }), cyl: true },
        { d: P.ellipse(128, 116, 88, 34), mat: couleur("#ffffff", { fonce: -0.15 }) },
        { d: P.ellipse(128, 118, 78, 27), mat: couleur("#e98a5b", { clair: 0.4, spec: 0.8 }), radial: { x: 0.4, y: 0.3, r: 0.9 }, noShadow: true },
        { stroke: "M84 118Q104 100 128 114Q152 128 172 112Q160 134 128 132Q104 132 92 124", color: "rgba(255,225,195,0.75)", width: 5 }
    ] },

    pomme_de_terre: { parts: [[92, 104, -0.5, 1], [170, 110, 0.55, 2], [126, 160, 0.08, 3]].map(([x, y, a, s]) => ({ rotate: a, at: [x, y], group: [
        { d: `M${x - 58} ${y + 4}Q${x - 58} ${y - 36} ${x - 12} ${y - 38}Q${x + 44} ${y - 42} ${x + 58} ${y - 4}Q${x + 60} ${y + 34} ${x + 10} ${y + 38}Q${x - 48} ${y + 42} ${x - 58} ${y + 4}Z`, mat: couleur("#c99a55", { clair: 0.4, fonce: -0.5, spec: 0.15 }), radial: { x: 0.38, y: 0.28, r: 0.95 }, texture: grain(s, ["rgba(95,60,25,0.4)", "rgba(240,210,150,0.3)", "rgba(80,50,20,0.25)"], 90, 1.6) },
        ...[[-26, -10], [14, 8], [30, -16], [-8, 20]].map(([dx, dy]) => ({ stroke: `M${x + dx - 5} ${y + dy}Q${x + dx} ${y + dy + 4} ${x + dx + 5} ${y + dy}`, color: "rgba(70,42,15,0.65)", width: 2.2 }))
    ] })) }
};
