// =========================================
// FABRIQUE LES IMAGES ANIMÉES (tickets, règlement)
// -----------------------------------------
// node scripts/bannieres-animees.js tickets      (il faut Python avec Pillow)
// node scripts/bannieres-animees.js reglement
// Les fonds du panel (assets/fonds) défilent en fondu, comme sur le panel.
// Résultat (« out » ci-dessous) à garder dans le dépôt.
// =========================================

const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFileSync } = require("child_process");
const { createCanvas } = require("@napi-rs/canvas");
const { SCENES, drawBackdrop, drawNeon } = require("../src/visuals/scene");
const { W, drawText } = require("../src/visuals/banners");

const H = 450;
const HOLD = 4.5;        // secondes par image
const FADE_FRAMES = 14;  // images du fondu
const FADE_STEP = 0.08;  // secondes entre deux images du fondu
const ORDER = [2, 4, 6, 5, 3, 1];

const ROOT = path.join(__dirname, "..");
const BANNERS = {
    tickets: {
        out: path.join(ROOT, "assets", "tickets", "accueil.webp"),
        text: { kicker: "ASSISTANCE", title: "On est là pour toi", subtitle: "Choisis ton motif, l'équipe s'occupe du reste." }
    },
    reglement: {
        out: path.join(ROOT, "reglement", "images", "vision.webp"),
        text: { kicker: "BIENVENUE", title: "Notre vision du Roleplay", subtitle: "Écrivez votre histoire, laissez les autres écrire la leur." }
    }
};
const NAME = process.argv[2];
if (!BANNERS[NAME]) {
    console.error(`Usage : node scripts/bannieres-animees.js ${Object.keys(BANNERS).join(" | ")}`);
    process.exit(1);
}
const OUT = BANNERS[NAME].out;

async function slide(scene) {
    const canvas = createCanvas(W, H);
    const ctx = canvas.getContext("2d");
    await drawBackdrop(ctx, SCENES[scene], { width: W, height: H, imageWidth: 1125 });
    drawNeon(ctx, { width: W, height: H, thickness: 8 });
    await drawText(ctx, { height: H, ...BANNERS[NAME].text, maxWidth: 560, from: 84 });
    return canvas;
}

async function main() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), `${NAME}-`));
    const slides = [];
    for (const scene of ORDER) slides.push(await slide(scene));

    const list = [];
    const mix = createCanvas(W, H);
    const ctx = mix.getContext("2d");
    const add = (seconds) => {
        const file = path.join(dir, `${String(list.length).padStart(4, "0")}.png`);
        fs.writeFileSync(file, mix.toBuffer("image/png"));
        list.push({ file, seconds });
    };
    slides.forEach((from, i) => {
        const to = slides[(i + 1) % slides.length];
        for (let step = 0; step <= FADE_FRAMES; step += 1) {
            const t = step / (FADE_FRAMES + 1);
            ctx.globalAlpha = 1;
            ctx.drawImage(from, 0, 0);
            ctx.globalAlpha = t * t * (3 - 2 * t);
            ctx.drawImage(to, 0, 0);
            add(step === 0 ? HOLD : FADE_STEP);
        }
    });

    // Chaque image est enregistrée en entier (kmax=1) : sinon des morceaux de l'ancien fond restent visibles
    const plan = path.join(dir, "plan.json");
    fs.writeFileSync(plan, JSON.stringify(list.map((f) => [f.file, Math.round(f.seconds * 1000)])));
    fs.mkdirSync(path.dirname(OUT), { recursive: true });
    execFileSync("python3", ["-c", `
import json, sys
from PIL import Image
plan = json.load(open(sys.argv[1]))
frames = [Image.open(f).convert("RGB") for f, _ in plan]
frames[0].save(sys.argv[2], save_all=True, append_images=frames[1:], duration=[ms for _, ms in plan], loop=0, quality=80, method=4, kmin=0, kmax=1)
`, plan, OUT], { stdio: "inherit" });
    fs.rmSync(dir, { recursive: true });
    console.log(`✅ ${OUT} : ${list.length} images, ${(fs.statSync(OUT).size / 1e6).toFixed(2)} Mo`);
}

main();
