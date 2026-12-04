const { SlashCommandBuilder, AttachmentBuilder, MessageFlags } = require("discord.js");
const inv = require("../inventory/inventory");
const { renderDocument, preparePhoto } = require("../inventory/render");
const ui = require("../utils/embeds");

// /personnage : crée le personnage RP, une seule fois (le staff peut le réinitialiser).
// Le bot dessine la carte d'identité et le permis et les range dans l'inventaire.
// Qui peut l'utiliser : réglé dans Discord (Paramètres du serveur > Intégrations).

const PHOTO_MAX = 8 * 1024 * 1024;
const clean = (text) => String(text || "").replace(/\s+/g, " ").trim();
const capitalize = (text) => { const t = clean(text); return t.charAt(0).toUpperCase() + t.slice(1); };

module.exports = {
    data: new SlashCommandBuilder()
        .setName("personnage")
        .setDescription("🪪 Crée ton personnage : carte d'identité et permis de conduire (une seule fois)")
        .addStringOption(o => o.setName("prenom").setDescription("👤 Prénom de ton personnage").setRequired(true).setMinLength(2).setMaxLength(20))
        .addStringOption(o => o.setName("nom").setDescription("👤 Nom de ton personnage").setRequired(true).setMinLength(2).setMaxLength(20))
        .addStringOption(o => o.setName("sexe").setDescription("⚧️ Sexe").setRequired(true)
            .addChoices({ name: "Homme", value: "Homme" }, { name: "Femme", value: "Femme" }))
        .addIntegerOption(o => o.setName("age").setDescription("🎂 Âge (affiché sur le permis)").setRequired(true).setMinValue(18).setMaxValue(99))
        .addStringOption(o => o.setName("nationalite").setDescription("🌎 Nationalité (ex. Américaine)").setRequired(true).setMinLength(2).setMaxLength(24))
        .addStringOption(o => o.setName("lieu_naissance").setDescription("📍 Lieu de naissance (ex. Vice City)").setRequired(true).setMinLength(2).setMaxLength(30))
        .addAttachmentOption(o => o.setName("photo").setDescription("📸 Photo de ton personnage (image)").setRequired(true)),

    async execute(interaction) {
        const user = interaction.user;
        if (inv.getCharacter(user.id)) {
            return ui.replyPrivate(interaction, ui.error("Tu as déjà créé ton personnage. Seul le staff peut le réinitialiser."));
        }

        const attachment = interaction.options.getAttachment("photo");
        if (!attachment?.contentType?.startsWith("image/") || attachment.size > PHOTO_MAX) {
            return ui.replyPrivate(interaction, ui.error("La photo doit être une image (PNG, JPG ou WebP) de 8 Mo maximum."));
        }

        await interaction.deferReply({ flags: MessageFlags.Ephemeral });

        let photo;
        try {
            const response = await fetch(attachment.url);
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            photo = await preparePhoto(Buffer.from(await response.arrayBuffer()));
        } catch {
            return interaction.editReply({ embeds: [ui.error("Impossible de lire ta photo. Essaie avec une autre image (PNG ou JPG).")] });
        }

        let character;
        try {
            character = inv.createCharacter({
                discordId: user.id,
                firstName: capitalize(interaction.options.getString("prenom")),
                lastName: capitalize(interaction.options.getString("nom")),
                nationality: capitalize(interaction.options.getString("nationalite")),
                sex: interaction.options.getString("sexe"),
                birthplace: capitalize(interaction.options.getString("lieu_naissance")),
                age: interaction.options.getInteger("age"),
                photo
            });
        } catch (error) {
            if (error instanceof inv.InventoryError) return interaction.editReply({ embeds: [ui.error(error.message)] });
            throw error;
        }

        const idCard = new AttachmentBuilder(await renderDocument("carte_identite", character), { name: "carte_identite.webp" });
        const licence = new AttachmentBuilder(await renderDocument("permis", character), { name: "permis.webp" });

        const fields = [
            { name: "🪪 Identité", value: inv.fullName(character), inline: true },
            { name: "⚧️ Sexe", value: character.sex, inline: true },
            { name: "🎂 Âge", value: `${character.age} ans`, inline: true },
            { name: "🌎 Nationalité", value: character.nationality, inline: true },
            { name: "📍 Lieu de naissance", value: character.birthplace, inline: true }
        ];

        await interaction.editReply({
            embeds: [
                ui.success(
                    "🪪 Ton personnage est créé !",
                    "Ta **carte d'identité** et ton **permis** sont dans ton inventaire (`/inventaire`). Tu peux maintenant faire `/telephone`.",
                    fields
                ).setImage("attachment://carte_identite.webp"),
                ui.success("🚗 Permis de conduire").setImage("attachment://permis.webp")
            ],
            files: [idCard, licence]
        });

        await ui.sendLog(interaction.client, ui.logEmbed({
            title: "🪪 Nouveau personnage",
            member: user,
            fields
        }).setImage("attachment://carte_identite.webp"), {
            files: [new AttachmentBuilder(await renderDocument("carte_identite", character), { name: "carte_identite.webp" })]
        });
    }
};
