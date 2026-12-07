// =========================================
// CRÉATION DU PERSONNAGE — partagée par /personnage (Discord) et le panel
// -----------------------------------------
// Mêmes champs, mêmes limites, même règle « une seule fois » (le staff peut
// réinitialiser), mêmes images (assets/documents/carte_identite.png et permis.png).
// =========================================

const { AttachmentBuilder } = require("discord.js");
const inv = require("./inventory");
const { renderDocument, preparePhoto } = require("./render");
const ui = require("../utils/embeds");

const PHOTO_MAX = 8 * 1024 * 1024;
const SEXES = ["Homme", "Femme"];

// Limites des champs (les options de /personnage utilisent les mêmes)
const LIMITS = {
    firstName: { min: 2, max: 20, label: "Le prénom" },
    lastName: { min: 2, max: 20, label: "Le nom" },
    nationality: { min: 2, max: 24, label: "La nationalité" },
    birthplace: { min: 2, max: 30, label: "Le lieu de naissance" },
    age: { min: 18, max: 99 }
};

const clean = (text) => String(text ?? "").replace(/\s+/g, " ").trim();
const capitalize = (text) => { const t = clean(text); return t.charAt(0).toUpperCase() + t.slice(1); };

// Vérifie et met en forme les champs. Lance une InventoryError lisible par le joueur.
function cleanInput(raw = {}) {
    const out = {};
    for (const key of ["firstName", "lastName", "nationality", "birthplace"]) {
        const value = capitalize(raw[key]);
        const { min, max, label } = LIMITS[key];
        if (value.length < min || value.length > max) {
            throw new inv.InventoryError(`${label} doit faire entre ${min} et ${max} caractères.`);
        }
        out[key] = value;
    }
    if (!SEXES.includes(raw.sex)) throw new inv.InventoryError("Choisis le sexe : Homme ou Femme.");
    out.sex = raw.sex;
    const age = Number(raw.age);
    if (!Number.isInteger(age) || age < LIMITS.age.min || age > LIMITS.age.max) {
        throw new inv.InventoryError(`L'âge doit être entre ${LIMITS.age.min} et ${LIMITS.age.max} ans.`);
    }
    out.age = age;
    return out;
}

// Photo envoyée (Buffer) => photo recadrée au format des papiers
async function photoFromBuffer(buffer) {
    if (!buffer?.length || buffer.length > PHOTO_MAX) {
        throw new inv.InventoryError("La photo doit être une image (PNG, JPG ou WebP) de 8 Mo maximum.");
    }
    try {
        return await preparePhoto(buffer);
    } catch {
        throw new inv.InventoryError("Impossible de lire ta photo. Essaie avec une autre image (PNG ou JPG).");
    }
}

// Ligne « characters » (comme en base), pour dessiner un aperçu sans rien enregistrer
const asRow = (input, photo) => ({
    first_name: input.firstName,
    last_name: input.lastName,
    nationality: input.nationality,
    sex: input.sex,
    birthplace: input.birthplace,
    age: input.age,
    photo
});

// Carte d'identité et permis (WebP) d'un personnage (ligne de la base ou aperçu)
async function renderDocuments(character) {
    const [idCard, licence] = await Promise.all([
        renderDocument("carte_identite", character),
        renderDocument("permis", character)
    ]);
    return { idCard, licence };
}

// Aperçu : les vraies images, sans créer le personnage
async function previewCharacter({ input, photoBuffer }) {
    const fields = cleanInput(input);
    const photo = photoBuffer ? await photoFromBuffer(photoBuffer) : null;
    return renderDocuments(asRow(fields, photo));
}

// Crée le personnage (une seule fois) avec sa carte d'identité et son permis
async function createCharacter({ discordId, input, photoBuffer }) {
    const fields = cleanInput(input);
    if (inv.getCharacter(discordId)) {
        throw new inv.InventoryError("Tu as déjà créé ton personnage. Seul le staff peut le réinitialiser.");
    }
    const photo = await photoFromBuffer(photoBuffer);
    return inv.createCharacter({ discordId, ...fields, photo });
}

// Champs affichés dans Discord (réponse et log)
function characterFields(character) {
    return [
        { name: "🪪 Identité", value: inv.fullName(character), inline: true },
        { name: "⚧️ Sexe", value: character.sex, inline: true },
        { name: "🎂 Âge", value: `${character.age} ans`, inline: true },
        { name: "🌎 Nationalité", value: character.nationality, inline: true },
        { name: "📍 Lieu de naissance", value: character.birthplace, inline: true }
    ];
}

// Log « Nouveau personnage » dans le salon staff (member : utilisateur Discord, si connu)
async function logNewCharacter(client, { member, character, source }) {
    const fields = characterFields(character);
    if (source) fields.push({ name: "🧭 Créé depuis", value: source, inline: true });
    await ui.sendLog(client, ui.logEmbed({
        title: "🪪 Nouveau personnage",
        member,
        fields
    }).setImage("attachment://carte_identite.webp"), {
        files: [new AttachmentBuilder(await renderDocument("carte_identite", character), { name: "carte_identite.webp" })]
    });
}

module.exports = {
    PHOTO_MAX,
    LIMITS,
    SEXES,
    cleanInput,
    photoFromBuffer,
    renderDocuments,
    previewCharacter,
    createCharacter,
    characterFields,
    logNewCharacter
};
