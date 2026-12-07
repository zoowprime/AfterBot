const { SlashCommandBuilder, AttachmentBuilder, MessageFlags } = require("discord.js");
const inv = require("../inventory/inventory");
const characters = require("../inventory/characterService");
const ui = require("../utils/embeds");

// /personnage : crée le personnage RP, une seule fois (le staff peut le réinitialiser).
// Le bot dessine la carte d'identité et le permis et les range dans l'inventaire.
// Même création que dans le panel After Story (src/inventory/characterService.js).
// Qui peut l'utiliser : réglé dans Discord (Paramètres du serveur > Intégrations).

const L = characters.LIMITS;

module.exports = {
    data: new SlashCommandBuilder()
        .setName("personnage")
        .setDescription("🪪 Crée ton personnage : carte d'identité et permis de conduire (une seule fois)")
        .addStringOption(o => o.setName("prenom").setDescription("👤 Prénom de ton personnage").setRequired(true).setMinLength(L.firstName.min).setMaxLength(L.firstName.max))
        .addStringOption(o => o.setName("nom").setDescription("👤 Nom de ton personnage").setRequired(true).setMinLength(L.lastName.min).setMaxLength(L.lastName.max))
        .addStringOption(o => o.setName("sexe").setDescription("⚧️ Sexe").setRequired(true)
            .addChoices(...characters.SEXES.map((s) => ({ name: s, value: s }))))
        .addIntegerOption(o => o.setName("age").setDescription("🎂 Âge (affiché sur le permis)").setRequired(true).setMinValue(L.age.min).setMaxValue(L.age.max))
        .addStringOption(o => o.setName("nationalite").setDescription("🌎 Nationalité (ex. Américaine)").setRequired(true).setMinLength(L.nationality.min).setMaxLength(L.nationality.max))
        .addStringOption(o => o.setName("lieu_naissance").setDescription("📍 Lieu de naissance (ex. Vice City)").setRequired(true).setMinLength(L.birthplace.min).setMaxLength(L.birthplace.max))
        .addAttachmentOption(o => o.setName("photo").setDescription("📸 Photo de ton personnage (image)").setRequired(true)),

    async execute(interaction) {
        const user = interaction.user;
        if (inv.getCharacter(user.id)) {
            return ui.replyPrivate(interaction, ui.error("Tu as déjà créé ton personnage. Seul le staff peut le réinitialiser."));
        }

        const attachment = interaction.options.getAttachment("photo");
        if (!attachment?.contentType?.startsWith("image/") || attachment.size > characters.PHOTO_MAX) {
            return ui.replyPrivate(interaction, ui.error("La photo doit être une image (PNG, JPG ou WebP) de 8 Mo maximum."));
        }

        await interaction.deferReply({ flags: MessageFlags.Ephemeral });

        let photoBuffer;
        try {
            const response = await fetch(attachment.url);
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            photoBuffer = Buffer.from(await response.arrayBuffer());
        } catch {
            return interaction.editReply({ embeds: [ui.error("Impossible de lire ta photo. Essaie avec une autre image (PNG ou JPG).")] });
        }

        let character;
        try {
            character = await characters.createCharacter({
                discordId: user.id,
                input: {
                    firstName: interaction.options.getString("prenom"),
                    lastName: interaction.options.getString("nom"),
                    nationality: interaction.options.getString("nationalite"),
                    sex: interaction.options.getString("sexe"),
                    birthplace: interaction.options.getString("lieu_naissance"),
                    age: interaction.options.getInteger("age")
                },
                photoBuffer
            });
        } catch (error) {
            if (error instanceof inv.InventoryError) return interaction.editReply({ embeds: [ui.error(error.message)] });
            throw error;
        }

        const docs = await characters.renderDocuments(character);
        const idCard = new AttachmentBuilder(docs.idCard, { name: "carte_identite.webp" });
        const licence = new AttachmentBuilder(docs.licence, { name: "permis.webp" });

        await interaction.editReply({
            embeds: [
                ui.success(
                    "🪪 Ton personnage est créé !",
                    "Ta **carte d'identité** et ton **permis** sont dans ton inventaire (`/inventaire`). Tu peux maintenant faire `/telephone`.",
                    characters.characterFields(character)
                ).setImage("attachment://carte_identite.webp"),
                ui.success("🚗 Permis de conduire").setImage("attachment://permis.webp")
            ],
            files: [idCard, licence]
        });

        await characters.logNewCharacter(interaction.client, { member: user, character });
    }
};
