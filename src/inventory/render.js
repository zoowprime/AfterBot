// =========================================
// DESSIN DES IMAGES — inventaire, carte d'identité, permis
// -----------------------------------------
// Images de base : assets/inventory/fond.png (1200×700),
// assets/documents/carte_identite.png et permis.png.
// Icônes : assets/inventory/icons/<id>.png (PNG 256×256, fond transparent).
// =========================================

const fs = require("fs");
const path = require("path");
const { createCanvas, loadImage, GlobalFonts } = require("@napi-rs/canvas");
const { formatCount, formatWeight, rowWeight } = require("./inventory");
const { baseId } = require("./catalogue");

const ASSETS = path.join(__dirname, "..", "..", "assets");
const FONT = "AfterFont";

GlobalFonts.registerFromPath(path.join(ASSETS, "fonts", "Inter-Bold.otf"), FONT);
GlobalFonts.registerFromPath(path.join(ASSETS, "fonts", "Inter-ExtraBold.otf"), `${FONT} Heavy`);

// ---------- Position des éléments sur fond.png (1200×700) ----------
const BAR = { x: 97, y: 112, w: 1006, h: 34 };
const CELL = { w: 154, h: 147, cols: [148, 336, 523, 710, 898], rows: [170, 353, 536] };
// Place de l'icône dans une case : toute la largeur, et jusqu'au-dessus du nom
const ICON_BOX = { w: 138, h: 108, cy: 63 };

// Les images ne sont lues qu'une fois sur le disque
const cache = new Map();
async function image(file) {
    if (!cache.has(file)) {
        cache.set(file, fs.existsSync(file) ? loadImage(file).catch(() => null) : Promise.resolve(null));
    }
    return cache.get(file);
}

// Partie visible d'une icône (sans le vide autour), calculée une seule fois
const visible = new WeakMap();
function visibleBox(icon) {
    if (!visible.has(icon)) {
        const { width: w, height: h } = icon;
        const ctx = createCanvas(w, h).getContext("2d");
        ctx.drawImage(icon, 0, 0);
        const { data } = ctx.getImageData(0, 0, w, h);
        let x0 = w, y0 = h, x1 = -1, y1 = -1;
        for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
            if (data[(y * w + x) * 4 + 3] < 8) continue;
            x0 = Math.min(x0, x); x1 = Math.max(x1, x);
            y0 = Math.min(y0, y); y1 = Math.max(y1, y);
        }
        visible.set(icon, x1 < 0 ? { x: 0, y: 0, w, h } : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 });
    }
    return visible.get(icon);
}

// Dessine une icône centrée en (cx, cy), la plus grande possible sans dépasser maxW × maxH
function drawIcon(ctx, icon, cx, cy, maxW, maxH) {
    const b = visibleBox(icon);
    const scale = Math.min(maxW / b.w, maxH / b.h);
    const w = b.w * scale;
    const h = b.h * scale;
    ctx.save();
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(icon, b.x, b.y, b.w, b.h, cx - w / 2, cy - h / 2, w, h);
    ctx.restore();
}

function roundRect(ctx, x, y, w, h, r) {
    const radius = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + radius, y);
    ctx.arcTo(x + w, y, x + w, y + h, radius);
    ctx.arcTo(x + w, y + h, x, y + h, radius);
    ctx.arcTo(x, y + h, x, y, radius);
    ctx.arcTo(x, y, x + w, y, radius);
    ctx.closePath();
}

// Écrit un texte en réduisant la taille s'il est trop long
function fitText(ctx, text, x, y, maxWidth, size, { align = "center", weight = FONT, min = 10 } = {}) {
    let s = size;
    ctx.font = `${s}px "${weight}"`;
    while (s > min && ctx.measureText(text).width > maxWidth) {
        s -= 1;
        ctx.font = `${s}px "${weight}"`;
    }
    let out = text;
    if (ctx.measureText(out).width > maxWidth) {
        while (out.length > 1 && ctx.measureText(`${out}…`).width > maxWidth) out = out.slice(0, -1);
        out = `${out}…`;
    }
    ctx.textAlign = align;
    ctx.textBaseline = "middle";
    ctx.fillText(out, x, y);
}

