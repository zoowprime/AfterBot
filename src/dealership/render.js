// =========================================
// DESSIN DE LA CARTE GRISE (papier montré comme la carte d'identité)
// -----------------------------------------
// Dessinée entièrement par le code : bandeau de l'État de Leonida, plaque, titulaire,
// véhicule, concessionnaire et date de vente. Le nom du titulaire vient de son personnage.
// =========================================

const { createCanvas } = require("@napi-rs/canvas");
const { roundRect, fitText, FONT } = require("../inventory/render");
const { CATEGORIES } = require("./models");

const W = 1600;
const H = 1000;
const HEAVY = `${FONT} Heavy`;

// Fond de sécurité : vagues croisées
function guilloche(ctx) {
    for (const [color, phase, way] of [["rgba(196, 92, 60, 0.13)", 0, 1], ["rgba(70, 110, 160, 0.12)", 2, -1]]) {
        ctx.strokeStyle = color;
        ctx.lineWidth = 1.3;
        for (let i = 0; i < 34; i++) {
            ctx.beginPath();
            for (let x = 0; x <= W; x += 8) {
                const y = 190 + i * 24 + Math.sin(x / 90 * way + i * 0.4 + phase) * 22;
                if (x === 0) ctx.moveTo(x, y);
                else ctx.lineTo(x, y);
            }
            ctx.stroke();
        }
    }
}

function field(ctx, code, name, text, x, y, max, size = 42) {
    ctx.fillStyle = "#a8553a";
    ctx.font = `24px "${HEAVY}"`;
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.fillText(code, x, y);
    const shift = ctx.measureText(code).width + 14;
    ctx.fillStyle = "#6d6a66";
    ctx.font = `24px "${FONT}"`;
    ctx.fillText(name.toUpperCase(), x + shift, y);
    ctx.fillStyle = "#1d2430";
    fitText(ctx, String(text || "—"), x, y + 46, max, size, { align: "left", weight: HEAVY });
}

function plateBox(ctx, plate, x, y, w, h) {
    ctx.fillStyle = "#ffffff";
    roundRect(ctx, x, y, w, h, 22);
    ctx.fill();
    ctx.lineWidth = 6;
    ctx.strokeStyle = "#1f3d6b";
    ctx.stroke();
    ctx.fillStyle = "#e4663c";
    fitText(ctx, "LEONIDA", x + w / 2, y + 34, w - 60, 30, { weight: HEAVY });
    ctx.fillStyle = "#1f3d6b";
    fitText(ctx, plate, x + w / 2, y + h / 2 + 20, w - 60, 96, { weight: HEAVY });
}

const date = (ms) => new Date(ms).toLocaleDateString("fr-FR", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "Europe/Paris" });

// vehicle : ligne rp_vehicles ; owner : ligne characters du titulaire
async function renderRegistration(vehicle, owner) {
    const canvas = createCanvas(W, H);
    const ctx = canvas.getContext("2d");
    roundRect(ctx, 0, 0, W, H, 40);
    ctx.clip();
    const bg = ctx.createLinearGradient(0, 0, W, H);
    bg.addColorStop(0, "#fbf3ea");
    bg.addColorStop(1, "#f0dfd0");
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);
    guilloche(ctx);

    // Bandeau
    const band = ctx.createLinearGradient(0, 0, W, 0);
    band.addColorStop(0, "#1f3d6b");
    band.addColorStop(1, "#3c6aa8");
    ctx.fillStyle = band;
    ctx.fillRect(0, 0, W, 170);
    ctx.fillStyle = "#e4663c";
    ctx.fillRect(0, 170, W, 8);
    ctx.fillStyle = "#ffffff";
    fitText(ctx, "ÉTAT DE LEONIDA · DÉPARTEMENT DES VÉHICULES", 80, 58, 1440, 30, { align: "left" });
    fitText(ctx, "CERTIFICAT D'IMMATRICULATION", 80, 116, 1440, 54, { align: "left", weight: HEAVY });

    plateBox(ctx, vehicle.plate, 80, 230, 560, 210);
    field(ctx, "C.1", "Titulaire", `${owner.last_name.toUpperCase()} ${owner.first_name}`, 720, 260, 800, 50);
    field(ctx, "B", "Date de vente", date(vehicle.sold_at), 720, 380, 380);
    field(ctx, "A", "N° de dossier", `VC-${String(vehicle.id).padStart(6, "0")}`, 1140, 380, 380);

    ctx.fillStyle = "rgba(31, 61, 107, 0.25)";
    ctx.fillRect(80, 490, W - 160, 3);

    field(ctx, "D.1", "Véhicule", vehicle.model_name, 80, 545, 860, 50);
    field(ctx, "J", "Genre", CATEGORIES.find((c) => c.id === vehicle.category)?.name || "Autres", 1000, 545, 520);
    field(ctx, "R", "Couleur", vehicle.color, 80, 675, 860);
    field(ctx, "Z", "Vendu par", vehicle.company_name, 1000, 675, 520);

    // Pied
    ctx.fillStyle = "#1f3d6b";
    ctx.fillRect(0, H - 170, W, 170);
    ctx.fillStyle = "#ffffff";
    fitText(ctx, "À présenter avec le permis de conduire à toute demande des forces de l'ordre.", 80, H - 112, W - 160, 28, { align: "left" });
    fitText(ctx, "Document personnel : il ne se cède pas. Toute falsification est punie par la loi.", 80, H - 62, W - 160, 26, { align: "left" });

    const out = createCanvas(1000, Math.round(1000 * H / W));
    out.getContext("2d").drawImage(canvas, 0, 0, out.width, out.height);
    return out.encode("webp", 92);
}

module.exports = { renderRegistration };
