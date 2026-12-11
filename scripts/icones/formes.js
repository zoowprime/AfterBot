// Objets génériques réutilisés par plusieurs icônes (flacons, sacs, boîtes, bottes de plantes…)
// Chaque fonction renvoie une liste de pièces à mettre dans parts.
const { Path2D } = require("@napi-rs/canvas");
const { P, couleur, label, mulberry32 } = require("./lib");

// Contour de bouteille : goulot (nw, de y0 à y1), épaules (jusqu'à y2), corps (bw, jusqu'à y3)
function bottlePath(cx, y0, y1, y2, y3, nw, bw, r = 6) {
    const n = nw / 2, b = bw / 2, k = y2 - y1;
    return `M${cx - n} ${y0}L${cx - n} ${y1}C${cx - n} ${y1 + k * 0.5} ${cx - b} ${y1 + k * 0.35} ${cx - b} ${y2}L${cx - b} ${y3 - r}Q${cx - b} ${y3} ${cx - b + r} ${y3}L${cx + b - r} ${y3}Q${cx + b} ${y3} ${cx + b} ${y3 - r}L${cx + b} ${y2}C${cx + b} ${y1 + k * 0.35} ${cx + n} ${y1 + k * 0.5} ${cx + n} ${y1}L${cx + n} ${y0}Z`;
}

// Remplit l'intérieur d'un chemin sous un niveau (liquide, poudre…)
function fillBelow(pathD, level, color, opts = {}) {
    return (ctx) => {
        const p = new Path2D(pathD);
        ctx.save();
        ctx.clip(p);
        const g = ctx.createLinearGradient(opts.x0 ?? 0, 0, opts.x1 ?? 256, 0);
        const c = couleur(color);
        g.addColorStop(0, c.stops[1]);
        g.addColorStop(0.3, c.stops[0]);
        g.addColorStop(0.65, c.stops[1]);
        g.addColorStop(1, c.stops[2]);
        ctx.globalAlpha = opts.alpha ?? 0.85;
        ctx.fillStyle = g;
        ctx.fillRect(0, level, 256, 256 - level);
        ctx.globalAlpha = 1;
        ctx.strokeStyle = "rgba(255,255,255,0.45)";
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(0, level + 0.5);
        ctx.lineTo(256, level + 0.5);
        ctx.stroke();
        ctx.restore();
    };
}

// Bouteille / flacon complet
// o = { cx, top, bottom, bw, nw, neckH, shoulderH, glass, liquid, level, cap, capH, label: {color, text, textColor, y, h, sub} }
function bottle(o) {
    const capH = o.capH ?? 14;
    const y0 = o.top + capH - 2;
    const y1 = y0 + (o.neckH ?? 14);
    const y2 = y1 + (o.shoulderH ?? 18);
    const d = bottlePath(o.cx, y0, y1, y2, o.bottom, o.nw, o.bw, o.r ?? 6);
    const parts = [{ d, mat: o.glass || "verre", cyl: true, noShadow: false }];
    if (o.liquid) parts.push(fillBelow(d, o.level ?? y2 + 4, o.liquid, { x0: o.cx - o.bw / 2, x1: o.cx + o.bw / 2, alpha: o.liquidAlpha }));
    if (o.label) {
        const L = o.label;
        const ly = L.y ?? (y2 + (o.bottom - y2) * 0.2);
        const lh = L.h ?? (o.bottom - y2) * 0.55;
        parts.push({ d: P.rect(o.cx - o.bw / 2 + 0.5, ly, o.bw - 1, lh), mat: couleur(L.color || "#ffffff", { clair: 0.25, fonce: -0.3, spec: 0.2 }), cyl: true, noRim: true });
        if (L.stripe) parts.push({ d: P.rect(o.cx - o.bw / 2 + 0.5, ly + lh * 0.62, o.bw - 1, lh * 0.18), mat: couleur(L.stripe), cyl: true, noRim: true });
        if (L.text) parts.push((ctx) => label(ctx, L.text, o.cx, ly + lh * (L.sub ? 0.32 : 0.45), L.size ?? Math.min(14, o.bw / (L.text.length * 0.62)), L.textColor || "#1b1b1b"));
        if (L.sub) parts.push((ctx) => label(ctx, L.sub, o.cx, ly + lh * 0.82, L.subSize ?? 7, L.textColor || "#1b1b1b"));
        if (L.cross) parts.push(...redCross(o.cx, ly + lh * 0.45, L.cross));
    }
    // reflet vertical du verre par-dessus
    parts.push({ d: P.rrect(o.cx - o.bw / 2 + o.bw * 0.16, y2 + 4, o.bw * 0.07, (o.bottom - y2) - 10, 2), mat: couleur("#ffffff"), flat: true, noRim: true, alpha: 0.35, noShadow: true });
    if (o.cap !== false) parts.push({ d: P.rrect(o.cx - o.nw / 2 - 2, o.top, o.nw + 4, capH, 2.5), mat: o.cap || "plastique_blanc", cyl: true, texture: ribs(2.2) });
    return parts;
}

