// =========================================
// DÉCOR COMMUN DES IMAGES DU BOT
// -----------------------------------------
// Fonds : assets/fonds/ (les mêmes images que le panel).
// Utilisé par les patch notes, les tickets et les messages du bot.
// =========================================

const path = require("path");
const { loadImage, GlobalFonts } = require("@napi-rs/canvas");

const ASSETS = path.join(__dirname, "..", "..", "assets");
const FONT = "AfterFont";
const HEAVY = `${FONT} Heavy`;
GlobalFonts.registerFromPath(path.join(ASSETS, "fonts", "Inter-Bold.otf"), FONT);
GlobalFonts.registerFromPath(path.join(ASSETS, "fonts", "Inter-ExtraBold.otf"), HEAVY);

const NEON = ["#FF5FA2", "#A45CFF", "#4CC9F0"];

// x, y : point de l'image (0 à 1) à montrer à droite du titre, le visage
const SCENES = {
    1: { file: "fond-1.webp", x: 0.54, y: 0.22 },
    2: { file: "fond-2.webp", x: 0.57, y: 0.36 },
    3: { file: "fond-3.webp", x: 0.62, y: 0.27 },
    4: { file: "fond-4.webp", x: 0.42, y: 0.36 },
    5: { file: "fond-5.webp", x: 0.5, y: 0.34 },
    6: { file: "fond-6.webp", x: 0.55, y: 0.22 }
};

const images = new Map();
function picture(file) {
    if (!images.has(file)) images.set(file, loadImage(path.join(ASSETS, file)));
    return images.get(file);
}

function wrap(ctx, text, maxWidth) {
    const lines = [];
    for (const word of text.split(/\s+/)) {
        const last = lines[lines.length - 1];
        if (last !== undefined && ctx.measureText(`${last} ${word}`).width <= maxWidth) lines[lines.length - 1] = `${last} ${word}`;
        else lines.push(word);
    }
    return lines;
}

// Plus grande taille où le titre tient sur « maxLines » lignes
function fitTitle(ctx, text, { maxWidth, maxLines = 2, from = 104, to = 44 }) {
    for (let size = from; ; size -= 4) {
        ctx.font = `${size}px "${HEAVY}"`;
        const lines = wrap(ctx, text, maxWidth);
        const fits = lines.length <= maxLines && lines.every((line) => ctx.measureText(line).width <= maxWidth);
        if (fits || size <= to) return { size, lines };
    }
}

// Image de fond (le personnage à droite) et voile sombre à gauche et en bas pour lire le texte
async function drawBackdrop(ctx, scene, { width: W, height: H, imageWidth = 1500 }) {
    ctx.fillStyle = "#140A24";
    ctx.fillRect(0, 0, W, H);

    const image = await picture(path.join("fonds", scene.file));
    const w = imageWidth;
    const h = w * (image.height / image.width);
    const x = Math.max(W * 0.76 - w * scene.x, W - w);
    const y = Math.min(0, Math.max(H * 0.42 - h * scene.y, H - h));
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(image, x, y, w, h);

    const veil = ctx.createLinearGradient(0, 0, W, 0);
    veil.addColorStop(0, "rgba(18, 8, 34, 1)");
    veil.addColorStop(Math.max(0.12, x / W + 0.02), "rgba(18, 8, 34, 0.97)");
    veil.addColorStop(0.5, "rgba(18, 8, 34, 0.72)");
    veil.addColorStop(0.72, "rgba(18, 8, 34, 0)");
    ctx.fillStyle = veil;
    ctx.fillRect(0, 0, W, H);
    const floor = ctx.createLinearGradient(0, H * 0.6, 0, H);
    floor.addColorStop(0, "rgba(18, 8, 34, 0)");
    floor.addColorStop(1, "rgba(18, 8, 34, 0.75)");
    ctx.fillStyle = floor;
    ctx.fillRect(0, 0, W, H);
}

// Ligne de néon en bas de l'image
function drawNeon(ctx, { width: W, height: H, thickness = 10, colors = NEON }) {
    const neon = ctx.createLinearGradient(0, 0, W, 0);
    colors.forEach((color, i) => neon.addColorStop(colors.length > 1 ? i / (colors.length - 1) : 0, color));
    ctx.fillStyle = neon;
    ctx.fillRect(0, H - thickness, W, thickness);
}

// Lignes de titre blanches avec une lueur
function drawTitle(ctx, lines, { x, baseline, size, glow = "rgba(164, 92, 255, 0.75)" }) {
    ctx.font = `${size}px "${HEAVY}"`;
    ctx.fillStyle = "#FFFFFF";
    ctx.shadowColor = glow;
    ctx.shadowBlur = 34;
    for (const line of lines) {
        ctx.fillText(line, x, baseline);
        baseline += size * 1.08;
    }
    ctx.shadowBlur = 0;
    ctx.shadowColor = "transparent";
}

module.exports = { FONT, HEAVY, NEON, SCENES, picture, wrap, fitTitle, drawBackdrop, drawNeon, drawTitle };
