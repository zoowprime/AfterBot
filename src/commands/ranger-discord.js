const { MessageFlags, PermissionFlagsBits, SlashCommandBuilder } = require("discord.js");
const { panel } = require("../organisation/view");

module.exports = {
    data: new SlashCommandBuilder()
        .setName("ranger-discord")
        .setDescription("🧹 Montre le rangement prévu du serveur, puis l'applique si tu confirmes")
        // Visible des administrateurs par défaut ; se change dans Paramètres > Intégrations
        .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),

    async execute(interaction) {
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });
        const { message, file } = await panel(interaction.guild);
        await interaction.editReply(message);
        // Une carte Discord n'affiche pas un fichier joint : il part dans un second message privé
        await interaction.followUp({ files: [file], flags: MessageFlags.Ephemeral });
    }
};
