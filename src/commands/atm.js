const { SlashCommandBuilder, MessageFlags } = require("discord.js");
const bank = require("../economy/bank");
const atm = require("../economy/atm");
const screens = require("../atm/screens");
const ui = require("../utils/embeds");

// /atm : distributeur Winchester Bank (remplace /argent retirer|deposer).
// Code à 4 chiffres, puis choix du compte (Buckme, Pro, Imperial), dépôt ou retrait
// de liquide. Les boutons sont gérés dans events/atmInteractions.js.
module.exports = {
    data: new SlashCommandBuilder()
        .setName("atm")
        .setDescription("🏧 Distributeur : dépose ou retire du liquide sur tes comptes Buckme, Pro ou Imperial"),

    async execute(interaction) {
        const user = interaction.user;
        if (!bank.getPlayer(user.id)) {
            return ui.replyPrivate(interaction, ui.error("Tu n'as pas encore de compte Buckme : fais d'abord `/telephone`."));
        }
        if (!atm.getPin(user.id)) {
            return ui.replyPrivate(interaction, ui.error(
                "Tu n'as pas encore de **code ATM**. Choisis-le dans ton téléphone : app **Buckme**, **Buckme Pro** ou **Buck Me Imperial**, rubrique « Code ATM ».",
                "🏧 Code ATM à créer"
            ));
        }
        const locked = atm.lockedMinutes(user.id);
        if (locked) {
            return ui.replyPrivate(interaction, ui.error(
                `Trop de codes faux : le distributeur est bloqué encore **${locked} min**. Tu peux revoir ton code dans ton téléphone (Face ID).`,
                "🔒 Distributeur bloqué"
            ));
        }
        if (!bank.atmAccounts(user.id).length) {
            return ui.replyPrivate(interaction, ui.error("Tu n'as aucun compte ouvert (Buckme, Buckme Pro ou Buck Me Imperial). Va voir un banquier."));
        }

        await interaction.deferReply({ flags: MessageFlags.Ephemeral });
        const session = screens.createSession(user.id);
        const { attachments, ...screen } = await screens.pinScreen(session);
        await interaction.editReply(screen);
    }
};
