const {
    SlashCommandBuilder,
    EmbedBuilder,
    MessageFlags
} = require("discord.js");
const ui = require("../utils/embeds");

module.exports = {
    data: new SlashCommandBuilder()
        .setName("wl")
        .setDescription("📜 Ajoute un membre à la whitelist d'After Story")
        .addUserOption(option =>
            option
                .setName("membre")
                .setDescription("👤 Le membre à whitelist")
                .setRequired(true)
        )
        .addStringOption(option =>
            option
                .setName("type")
                .setDescription("🏷️ Légale ou illégale")
                .setRequired(true)
                .addChoices(
                    { name: "Whitelist légale", value: "Whitelist légale" },
                    { name: "Whitelist illégale", value: "Whitelist illégale" }
                )
        )
        .addStringOption(option =>
            option
                .setName("informations")
                .setDescription("ℹ️ Informations complémentaires (facultatif)")
                .setRequired(false)
        )
        .addUserOption(option =>
            option
                .setName("parrain")
                .setDescription("🤝 Le membre qui l'a parrainé (facultatif)")
                .setRequired(false)
        ),

    async execute(interaction) {
        const config = interaction.client.config;

        const joueur = interaction.options.getMember("membre");
        const typeWL = interaction.options.getString("type");
        const informations = interaction.options.getString("informations");
        const parrain = interaction.options.getUser("parrain");

        const roleWhitelist = config.roles.whitelist;
        const roleArrivant = config.roles.arrivant;
        const roleOral = config.roles.oralEnCours;

        // Vérification du membre
        if (!joueur || !joueur.manageable) {
            return interaction.reply({
                embeds: [ui.error("Ce membre ne peut pas être modifié par AfterBot.")],
                flags: MessageFlags.Ephemeral
            });
        }

        if (joueur.user.bot) {
            return interaction.reply({
                embeds: [ui.error("Les bots ne peuvent pas recevoir de whitelist.")],
                flags: MessageFlags.Ephemeral
            });
        }

        if (joueur.roles.cache.has(roleWhitelist)) {
            return interaction.reply({
                embeds: [ui.error(`${joueur} possède déjà le rôle Whitelist.`)],
                flags: MessageFlags.Ephemeral
            });
        }

        // Création de l'embed de whitelist
        const embedWL = new EmbedBuilder()
            .setColor(0xE74C3C)
            .setTitle("📜 Informations de la whitelist")
            .setThumbnail(joueur.user.displayAvatarURL({ size: 256 }))
            .addFields(
                {
                    name: "👤 Membre",
                    value: `${joueur}`,
                    inline: true
                },
                {
                    name: "🏷️ Type de whitelist",
                    value: typeWL,
                    inline: true
                },
                {
                    name: "ℹ️ Informations supplémentaires",
                    value: informations || "Aucune information supplémentaire.",
                    inline: false
                },
                {
                    name: "🤝 Parrainé par",
                    value: parrain ? `${parrain}` : "Aucun parrain renseigné.",
                    inline: false
                },
                {
                    name: "✅ Whitelist par",
                    value: `${interaction.user}`,
                    inline: false
                }
            )
            .setFooter({ text: "After Story • Whitelist" })
            .setTimestamp();

        try {
            // Attribution du rôle Whitelist
            await joueur.roles.add(roleWhitelist);

            // Retrait des anciens rôles
            if (roleArrivant && joueur.roles.cache.has(roleArrivant)) {
                await joueur.roles.remove(roleArrivant);
            }

            if (roleOral && joueur.roles.cache.has(roleOral)) {
                await joueur.roles.remove(roleOral);
            }

            // Message public
            await interaction.reply({
                content: `🎉 Félicitations ${joueur} ! Tu as été ajouté à la whitelist de **After Story** en tant que **${typeWL}**.`
            });

            // Envoi du DM
            try {
                await joueur.send({
                    embeds: [embedWL]
                });
            } catch (error) {
                console.warn(`⚠️ Impossible d'envoyer un DM à ${joueur.user.tag}.`);
            }

            // Logs
            const salonLogs = interaction.client.channels.cache.get(config.channels.logs);

            if (salonLogs) {
                const embedLogs = new EmbedBuilder()
                    .setColor(0xE74C3C)
                    .setTitle("📜 Attribution de whitelist")
                    .setThumbnail(joueur.user.displayAvatarURL({ size: 256 }))
                    .addFields(
                        {
                            name: "👤 Membre",
                            value: `${joueur} (${joueur.user.tag})`,
                            inline: false
                        },
                        {
                            name: "🏷️ Type de whitelist",
                            value: typeWL,
                            inline: true
                        },
                        {
                            name: "✅ Whitelist par",
                            value: `${interaction.user}`,
                            inline: true
                        },
                        {
                            name: "🤝 Parrain",
                            value: parrain ? `${parrain}` : "Aucun",
                            inline: false
                        },
                        {
                            name: "ℹ️ Informations",
                            value: informations || "Aucune information supplémentaire.",
                            inline: false
                        }
                    )
                    .setFooter({ text: "After Story • Logs" })
                    .setTimestamp();

                await salonLogs.send({
                    embeds: [embedLogs]
                });
            }

        } catch (error) {
            console.error("Erreur lors de l'attribution de la whitelist :", error);

            if (!interaction.replied && !interaction.deferred) {
                await interaction.reply({
                    embeds: [ui.error("Une erreur est survenue lors de l'attribution de la whitelist.")],
                    flags: MessageFlags.Ephemeral
                });
            }
        }
    }
};