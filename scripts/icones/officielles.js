// =========================================
// ICÔNES OFFICIELLES : scripts/icones/officielles/<id>.webp → assets/inventory/icons/<id>.png
// -----------------------------------------
//   node scripts/icones/officielles.js              → toutes les icônes officielles
//   node scripts/icones/officielles.js burger pain  → seulement ces objets
// Pour changer une icône : remplace le fichier <id>.webp (fond transparent) et relance le script.
//
// Chaque image est nettoyée puis agrandie pour remplir un carré de 256×256 :
//   1. les trous laissés par le détourage à l'intérieur de l'objet sont rebouchés
//   2. les petits bouts d'une autre image qui traînent à côté sont enlevés
//   3. les bords vides sont coupés, l'objet est centré et mis à la plus grande taille possible
// =========================================

const fs = require("fs");
const path = require("path");
const { createCanvas, loadImage } = require("@napi-rs/canvas");

const SRC = path.join(__dirname, "officielles");
const OUT = path.join(__dirname, "..", "..", "assets", "inventory", "icons");
const SIZE = 256;
const MARGIN = 5;

// Vrais vides de l'objet (un point [x, y] de l'image d'origine dans chaque vide) : à ne pas reboucher
const REAL_HOLES = {
    sac_sport: [[74, 49]],
    canne_peche: [[67, 83]],
    lunettes_soleil: [[60, 62]],
    jeu_cles: [[109, 42]],
    boulonnerie: [[64, 56]],
    carcasse_pistolet: [[78, 74]],
    carcasse_smg: [[80, 76]],
    carcasse_pompe: [[77, 75]],
    viande_mouton: [[99, 52]],
    viande_volaille: [[78, 110]]
};

// Bouts d'une autre image collés à l'objet : contours [x, y] à effacer dans l'image d'origine
const ERASE = {
    fer_traite: [[106, 77], [120, 77], [120, 105], [106, 105]],
    pavot: [[78, 30], [104, 30], [104, 66], [94, 66], [91, 47], [84, 42]]
};

// Objets très fins (batte, queue de billard…) : posés en diagonale, sinon on ne verrait qu'un trait
const DIAGONAL = new Set(["batte", "club_golf", "queue_billard", "machette", "couteau_edc", "cran_arret", "marteau", "cle_serre_tube"]);

// Images déjà bien détourées (armes) : on ne touche pas aux pixels.
// Les autres viennent d'une planche et font 150×150 avec environ 25 px de vide autour.
const needsCleaning = (box, width) => box.x > width * 0.1 && box.y > width * 0.1;

const SOLID = 40; // transparence à partir de laquelle un pixel fait partie de l'objet

function bounds(data, w, h, min = 8) {
    let x0 = w, y0 = h, x1 = -1, y1 = -1;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        if (data[(y * w + x) * 4 + 3] < min) continue;
        x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
    }
    return { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

// Pixels voisins (8 directions)
function around(i, w, h) {
    const x = i % w, y = (i - x) / w;
    const list = [];
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        if ((dx || dy) && x + dx >= 0 && x + dx < w && y + dy >= 0 && y + dy < h) list.push((y + dy) * w + x + dx);
    }
    return list;
}

// Tous les pixels reliés à « starts » qui vérifient « ok »
function flood(starts, ok, w, h) {
    const seen = new Uint8Array(w * h);
    const queue = starts.filter(ok);
    for (const i of queue) seen[i] = 1;
    for (let k = 0; k < queue.length; k++) {
        for (const n of around(queue[k], w, h)) if (!seen[n] && ok(n)) { seen[n] = 1; queue.push(n); }
    }
    return { seen, list: queue };
}

