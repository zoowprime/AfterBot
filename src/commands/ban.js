
const {
    SlashCommandBuilder,
    EmbedBuilder,
    MessageFlags
} = require("discord.js");
const ui = require("../utils/embeds");

module.exports = {
    data: new SlashCommandBuilder()
        .setName("ban")
        .setDescription("🔨 Bannit définitivement un membre du serveur")
        .addUserOption(option =>
            option
                .setName("membre")
                .setDescription("👤 Le membre à bannir")
                .setRequired(true)
        )
        .addStringOption(option =>
            option
                .setName("motif")
                .setDescription("📝 Le motif du bannissement (envoyé au membre)")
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

        if (!membre.bannable) {
            return interaction.reply({
                embeds: [ui.error("AfterBot ne peut pas bannir ce membre. Vérifie la hiérarchie des rôles.")],
                flags: MessageFlags.Ephemeral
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
                embeds: [ui.success("🔨 Membre banni", "Le membre a été banni du serveur et prévenu en MP si possible.", [
                    { name: "👤 Membre", value: ui.memberLine(user), inline: false },
                    { name: "📝 Motif", value: motif, inline: false }
                ]).setThumbnail(user.displayAvatarURL({ size: 256 }))],
                flags: MessageFlags.Ephemeral
            });

        } catch (error) {
            console.error("Erreur commande /ban :", error);

            if (!interaction.replied && !interaction.deferred) {
                await interaction.reply({
                    embeds: [ui.error("Une erreur est survenue lors du bannissement du membre.")],
                    flags: MessageFlags.Ephemeral
                });
            }
        }
    }
};
