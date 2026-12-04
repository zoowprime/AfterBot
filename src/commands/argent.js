const { SlashCommandBuilder } = require("discord.js");
const inv = require("../inventory/inventory");
const bank = require("../economy/bank");
const ui = require("../utils/embeds");

// /argent : passer de l'argent entre son compte Buckme et le liquide de son inventaire.
// Possible seulement si le compte Buckme est ouvert par un banquier.
module.exports = {
    data: new SlashCommandBuilder()
        .setName("argent")
        .setDescription("💵 Retire du liquide de ton compte Buckme, ou dépose ton liquide dessus")
        .addSubcommand(s => s.setName("retirer").setDescription("💵 Compte Buckme → liquide dans ton inventaire")
            .addIntegerOption(o => o.setName("montant").setDescription("💵 Montant en $ (nombre entier)").setRequired(true).setMinValue(1).setMaxValue(1_000_000)))
        .addSubcommand(s => s.setName("deposer").setDescription("🏦 Liquide de ton inventaire → compte Buckme")
            .addIntegerOption(o => o.setName("montant").setDescription("💵 Montant en $ (nombre entier)").setRequired(true).setMinValue(1).setMaxValue(1_000_000))),

    async execute(interaction) {
        const user = interaction.user;
        const withdraw = interaction.options.getSubcommand() === "retirer";
        const dollars = interaction.options.getInteger("montant");

        if (!bank.getPlayer(user.id)) {
            return ui.replyPrivate(interaction, ui.error("Tu n'as pas encore de compte Buckme : fais d'abord `/telephone`."));
        }

        let result;
        try {
            result = withdraw
                ? inv.withdrawCash({ discordId: user.id, dollars })
                : inv.depositCash({ discordId: user.id, dollars });
        } catch (error) {
            if (error instanceof inv.InventoryError || error instanceof bank.BankError) {
                return ui.replyPrivate(interaction, ui.error(error.message));
            }
            throw error;
        }

        const amount = bank.formatMoney(dollars * 100);
        const fields = [
            { name: withdraw ? "💵 Retiré" : "🏦 Déposé", value: `**${amount}**`, inline: true },
            { name: "💵 Liquide sur toi", value: bank.formatMoney(result.cash * 100), inline: true },
            { name: "🏦 Solde Buckme", value: bank.formatMoney(result.player.current_balance), inline: true }
        ];
        await ui.replyPrivate(interaction, ui.success(
            withdraw ? "💵 Retrait effectué" : "🏦 Dépôt effectué",
            withdraw ? "Le liquide est dans ton inventaire." : "Le liquide est sur ton compte Buckme.",
            fields
        ));

        await ui.sendLog(interaction.client, ui.logEmbed({
            title: withdraw ? "💵 Retrait d'espèces" : "🏦 Dépôt d'espèces",
            member: user,
            fields: [
                { name: "🪪 Titulaire", value: bank.fullName(result.player), inline: true },
                { name: "🏦 Compte", value: result.player.account_number.match(/.{2}/g).join(" "), inline: true },
                ...fields.map((f) => ({ ...f, name: f.name.replace("sur toi", "sur lui") }))
            ]
        }));
    }
};
