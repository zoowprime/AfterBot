// =========================================
// DESSIN DU STOCKAGE D'UNE ENTREPRISE
// -----------------------------------------
// Image de base : assets/company/stockage.png (1414×2000, grille 4×5 = 20 cases par page).
// Icônes : les mêmes que l'inventaire (assets/inventory/icons/<id>.png).
// =========================================

const path = require("path");
const { createCanvas } = require("@napi-rs/canvas");
const { formatCount, formatWeight, rowWeight } = require("../inventory/inventory");
const { image, roundRect, fitText, placeholderIcon, ASSETS, FONT } = require("../inventory/render");
const { baseId } = require("../inventory/catalogue");

const W = 1414;
const H = 2000;
const PER_PAGE = 20;

// ---------- Position des éléments sur stockage.png ----------
const BAR = { x: 45, y: 211, w: 1323, h: 68 };
const CELL = { w: 272, h: 262, cols: [71, 404, 738, 1071], rows: [345, 671, 997, 1323, 1649] };
const ICON_SIZE = 140;

function drawBar(ctx, weight, maxWeight) {
    roundRect(ctx, BAR.x, BAR.y, BAR.w, BAR.h, BAR.h / 2);
    ctx.fillStyle = "#2a2230";
    ctx.fill();

    const ratio = Math.max(0, Math.min(1, weight / maxWeight));
    if (ratio > 0) {
        const w = Math.max(BAR.h, BAR.w * ratio);
        const g = ctx.createLinearGradient(BAR.x, 0, BAR.x + BAR.w, 0);
        if (ratio >= 1) {
            g.addColorStop(0, "#ff3b5c");
            g.addColorStop(1, "#ff7a45");
        } else if (ratio >= 0.75) {
            g.addColorStop(0, "#ff4fd8");
            g.addColorStop(1, "#ff9f3b");
        } else {
            g.addColorStop(0, "#5b6cff");
            g.addColorStop(0.5, "#ff4fd8");
            g.addColorStop(1, "#2de2ff");
        }
        ctx.save();
        ctx.shadowColor = ratio >= 1 ? "#ff3b5c" : "#ff4fd8";
        ctx.shadowBlur = 18;
        roundRect(ctx, BAR.x, BAR.y, w, BAR.h, BAR.h / 2);
        ctx.fillStyle = g;
        ctx.fill();
        ctx.restore();
    }

    ctx.save();
    ctx.fillStyle = "#ffffff";
    ctx.shadowColor = "rgba(0,0,0,0.85)";
    ctx.shadowBlur = 8;
    const percent = Math.round(ratio * 100);
    fitText(ctx, `${formatWeight(weight).replace(" kg", "")} / ${formatWeight(maxWeight)}  •  ${percent} %`,
        BAR.x + BAR.w / 2, BAR.y + BAR.h / 2 + 2, 900, 36);
    ctx.restore();
}

function badge(ctx, text, x, y, { align = "left", color = "#2de2ff" } = {}) {
    ctx.save();
    ctx.font = `24px "${FONT}"`;
    const tw = Math.min(ctx.measureText(text).width, CELL.w / 2);
    const bw = tw + 22;
    const bx = align === "left" ? x : x - bw;
    roundRect(ctx, bx, y, bw, 38, 19);
    ctx.fillStyle = "rgba(10, 2, 16, 0.78)";
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = color;
    ctx.stroke();
    ctx.fillStyle = "#ffffff";
    fitText(ctx, text, bx + 11, y + 20, CELL.w / 2, 24, { align: "left" });
    ctx.restore();
}

// slots : [{ item_id, quantity, item }] (TOUT le stock), page : 0, 1, 2…
async function renderStorage({ slots, weight, maxWeight, page = 0 }) {
    const bg = await image(path.join(ASSETS, "company", "stockage.png"));
    const canvas = createCanvas(W, H);
    const ctx = canvas.getContext("2d");
    if (bg) ctx.drawImage(bg, 0, 0, W, H);

    drawBar(ctx, weight, maxWeight);

    const pages = Math.max(1, Math.ceil(slots.length / PER_PAGE));
    const current = Math.min(Math.max(0, page), pages - 1);
    const shown = slots.slice(current * PER_PAGE, (current + 1) * PER_PAGE);

    for (let i = 0; i < shown.length; i++) {
        const slot = shown[i];
        const x = CELL.cols[i % 4];
        const y = CELL.rows[Math.floor(i / 4)];
        const cx = x + CELL.w / 2;
        const cy = y + 122;

        const icon = await image(path.join(ASSETS, "inventory", "icons", `${baseId(slot.item_id)}.png`));
        if (icon) {
            const scale = ICON_SIZE / Math.max(icon.width, icon.height);
            const w = icon.width * scale;
            const h = icon.height * scale;
            ctx.drawImage(icon, cx - w / 2, cy - h / 2, w, h);
        } else {
            placeholderIcon(ctx, slot.item, cx, cy, ICON_SIZE);
        }

        // Nom dans la bande cyan
        ctx.save();
        ctx.fillStyle = "#ffffff";
        ctx.shadowColor = "rgba(0,0,0,0.95)";
        ctx.shadowBlur = 6;
        fitText(ctx, slot.item.name, cx, y + 232, CELL.w - 24, 26);
        ctx.restore();

        // Quantité en haut à gauche, poids en haut à droite
        const qty = slot.item.cash ? `${formatCount(slot.quantity)} $` : `x${formatCount(slot.quantity)}`;
        badge(ctx, qty, x + 12, y + 12);
        const grams = rowWeight(slot.item_id, slot.quantity);
        if (grams > 0) badge(ctx, formatWeight(grams), x + CELL.w - 12, y + 12, { align: "right", color: "#ff4fd8" });
    }

    // Numéro de page (seulement s'il y en a plusieurs)
    if (pages > 1) {
        ctx.save();
        ctx.fillStyle = "rgba(255,255,255,0.85)";
        ctx.shadowColor = "rgba(0,0,0,0.9)";
        ctx.shadowBlur = 6;
        fitText(ctx, `Page ${current + 1} / ${pages}`, W / 2, 1960, 400, 30);
        ctx.restore();
    }

    // Image réduite et en WebP : plus légère pour Discord
    const out = createCanvas(990, 1400);
    out.getContext("2d").drawImage(canvas, 0, 0, out.width, out.height);
    return out.encode("webp", 90);
}

module.exports = { renderStorage, PER_PAGE };
