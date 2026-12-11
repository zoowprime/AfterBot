// Pièces d'armes réutilisables pour dessiner les icônes d'armes (vues de profil, bouche du canon à droite)
const { P, couleur, mulberry32 } = require("./lib");

// Points en relief (texture de poignée)
function stipple(color = "rgba(255,255,255,0.08)", step = 3) {
    return (ctx, b) => {
        ctx.fillStyle = color;
        for (let y = b.y; y < b.y + b.h; y += step) {
            for (let x = b.x + ((y / step) % 2) * (step / 2); x < b.x + b.w; x += step) ctx.fillRect(x, y, 0.8, 0.8);
        }
    };
}

// Stries verticales (crantage)
function stries(x0, x1, y0, y1, step = 3.2, color = "rgba(0,0,0,0.55)") {
    const out = [];
    for (let x = x0; x <= x1; x += step) out.push({ line: [[x, y0], [x, y1]], color, width: 1.1 });
    return out;
}

// Détente
function detente(x, y, h) {
    return { d: `M${x} ${y}Q${x + 7} ${y + h * 0.5} ${x + 3} ${y + h}L${x - 1} ${y + h}Q${x + 2} ${y + h * 0.5} ${x - 4} ${y}Z`, mat: "acier_noir" };
}

// Pontet ouvert (anneau) + détente. x, y = coin haut-gauche sous la carcasse
function pontet(x, y, w, h, mat = "acier_noir", t = 3.5) {
    const outer = `M${x} ${y}H${x + w}V${y + h * 0.35}Q${x + w} ${y + h} ${x + w * 0.5} ${y + h}H${x + 5}Q${x} ${y + h} ${x} ${y + h - 5}Z`;
    const inner = `M${x + t} ${y - 1}H${x + w - t}V${y + h * 0.35}Q${x + w - t} ${y + h - t} ${x + w * 0.5} ${y + h - t}H${x + 5}Q${x + t} ${y + h - t} ${x + t} ${y + h - 5}Z`;
    return [{ d: outer + inner, mat, rule: "evenodd" }, detente(x + w * 0.42, y, h * 0.7)];
}

// Poignée pistolet inclinée vers l'arrière (gauche). x, y = coin haut-gauche ; w = largeur ; h = hauteur ; k = recul du bas
function poignee(x, y, w, h, k, mat = "polymere", opts = {}) {
    const r = Math.min(6, w / 3);
    const d = `M${x} ${y}H${x + w}L${x + w - k} ${y + h - r}Q${x + w - k} ${y + h} ${x + w - k - r} ${y + h}H${x - k + r}Q${x - k} ${y + h} ${x - k} ${y + h - r}Z`;
    return { d, mat, texture: opts.texture === undefined ? stipple() : opts.texture, grainAngle: 1.2, ...opts.part };
}

// Chargeur droit (peut être incliné). x, y = haut-gauche
function chargeur(x, y, w, h, k = 0, mat = "acier_noir") {
    return { d: `M${x} ${y}H${x + w}L${x + w + k} ${y + h - 3}Q${x + w + k} ${y + h} ${x + w + k - 3} ${y + h}H${x + k + 3}Q${x + k} ${y + h} ${x + k} ${y + h - 3}Z`, mat };
}

// Chargeur courbe (vers l'avant). c = décalage du bas vers la droite
function chargeurCourbe(x, y, w, h, c, mat = "acier_noir") {
    return { d: `M${x} ${y}H${x + w}Q${x + w + c * 0.25} ${y + h * 0.55} ${x + w + c} ${y + h}L${x + c + 2} ${y + h + 2}Q${x + c * 0.2} ${y + h * 0.6} ${x} ${y}Z`, mat, texture: (ctx, b) => {
        ctx.strokeStyle = "rgba(0,0,0,0.35)"; ctx.lineWidth = 0.8;
        for (let k = 1; k < 5; k++) { const yy = b.y + b.h * k / 5; ctx.beginPath(); ctx.moveTo(b.x, yy); ctx.lineTo(b.x + b.w, yy + 2); ctx.stroke(); }
    } };
}