// Icône manquante : un rond néon avec les initiales
function placeholderIcon(ctx, item, cx, cy, size) {
    const r = size / 2 - 6;
    const g = ctx.createLinearGradient(cx - r, cy - r, cx + r, cy + r);
    g.addColorStop(0, "#ff4fd8");
    g.addColorStop(1, "#2de2ff");
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fillStyle = "rgba(20, 4, 28, 0.85)";
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = g;
    ctx.stroke();
    const initials = item.name.replace(/[^\p{L}\s]/gu, "").split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join("").toUpperCase();
    ctx.fillStyle = "#ffffff";
    fitText(ctx, initials || "?", cx, cy + 1, r * 1.4, 30, { weight: `${FONT} Heavy` });
    ctx.restore();
}

// ---------- Inventaire ----------

// slots : [{ item_id, quantity, item }], weight / maxWeight en grammes
async function renderInventory({ slots, weight, maxWeight }) {
    const bg = await image(path.join(ASSETS, "inventory", "fond.png"));
    const canvas = createCanvas(1200, 700);
    const ctx = canvas.getContext("2d");
    if (bg) ctx.drawImage(bg, 0, 0, 1200, 700);

    // Barre de poids : on repeint l'intérieur (efface un éventuel texte), puis on remplit
    roundRect(ctx, BAR.x, BAR.y, BAR.w, BAR.h, BAR.h / 2);
    ctx.fillStyle = "#3b3240";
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
            g.addColorStop(0, "#ff4fd8");
            g.addColorStop(1, "#2de2ff");
        }
        ctx.save();
        ctx.shadowColor = ratio >= 1 ? "#ff3b5c" : "#ff4fd8";
        ctx.shadowBlur = 12;
        roundRect(ctx, BAR.x, BAR.y, w, BAR.h, BAR.h / 2);
        ctx.fillStyle = g;
        ctx.fill();
        ctx.restore();
    }

    ctx.save();
    ctx.fillStyle = "#ffffff";
    ctx.shadowColor = "rgba(0,0,0,0.8)";
    ctx.shadowBlur = 6;
    fitText(ctx, `${formatWeight(weight).replace(" kg", "")} / ${formatWeight(maxWeight)}`, BAR.x + BAR.w / 2, BAR.y + BAR.h / 2 + 1, 400, 22);
    ctx.restore();

    // Cases
    for (let i = 0; i < Math.min(slots.length, 15); i++) {
        const slot = slots[i];
        const x = CELL.cols[i % 5];
        const y = CELL.rows[Math.floor(i / 5)];
        const cx = x + CELL.w / 2;
        const cy = y + ICON_BOX.cy;

        const icon = await image(path.join(ASSETS, "inventory", "icons", `${baseId(slot.item_id)}.png`));
        if (icon) {
            drawIcon(ctx, icon, cx, cy, ICON_BOX.w, ICON_BOX.h);
        } else {
            placeholderIcon(ctx, slot.item, cx, cy, 96);
        }

        // Nom dans la bande bleue
        ctx.save();
        ctx.fillStyle = "#ffffff";
        ctx.shadowColor = "rgba(0,0,0,0.9)";
        ctx.shadowBlur = 4;
        fitText(ctx, slot.item.name, cx, y + 131, CELL.w - 16, 16);
        ctx.restore();

        // Quantité en haut à gauche (objets empilables seulement)
        if (slot.item.stackable) {
            ctx.save();
            const label = `x${formatCount(slot.quantity)}`;
            ctx.font = `15px "${FONT}"`;
            const tw = Math.min(ctx.measureText(label).width, CELL.w - 30);
            roundRect(ctx, x + 8, y + 8, tw + 14, 24, 12);
            ctx.fillStyle = "rgba(10, 2, 16, 0.75)";
            ctx.fill();
            ctx.lineWidth = 1.5;
            ctx.strokeStyle = "#2de2ff";
            ctx.stroke();
            ctx.fillStyle = "#ffffff";
            fitText(ctx, label, x + 15, y + 21, CELL.w - 30, 15, { align: "left" });
            ctx.restore();
        }
    }

    // WebP : beaucoup plus léger que le PNG (l'image est renvoyée à chaque clic)
    return canvas.encode("webp", 90);
}

