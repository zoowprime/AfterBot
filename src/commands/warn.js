
const {
    SlashCommandBuilder,
    EmbedBuilder,
    MessageFlags
} = require("discord.js");
const ui = require("../utils/embeds");

module.exports = {
    data: new SlashCommandBuilder()
        .setName("warn")
        .setDescription("⚠️ Avertit un membre (Warn 1 → Warn 2 → expulsion au 3e)")
        .addUserOption(option =>
            option
                .setName("membre")
                .setDescription("👤 Le membre à avertir")
                .setRequired(true)
        )
        .addStringOption(option =>
            option
                .setName("motif")
                .setDescription("📝 Le motif de l'avertissement (envoyé au membre)")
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
                embeds: [ui.error("Les bots ne peuvent pas recevoir d'avertissement.")],
                flags: MessageFlags.Ephemeral
            });
        }

        const roleWarn1 = config.roles.warn1;
        const roleWarn2 = config.roles.warn2;

        const possedeWarn1 = membre.roles.cache.has(roleWarn1);
        const possedeWarn2 = membre.roles.cache.has(roleWarn2);

        let niveau;
        let action;

        if (possedeWarn2) {
            niveau = 3;
            action = "kick";
        } else if (possedeWarn1) {
            niveau = 2;
            action = "warn2";
        } else {
            niveau = 1;
            action = "warn1";
        }

        const embed = new EmbedBuilder()
            .setColor(0x8B0000)
            .setTitle("⚠️ Avertissement")
            .setThumbnail(user.displayAvatarURL({ size: 256 }))
            .addFields(
                { name: "👤 Membre", value: `${user} (${user.tag})`, inline: false },
                { name: "📊 Niveau", value: `Warn ${niveau}`, inline: true },
                { name: "📝 Motif", value: motif, inline: false },
                { name: "👮 Staff", value: `${interaction.user}`, inline: false }
            )
            .setFooter({ text: "AfterBot • After Story" })
            .setTimestamp();

        const salonLogs = await interaction.client.channels
            .fetch(config.channels.logs)
            .catch(() => null);

        try {
            // DM du joueur
            try {
                const embedDM = EmbedBuilder.from(embed)
                    .setTitle("⚠️ Avertissement After Story")
                    .setDescription(
                        niveau === 3
                            ? "Vous avez reçu votre troisième avertissement. Vous avez été expulsé du serveur."
                            : "Vous avez reçu un avertissement sur After Story."
                    );

                await user.send({ embeds: [embedDM] });
            } catch (error) {
                console.warn(`DM impossible à envoyer à ${user.tag}.`);
            }

            // Niveau 1
            if (action === "warn1") {
                await membre.roles.add(roleWarn1);

                await interaction.reply({
                    embeds: [ui.success("⚠️ Warn 1 attribué", "Premier avertissement. Au 3e, le membre est expulsé.", [
                        { name: "👤 Membre", value: ui.memberLine(user), inline: false },
                        { name: "📝 Motif", value: motif, inline: false }
                    ]).setThumbnail(user.displayAvatarURL({ size: 256 }))],
                    flags: MessageFlags.Ephemeral
                });
            }

            // Niveau 2
            else if (action === "warn2") {
                await membre.roles.remove(roleWarn1);
                await membre.roles.add(roleWarn2);

                await interaction.reply({
                    embeds: [ui.success("⚠️ Warn 2 attribué", "Deuxième avertissement. Au prochain, le membre est expulsé.", [
                        { name: "👤 Membre", value: ui.memberLine(user), inline: false },
                        { name: "📝 Motif", value: motif, inline: false }
                    ]).setThumbnail(user.displayAvatarURL({ size: 256 }))],
                    flags: MessageFlags.Ephemeral
                });
            }

            // Niveau 3 : Kick
            else if (action === "kick") {
                if (!membre.kickable) {
                    return interaction.reply({
                        embeds: [ui.error("AfterBot ne peut pas expulser ce membre. Vérifie la hiérarchie des rôles.")],
                        flags: MessageFlags.Ephemeral
                    });
                }

                if (salonLogs) {
                    await salonLogs.send({ embeds: [embed] });
                }

                await membre.kick(`Warn 3 | ${motif} | Staff : ${interaction.user.tag}`);

                await interaction.reply({
                    embeds: [ui.success("⛔ Warn 3 : membre expulsé", "Troisième avertissement : le membre a été expulsé du serveur.", [
                        { name: "👤 Membre", value: ui.memberLine(user), inline: false },
                        { name: "📝 Motif", value: motif, inline: false }
                    ]).setThumbnail(user.displayAvatarURL({ size: 256 }))],
                    flags: MessageFlags.Ephemeral
                });

                return;
            }

            // Logs Warn 1 et Warn 2
            if (salonLogs) {
                await salonLogs.send({ embeds: [embed] });
            }

        } catch (error) {
            console.error("Erreur commande /warn :", error);

            if (!interaction.replied && !interaction.deferred) {
                await interaction.reply({
                    embeds: [ui.error("Une erreur est survenue lors de l'exécution du warn.")],
                    flags: MessageFlags.Ephemeral
                });
            }
        }
    }
};