// Tube (canon, tube de magasin). Bouche ouverte à droite si open
function tube(x0, x1, y, r, mat = "acier", opts = {}) {
    const parts = [{ d: P.rect(x0, y - r, x1 - x0, r * 2), mat, specY: 0.3, specH: 0.2, bevel: Math.min(1.2, r * 0.3) }];
    if (opts.open !== false) parts.push({ d: P.ellipse(x1, y, Math.max(1, r * 0.3), r * 0.95), mat: couleur("#111214"), noShadow: true, rimWidth: 0.5 });
    return parts;
}

// Rail picatinny (dessus). x0..x1, y = haut du rail
function rail(x0, x1, y, h = 5, mat = "acier_noir") {
    const parts = [{ d: P.rect(x0, y, x1 - x0, h), mat, bevel: 0.5 }];
    for (let x = x0 + 2; x < x1 - 2; x += 5) parts.push({ d: P.rect(x, y - 1.5, 3, 2), mat, noShadow: true, bevel: 0.3, rimWidth: 0.5 });
    return parts;
}

// Trous d'aération (garde-main, manchon)
function trous(x0, x1, y, r, step, color = "#0b0c0e") {
    return (ctx) => {
        ctx.fillStyle = color;
        for (let x = x0; x <= x1; x += step) { ctx.beginPath(); ctx.ellipse(x, y, r * 1.4, r, 0, 0, 7); ctx.fill(); }
    };
}

// Fentes (garde-main type M-LOK)
function fentes(x0, x1, y, w, h, step, color = "rgba(0,0,0,0.7)") {
    return (ctx) => {
        ctx.fillStyle = color;
        for (let x = x0; x <= x1; x += step) { ctx.beginPath(); ctx.roundRect(x, y, w, h, h / 2); ctx.fill(); }
    };
}

// Lunette de visée posée sur l'arme. x0..x1, y = axe
function lunette(x0, x1, y, r = 8) {
    const L = x1 - x0;
    return [
        { d: P.rect(x0 + L * 0.25, y + r - 1, 6, 9), mat: "acier_noir" },
        { d: P.rect(x0 + L * 0.68, y + r - 1, 6, 9), mat: "acier_noir" },
        { d: `M${x0} ${y - r * 1.2}Q${x0} ${y - r * 1.4} ${x0 + 3} ${y - r * 1.4}H${x0 + L * 0.16}L${x0 + L * 0.26} ${y - r}H${x0 + L * 0.66}L${x0 + L * 0.8} ${y - r * 1.5}H${x1 - 2}Q${x1} ${y - r * 1.5} ${x1} ${y - r * 1.2}V${y + r * 1.2}Q${x1} ${y + r * 1.5} ${x1 - 2} ${y + r * 1.5}H${x0 + L * 0.8}L${x0 + L * 0.66} ${y + r}H${x0 + L * 0.26}L${x0 + L * 0.16} ${y + r * 1.4}H${x0 + 3}Q${x0} ${y + r * 1.4} ${x0} ${y + r * 1.2}Z`, mat: "acier_noir", specY: 0.25 },
        { d: P.rrect(x0 + L * 0.42, y - r - 7, 12, 8, 2), mat: "acier_noir" },
        { d: P.ellipse(x1, y, 2.2, r * 1.3), mat: { stops: ["#8fc2ff", "#2b5ea8", "#0a1830"], hi: 0.6, rim: "#000", spec: 0.9 }, noShadow: true }
    ];
}

// Bois : matière avec veinage dans l'axe
const bois = (seed = 1, mat = "bois") => ({ mat, grainSeed: seed, grainAngle: 0 });

// Vis / goupille
const goupille = (x, y, r = 2) => ({ d: P.circle(x, y, r), mat: "acier", noShadow: true, rimWidth: 0.5 });

module.exports = { stipple, stries, detente, pontet, poignee, chargeur, chargeurCourbe, tube, rail, trous, fentes, lunette, bois, goupille };
