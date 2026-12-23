// =========================================
// Génère les icônes de l'inventaire : assets/inventory/icons/<id>.png (256×256, fond transparent)
// -----------------------------------------
//   node scripts/icones/build.js                 → tous les dessins (sauf les icônes officielles)
//   node scripts/icones/build.js klose_k17 pain  → seulement ces objets
//   node scripts/icones/build.js --planche x.png → écrit aussi une planche d'aperçu
// Les dessins sont dans scripts/icones/items/*.js (un fichier par famille d'objets).
// =========================================

const fs = require("fs");
const path = require("path");
const { createCanvas, GlobalFonts } = require("@napi-rs/canvas");
const { renderIcon } = require("./lib");
const { officialIds, fill } = require("./officielles");

const ROOT = path.join(__dirname, "..", "..");
const OUT = path.join(ROOT, "assets", "inventory", "icons");

function loadDefs() {
    const dir = path.join(__dirname, "items");
    const defs = {};
    for (const f of fs.readdirSync(dir).filter((f) => f.endsWith(".js")).sort()) {
        const mod = require(path.join(dir, f));
        for (const [id, def] of Object.entries(mod)) {
            if (defs[id]) throw new Error(`Icône en double : ${id} (${f})`);
            defs[id] = def;
        }
    }
    return defs;
}

function main() {
    const args = process.argv.slice(2);
    let planche = null;
    const i = args.indexOf("--planche");
    if (i >= 0) {
        planche = args[i + 1];
        args.splice(i, 2);
    }
    const defs = loadDefs();
    // Une icône officielle (scripts/icones/officielles/) n'est jamais remplacée par un dessin
    const official = new Set(officialIds());
    const ids = (args.length ? args : Object.keys(defs)).filter((id) => !official.has(id));
    const rendered = [];
    for (const id of ids) {
        if (!defs[id]) throw new Error(`Pas de dessin pour : ${id}`);
        const canvas = fill(renderIcon(defs[id]));
        fs.writeFileSync(path.join(OUT, `${id}.png`), canvas.toBuffer("image/png"));
        rendered.push({ id, canvas });
    }
    console.log(`${rendered.length} icône(s) écrite(s) dans assets/inventory/icons`);
    if (planche) writeSheet(rendered, planche);
}

// Planche d'aperçu : chaque icône sur un fond sombre (comme dans l'inventaire) avec son id
function writeSheet(items, file) {
    const fontPath = path.join(ROOT, "assets", "fonts", "Inter-Bold.otf");
    if (fs.existsSync(fontPath)) GlobalFonts.registerFromPath(fontPath, "InterIcon");
    const cell = 150;
    const cols = Math.min(8, items.length);
    const rows = Math.ceil(items.length / cols);
    const c = createCanvas(cols * cell, rows * cell);
    const ctx = c.getContext("2d");
    ctx.fillStyle = "#14101c";
    ctx.fillRect(0, 0, c.width, c.height);
    items.forEach(({ id, canvas }, k) => {
        const x = (k % cols) * cell;
        const y = Math.floor(k / cols) * cell;
        const g = ctx.createLinearGradient(0, y, 0, y + cell);
        g.addColorStop(0, "#3a3540");
        g.addColorStop(1, "#1d1922");
        ctx.fillStyle = g;
        ctx.fillRect(x + 4, y + 4, cell - 8, cell - 8);
        ctx.drawImage(canvas, x + 15, y + 8, 120, 120);
        ctx.fillStyle = "#cfd3da";
        ctx.font = "11px InterIcon";
        ctx.textAlign = "center";
        ctx.fillText(id, x + cell / 2, y + cell - 10);
    });
    fs.writeFileSync(file, c.toBuffer("image/png"));
    console.log(`Planche : ${file}`);
}

main();
