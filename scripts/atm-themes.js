// =========================================
// Génère les images ATM Buckme Pro et Buck Me Imperial
// à partir des images Buckme (violettes) de assets/atm/.
// Usage : node scripts/atm-themes.js
// Mêmes dimensions, même dessin : seules les couleurs changent.
// =========================================

const fs = require("fs");
const path = require("path");
const { createCanvas, loadImage } = require("@napi-rs/canvas");

const dir = path.join(__dirname, "..", "assets", "atm");

function rgbToHsl(r, g, b) {
    r /= 255; g /= 255; b /= 255;
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const l = (max + min) / 2;
    if (max === min) return [0, 0, l];
    const d = max - min;
    const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    let h;
    if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    return [h * 60, s, l];
}

function hslToRgb(h, s, l) {
    h = ((h % 360) + 360) % 360 / 360;
    if (s === 0) return [l * 255, l * 255, l * 255];
    const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
    const p = 2 * l - q;
    const f = (t) => {
        if (t < 0) t += 1;
        if (t > 1) t -= 1;
        if (t < 1 / 6) return p + (q - p) * 6 * t;
        if (t < 1 / 2) return q;
        if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
        return p;
    };
    return [f(h + 1 / 3) * 255, f(h) * 255, f(h - 1 / 3) * 255];
}

const smooth = (a, b, x) => {
    const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
    return t * t * (3 - 2 * t);
};

// Buckme Pro : rouge qui se fond dans le noir
function pro(r, g, b, y, height) {
    const [, s, l] = rgbToHsl(r, g, b);
    // plus on descend, plus le fond s'assombrit (dégradé rouge -> noir)
    const fade = 1 - 0.35 * smooth(0.25, 1, y / height) * (1 - smooth(0.5, 0.8, l));
    return hslToRgb(356, Math.min(1, s * 1.05), l * fade);
}

// Buck Me Imperial : bleu nuit + reflets or (couleurs de l'app)
function imperial(r, g, b) {
    const [, s, l] = rgbToHsl(r, g, b);
    const navy = hslToRgb(220, Math.min(0.55, s * 0.7), l * 0.85);
    const gold = hslToRgb(40, Math.min(0.62, s * 0.75 + 0.1), Math.min(0.9, l * 1.02));
    const t = smooth(0.32, 0.62, l);
    return [0, 1, 2].map((i) => navy[i] * (1 - t) + gold[i] * t);
}

async function build(source, theme, fn) {
    const img = await loadImage(path.join(dir, `buckme_${source}.png`));
    const canvas = createCanvas(img.width, img.height);
    const ctx = canvas.getContext("2d");
    ctx.drawImage(img, 0, 0);
    const data = ctx.getImageData(0, 0, img.width, img.height);
    const px = data.data;
    for (let i = 0; i < px.length; i += 4) {
        const y = Math.floor(i / 4 / img.width);
        const [r, g, b] = fn(px[i], px[i + 1], px[i + 2], y, img.height);
        px[i] = Math.round(r);
        px[i + 1] = Math.round(g);
        px[i + 2] = Math.round(b);
    }
    ctx.putImageData(data, 0, 0);
    const out = path.join(dir, `${theme}_${source}.png`);
    fs.writeFileSync(out, canvas.toBuffer("image/png"));
    console.log("créé :", path.relative(process.cwd(), out));
}

(async () => {
    for (const source of ["code", "interface"]) {
        await build(source, "pro", pro);
        await build(source, "imperial", imperial);
    }
})();
