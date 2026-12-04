const { SlashCommandBuilder } = require("discord.js");
const bank = require("../economy/bank");
const cards = require("../economy/imperialCards");
const inv = require("../inventory/inventory");
const live = require("../api/live");
const ui = require("../utils/embeds");

// /carte : utiliser sa carte IMPERIAL NOIR (Banque Winchester).
// Le titulaire principal OU une personne autorisée (carte secondaire) paie
// avec l'argent du compte Imperial rattaché, dans la limite des plafonds.

const GOLD = 0xC9A45C;
const cardOpt = (o) => o.setName("carte").setDescription("💳 Les 4 derniers chiffres (si tu as plusieurs cartes)").setMinLength(4).setMaxLength(4);

function pickCard(holderId, last4) {
    const mine = cards.cardsOfHolder(holderId).filter((c) => !["lost", "disabled"].includes(c.status));
    if (!mine.length) throw new bank.BankError("Tu n'as aucune carte IMPERIAL NOIR.");
    if (last4) {
        const card = mine.find((c) => cards.last4(c) === last4);
        if (!card) throw new bank.BankError(`Aucune de tes cartes ne finit par ${last4}.`);
        return card;
    }
    if (mine.length > 1) {
        throw new bank.BankError(`Tu as plusieurs cartes : précise \`carte\` (${mine.map(cards.last4).join(", ")}).`);
    }
    return mine[0];
}

function ownerName(card) {
    const p = bank.getPlayer(card.owner_id);
    return p ? bank.fullName(p) : "—";
}

module.exports = {
    data: new SlashCommandBuilder()
        .setName("carte")
        .setDescription("💳 Ta carte IMPERIAL NOIR : payer, retirer du liquide, voir tes plafonds")
        .addSubcommand(s => s.setName("infos").setDescription("💳 Tes cartes et ce qu'il te reste à dépenser"))
        .addSubcommand(s => s.setName("payer").setDescription("💳 Payer par carte vers un compte (commerce, entreprise…)")
            .addNumberOption(o => o.setName("montant").setDescription("💵 Montant en $").setRequired(true).setMinValue(0.01))
            .addStringOption(o => o.setName("compte").setDescription("🏦 Numéro de compte du bénéficiaire (10 chiffres)").setRequired(true))
            .addStringOption(o => o.setName("motif").setDescription("📝 Ce que tu paies").setMaxLength(80))
            .addStringOption(cardOpt))
        .addSubcommand(s => s.setName("retirer").setDescription("💵 Retirer du liquide avec ta carte")
            .addIntegerOption(o => o.setName("montant").setDescription("💵 Montant en $ (nombre entier)").setRequired(true).setMinValue(1).setMaxValue(1_000_000))
            .addStringOption(cardOpt)),

    async execute(interaction) {
        const user = interaction.user;
        const sub = interaction.options.getSubcommand();
        const reply = (embed) => ui.replyPrivate(interaction, embed.setColor(GOLD));

        try {
            if (sub === "infos") {
                const list = cards.cardsOfHolder(user.id);
                if (!list.length) return reply(ui.info("💳 Cartes IMPERIAL NOIR", "Tu n'as aucune carte."));
                return reply(ui.info("💳 Tes cartes IMPERIAL NOIR", null, list.map((c) => {
                    const u = cards.usage(c);
                    return {
                        name: `${cards.cardName(c)} · ${cards.STATUS_LABELS[c.status]}`,
                        value: [
                            c.kind === "secondary" ? `Compte de **${ownerName(c)}** (${c.relation})` : "Ta carte principale",
                            `Paiements : reste **${bank.formatMoney(u.payLeft)}** sur ${bank.formatMoney(c.pay_limit)} (30 jours)`,
                            `Retraits : reste **${bank.formatMoney(u.withdrawLeft)}** sur ${bank.formatMoney(c.withdraw_limit)} (30 jours)`,
                            `Expire fin ${c.expires}`
                        ].join("\n"),
                        inline: false
                    };
                })));
            }

            if (sub === "payer") {
                const card = pickCard(user.id, interaction.options.getString("carte"));
                const cents = Math.round(interaction.options.getNumber("montant") * 100);
                const result = cards.pay({
                    cardId: card.id, holderId: user.id,
                    toAccount: interaction.options.getString("compte"),
                    amountCents: cents, note: interaction.options.getString("motif")
                });
                live.emit(card.owner_id, "bank", {});
                const t = result.target;
                if (t.kind === "company") live.emit([t.row.owner_id, ...bank.getMembers(t.row.id).map((m) => m.discord_id)], "bank", {});
                else if (t.row.discord_id) live.emit(t.row.discord_id, "bank", {});
                const fields = [
                    { name: "💳 Carte", value: cards.cardName(card), inline: true },
                    { name: "🏦 Payé à", value: t.name, inline: true },
                    { name: "💵 Montant", value: `**${bank.formatMoney(cents)}**`, inline: false },
                    { name: "📊 Reste à dépenser (30 j)", value: bank.formatMoney(result.usage.payLeft), inline: true }
                ];
                await reply(ui.success("💳 Paiement accepté", null, fields));
                return ui.sendLog(interaction.client, ui.logEmbed({ title: "💳 Paiement IMPERIAL NOIR", color: GOLD, member: user, fields }));
            }

            if (sub === "retirer") {
                const card = pickCard(user.id, interaction.options.getString("carte"));
                const dollars = interaction.options.getInteger("montant");
                const result = inv.withdrawCashImperialCard({ discordId: user.id, cardId: card.id, dollars });
                live.emit(card.owner_id, "bank", {});
                const fields = [
                    { name: "💳 Carte", value: cards.cardName(card), inline: true },
                    { name: "💵 Retiré", value: `**${bank.formatMoney(dollars * 100)}**`, inline: true },
                    { name: "💵 Liquide sur toi", value: bank.formatMoney(result.cash * 100), inline: true }
                ];
                await reply(ui.success("💵 Retrait effectué", "Le liquide est dans ton inventaire.", fields));
                return ui.sendLog(interaction.client, ui.logEmbed({ title: "💵 Retrait IMPERIAL NOIR", color: GOLD, member: user, fields }));
            }
        } catch (error) {
            if (error instanceof bank.BankError || error instanceof inv.InventoryError) {
                return ui.replyPrivate(interaction, ui.error(error.message));
            }
            throw error;
        }
    }
};
