const { SlashCommandBuilder, MessageFlags } = require("discord.js");
const inv = require("../inventory/inventory");
const view = require("../inventory/view");
const ui = require("../utils/embeds");

// /inventaire : le joueur ouvre son inventaire (visible par lui seul).
// Les boutons sont gérés dans src/events/inventoryInteractions.js
module.exports = {
    data: new SlashCommandBuilder()
        .setName("inventaire")
        .setDescription("🎒 Ouvre ton inventaire : utiliser, donner, jeter ou récupérer tes objets"),

    async execute(interaction) {
        if (!inv.getCharacter(interaction.user.id)) {
            return ui.replyPrivate(interaction, ui.info(
                "🎒 Pas encore de personnage",
                "Crée d'abord ton personnage avec `/personnage` : tu recevras ta carte d'identité et ton permis."
            ));
        }
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });
        await interaction.editReply(await view.mainView(interaction.user.id));
    }
};
