
const {
    SlashCommandBuilder,
    EmbedBuilder
} = require("discord.js");

module.exports = {
    data: new SlashCommandBuilder()
        .setName("ban")
        .setDescription("Bannit un membre du serveur.")
        .addUserOption(option =>
            option
                .setName("membre")
                .setDescription("Le membre à bannir.")
                .setRequired(true)
        )
        .addStringOption(option =>
            option
                .setName("motif")
                .setDescription("Le motif du bannissement.")
                .setRequired(true)
        ),

    async execute(interaction) {
        const config = interaction.client.config;

        const user = interaction.options.getUser("membre");
        const motif = interaction.options.getString("motif");

        const membre = await interaction.guild.members.fetch(user.id).catch(() => null);

        if (!membre) {
            return interaction.reply({
                content: "❌ Ce membre est introuvable sur le serveur.",
                ephemeral: true
            });
        }

        if (user.bot) {
            return interaction.reply({
                content: "❌ Cette commande ne peut pas être utilisée sur un bot.",
                ephemeral: true
            });
        }

        if (!membre.bannable) {
            return interaction.reply({
                content: "❌ AfterBot ne peut pas bannir ce membre. Vérifie la hiérarchie des rôles.",
                ephemeral: true
            });
        }

        const embed = new EmbedBuilder()
            .setColor(0x8B0000)
            .setTitle("🔨 Bannissement")
            .setThumbnail(user.displayAvatarURL({ size: 256 }))
            .addFields(
                { name: "👤 Membre", value: `${user} (${user.tag})`, inline: false },
                { name: "📝 Motif", value: motif, inline: false },
                { name: "👮 Staff responsable", value: `${interaction.user}`, inline: false }
            )
            .setFooter({ text: "AfterBot • After Story" })
            .setTimestamp();

        const salonLogs = await interaction.client.channels
            .fetch(config.channels.logs)
            .catch(() => null);

        try {
            // DM avant bannissement
            try {
                const embedDM = EmbedBuilder.from(embed)
                    .setTitle("🔨 Vous avez été banni d'After Story");

                await user.send({ embeds: [embedDM] });
            } catch (error) {
                console.warn(`DM impossible à envoyer à ${user.tag}.`);
            }

            // Logs avant bannissement
            if (salonLogs) {
                await salonLogs.send({ embeds: [embed] });
            }

            // Bannissement
            await interaction.guild.members.ban(user.id, {
                reason: `${motif} | Staff : ${interaction.user.tag}`
            });

            // Confirmation
            await interaction.reply({
                content: `🔨 **${user.tag}** a été banni du serveur.\n📝 Motif : ${motif}`,
                ephemeral: true
            });

        } catch (error) {
            console.error("Erreur commande /ban :", error);

            if (!interaction.replied && !interaction.deferred) {
                await interaction.reply({
                    content: "❌ Une erreur est survenue lors du bannissement du membre.",
                    ephemeral: true
                });
            }
        }
    }
};