function clean(data, w, h, id) {
    const n = w * h;
    const alpha = (i) => data[i * 4 + 3];

    // Bouts isolés : on garde les morceaux d'au moins 8 % du plus gros
    const done = new Uint8Array(n);
    const pieces = [];
    for (let i = 0; i < n; i++) {
        if (done[i] || alpha(i) < SOLID) continue;
        const piece = flood([i], (p) => alpha(p) >= SOLID, w, h).list;
        for (const p of piece) done[p] = 1;
        pieces.push(piece);
    }
    const biggest = Math.max(...pieces.map((p) => p.length));
    const solid = new Uint8Array(n);
    for (const piece of pieces) if (piece.length >= biggest * 0.08) for (const p of piece) solid[p] = 1;

    // L'extérieur : le vide relié au bord, sans se faufiler par les fentes d'un ou deux pixels
    const nearSolid = (i) => solid[i] || around(i, w, h).some((p) => solid[p]);
    const far = flood([0], (i) => !nearSolid(i), w, h).seen;
    const outside = new Uint8Array(n);
    for (let i = 0; i < n; i++) outside[i] = !solid[i] && (far[i] || around(i, w, h).some((p) => far[p])) ? 1 : 0;
    for (const [x, y] of REAL_HOLES[id] || []) {
        for (const p of flood([y * w + x], (i) => !solid[i] && !outside[i], w, h).list) outside[p] = 1;
    }

    // Trous : chaque pixel vide prend la couleur moyenne de ses voisins, du bord vers le centre
    let holes = [];
    for (let i = 0; i < n; i++) {
        if (outside[i]) data[i * 4 + 3] = 0;
        else if (!solid[i]) holes.push(i);
        // Un pixel à moitié effacé au milieu de l'objet redevient plein
        else if (!around(i, w, h).some((p) => outside[p])) data[i * 4 + 3] = 255;
    }
    while (holes.length) {
        const next = [];
        const filled = [];
        for (const i of holes) {
            const from = around(i, w, h).filter((p) => solid[p]);
            if (!from.length) { next.push(i); continue; }
            for (let c = 0; c < 3; c++) data[i * 4 + c] = Math.round(from.reduce((s, p) => s + data[p * 4 + c], 0) / from.length);
            data[i * 4 + 3] = 255;
            filled.push(i);
        }
        if (!filled.length) break;
        for (const i of filled) solid[i] = 1;
        holes = next;
    }
}

// Objet centré dans un carré de 256×256, à la plus grande taille possible
function fill(canvas, box = bounds(canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height)) {
    const scale = (SIZE - MARGIN * 2) / Math.max(box.w, box.h);
    const out = createCanvas(SIZE, SIZE);
    const ctx = out.getContext("2d");
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(canvas, box.x, box.y, box.w, box.h, (SIZE - box.w * scale) / 2, (SIZE - box.h * scale) / 2, box.w * scale, box.h * scale);
    return out;
}

async function build(id) {
    const img = await loadImage(path.join(SRC, `${id}.webp`));
    let canvas = createCanvas(img.width, img.height);
    let ctx = canvas.getContext("2d");
    ctx.drawImage(img, 0, 0);
    if (ERASE[id]) {
        ctx.save();
        ctx.beginPath();
        ERASE[id].forEach(([x, y]) => ctx.lineTo(x, y));
        ctx.clip();
        ctx.clearRect(0, 0, img.width, img.height);
        ctx.restore();
    }
    let pixels = ctx.getImageData(0, 0, img.width, img.height);
    let box = bounds(pixels.data, img.width, img.height);
    if (needsCleaning(box, img.width)) {
        clean(pixels.data, img.width, img.height, id);
        ctx.putImageData(pixels, 0, 0);
        box = bounds(pixels.data, img.width, img.height);
    }

    if (DIAGONAL.has(id)) {
        const side = Math.ceil(Math.hypot(box.w, box.h)) * 2;
        const turned = createCanvas(side, side);
        ctx = turned.getContext("2d");
        ctx.imageSmoothingQuality = "high";
        ctx.translate(side / 2, side / 2);
        ctx.rotate(-Math.PI / 4);
        ctx.scale(2, 2);
        ctx.drawImage(canvas, box.x, box.y, box.w, box.h, -box.w / 2, -box.h / 2, box.w, box.h);
        canvas = turned;
        pixels = ctx.getImageData(0, 0, side, side);
        box = bounds(pixels.data, side, side);
    }

    fs.writeFileSync(path.join(OUT, `${id}.png`), fill(canvas, box).toBuffer("image/png"));
}

const officialIds = () => fs.readdirSync(SRC).filter((f) => f.endsWith(".webp")).map((f) => f.slice(0, -5)).sort();

async function main() {
    const ids = process.argv.length > 2 ? process.argv.slice(2) : officialIds();
    for (const id of ids) await build(id);
    console.log(`${ids.length} icône(s) officielle(s) écrite(s) dans assets/inventory/icons`);
}

if (require.main === module) main();

module.exports = { officialIds, fill };
