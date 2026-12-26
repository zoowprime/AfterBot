// =========================================
// OUTIL DE DESSIN DES ICÔNES (rendu réaliste, éclairage par le haut)
// -----------------------------------------
// Chaque icône est une liste de « pièces » : une forme (chemin SVG dans un carré 256×256)
// et une matière (acier, polymère, bois, papier…). L'outil peint chaque pièce avec
// un dégradé, un reflet en haut, une ombre en bas et un contour, puis pose une ombre
// douce sous l'objet. Le dessin se fait en 4× puis est réduit, pour des bords nets.
// =========================================

const { createCanvas, Path2D } = require("@napi-rs/canvas");

const SIZE = 256;
const SS = 4; // sur-échantillonnage

// ---- Matières : couleurs haut / milieu / bas, reflet, contour ----
const MATS = {
    acier: { stops: ["#7d848d", "#474c54", "#22252a"], hi: 0.45, rim: "#0b0c0e", spec: 0.35 },
    acier_noir: { stops: ["#5c6168", "#2e3136", "#141518"], hi: 0.35, rim: "#060708", spec: 0.25 },
    inox: { stops: ["#f1f3f5", "#b4bac1", "#6b7178"], hi: 0.6, rim: "#3a3e43", spec: 0.6 },
    chrome: { stops: ["#ffffff", "#9aa1a9", "#3f444a"], hi: 0.7, rim: "#2a2d31", spec: 0.8 },
    polymere: { stops: ["#4d5056", "#2c2e32", "#161719"], hi: 0.28, rim: "#060708", spec: 0.12 },
    caoutchouc: { stops: ["#3a3c40", "#232427", "#121315"], hi: 0.15, rim: "#050506", spec: 0.05 },
    bois: { stops: ["#b8743f", "#8c4c25", "#5a2c12"], hi: 0.3, rim: "#2a1306", spec: 0.15, grain: "#3e1d0a" },
    bois_clair: { stops: ["#d9a46a", "#b07840", "#7a4c22"], hi: 0.3, rim: "#3e2410", spec: 0.15, grain: "#6a3e18" },
    tan: { stops: ["#d6bd92", "#ab9066", "#6f5a3c"], hi: 0.3, rim: "#3a2e1c", spec: 0.1 },
    olive: { stops: ["#7d8159", "#575b3c", "#33361f"], hi: 0.25, rim: "#1a1c0f", spec: 0.1 },
    laiton: { stops: ["#ffe7a3", "#d0a043", "#7f5718"], hi: 0.6, rim: "#4a3008", spec: 0.6 },
    cuivre: { stops: ["#f5b38a", "#c06c3c", "#6e3516"], hi: 0.5, rim: "#3d1a08", spec: 0.5 },
    or: { stops: ["#fff0b0", "#e2b13c", "#8a5f10"], hi: 0.7, rim: "#5a3c06", spec: 0.7 },
    papier: { stops: ["#ffffff", "#f1eee6", "#d2ccbd"], hi: 0.2, rim: "#8d8676", spec: 0 },
    carton: { stops: ["#d9b383", "#b98d58", "#86602f"], hi: 0.25, rim: "#4f3616", spec: 0 },
    toile: { stops: ["#d8c9a3", "#b9a67a", "#857350"], hi: 0.2, rim: "#4a3e26", spec: 0 },
    verre: { stops: ["rgba(220,240,255,0.55)", "rgba(160,200,230,0.35)", "rgba(90,130,170,0.5)"], hi: 0.8, rim: "rgba(40,60,80,0.8)", spec: 0.9 },
    plastique_blanc: { stops: ["#ffffff", "#e4e6e9", "#a9aeb5"], hi: 0.5, rim: "#5d6268", spec: 0.4 },
    plastique_transp: { stops: ["rgba(255,255,255,0.55)", "rgba(225,232,240,0.35)", "rgba(170,182,196,0.55)"], hi: 0.7, rim: "rgba(90,100,115,0.75)", spec: 0.8 },
    peau: { stops: ["#f0c9a6", "#d39e78", "#9c6a48"], hi: 0.3, rim: "#5a3a22", spec: 0.1 },
    tissu_noir: { stops: ["#46484c", "#2a2b2e", "#151618"], hi: 0.15, rim: "#060607", spec: 0 }
};

