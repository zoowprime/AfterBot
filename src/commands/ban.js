const { SlashCommandBuilder } = require("discord.js");
const ui = require("../utils/embeds");
const sanctions = require("../utils/sanctions");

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
                .setMaxLength(400)
        ),

    async execute(interaction) {
        const target = await sanctions.prepare(interaction, {
            botMessage: "Cette commande ne peut pas être utilisée sur un bot.",
            check: (m) => (m.bannable ? null : "AfterBot ne peut pas bannir ce membre. Vérifie la hiérarchie des rôles.")
        });
        if (!target) return;
        const { user, motif } = target;
        const fields = [{ name: "📝 Motif", value: motif, inline: false }];

        try {
            // Message privé et log avant le bannissement
            const sent = await sanctions.warnMember(interaction, user, { title: "🔨 Tu as été banni d'After Story", fields });
            await sanctions.log(interaction, user, { title: "🔨 Bannissement", fields });

            await interaction.guild.members.ban(user.id, {
                reason: `${motif} | Staff : ${interaction.user.tag}`
            });

            await sanctions.confirm(interaction, user, {
                title: "🔨 Membre banni", description: "Il ne peut plus revenir sur le serveur.", fields, sent
            });
        } catch (error) {
            console.error("Erreur commande /ban :", error);
            await ui.replyPrivate(interaction, ui.error("Une erreur est survenue lors du bannissement du membre."));
        }
    }
};
