// =========================================
// DESSIN DES LICENCES MÉDICALES (papier montré comme la carte d'identité)
// -----------------------------------------
// Dessinée entièrement par le code (pas d'image de fond) : carte format
// CB, bandeau du Département de la Santé, photo du personnage, numéro,
// qualification, date, et tampon rouge si la licence est suspendue.
// =========================================

const { createCanvas, loadImage } = require("@napi-rs/canvas");
const { roundRect, fitText, FONT } = require("../inventory/render");

const W = 1600;
const H = 1000;

function drawCover(ctx, img, x, y, w, h) {
    const scale = Math.max(w / img.width, h / img.height);
    const sw = w / scale;
    const sh = h / scale;
    ctx.drawImage(img, (img.width - sw) / 2, (img.height - sh) / 2, sw, sh, x, y, w, h);
}

// Fines vagues de sécurité (comme sur les vrais papiers)
function guilloche(ctx, color) {
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.2;
    for (let i = 0; i < 26; i++) {
        ctx.beginPath();
        for (let x = 0; x <= W; x += 8) {
            const y = 260 + i * 28 + Math.sin(x / 70 + i * 0.6) * 16 + Math.sin(x / 23 + i) * 4;
            if (x === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
        }
        ctx.stroke();
    }
    ctx.restore();
}

// Emblème : croix médicale dans un double cercle
function emblem(ctx, cx, cy, r, color) {
    ctx.save();
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.stroke();
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(cx, cy, r - 12, 0, Math.PI * 2);
    ctx.stroke();
    const a = r * 0.22;
    const b = r * 0.62;
    roundRect(ctx, cx - a, cy - b, a * 2, b * 2, 8);
    ctx.fill();
    roundRect(ctx, cx - b, cy - a, b * 2, a * 2, 8);
    ctx.fill();
    ctx.restore();
}

function label(ctx, text, x, y) {
    ctx.fillStyle = "#5b7a86";
    ctx.font = `24px "${FONT}"`;
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.fillText(text.toUpperCase(), x, y);
}

function value(ctx, text, x, y, max, size = 44) {
    ctx.fillStyle = "#10262f";
    fitText(ctx, String(text || "—"), x, y, max, size, { align: "left", weight: `${FONT} Heavy` });
}

const date = (ms) => new Date(ms).toLocaleDateString("fr-FR", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "Europe/Paris" });

// kind : KINDS.doctor | KINDS.nurse ; licence : ligne medical_licences ; character : ligne characters
async function renderLicence(kind, licence, character) {
    const canvas = createCanvas(W, H);
    const ctx = canvas.getContext("2d");

    // Carte
    ctx.save();
    roundRect(ctx, 0, 0, W, H, 56);
    ctx.clip();
    const bg = ctx.createLinearGradient(0, 0, W, H);
    bg.addColorStop(0, "#f4fbfb");
    bg.addColorStop(1, "#dcefee");
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);
    guilloche(ctx, "rgba(20, 120, 130, 0.10)");
    emblem(ctx, W - 300, H - 330, 230, "rgba(20, 120, 130, 0.07)");

    // Bandeau
    const band = ctx.createLinearGradient(0, 0, W, 0);
    band.addColorStop(0, "#0b4f5c");
    band.addColorStop(1, "#13808c");
    ctx.fillStyle = band;
    ctx.fillRect(0, 0, W, 200);
    ctx.fillStyle = "#e9c46a";
    ctx.fillRect(0, 200, W, 8);
    emblem(ctx, 120, 100, 62, "#ffffff");
    ctx.fillStyle = "#ffffff";
    fitText(ctx, "GOUVERNEMENT · DÉPARTEMENT DE LA SANTÉ", 220, 70, 1300, 30, { align: "left" });
    fitText(ctx, kind.title.toUpperCase(), 220, 138, 1320, 52, { align: "left", weight: `${FONT} Heavy` });

    // Photo
    const P = { x: 90, y: 280, w: 380, h: 470 };
    ctx.fillStyle = "#c9dfe0";
    roundRect(ctx, P.x, P.y, P.w, P.h, 26);
    ctx.fill();
    if (character.photo) {
        const photo = await loadImage(Buffer.from(character.photo)).catch(() => null);
        if (photo) {
            ctx.save();
            roundRect(ctx, P.x, P.y, P.w, P.h, 26);
            ctx.clip();
            drawCover(ctx, photo, P.x, P.y, P.w, P.h);
            ctx.restore();
        }
    }
    ctx.lineWidth = 4;
    ctx.strokeStyle = "#0b4f5c";
    roundRect(ctx, P.x, P.y, P.w, P.h, 26);
    ctx.stroke();

    // Champs
    const X = 540;
    label(ctx, "Nom", X, 300);
    value(ctx, character.last_name.toUpperCase(), X, 350, 960);
    label(ctx, "Prénom", X, 430);
    value(ctx, character.first_name, X, 480, 960);
    label(ctx, "Qualification", X, 560);
    value(ctx, kind.holder, X, 610, 960, 40);
    label(ctx, "Numéro", X, 690);
    value(ctx, licence.number, X, 740, 440, 40);
    label(ctx, "Délivrée le", X + 480, 690);
    value(ctx, date(licence.issued_at), X + 480, 740, 440, 40);

    // Pied
    ctx.fillStyle = "rgba(11, 79, 92, 0.9)";
    ctx.fillRect(0, H - 150, W, 150);
    ctx.fillStyle = "#ffffff";
    fitText(ctx, "Document officiel à présenter à toute réquisition des autorités. Toute falsification est punie par la loi.", 90, H - 100, W - 180, 26, { align: "left" });
    fitText(ctx, "Exercer sans licence valide : exercice illégal de la médecine (amende, saisie, poursuites).", 90, H - 55, W - 180, 24, { align: "left" });
    ctx.restore();

    // Tampon « SUSPENDUE »
    if (licence.status === "suspended") {
        ctx.save();
        ctx.translate(W / 2 + 160, H / 2 + 40);
        ctx.rotate(-0.22);
        ctx.strokeStyle = "rgba(200, 30, 45, 0.85)";
        ctx.fillStyle = "rgba(200, 30, 45, 0.85)";
        ctx.lineWidth = 12;
        roundRect(ctx, -400, -95, 800, 190, 24);
        ctx.stroke();
        ctx.font = `120px "${FONT} Heavy"`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText("SUSPENDUE", 0, 8);
        ctx.restore();
    }

    const out = createCanvas(1000, Math.round(1000 * H / W));
    out.getContext("2d").drawImage(canvas, 0, 0, out.width, out.height);
    return out.encode("webp", 92);
}

module.exports = { renderLicence };
