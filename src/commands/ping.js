const { SlashCommandBuilder } = require("discord.js");

module.exports = {
    data: new SlashCommandBuilder()
        .setName("ping")
        .setDescription("Vérifie si AfterBot fonctionne."),

    async execute(interaction) {
        const latency = interaction.client.ws.ping;

        await interaction.reply({
            content: `🏓 Pong ! AfterBot répond en **${latency}ms**.`,
            ephemeral: true
        });
    }
};