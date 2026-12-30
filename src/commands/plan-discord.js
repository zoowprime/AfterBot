const { AttachmentBuilder, MessageFlags, PermissionFlagsBits, SlashCommandBuilder } = require("discord.js");
const { snapshot } = require("../plan/snapshot");

module.exports = {
    data: new SlashCommandBuilder()
        .setName("plan-discord")
        .setDescription("🗺️ Donne le plan du serveur (salons, rôles, droits) dans un fichier, sans rien modifier")
        // Visible des administrateurs par défaut ; se change dans Paramètres > Intégrations
        .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),

    async execute(interaction) {
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });
        const plan = await snapshot(interaction.guild, interaction.client.config);
        // Message simple : une carte Discord n'affiche pas un fichier joint
        await interaction.editReply({
            content: "🗺️ Voici le plan du serveur. Rien n'a été modifié. Toi seul vois ce message : enregistre le fichier avant de le fermer.",
            files: [new AttachmentBuilder(Buffer.from(plan, "utf8"), { name: "plan-discord.txt" })]
        });
    }
};