// Petites stries verticales (bouchon cranté)
function ribs(step = 2) {
    return (ctx, b) => {
        ctx.strokeStyle = "rgba(0,0,0,0.22)";
        ctx.lineWidth = 0.6;
        for (let x = b.x + step; x < b.x + b.w; x += step) {
            ctx.beginPath();
            ctx.moveTo(x, b.y);
            ctx.lineTo(x, b.y + b.h);
            ctx.stroke();
        }
    };
}

// Croix rouge médicale
function redCross(cx, cy, s) {
    const a = s * 0.32;
    return [{ d: `M${cx - a} ${cy - s}H${cx + a}V${cy - a}H${cx + s}V${cy + a}H${cx + a}V${cy + s}H${cx - a}V${cy + a}H${cx - s}V${cy - a}H${cx - a}Z`, mat: couleur("#d32f2f", { spec: 0.1 }), flat: true, rimWidth: 0.6 }];
}

// Boîte en perspective (dessus, face, côté) : x, y = coin avant-gauche du dessus ; w = largeur face, d = profondeur, h = hauteur
function box(x, y, w, h, dx, dy, mats, extra = {}) {
    const top = P.poly([[x, y], [x + dx, y - dy], [x + dx + w, y - dy], [x + w, y]]);
    const front = P.poly([[x, y], [x + w, y], [x + w, y + h], [x, y + h]]);
    const side = P.poly([[x + w, y], [x + w + dx, y - dy], [x + w + dx, y - dy + h], [x + w, y + h]]);
    return [
        { d: front, mat: mats.front, spec: 0.1, ...extra.front },
        { d: side, mat: mats.side || mats.front, spec: 0, ...extra.side },
        { d: top, mat: mats.top || mats.front, ...extra.top }
    ];
}

// Sac (toile de jute ou papier kraft) : corps arrondi, haut fermé par une ficelle
function sack(cx, top, bottom, w, mat, opts = {}) {
    const h = bottom - top;
    const neckY = top + h * 0.2;
    const d = `M${cx - w * 0.2} ${top + 4}Q${cx - w * 0.28} ${neckY - 4} ${cx - w * 0.16} ${neckY}C${cx - w * 0.62} ${neckY + h * 0.12} ${cx - w * 0.6} ${bottom - 6} ${cx - w * 0.4} ${bottom}L${cx + w * 0.4} ${bottom}C${cx + w * 0.6} ${bottom - 6} ${cx + w * 0.62} ${neckY + h * 0.12} ${cx + w * 0.16} ${neckY}Q${cx + w * 0.28} ${neckY - 4} ${cx + w * 0.2} ${top + 4}Q${cx} ${top - 6} ${cx - w * 0.2} ${top + 4}Z`;
    const parts = [{ d, mat, radial: { x: 0.38, y: 0.35, r: 0.8 }, texture: opts.texture || weave(), spec: 0.05 }];
    // ficelle
    parts.push({ d: P.rrect(cx - w * 0.22, neckY - 4, w * 0.44, 6, 3), mat: couleur(opts.tie || "#a0782f"), rimWidth: 0.7 });
    // plis
    parts.push({ line: [[cx - w * 0.1, neckY + 6], [cx - w * 0.22, neckY + h * 0.3]], color: "rgba(0,0,0,0.25)", width: 1.2 });
    parts.push({ line: [[cx + w * 0.08, neckY + 6], [cx + w * 0.18, neckY + h * 0.26]], color: "rgba(0,0,0,0.25)", width: 1.2 });
    if (opts.label) {
        const L = opts.label;
        const ly = neckY + h * 0.3, lh = h * 0.36;
        parts.push({ d: P.rrect(cx - w * 0.34, ly, w * 0.68, lh, 3), mat: couleur(L.color || "#f3efe2", { spec: 0 }), flat: true, rimWidth: 0.8 });
        if (L.icon) parts.push(...L.icon(cx, ly + lh * 0.4, lh * 0.3));
        if (L.text) parts.push((ctx) => label(ctx, L.text, cx, ly + lh * (L.icon ? 0.82 : 0.5), L.size || 11, L.textColor || "#2b2b2b"));
    }
    return parts;
}

