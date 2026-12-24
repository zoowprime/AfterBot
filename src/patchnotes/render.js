// =========================================
// BANNIÈRE DES PATCH NOTES (1600×600)
// -----------------------------------------
// Fonds : assets/fonds/ (les mêmes images que le panel).
// =========================================

const { createCanvas } = require("@napi-rs/canvas");
const { SECTIONS } = require("./notes");
const { FONT, HEAVY, SCENES, fitTitle, drawBackdrop, drawNeon, drawTitle } = require("../visuals/scene");

const W = 1600;
const H = 600;
const LEFT = 84;
const TITLE_WIDTH = 860;

const BACKGROUNDS = [SCENES[3], SCENES[2], SCENES[4]];

// Toujours le même fond pour une même fiche
function backgroundOf(id) {
    let sum = 0;
    for (const char of id) sum = (sum * 31 + char.charCodeAt(0)) >>> 0;
    return BACKGROUNDS[sum % BACKGROUNDS.length];
}

function longDate(date) {
    return new Date(`${date}T12:00:00Z`).toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
}

async function renderBanner(note) {
    const canvas = createCanvas(W, H);
    const ctx = canvas.getContext("2d");
    await drawBackdrop(ctx, backgroundOf(note.id), { width: W, height: H });
    drawNeon(ctx, { width: W, height: H });

    ctx.textBaseline = "alphabetic";

    // En-tête : AFTER STORY · PATCH NOTE, puis la date
    ctx.font = `34px "${HEAVY}"`;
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
    const { size, lines } = fitTitle(ctx, note.title, { maxWidth: TITLE_WIDTH });
    const middle = 320;
    drawTitle(ctx, lines, { x: LEFT, size, baseline: middle - (lines.length * size * 1.08) / 2 + size * 0.88 });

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
