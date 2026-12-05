// =========================================
// DESSIN DES ÉCRANS DU DISTRIBUTEUR (/atm)
// -----------------------------------------
// Images de base (1642×958) dans assets/atm/ :
//   <thème>_code.png      : clavier du code PIN
//   <thème>_interface.png : solde, historique, boutons
// Thèmes : buckme (violet), pro (rouge/noir), imperial (bleu nuit/or).
// Les variantes pro/imperial sont créées par scripts/atm-themes.js.
// =========================================

const path = require("path");
const { createCanvas, loadImage, GlobalFonts } = require("@napi-rs/canvas");
const { formatMoney } = require("../economy/bank");

const ASSETS = path.join(__dirname, "..", "..", "assets");
const FONT = "AtmFont";
GlobalFonts.registerFromPath(path.join(ASSETS, "fonts", "Inter-Bold.otf"), FONT);
GlobalFonts.registerFromPath(path.join(ASSETS, "fonts", "Inter-ExtraBold.otf"), `${FONT} Heavy`);

const THEMES = {
    buckme: { label: "Buckme", accent: "#d59bff", glow: "#a24dff", plus: "#8ef0b4", minus: "#ff8fa3", muted: "#b9a6cc" },
    pro: { label: "Buckme Pro", accent: "#ff6b78", glow: "#e0142a", plus: "#8ef0b4", minus: "#ff8fa3", muted: "#c9a3a7" },
    imperial: { label: "Buck Me Imperial", accent: "#e3c88c", glow: "#c9a45c", plus: "#b9d6a4", minus: "#e08a7a", muted: "#a9a294" }
};

// Positions sur les images (1642×958)
const DOTS = { xs: [684, 775, 866, 957], y: 333, r: 25 };

const cache = new Map();
function base(theme, screen) {
    const file = path.join(ASSETS, "atm", `${theme}_${screen}.png`);
    if (!cache.has(file)) cache.set(file, loadImage(file));
    return cache.get(file);
}

function text(ctx, value, x, y, { size = 24, color = "#ffffff", align = "left", max = 0, heavy = false } = {}) {
    let s = size;
    const font = () => `${s}px "${heavy ? `${FONT} Heavy` : FONT}"`;
    ctx.font = font();
    while (max && s > 12 && ctx.measureText(value).width > max) {
        s -= 1;
        ctx.font = font();
    }
    let out = String(value);
    if (max && ctx.measureText(out).width > max) {
        while (out.length > 1 && ctx.measureText(`${out}…`).width > max) out = out.slice(0, -1);
        out = `${out}…`;
    }
    ctx.fillStyle = color;
    ctx.textAlign = align;
    ctx.textBaseline = "middle";
    ctx.fillText(out, x, y);
}

const moneyNoSign = (cents) => formatMoney(cents).replace(/\s?\$$/, "");

function dateShort(at) {
    return new Date(at).toLocaleString("fr-FR", {
        day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Paris"
    }).replace(" ", " · ");
}

async function finish(canvas) {
    return canvas.encode("webp", 90);
}

// Écran du code : les ronds se remplissent au fil des chiffres tapés
async function renderPin({ theme = "buckme", filled = 0, message = "", error = false }) {
    const t = THEMES[theme];
    const img = await base(theme, "code");
    const canvas = createCanvas(img.width, img.height);
    const ctx = canvas.getContext("2d");
    ctx.drawImage(img, 0, 0);

    for (let i = 0; i < Math.min(filled, 4); i++) {
        ctx.save();
        ctx.shadowColor = t.glow;
        ctx.shadowBlur = 24;
        ctx.fillStyle = "#ffffff";
        ctx.beginPath();
        ctx.arc(DOTS.xs[i], DOTS.y, DOTS.r - 1, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
    }
    if (message) {
        text(ctx, message, 821, 860, { size: 30, color: error ? t.minus : t.accent, align: "center", max: 1300 });
    }
    return finish(canvas);
}

// Écran du compte : solde, titulaire, numéro, historique, liquide sur soi
async function renderInterface({ theme = "buckme", holder, accountNumber, balance, history = [], cash = 0, message = "", error = false }) {
    const t = THEMES[theme];
    const img = await base(theme, "interface");
    const canvas = createCanvas(img.width, img.height);
    const ctx = canvas.getContext("2d");
    ctx.drawImage(img, 0, 0);

    // En-tête : type de compte + identifiant
    text(ctx, `· ${t.label}`, 218, 158, { size: 26, color: t.accent, max: 180 });
    text(ctx, accountNumber, 1430, 158, { size: 26, color: "#ffffff", max: 190 });

    // Solde
    ctx.save();
    ctx.shadowColor = t.glow;
    ctx.shadowBlur = 18;
    text(ctx, moneyNoSign(balance), 146, 347, { size: 58, heavy: true, max: 480 });
    ctx.restore();
    text(ctx, holder, 92, 440, { size: 24, color: t.muted, max: 540 });

    // Historique (les plus récents en haut)
    if (!history.length) {
        text(ctx, "Aucune opération pour le moment.", 100, 620, { size: 22, color: t.muted });
    }
    history.slice(0, 5).forEach((tx, i) => {
        const y = 610 + i * 55;
        const plus = tx.amount >= 0;
        text(ctx, tx.label, 100, y, { size: 22, max: 330 });
        text(ctx, dateShort(tx.at), 100, y + 22, { size: 16, color: t.muted });
        text(ctx, `${plus ? "+" : "−"} ${formatMoney(Math.abs(tx.amount))}`, 625, y + 8, {
            size: 24, color: plus ? t.plus : t.minus, align: "right", max: 210, heavy: true
        });
    });

    // Bas du panneau de droite : liquide sur soi + dernier message
    text(ctx, `Liquide sur toi : ${formatMoney(cash * 100)}`, 1145, 790, { size: 28, color: "#ffffff", align: "center", max: 820 });
    if (message) {
        text(ctx, message, 1145, 840, { size: 26, color: error ? t.minus : t.plus, align: "center", max: 820 });
    }
    return finish(canvas);
}

module.exports = { THEMES, renderPin, renderInterface };
