const { SlashCommandBuilder } = require("discord.js");
const ui = require("../utils/embeds");
const sanctions = require("../utils/sanctions");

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
                .setMaxLength(400)
        ),

    async execute(interaction) {
        const target = await sanctions.prepare(interaction, {
            botMessage: "Les bots ne peuvent pas être mute via cette commande.",
            check: (m) => {
                if (m.communicationDisabledUntilTimestamp > Date.now()) return "Ce membre est déjà mute.";
                return m.moderatable ? null : "AfterBot ne peut pas mute ce membre. Vérifie la hiérarchie des rôles.";
            }
        });
        if (!target) return;
        const { user, motif, member } = target;
        const label = interaction.options.getString("durée");
        const duration = durations[label];
        const end = Math.floor((Date.now() + duration) / 1000);
        const fields = [
            { name: "⏱️ Durée", value: label, inline: true },
            { name: "📅 Fin", value: `<t:${end}:f> (<t:${end}:R>)`, inline: true },
            { name: "📝 Motif", value: motif, inline: false }
        ];

        try {
            await member.timeout(duration, motif);
            const sent = await sanctions.warnMember(interaction, user, {
                title: "🔇 Tu as été rendu muet",
                description: "Tu ne peux plus écrire ni parler sur After Story jusqu'à la fin du mute.",
                fields
            });
            await sanctions.log(interaction, user, { title: "🔇 Mise en sourdine", fields });
            await sanctions.confirm(interaction, user, {
                title: "🔇 Membre rendu muet", description: "Il ne peut plus écrire ni parler jusqu'à la fin du mute.", fields, sent
            });
        } catch (error) {
            console.error("Erreur commande /mute :", error);
            await ui.replyPrivate(interaction, ui.error("Une erreur est survenue lors du mute."));
        }
    }
};
