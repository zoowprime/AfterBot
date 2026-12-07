
const {
    SlashCommandBuilder,
    EmbedBuilder,
    MessageFlags
} = require("discord.js");
const ui = require("../utils/embeds");

const durations = {
    "10 minutes": 10 * 60 * 1000,
    "1 heure": 60 * 60 * 1000,
    "6 heures": 6 * 60 * 60 * 1000,
    "12 heures": 12 * 60 * 60 * 1000,
    "24 heures": 24 * 60 * 60 * 1000,
    "3 jours": 3 * 24 * 60 * 60 * 1000,
    "7 jours": 7 * 24 * 60 * 60 * 1000,
    "14 jours": 14 * 24 * 60 * 60 * 1000,
    "28 jours": 28 * 24 * 60 * 60 * 1000
};

module.exports = {
    data: new SlashCommandBuilder()
        .setName("mute")
        .setDescription("🔇 Rend un membre muet pendant une durée choisie")
        .addUserOption(option =>
            option
                .setName("membre")
                .setDescription("👤 Le membre à rendre muet")
                .setRequired(true)
        )
        .addStringOption(option =>
            option
                .setName("durée")
                .setDescription("⏱️ Combien de temps dure le mute")
                .setRequired(true)
                .addChoices(
                    { name: "10 minutes", value: "10 minutes" },
                    { name: "1 heure", value: "1 heure" },
                    { name: "6 heures", value: "6 heures" },
                    { name: "12 heures", value: "12 heures" },
                    { name: "24 heures", value: "24 heures" },
                    { name: "3 jours", value: "3 jours" },
                    { name: "7 jours", value: "7 jours" },
                    { name: "14 jours", value: "14 jours" },
                    { name: "28 jours", value: "28 jours" }
                )
        )
        .addStringOption(option =>
            option
                .setName("motif")
                .setDescription("📝 Le motif du mute (envoyé au membre)")
                .setRequired(true)
        ),

    async execute(interaction) {
        const config = interaction.client.config;

        const user = interaction.options.getUser("membre");
        const dureeChoisie = interaction.options.getString("durée");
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
                embeds: [ui.error("Les bots ne peuvent pas être mute via cette commande.")],
                flags: MessageFlags.Ephemeral
            });
        }

        if (membre.communicationDisabledUntilTimestamp > Date.now()) {
            return interaction.reply({
                embeds: [ui.error("Ce membre est déjà mute.")],
                flags: MessageFlags.Ephemeral
            });
        }

        if (!membre.moderatable) {
            return interaction.reply({
                embeds: [ui.error("AfterBot ne peut pas mute ce membre. Vérifie la hiérarchie des rôles.")],
                flags: MessageFlags.Ephemeral
            });
        }

        const duree = durations[dureeChoisie];

        const finMute = new Date(Date.now() + duree);

        const embed = new EmbedBuilder()
            .setColor(0x8B0000)
            .setTitle("🔇 Mise en sourdine")
            .setThumbnail(user.displayAvatarURL({ size: 256 }))
            .addFields(
                { name: "👤 Membre", value: `${user} (${user.tag})`, inline: false },
                { name: "⏱️ Durée", value: dureeChoisie, inline: true },
                { name: "📝 Motif", value: motif, inline: false },
                { name: "👮 Staff", value: `${interaction.user}`, inline: false },
                { name: "📅 Fin prévue", value: `<t:${Math.floor(finMute.getTime() / 1000)}:F>`, inline: false }
            )
            .setFooter({ text: "AfterBot • After Story" })
            .setTimestamp();

        const salonLogs = await interaction.client.channels
            .fetch(config.channels.logs)
            .catch(() => null);

        try {
            // DM du membre
            try {
                const embedDM = EmbedBuilder.from(embed)
                    .setTitle("🔇 Vous avez été mute sur After Story");

                await user.send({ embeds: [embedDM] });
            } catch (error) {
                console.warn(`DM impossible à envoyer à ${user.tag}.`);
            }

            // Application du timeout
            await membre.timeout(duree, motif);

            // Confirmation staff
            await interaction.reply({
                embeds: [ui.success("🔇 Membre rendu muet", "Le membre ne peut plus écrire ni parler jusqu'à la fin du mute.", [
                    { name: "👤 Membre", value: ui.memberLine(user), inline: false },
                    { name: "⏱️ Durée", value: dureeChoisie, inline: true },
                    { name: "📅 Fin prévue", value: `<t:${Math.floor(finMute.getTime() / 1000)}:R>`, inline: true },
                    { name: "📝 Motif", value: motif, inline: false }
                ]).setThumbnail(user.displayAvatarURL({ size: 256 }))],
                flags: MessageFlags.Ephemeral
            });

            // Logs
            if (salonLogs) {
                await salonLogs.send({ embeds: [embed] });
            }

        } catch (error) {
            console.error("Erreur commande /mute :", error);

            if (!interaction.replied && !interaction.deferred) {
                await interaction.reply({
                    embeds: [ui.error("Une erreur est survenue lors du mute.")],
                    flags: MessageFlags.Ephemeral
                });
            }
        }
    }
};
