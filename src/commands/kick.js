
const {
    SlashCommandBuilder,
    EmbedBuilder
} = require("discord.js");

module.exports = {
    data: new SlashCommandBuilder()
        .setName("kick")
        .setDescription("Expulse un membre du serveur.")
        .addUserOption(option =>
            option
                .setName("membre")
                .setDescription("Le membre à expulser.")
                .setRequired(true)
        )
        .addStringOption(option =>
            option
                .setName("motif")
                .setDescription("Le motif de l'expulsion.")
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

        if (!membre.kickable) {
            return interaction.reply({
                content: "❌ AfterBot ne peut pas expulser ce membre. Vérifie la hiérarchie des rôles.",
                ephemeral: true
            });
        }

        const embed = new EmbedBuilder()
            .setColor(0x8B0000)
            .setTitle("👢 Expulsion")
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
            // DM avant expulsion
            try {
                const embedDM = EmbedBuilder.from(embed)
                    .setTitle("👢 Vous avez été expulsé d'After Story");

                await user.send({ embeds: [embedDM] });
            } catch (error) {
                console.warn(`DM impossible à envoyer à ${user.tag}.`);
            }

            // Log avant expulsion
            if (salonLogs) {
                await salonLogs.send({ embeds: [embed] });
            }

            // Expulsion
            await membre.kick(motif);

            // Confirmation
            await interaction.reply({
                content: `👢 **${user.tag}** a été expulsé du serveur.\n📝 Motif : ${motif}`,
                ephemeral: true
            });

        } catch (error) {
            console.error("Erreur commande /kick :", error);

            if (!interaction.replied && !interaction.deferred) {
                await interaction.reply({
                    content: "❌ Une erreur est survenue lors de l'expulsion du membre.",
                    ephemeral: true
                });
            }
        }
    }
};
