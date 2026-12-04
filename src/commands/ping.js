const { SlashCommandBuilder } = require("discord.js");
const ui = require("../utils/embeds");

module.exports = {
    data: new SlashCommandBuilder()
        .setName("ping")
        .setDescription("🏓 Vérifie qu'AfterBot répond et affiche sa latence"),

    async execute(interaction) {
        const latency = interaction.client.ws.ping;

        await ui.replyPrivate(interaction, ui.success(
            "🏓 Pong !",
            "AfterBot est en ligne.",
            [{ name: "📡 Latence", value: latency >= 0 ? `**${latency} ms**` : "En cours de mesure…", inline: true }]
        ));
    }
};
