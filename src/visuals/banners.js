// =========================================
// BANDEAUX DES MESSAGES DU BOT
// -----------------------------------------
// themeBanner  : bandeau fin des messages privés, un par thème
// ticketBanner : en haut de chaque ticket, un par motif
// avatarBanner : arrivée, départ et whitelist, avec l'avatar du joueur
// sessionBanner : annonce de /session, avec la date et l'heure
// ruleBanner   : en haut de chaque règle du règlement
// Les bandeaux animés des tickets et du règlement sont déjà prêts dans assets/
// (fabriqués par scripts/bannieres-animees.js).
// =========================================

const { createCanvas, loadImage } = require("@napi-rs/canvas");
const { FONT, HEAVY, SCENES, picture, fitTitle, drawBackdrop, drawNeon, drawTitle } = require("./scene");
const { THEMES } = require("./themes");

const W = 1200;
const LEFT = 60;

const hex = (color) => `#${color.toString(16).padStart(6, "0")}`;

// Logo, « AFTER STORY · … », titre et phrase
async function drawText(ctx, { height: H, kicker, title, subtitle, accent = "#FF8AC2", left = LEFT, maxWidth = 640, from = 76 }) {
    const { size, lines } = fitTitle(ctx, title, { maxWidth, from, to: 34 });
    const titleHeight = lines.length * size * 1.08;
    const total = 54 + 14 + titleHeight + (subtitle ? 46 : 0);
    let y = (H - 8 - total) / 2;

    ctx.textBaseline = "alphabetic";
    ctx.drawImage(await picture("logo.png"), left - 10, y - 6, 62, 62);
    ctx.font = `24px "${HEAVY}"`;
    ctx.letterSpacing = "4px";
    ctx.fillStyle = "#FFFFFF";
    ctx.fillText("AFTER STORY", left + 62, y + 34);
    const brand = ctx.measureText("AFTER STORY").width;
    ctx.fillStyle = accent;
    ctx.fillText(kicker, left + 62 + brand + 18, y + 34);
    ctx.letterSpacing = "0px";

    y += 54 + 14;
    drawTitle(ctx, lines, { x: left, size, baseline: y + size * 0.88 });
    if (subtitle) {
        ctx.font = `26px "${FONT}"`;
        ctx.fillStyle = "rgba(255, 255, 255, 0.8)";
        ctx.fillText(subtitle, left, y + titleHeight + 36);
    }
}

async function draw({ height, scene, imageWidth, accent, ...text }) {
    const canvas = createCanvas(W, height);
    const ctx = canvas.getContext("2d");
    await drawBackdrop(ctx, SCENES[scene], { width: W, height, imageWidth });
    drawNeon(ctx, { width: W, height, thickness: 8, colors: ["#FF5FA2", accent] });
    await drawText(ctx, { height, accent, ...text });
    return { canvas, ctx };
}

// Ces images ne changent jamais : dessinées une seule fois
const cache = new Map();
function once(key, make) {
    if (!cache.has(key)) {
        cache.set(key, make().catch((error) => {
            cache.delete(key);
            throw error;
        }));
    }
    return cache.get(key);
}

function themeBanner(name) {
    const theme = THEMES[name] || THEMES.after;
    return once(`theme:${name}`, async () => {
        const { canvas } = await draw({
            height: 260, imageWidth: 960, scene: theme.scene,
            accent: hex(theme.color), kicker: theme.kicker, title: theme.label, from: 64
        });
        return canvas.encode("jpeg", 88);
    });
}

function ticketBanner(type) {
    return once(`ticket:${type.id}`, async () => {
        const { canvas } = await draw({
            height: 360, imageWidth: 1100, scene: type.scene,
            accent: hex(type.color), kicker: "TICKET", title: type.name, subtitle: type.tagline
        });
        return canvas.encode("jpeg", 88);
    });
}

// Annonce d'une session : la date en grand, l'heure dessous
function sessionBanner({ color, kicker, title, subtitle }) {
    return once(`session:${kicker}:${title}:${subtitle}`, async () => {
        const { canvas } = await draw({
            height: 360, imageWidth: 1100, scene: 5, accent: hex(color), kicker, title, subtitle
        });
        return canvas.encode("jpeg", 88);
    });
}

async function ruleBanner({ scene, color, kicker, title }) {
    const { canvas } = await draw({
        height: 270, imageWidth: 980, scene, accent: color, kicker, title, from: 64, maxWidth: 660
    });
    return canvas.encode("jpeg", 88);
}

// Pseudo affichable : la police n'a ni emojis ni lettres décorées (𝓛𝓮𝓷𝔃𝓸 devient Lenzo)
function readableName(...names) {
    for (const name of names) {
        const clean = String(name || "").normalize("NFKC")
            .replace(/[^\p{Script=Latin}\p{Script=Cyrillic}\p{Script=Greek}0-9 ._'’-]/gu, " ")
            .replace(/\s+/g, " ").trim();
        if (/[\p{L}0-9]/u.test(clean)) return clean;
    }
    return "Joueur";
}

async function avatarBanner({ scene, color, kicker, title, subtitle, avatarUrl }) {
    const height = 400;
    const size = 200;
    const { canvas, ctx } = await draw({
        height, imageWidth: 1150, scene, accent: hex(color), kicker, title, subtitle,
        left: LEFT + size + 44, maxWidth: 440, from: 64
    });
    const cx = LEFT + size / 2;
    const cy = (height - 8) / 2;
    const avatar = avatarUrl ? await loadImage(avatarUrl).catch(() => null) : null;
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, size / 2, 0, Math.PI * 2);
    ctx.clip();
    if (avatar) ctx.drawImage(avatar, cx - size / 2, cy - size / 2, size, size);
    else {
        ctx.fillStyle = "#2A1546";
        ctx.fill();
        ctx.drawImage(await picture("logo.png"), cx - 80, cy - 80, 160, 160);
    }
    ctx.restore();
    const ring = ctx.createLinearGradient(cx - size / 2, cy - size / 2, cx + size / 2, cy + size / 2);
    ring.addColorStop(0, "#FF5FA2");
    ring.addColorStop(1, hex(color));
    ctx.beginPath();
    ctx.arc(cx, cy, size / 2 + 5, 0, Math.PI * 2);
    ctx.lineWidth = 7;
    ctx.strokeStyle = ring;
    ctx.stroke();
    return canvas.encode("jpeg", 90);
}

module.exports = { W, drawText, themeBanner, ticketBanner, sessionBanner, ruleBanner, avatarBanner, readableName };
