const { SlashCommandBuilder } = require("discord.js");
const ui = require("../utils/embeds");
const sanctions = require("../utils/sanctions");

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
                .setMaxLength(400)
        ),

    async execute(interaction) {
        const target = await sanctions.prepare(interaction, {
            botMessage: "Cette commande ne peut pas être utilisée sur un bot.",
            check: (m) => (m.kickable ? null : "AfterBot ne peut pas expulser ce membre. Vérifie la hiérarchie des rôles.")
        });
        if (!target) return;
        const { user, motif, member } = target;
        const fields = [{ name: "📝 Motif", value: motif, inline: false }];

        try {
            // Message privé et log avant l'expulsion
            const sent = await sanctions.warnMember(interaction, user, { title: "👢 Tu as été expulsé d'After Story", fields });
            await sanctions.log(interaction, user, { title: "👢 Expulsion", fields });

            await member.kick(motif);

            await sanctions.confirm(interaction, user, {
                title: "👢 Membre expulsé", description: "Il pourra revenir avec une nouvelle invitation.", fields, sent
            });
        } catch (error) {
            console.error("Erreur commande /kick :", error);
            await ui.replyPrivate(interaction, ui.error("Une erreur est survenue lors de l'expulsion du membre."));
        }
    }
};
