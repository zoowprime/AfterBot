const {
    SlashCommandBuilder,
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle
} = require("discord.js");
const bank = require("../economy/bank");
const ui = require("../utils/embeds");

// /reset-telephone : remet le téléphone d'un joueur à zéro, comme un nouveau joueur.
// Effacé : numéro 555, compte Buckme, soldes (courant + épargne), historique,
// connexion au téléphone, place dans une entreprise. Le téléphone lui-même
// (thème, code, contacts, messages…) se vide à sa prochaine connexion.
// Qui peut l'utiliser : réglé dans Discord (Paramètres du serveur > Intégrations).
module.exports = {
    data: new SlashCommandBuilder()
        .setName("reset-telephone")
        .setDescription("♻️ Remet le téléphone d'un joueur à zéro, comme un nouveau joueur (argent perdu)")
        .addUserOption(o => o.setName("joueur").setDescription("👤 Le joueur dont le téléphone sera réinitialisé").setRequired(true))
        .addStringOption(o => o.setName("motif").setDescription("📝 Pourquoi ce reset (visible dans les logs)").setRequired(true).setMaxLength(200)),

    async execute(interaction) {
        const target = interaction.options.getUser("joueur");
        const motif = interaction.options.getString("motif");
        const player = bank.getPlayer(target.id);

        if (!player) {
            return ui.replyPrivate(interaction, ui.error(`${target} n'a pas de téléphone : il n'y a rien à réinitialiser.`));
        }
        const link = bank.getCompanyFor(target.id);
        if (link?.role === "boss") {
            return ui.replyPrivate(interaction, ui.error(
                `${target} est patron de l'entreprise **${link.company.name}**. Son téléphone ne peut pas être réinitialisé tant qu'il possède une entreprise.`
            ));
        }

        const lost = player.current_balance + player.savings_balance;
        const confirm = ui.warning(
            "♻️ Confirmer la réinitialisation ?",
            `Le téléphone de ${target} va être remis à zéro, **comme un nouveau joueur**. Cette action est **définitive**.`,
            [
                { name: "🪪 Identité RP", value: bank.fullName(player), inline: true },
                { name: "☎️ Numéro", value: player.phone_number, inline: true },
                { name: "💸 Argent perdu", value: `**${bank.formatMoney(lost)}**`, inline: true },
                {
                    name: "🗑️ Ce qui est effacé",
                    value: "• Numéro 555 et compte Buckme\n• Soldes courant + épargne et historique\n• Place dans son entreprise" +
                        (link ? ` (**${link.company.name}**)` : "") +
                        "\n• Tout le contenu du téléphone (thème, code, contacts, messages…)",
                    inline: false
                },
                { name: "📝 Motif", value: motif, inline: false }
            ]
        ).setThumbnail(target.displayAvatarURL({ size: 256 }));

        const row = new ActionRowBuilder().addComponents(
            new ButtonBuilder().setCustomId("phonereset_yes").setLabel("Réinitialiser").setEmoji("♻️").setStyle(ButtonStyle.Danger),
            new ButtonBuilder().setCustomId("phonereset_no").setLabel("Annuler").setStyle(ButtonStyle.Secondary)
        );

        const response = await ui.replyPrivate(interaction, confirm, { components: [row], withResponse: true });
        const message = response.resource?.message;

        let click;
        try {
            click = await message.awaitMessageComponent({
                filter: (i) => i.user.id === interaction.user.id,
                time: 60_000
            });
        } catch {
            return interaction.editReply({
                embeds: [ui.info("⌛ Temps écoulé", "Rien n'a été modifié. Relance la commande si besoin.")],
                components: []
            });
        }

        if (click.customId === "phonereset_no") {
            return click.update({
                embeds: [ui.info("↩️ Réinitialisation annulée", `Rien n'a été modifié sur le téléphone de ${target}.`)],
                components: []
            });
        }

        let result;
        try {
            result = bank.resetPlayer(target.id);
        } catch (error) {
            if (error instanceof bank.BankError) {
                return click.update({ embeds: [ui.error(error.message)], components: [] });
            }
            throw error;
        }
        const old = result.player;
        const lostNow = old.current_balance + old.savings_balance;

        await click.update({
            embeds: [ui.success(
                "♻️ Téléphone réinitialisé",
                `Le téléphone de ${target} est remis à zéro. Au prochain \`/telephone\`, il choisira un prénom et un nom et recevra un **nouveau numéro** et un **nouveau compte**.`,
                [
                    { name: "☎️ Ancien numéro", value: old.phone_number, inline: true },
                    { name: "💸 Argent perdu", value: bank.formatMoney(lostNow), inline: true }
                ]
            ).setThumbnail(target.displayAvatarURL({ size: 256 }))],
            components: []
        });

        await ui.sendLog(interaction.client, ui.logEmbed({
            title: "♻️ Réinitialisation du téléphone",
            member: target,
            staff: interaction.user,
            fields: [
                { name: "🪪 Ancienne identité RP", value: bank.fullName(old), inline: true },
                { name: "☎️ Ancien numéro", value: old.phone_number, inline: true },
                { name: "🏦 Ancien compte", value: old.account_number.match(/.{2}/g).join(" "), inline: false },
                { name: "💸 Argent perdu", value: `${bank.formatMoney(old.current_balance)} (courant) + ${bank.formatMoney(old.savings_balance)} (épargne)`, inline: false },
                result.company ? { name: "🏢 Retiré de l'entreprise", value: result.company.name, inline: false } : null,
                { name: "📝 Motif", value: motif, inline: false }
            ]
        }));
    }
};