// Trame de toile (jute)
function weave(step = 2.2, alpha = 0.18) {
    return (ctx, b) => {
        ctx.strokeStyle = `rgba(60,40,15,${alpha})`;
        ctx.lineWidth = 0.6;
        for (let y = b.y; y < b.y + b.h; y += step) {
            ctx.beginPath(); ctx.moveTo(b.x, y); ctx.lineTo(b.x + b.w, y); ctx.stroke();
        }
        for (let x = b.x; x < b.x + b.w; x += step) {
            ctx.beginPath(); ctx.moveTo(x, b.y); ctx.lineTo(x, b.y + b.h); ctx.stroke();
        }
    };
}

// Feuille ovale pointue (pour plantes) : base (x, y), angle, longueur, largeur
function leaf(x, y, angle, len, wid) {
    const c = Math.cos(angle), s = Math.sin(angle);
    const pt = (u, v) => `${(x + u * c - v * s).toFixed(2)} ${(y + u * s + v * c).toFixed(2)}`;
    return `M${pt(0, 0)}Q${pt(len * 0.45, -wid)} ${pt(len, 0)}Q${pt(len * 0.45, wid)} ${pt(0, 0)}Z`;
}

// Nervure centrale d'une feuille
function vein(x, y, angle, len) {
    return { line: [[x, y], [x + Math.cos(angle) * len * 0.92, y + Math.sin(angle) * len * 0.92]], color: "rgba(255,255,255,0.35)", width: 0.7 };
}

// Botte de tiges avec feuilles (plantes médicinales)
// o = { stems: [[x0,y0,x1,y1],...], leaves: [[x,y,angle,len,wid],...], leafMat, stemColor, tie }
function herbBundle(o) {
    const parts = [];
    for (const [x0, y0, x1, y1] of o.stems) parts.push({ line: [[x0, y0], [x1, y1]], color: o.stemColor || "#4d6b2a", width: o.stemWidth || 2.4 });
    for (const [x, y, a, l, w] of o.leaves) {
        parts.push({ d: leaf(x, y, a, l, w), mat: o.leafMat || couleur("#4f8a32"), bevel: 0.8, rimWidth: 0.7, spec: 0.15 });
        parts.push(vein(x, y, a, l));
    }
    if (o.tie) parts.push({ d: o.tie, mat: couleur(o.tieColor || "#b08a4a"), rimWidth: 0.7 });
    return parts;
}

// Points aléatoires (graines, sel, terre…) dans un chemin
function speckles(pathD, n, colors, seed = 1, size = [1, 2]) {
    return (ctx) => {
        const rnd = mulberry32(seed * 31337);
        ctx.save();
        ctx.clip(new Path2D(pathD));
        for (let i = 0; i < n; i++) {
            ctx.fillStyle = colors[Math.floor(rnd() * colors.length)];
            const r = size[0] + rnd() * (size[1] - size[0]);
            ctx.beginPath();
            ctx.ellipse(rnd() * 256, rnd() * 256, r, r * 0.75, rnd() * 3, 0, Math.PI * 2);
            ctx.fill();
        }
        ctx.restore();
    };
}

// Plaquette de comprimés (blister) en perspective légère
function blister(x, y, w, h, rows, cols, pillColor, opts = {}) {
    const parts = [{ d: P.rrect(x, y, w, h, 4), mat: "inox", spec: 0.3, texture: (ctx, b) => {
        ctx.strokeStyle = "rgba(255,255,255,0.25)";
        ctx.lineWidth = 0.5;
        for (let k = 0; k < 6; k++) { ctx.beginPath(); ctx.moveTo(b.x + k * 9, b.y); ctx.lineTo(b.x + k * 9 + 30, b.y + b.h); ctx.stroke(); }
    } }];
    const cw = w / cols, ch = h / rows;
    for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
            const cx = x + cw * (c + 0.5), cy = y + ch * (r + 0.5);
            const rx = cw * 0.34, ry = ch * (opts.capsule ? 0.38 : 0.3);
            parts.push({ d: P.ellipse(cx, cy, rx + 2, ry + 2), mat: "plastique_transp", flat: false, noShadow: true });
            if (opts.capsule) {
                parts.push({ d: `M${cx - rx} ${cy}A${rx} ${ry} 0 0 1 ${cx + rx} ${cy}Z`, mat: couleur(pillColor), noShadow: true, rimWidth: 0.6 });
                parts.push({ d: `M${cx - rx} ${cy}A${rx} ${ry} 0 0 0 ${cx + rx} ${cy}Z`, mat: couleur(opts.capsule), noShadow: true, rimWidth: 0.6 });
            } else {
                parts.push({ d: P.ellipse(cx, cy, rx, ry), mat: couleur(pillColor), noShadow: true, rimWidth: 0.6, radial: { x: 0.35, y: 0.3, r: 0.9 } });
            }
        }
    }
    return parts;
}