// Une couleur unie déclinée en matière (ex. couleur("#c0392b"))
function couleur(hex, opts = {}) {
    const c = hexToRgb(hex);
    const mix = (k) => rgbToHex(c.map((v) => (k > 0 ? v + (255 - v) * k : v * (1 + k))));
    return {
        stops: [mix(opts.clair ?? 0.35), hex, mix(opts.fonce ?? -0.5)],
        hi: opts.hi ?? 0.4,
        rim: mix(-0.8),
        spec: opts.spec ?? 0.3,
        grain: opts.grain
    };
}

function hexToRgb(hex) {
    const h = hex.replace("#", "");
    return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
}
function rgbToHex(rgb) {
    return `#${rgb.map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0")).join("")}`;
}

// ---- Boîte englobante d'un chemin (par rastérisation, précis et simple) ----
const bboxCanvas = createCanvas(SIZE, SIZE);
const bboxCtx = bboxCanvas.getContext("2d");
function bbox(path) {
    bboxCtx.clearRect(0, 0, SIZE, SIZE);
    bboxCtx.fillStyle = "#000";
    bboxCtx.fill(path);
    const { data } = bboxCtx.getImageData(0, 0, SIZE, SIZE);
    let x0 = SIZE, y0 = SIZE, x1 = -1, y1 = -1;
    for (let y = 0; y < SIZE; y++) {
        for (let x = 0; x < SIZE; x++) {
            if (data[(y * SIZE + x) * 4 + 3] > 0) {
                if (x < x0) x0 = x;
                if (x > x1) x1 = x;
                if (y < y0) y0 = y;
                if (y > y1) y1 = y;
            }
        }
    }
    if (x1 < 0) return { x: 0, y: 0, w: 1, h: 1 };
    return { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

function toPath(shape) {
    if (shape instanceof Path2D) return shape;
    return new Path2D(shape);
}

// ---- Peindre une pièce ----
// part = { d, mat, angle?, grain?, spec?, noRim?, alpha?, flat? }
function paintPart(ctx, part) {
    const path = toPath(part.d);
    const mat = typeof part.mat === "string" ? MATS[part.mat] : part.mat;
    if (!mat) throw new Error(`Matière inconnue : ${part.mat}`);
    const b = part.box || bbox(path);
    ctx.save();
    if (part.alpha != null) ctx.globalAlpha = part.alpha;

    // Dégradé principal (haut clair → bas sombre, ou selon l'angle demandé)
    let g;
    if (part.radial) {
        const cx = b.x + b.w * (part.radial.x ?? 0.4);
        const cy = b.y + b.h * (part.radial.y ?? 0.35);
        g = ctx.createRadialGradient(cx, cy, 0, cx, cy, Math.max(b.w, b.h) * (part.radial.r ?? 0.75));
    } else if (part.horizontal) {
        g = ctx.createLinearGradient(b.x, 0, b.x + b.w, 0);
    } else {
        g = ctx.createLinearGradient(0, b.y, 0, b.y + b.h);
    }
    if (part.cyl) {
        // cylindre : reflet vertical à gauche, bords sombres
        g = ctx.createLinearGradient(b.x, 0, b.x + b.w, 0);
        g.addColorStop(0, mat.stops[1]);
        g.addColorStop(0.28, mat.stops[0]);
        g.addColorStop(0.62, mat.stops[1]);
        g.addColorStop(1, mat.stops[2]);
    } else {
        g.addColorStop(0, mat.stops[0]);
        g.addColorStop(part.midStop ?? 0.45, mat.stops[1]);
        g.addColorStop(1, mat.stops[2]);
    }
    ctx.fillStyle = g;
    ctx.fill(path, part.rule || "nonzero");

    ctx.save();
    ctx.clip(path, part.rule || "nonzero");

    // Veinage du bois / texture
    const grain = part.grain ?? mat.grain;
    if (grain && part.grain !== false) drawGrain(ctx, b, grain, part.grainSeed ?? 1, part.grainAngle ?? 0);
    if (part.texture) part.texture(ctx, b);

    // Reflet spéculaire (bande claire horizontale)
    const spec = part.spec ?? mat.spec;
    if (spec > 0 && part.cyl) {
        const sx = b.x + b.w * 0.24, sw = Math.max(1.2, b.w * 0.07);
        const sg = ctx.createLinearGradient(sx - sw, 0, sx + sw, 0);
        sg.addColorStop(0, "rgba(255,255,255,0)");
        sg.addColorStop(0.5, `rgba(255,255,255,${spec * 0.7})`);
        sg.addColorStop(1, "rgba(255,255,255,0)");
        ctx.fillStyle = sg;
        ctx.fillRect(sx - sw, b.y, sw * 2, b.h);
    } else if (spec > 0 && !part.flat) {
        const sy = b.y + b.h * (part.specY ?? 0.22);
        const sh = Math.max(1.2, b.h * (part.specH ?? 0.12));
        const sg = ctx.createLinearGradient(0, sy - sh, 0, sy + sh);
        sg.addColorStop(0, "rgba(255,255,255,0)");
        sg.addColorStop(0.5, `rgba(255,255,255,${spec * 0.55})`);
        sg.addColorStop(1, "rgba(255,255,255,0)");
        ctx.fillStyle = sg;
        ctx.fillRect(b.x - 2, sy - sh, b.w + 4, sh * 2);
    }

    // Biseau : reflet sur le bord haut, ombre sur le bord bas
    if (!part.flat) {
        const bev = part.bevel ?? 1.6;
        ctx.lineJoin = "round";
        ctx.save();
        ctx.translate(0, bev);
        ctx.strokeStyle = `rgba(255,255,255,${mat.hi})`;
        ctx.lineWidth = bev * 1.6;
        ctx.stroke(path);
        ctx.restore();
        ctx.save();
        ctx.translate(0, -bev);
        ctx.strokeStyle = "rgba(0,0,0,0.45)";
        ctx.lineWidth = bev * 1.8;
        ctx.stroke(path);
        ctx.restore();
    }
    ctx.restore();

    // Contour
    if (!part.noRim) {
        ctx.lineJoin = "round";
        ctx.strokeStyle = part.rim || mat.rim;
        ctx.lineWidth = part.rimWidth ?? 1.1;
        ctx.stroke(path);
    }
    ctx.restore();
}

// Veinage : lignes ondulées pseudo-aléatoires (reproductibles)
function drawGrain(ctx, b, color, seed, angle) {
    const rnd = mulberry32(seed * 9973);
    ctx.save();
    if (angle) {
        ctx.translate(b.x + b.w / 2, b.y + b.h / 2);
        ctx.rotate(angle);
        ctx.translate(-(b.x + b.w / 2), -(b.y + b.h / 2));
    }
    ctx.strokeStyle = color;
    const n = Math.max(4, Math.round(Math.max(b.w, b.h) / 6));
    for (let i = 0; i < n; i++) {
        const y = b.y - b.h * 0.5 + rnd() * b.h * 2;
        ctx.globalAlpha = 0.12 + rnd() * 0.22;
        ctx.lineWidth = 0.4 + rnd() * 0.9;
        ctx.beginPath();
        const amp = 0.6 + rnd() * 1.8;
        const freq = 0.03 + rnd() * 0.05;
        const ph = rnd() * 6;
        for (let x = b.x - b.w; x <= b.x + b.w * 2; x += 3) {
            const yy = y + Math.sin(x * freq + ph) * amp;
            if (x === b.x - b.w) ctx.moveTo(x, yy);
            else ctx.lineTo(x, yy);
        }
        ctx.stroke();
    }
    ctx.restore();
}

function mulberry32(a) {
    return function () {
        a |= 0;
        a = (a + 0x6d2b79f5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

// ---- Petits détails (traits, points) ----
// line : { line: [[x1,y1],[x2,y2],...], color, width, alpha }
function paintLine(ctx, l) {
    ctx.save();
    ctx.globalAlpha = l.alpha ?? 1;
    ctx.strokeStyle = l.color || "rgba(0,0,0,0.6)";
    ctx.lineWidth = l.width ?? 1;
    ctx.lineCap = l.cap || "round";
    ctx.lineJoin = "round";
    if (l.d) {
        ctx.stroke(new Path2D(l.d));
    } else {
        ctx.beginPath();
        l.line.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
        ctx.stroke();
    }
    ctx.restore();
}

// Ombre douce sous l'objet : silhouette de toutes les pièces (groupes tournés compris), floutée et décalée
function collectSilhouette(ctx, parts) {
    for (const p of parts) {
        if (!p || typeof p !== "object") continue;
        if (p.group) {
            ctx.save();
            applyGroup(ctx, p);
            collectSilhouette(ctx, p.group);
            ctx.restore();
        } else if (p.d && p.mat && !p.noShadow) {
            ctx.fill(toPath(p.d), p.rule || "nonzero"); // les trous d'une pièce restent vides
        }
    }
}
function paintShadow(ctx, parts, opts = {}) {
    const mask = createCanvas(SIZE * SS, SIZE * SS);
    const mctx = mask.getContext("2d");
    mctx.scale(SS, SS);
    mctx.fillStyle = "#000";
    collectSilhouette(mctx, parts);
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.shadowColor = `rgba(0,0,0,${opts.alpha ?? 0.55})`;
    ctx.shadowBlur = opts.blur ?? 10;
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = opts.dy ?? 5;
    ctx.drawImage(mask, 0, 0);
    ctx.restore();
}

// Groupe : { group: [...], rotate: angle, at: [cx, cy], scale?, dx?, dy? }
function applyGroup(ctx, g) {
    const [cx, cy] = g.at || [128, 128];
    ctx.translate(cx + (g.dx || 0), cy + (g.dy || 0));
    if (g.rotate) ctx.rotate(g.rotate);
    if (g.scale) ctx.scale(g.scale, g.scale);
    ctx.translate(-cx, -cy);
}

function paintParts(ctx, parts) {
    for (const p of parts) {
        if (!p) continue;
        if (typeof p === "function") p(ctx);
        else if (p.group) { ctx.save(); applyGroup(ctx, p); paintParts(ctx, p.group); ctx.restore(); }
        else if (p.mat) paintPart(ctx, p);
        else if (p.line || p.stroke) paintLine(ctx, p.stroke ? { ...p, d: p.stroke } : p);
    }
}

// ---- Rendu d'une icône complète ----
// icon = { parts: [...], after?: (ctx) => {}, shadow?: {...} | false }
// Un élément de parts peut être : une pièce {d, mat}, un trait {line|d + stroke}, un groupe {group, rotate, at}, ou une fonction (ctx) => {}.
function renderIcon(icon) {
    const big = createCanvas(SIZE * SS, SIZE * SS);
    const ctx = big.getContext("2d");
    ctx.scale(SS, SS);

    if (icon.shadow !== false) paintShadow(ctx, icon.parts, icon.shadow || {});
    paintParts(ctx, icon.parts);
    if (icon.after) icon.after(ctx);

    const out = createCanvas(SIZE, SIZE);
    const octx = out.getContext("2d");
    octx.imageSmoothingEnabled = true;
    octx.imageSmoothingQuality = "high";
    // Réduction en deux temps pour un lissage propre
    const mid = createCanvas(SIZE * 2, SIZE * 2);
    const mctx = mid.getContext("2d");
    mctx.imageSmoothingQuality = "high";
    // Recentrage : le contenu visible est remis au centre de l'icône (sauf center: false)
    let ox = 0, oy = 0;
    if (icon.center !== false) {
        const W = SIZE * SS, data = ctx.getImageData(0, 0, W, W).data;
        let x0 = W, y0 = W, x1 = -1, y1 = -1;
        for (let y = 0; y < W; y += 2) for (let x = 0; x < W; x += 2) {
            if (data[(y * W + x) * 4 + 3] > 24) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
        }
        if (x1 >= 0) { ox = Math.round((W - (x0 + x1)) / 2); oy = Math.round((W - (y0 + y1)) / 2); }
    }
    mctx.drawImage(big, ox / 2, oy / 2, SIZE * 2, SIZE * 2);
    octx.drawImage(mid, 0, 0, SIZE, SIZE);
    return out;
}

// ---- Aides pour écrire les formes ----
const P = {
    rect: (x, y, w, h) => `M${x} ${y}H${x + w}V${y + h}H${x}Z`,
    rrect: (x, y, w, h, r) => {
        r = Math.min(r, w / 2, h / 2);
        return `M${x + r} ${y}H${x + w - r}Q${x + w} ${y} ${x + w} ${y + r}V${y + h - r}Q${x + w} ${y + h} ${x + w - r} ${y + h}H${x + r}Q${x} ${y + h} ${x} ${y + h - r}V${y + r}Q${x} ${y} ${x + r} ${y}Z`;
    },
    ellipse: (cx, cy, rx, ry) => `M${cx - rx} ${cy}A${rx} ${ry} 0 1 0 ${cx + rx} ${cy}A${rx} ${ry} 0 1 0 ${cx - rx} ${cy}Z`,
    circle: (cx, cy, r) => P.ellipse(cx, cy, r, r),
    poly: (pts) => `M${pts.map((p) => p.join(" ")).join("L")}Z`
};

module.exports = { renderIcon, paintPart, MATS, couleur, P, SIZE, mulberry32 };

// ---- Formes organiques réutilisables ----
const { GlobalFonts } = require("@napi-rs/canvas");
const path_ = require("path");
const fontFile = path_.join(__dirname, "..", "..", "assets", "fonts", "Inter-ExtraBold.otf");
try { GlobalFonts.registerFromPath(fontFile, "IconFont"); } catch { /* police facultative */ }

function rot(x, y, a) {
    return [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)];
}
// Feuille de cannabis (7 folioles dentelées) centrée sur la base (cx, cy)
function cannabisLeaf(cx, cy, size, tilt = 0) {
    const specs = [[0, 1], [0.48, 0.86], [-0.48, 0.86], [1.0, 0.64], [-1.0, 0.64], [1.62, 0.36], [-1.62, 0.36]];
    let d = "";
    for (const [ang, len] of specs) {
        const L = size * len, W = size * len * 0.1;
        const a = ang + tilt;
        // folioles dentelées : on alterne des points intérieurs/extérieurs le long des bords
        const pts = [[0, 0]];
        const teeth = 11;
        for (let i = 1; i <= teeth; i++) {
            const t = i / (teeth + 1);
            const tt = Math.max(0, (t - 0.12) / 0.88);
            const w = W * Math.pow(Math.sin(Math.PI * Math.pow(tt, 0.7)), 1.2) * (i % 2 ? 1.25 : 0.8);
            pts.push([w, -L * t]);
        }
        pts.push([0, -L]);
        for (let i = teeth; i >= 1; i--) {
            const t = i / (teeth + 1);
            const tt = Math.max(0, (t - 0.12) / 0.88);
            const w = W * Math.pow(Math.sin(Math.PI * Math.pow(tt, 0.7)), 1.2) * (i % 2 ? 1.25 : 0.8);
            pts.push([-w, -L * t]);
        }
        d += "M" + pts.map(([x, y]) => { const [rx, ry] = rot(x, y, a); return `${(cx + rx).toFixed(2)} ${(cy + ry).toFixed(2)}`; }).join("L") + "Z";
    }
    // tige
    const [sx, sy] = rot(0, size * 0.28, tilt);
    d += `M${cx - 1.2} ${cy}L${cx + sx - 1} ${cy + sy}L${cx + sx + 1} ${cy + sy}L${cx + 1.2} ${cy}Z`;
    return d;
}

// Tête de cannabis (« nug ») : calices serrés en forme de cône, feuilles sucrées, pistils orange, givre
function budCluster(ctx, cx, cy, r, seed = 1) {
    const rnd = mulberry32(seed * 7919);
    const w = r * 1.05, h = r * 1.35;
    ctx.save();
    // ombre interne : masse sombre de base
    ctx.fillStyle = "#1f3415";
    ctx.beginPath();
    ctx.moveTo(cx, cy - h * 0.6);
    ctx.bezierCurveTo(cx + w * 0.7, cy - h * 0.35, cx + w * 0.75, cy + h * 0.35, cx, cy + h * 0.45);
    ctx.bezierCurveTo(cx - w * 0.75, cy + h * 0.35, cx - w * 0.7, cy - h * 0.35, cx, cy - h * 0.6);
    ctx.fill();
    const cal = [];
    for (let i = 0; i < 170; i++) {
        const t = Math.pow(rnd(), 0.85);
        const yy = cy - h * 0.55 + t * h * 0.95;
        const half = w * 0.62 * Math.sin(Math.PI * Math.min(1, 0.15 + t * 0.9));
        const xx = cx + (rnd() * 2 - 1) * half;
        cal.push([xx, yy, r * (0.075 + rnd() * 0.08), (xx - cx) / w * 0.9 + (rnd() - 0.5) * 0.5]);
    }
    cal.sort((a, b) => a[1] - b[1]);
    for (const [x, y, s, a] of cal) {
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(a);
        const g = ctx.createLinearGradient(0, -s, 0, s);
        const v = rnd();
        g.addColorStop(0, v > 0.93 ? "#a99cc0" : "#a9c978");
        g.addColorStop(0.45, v > 0.93 ? "#62527e" : (v > 0.4 ? "#6c9a3a" : "#5b8a30"));
        g.addColorStop(1, "#263f17");
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.moveTo(0, -s * 1.1);
        ctx.bezierCurveTo(s * 1.1, -s * 0.6, s * 0.9, s * 0.8, 0, s * 0.8);
        ctx.bezierCurveTo(-s * 0.9, s * 0.8, -s * 1.1, -s * 0.6, 0, -s * 1.1);
        ctx.fill();
        ctx.strokeStyle = "rgba(20,35,12,0.55)";
        ctx.lineWidth = 0.4;
        ctx.stroke();
        ctx.restore();
    }
    // feuilles sucrées qui dépassent
    for (let i = 0; i < 5; i++) {
        const side = i % 2 ? 1 : -1;
        const y = cy - h * 0.3 + rnd() * h * 0.6;
        const x = cx + side * w * (0.4 + rnd() * 0.1);
        const k = r / 30;
        ctx.fillStyle = "#3f6b26";
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.quadraticCurveTo(x + side * 4 * k, y - 3 * k, x + side * (6 + rnd() * 3) * k, y - (5 + rnd() * 3) * k);
        ctx.quadraticCurveTo(x + side * 3 * k, y + 1, x, y + 2.5 * k);
        ctx.fill();
    }
    // pistils orange (poils frisés)
    ctx.lineCap = "round";
    for (let i = 0; i < 20; i++) {
        const t = rnd();
        const y = cy - h * 0.5 + t * h * 0.9;
        const half = w * 0.55 * Math.sin(Math.PI * Math.min(1, 0.15 + t * 0.9));
        const x = cx + (rnd() * 2 - 1) * half;
        ctx.strokeStyle = ["#e08a3a", "#c8642a", "#f0a050", "#a94f1f"][Math.floor(rnd() * 4)];
        ctx.lineWidth = 0.55 + rnd() * 0.35;
        ctx.beginPath();
        ctx.moveTo(x, y);
        const dx = (rnd() - 0.5) * r * 0.25, dy = -r * (0.06 + rnd() * 0.12);
        ctx.bezierCurveTo(x + dx * 0.3, y + dy * 0.6, x + dx, y + dy * 0.4, x + dx * 0.8, y + dy);
        ctx.stroke();
    }
    // givre (trichomes)
    for (let i = 0; i < 160; i++) {
        const t = rnd();
        const y = cy - h * 0.55 + t * h * 0.95;
        const half = w * 0.6 * Math.sin(Math.PI * Math.min(1, 0.15 + t * 0.9));
        const x = cx + (rnd() * 2 - 1) * half;
        ctx.fillStyle = `rgba(245,250,235,${0.25 + rnd() * 0.6})`;
        ctx.fillRect(x, y, 0.7, 0.7);
    }
    ctx.restore();
}

// Tas de poudre blanche (cocaïne, sel…)
function powderPile(ctx, cx, cy, w, h, seed = 1, tint = [255, 255, 255]) {
    const rnd = mulberry32(seed * 104729);
    ctx.save();
    const g = ctx.createRadialGradient(cx - w * 0.15, cy - h * 0.6, 0, cx, cy - h * 0.2, w * 0.7);
    g.addColorStop(0, `rgb(${tint.join(",")})`);
    g.addColorStop(0.6, `rgb(${tint.map((v) => v * 0.9).join(",")})`);
    g.addColorStop(1, `rgb(${tint.map((v) => v * 0.68).join(",")})`);
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.moveTo(cx - w / 2, cy);
    ctx.bezierCurveTo(cx - w * 0.3, cy - h * 0.4, cx - w * 0.15, cy - h, cx, cy - h);
    ctx.bezierCurveTo(cx + w * 0.18, cy - h, cx + w * 0.32, cy - h * 0.4, cx + w / 2, cy);
    ctx.quadraticCurveTo(cx, cy + h * 0.18, cx - w / 2, cy);
    ctx.fill();
    for (let i = 0; i < 90; i++) {
        const x = cx + (rnd() - 0.5) * w * 0.9, y = cy - rnd() * h * 0.9;
        ctx.fillStyle = rnd() > 0.5 ? "rgba(255,255,255,0.9)" : "rgba(150,150,160,0.35)";
        ctx.fillRect(x, y, 0.7, 0.7);
    }
    ctx.restore();
}

// Texte posé sur un objet (étiquette)
function label(ctx, text, x, y, size, color = "#1b1b1b", opts = {}) {
    ctx.save();
    ctx.font = `${opts.weight || ""} ${size}px IconFont`.trim();
    ctx.fillStyle = color;
    ctx.textAlign = opts.align || "center";
    ctx.textBaseline = "middle";
    if (opts.rotate) {
        ctx.translate(x, y);
        ctx.rotate(opts.rotate);
        ctx.fillText(text, 0, 0);
    } else ctx.fillText(text, x, y);
    ctx.restore();
}

module.exports.cannabisLeaf = cannabisLeaf;
module.exports.budCluster = budCluster;
module.exports.powderPile = powderPile;
module.exports.label = label;