// ---------- Papiers ----------

const DOCS = {
    carte_identite: {
        file: "carte_identite.png",
        photo: { x: 75, y: 263, w: 340, h: 382, r: 22 },
        fields: (c) => [
            { text: c.last_name.toUpperCase(), x: 480, y: 335, max: 650 },
            { text: c.first_name, x: 480, y: 453, max: 650 },
            { text: c.nationality, x: 480, y: 565, max: 455 },
            { text: c.sex, x: 1038, y: 565, max: 175 },
            { text: c.birthplace, x: 480, y: 677, max: 620 }
        ]
    },
    permis: {
        file: "permis.png",
        photo: { x: 76, y: 265, w: 341, h: 376, r: 22 },
        fields: (c) => [
            { text: c.last_name.toUpperCase(), x: 490, y: 368, max: 700 },
            { text: c.first_name, x: 490, y: 502, max: 700 },
            { text: `${c.age} ans`, x: 597, y: 598, max: 170 }
        ]
    }
};

// Recadre une photo pour remplir exactement w×h (comme un « cover »)
function drawCover(ctx, img, x, y, w, h) {
    const scale = Math.max(w / img.width, h / img.height);
    const sw = w / scale;
    const sh = h / scale;
    ctx.drawImage(img, (img.width - sw) / 2, (img.height - sh) / 2, sw, sh, x, y, w, h);
}

// Prépare la photo envoyée avec /personnage : recadrée au format de la case, en JPEG
async function preparePhoto(buffer) {
    const img = await loadImage(buffer);
    const canvas = createCanvas(340, 380);
    drawCover(canvas.getContext("2d"), img, 0, 0, 340, 380);
    return canvas.encode("jpeg", 90);
}

// kind : "carte_identite" | "permis" ; character : ligne de la table characters
async function renderDocument(kind, character) {
    const doc = DOCS[kind];
    if (!doc) throw new Error(`Document inconnu : ${kind}`);
    const bg = await image(path.join(ASSETS, "documents", doc.file));
    const W = bg ? bg.width : 1579;
    const H = bg ? bg.height : 996;
    const canvas = createCanvas(W, H);
    const ctx = canvas.getContext("2d");
    if (bg) ctx.drawImage(bg, 0, 0);

    if (character.photo) {
        const photo = await loadImage(Buffer.from(character.photo)).catch(() => null);
        if (photo) {
            const p = doc.photo;
            ctx.save();
            roundRect(ctx, p.x + 2, p.y + 2, p.w - 4, p.h - 4, p.r);
            ctx.clip();
            drawCover(ctx, photo, p.x + 2, p.y + 2, p.w - 4, p.h - 4);
            ctx.restore();
        }
    }

    ctx.fillStyle = "#1b1f4b";
    for (const f of doc.fields(character)) {
        fitText(ctx, String(f.text || ""), f.x, f.y, f.max, 34, { align: "left" });
    }

    // Image plus légère pour Discord
    const out = createCanvas(1000, Math.round(1000 * H / W));
    out.getContext("2d").drawImage(canvas, 0, 0, out.width, out.height);
    return out.encode("webp", 92);
}

// Les outils de dessin servent aussi au stockage des entreprises (src/company/render.js)
module.exports = { renderInventory, renderDocument, preparePhoto, image, drawIcon, roundRect, fitText, placeholderIcon, ASSETS, FONT };
