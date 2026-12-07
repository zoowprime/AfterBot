
const {
    SlashCommandBuilder,
    EmbedBuilder,
    MessageFlags
} = require("discord.js");
const ui = require("../utils/embeds");

module.exports = {
    data: new SlashCommandBuilder()
        .setName("kick")
        .setDescription("👢 Expulse un membre du serveur (il pourra revenir)")
        .addUserOption(option =>
            option
                .setName("membre")
                .setDescription("👤 Le membre à expulser")
                .setRequired(true)
        )
        .addStringOption(option =>
            option
                .setName("motif")
                .setDescription("📝 Le motif de l'expulsion (envoyé au membre)")
                .setRequired(true)
        ),

    async execute(interaction) {
        const config = interaction.client.config;

        const user = interaction.options.getUser("membre");
        const motif = interaction.options.getString("motif");

        const membre = await interaction.guild.members.fetch(user.id).catch(() => null);

        if (!membre) {
            return interaction.reply({
                embeds: [ui.error("Ce membre est introuvable sur le serveur.")],
                flags: MessageFlags.Ephemeral
            });
        }

        if (user.bot) {
            return interaction.reply({
                embeds: [ui.error("Cette commande ne peut pas être utilisée sur un bot.")],
                flags: MessageFlags.Ephemeral
            });
        }

        if (!membre.kickable) {
            return interaction.reply({
                embeds: [ui.error("AfterBot ne peut pas expulser ce membre. Vérifie la hiérarchie des rôles.")],
                flags: MessageFlags.Ephemeral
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
                embeds: [ui.success("👢 Membre expulsé", "Le membre a été expulsé du serveur et prévenu en MP si possible.", [
                    { name: "👤 Membre", value: ui.memberLine(user), inline: false },
                    { name: "📝 Motif", value: motif, inline: false }
                ]).setThumbnail(user.displayAvatarURL({ size: 256 }))],
                flags: MessageFlags.Ephemeral
            });

        } catch (error) {
            console.error("Erreur commande /kick :", error);

            if (!interaction.replied && !interaction.deferred) {
                await interaction.reply({
                    embeds: [ui.error("Une erreur est survenue lors de l'expulsion du membre.")],
                    flags: MessageFlags.Ephemeral
                });
            }
        }
    }
};
