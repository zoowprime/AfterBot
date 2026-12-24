// =========================================
// BANNIÈRE DES PATCH NOTES (1600×600)
// -----------------------------------------
// Fonds : assets/patchnotes/ (les mêmes images que le panel).
// =========================================

const path = require("path");
const { createCanvas, loadImage, GlobalFonts } = require("@napi-rs/canvas");
const { SECTIONS } = require("./notes");

const ASSETS = path.join(__dirname, "..", "..", "assets");
const FONT = "AfterFont";
GlobalFonts.registerFromPath(path.join(ASSETS, "fonts", "Inter-Bold.otf"), FONT);
GlobalFonts.registerFromPath(path.join(ASSETS, "fonts", "Inter-ExtraBold.otf"), `${FONT} Heavy`);

const W = 1600;
const H = 600;
const LEFT = 84;
const TITLE_WIDTH = 860;

// Point de l'image (0 à 1) à montrer à droite du titre : le visage
const BACKGROUNDS = [
    { file: "fond-3.webp", x: 0.62, y: 0.27 },
    { file: "fond-2.webp", x: 0.57, y: 0.36 },
    { file: "fond-4.webp", x: 0.42, y: 0.36 }
];

// Toujours le même fond pour une même fiche
function backgroundOf(id) {
    let sum = 0;
    for (const char of id) sum = (sum * 31 + char.charCodeAt(0)) >>> 0;
    return BACKGROUNDS[sum % BACKGROUNDS.length];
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

// Plus grande taille où le titre tient sur deux lignes
function fitTitle(ctx, text) {
    for (let size = 104; ; size -= 4) {
        ctx.font = `${size}px "${FONT} Heavy"`;
        const lines = wrap(ctx, text, TITLE_WIDTH);
        const fits = lines.length <= 2 && lines.every((line) => ctx.measureText(line).width <= TITLE_WIDTH);
        if (fits || size <= 44) return { size, lines };
    }
}

function longDate(date) {
    return new Date(`${date}T12:00:00Z`).toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
}

async function renderBanner(note) {
    const canvas = createCanvas(W, H);
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#140A24";
    ctx.fillRect(0, 0, W, H);

    // Image de fond : le personnage à droite, le titre à gauche
    const bg = backgroundOf(note.id);
    const image = await loadImage(path.join(ASSETS, "patchnotes", bg.file));
    const w = 1500;
    const h = w * (image.height / image.width);
    const x = Math.max(W * 0.76 - w * bg.x, W - w);
    const y = Math.min(0, Math.max(H * 0.42 - h * bg.y, H - h));
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(image, x, y, w, h);

    // Voile sombre à gauche et en bas pour lire le texte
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

    // Ligne de néon en bas
    const neon = ctx.createLinearGradient(0, 0, W, 0);
    neon.addColorStop(0, "#FF5FA2");
    neon.addColorStop(0.5, "#A45CFF");
    neon.addColorStop(1, "#4CC9F0");
    ctx.fillStyle = neon;
    ctx.fillRect(0, H - 10, W, 10);

    ctx.textBaseline = "alphabetic";

    // En-tête : AFTER STORY · PATCH NOTE, puis la date
    ctx.font = `34px "${FONT} Heavy"`;
    ctx.letterSpacing = "6px";
    ctx.fillStyle = "#FF8AC2";
    ctx.fillText("AFTER STORY", LEFT, 112);
    const brand = ctx.measureText("AFTER STORY").width;
    ctx.fillStyle = "#FFFFFF";
    ctx.fillText("PATCH NOTE", LEFT + brand + 26, 112);
    ctx.letterSpacing = "0px";
    ctx.font = `30px "${FONT}"`;
    ctx.fillStyle = "rgba(255, 255, 255, 0.72)";
    ctx.fillText(longDate(note.date), LEFT, 160);

    // Titre
    const { size, lines } = fitTitle(ctx, note.title);
    const lineHeight = size * 1.08;
    const middle = 320;
    let baseline = middle - (lines.length * lineHeight) / 2 + size * 0.88;
    ctx.fillStyle = "#FFFFFF";
    ctx.shadowColor = "rgba(164, 92, 255, 0.75)";
    ctx.shadowBlur = 34;
    for (const line of lines) {
        ctx.fillText(line, LEFT, baseline);
        baseline += lineHeight;
    }
    ctx.shadowBlur = 0;
    ctx.shadowColor = "transparent";

    // Pastilles : combien de lignes par rubrique
    ctx.font = `30px "${FONT}"`;
    let left = LEFT;
    for (const { key, badge, color } of SECTIONS) {
        const count = note[key].length;
        if (!count) continue;
        const label = `${count} ${badge[count > 1 ? 1 : 0]}`;
        const width = ctx.measureText(label).width + 78;
        ctx.beginPath();
        ctx.roundRect(left, 470, width, 62, 31);
        ctx.fillStyle = "rgba(24, 12, 44, 0.72)";
        ctx.fill();
        ctx.lineWidth = 2;
        ctx.strokeStyle = "rgba(255, 255, 255, 0.28)";
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(left + 32, 501, 8, 0, Math.PI * 2);
        ctx.fillStyle = color;
        ctx.fill();
        ctx.fillStyle = "#FFFFFF";
        ctx.fillText(label, left + 52, 512);
        left += width + 16;
    }

    return canvas.encode("jpeg", 90);
}

module.exports = { renderBanner };