// Seringue horizontale (aiguille à droite)
function syringe(x, y, len, liquid) {
    const bw = len * 0.62, bh = 18;
    const parts = [
        // piston
        { d: P.rect(x, y - 3, len * 0.22, 6), mat: "plastique_blanc" },
        { d: P.rrect(x - 4, y - 11, 6, 22, 2), mat: "plastique_blanc" },
        // corps
        { d: P.rrect(x + len * 0.18, y - bh / 2, bw, bh, 3), mat: "plastique_transp", cyl: false },
    ];
    parts.push((ctx) => {
        ctx.save();
        ctx.fillStyle = liquid;
        ctx.globalAlpha = 0.85;
        ctx.fillRect(x + len * 0.32, y - bh / 2 + 3, bw - len * 0.15, bh - 6);
        ctx.restore();
        ctx.strokeStyle = "rgba(30,30,30,0.6)";
        ctx.lineWidth = 0.6;
        for (let k = 1; k < 8; k++) {
            const gx = x + len * 0.22 + k * (bw / 8);
            ctx.beginPath(); ctx.moveTo(gx, y - bh / 2); ctx.lineTo(gx, y - bh / 2 + (k % 2 ? 4 : 7)); ctx.stroke();
        }
    });
    parts.push({ d: P.rrect(x + len * 0.18 - 3, y - bh / 2 - 4, 4, bh + 8, 1.5), mat: "plastique_blanc" });
    // embout + aiguille
    parts.push({ d: P.poly([[x + len * 0.8, y - 5], [x + len * 0.86, y - 2.5], [x + len * 0.86, y + 2.5], [x + len * 0.8, y + 5]]), mat: couleur("#2f7fd6") });
    parts.push({ d: P.rect(x + len * 0.86, y - 0.8, len * 0.16, 1.6), mat: "chrome", bevel: 0.3 });
    return parts;
}

// Ampoule en verre (médicament injectable)
function ampoule(cx, top, bottom, w, liquid, labelColor) {
    const d = `M${cx - w * 0.14} ${top}Q${cx} ${top - 6} ${cx + w * 0.14} ${top}L${cx + w * 0.16} ${top + 14}Q${cx + w * 0.08} ${top + 20} ${cx + w * 0.12} ${top + 24}Q${cx + w / 2} ${top + 30} ${cx + w / 2} ${top + 40}L${cx + w / 2} ${bottom - 6}Q${cx + w / 2} ${bottom} ${cx + w / 2 - 6} ${bottom}L${cx - w / 2 + 6} ${bottom}Q${cx - w / 2} ${bottom} ${cx - w / 2} ${bottom - 6}L${cx - w / 2} ${top + 40}Q${cx - w / 2} ${top + 30} ${cx - w * 0.12} ${top + 24}Q${cx - w * 0.08} ${top + 20} ${cx - w * 0.16} ${top + 14}Z`;
    const parts = [{ d, mat: "verre", cyl: true }, fillBelow(d, top + 46, liquid, { x0: cx - w / 2, x1: cx + w / 2 })];
    if (labelColor) parts.push({ d: P.rect(cx - w / 2 + 0.5, top + 58, w - 1, (bottom - top) * 0.3), mat: couleur(labelColor), cyl: true, noRim: true });
    parts.push({ d: P.rect(cx - w * 0.16, top + 17, w * 0.32, 2.2), mat: couleur(labelColor || "#d32f2f"), noRim: true, flat: true });
    return parts;
}

module.exports = { bottle, bottlePath, fillBelow, ribs, redCross, box, sack, weave, leaf, vein, herbBundle, speckles, blister, syringe, ampoule };
