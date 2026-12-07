const { SlashCommandBuilder } = require("discord.js");
const bank = require("../economy/bank");
const cards = require("../economy/imperialCards");
const sovereign = require("../economy/imperialSovereign");
const bankCards = require("../economy/bankCards");
const companies = require("../economy/imperialCompanies");
const inv = require("../inventory/inventory");
const live = require("../api/live");
const ui = require("../utils/embeds");

// /carte : utiliser sa carte bancaire (Banque Winchester) :
// ORIGIN (Buck Me), ÉCLIPSE (Premium), ATELIER (Pro), IMPERIAL NOIR, IMPERIAL SOVEREIGN.
// ORIGIN / ÉCLIPSE / ATELIER : l'argent vient du compte Buck Me ou Pro rattaché.
// NOIR : le titulaire principal OU une personne autorisée (carte secondaire)
// paie avec l'argent du compte Imperial rattaché.
// SOVEREIGN : un membre d'une entreprise paie avec l'argent de la société.
// Toujours dans la limite des plafonds de la carte.

const GOLD = 0xC9A45C;
const cardOpt = (o) => o.setName("carte").setDescription("💳 Les 4 derniers chiffres (si tu as plusieurs cartes)").setMinLength(4).setMaxLength(4);

// Toutes les cartes du joueur : { card, mod } (mod = module NOIR ou SOVEREIGN)
function allCards(holderId) {
    return [
        ...bankCards.cardsOfHolder(holderId).map((card) => ({ card, mod: bankCards })),
        ...cards.cardsOfHolder(holderId).map((card) => ({ card, mod: cards })),
        ...sovereign.cardsOfHolder(holderId).map((card) => ({ card, mod: sovereign }))
    ];
}

function pickCard(holderId, last4) {
    const mine = allCards(holderId).filter(({ card }) => !["lost", "disabled"].includes(card.status));
    if (!mine.length) throw new bank.BankError("Tu n'as aucune carte bancaire.");
    if (last4) {
        const found = mine.find(({ card, mod }) => mod.last4(card) === last4);
        if (!found) throw new bank.BankError(`Aucune de tes cartes ne finit par ${last4}.`);
        return found;
    }
    if (mine.length > 1) {
        throw new bank.BankError(`Tu as plusieurs cartes : précise \`carte\` (${mine.map(({ card, mod }) => mod.last4(card)).join(", ")}).`);
    }
    return mine[0];
}

function ownerName(card) {
    const p = bank.getPlayer(card.owner_id);
    return p ? bank.fullName(p) : "—";
}

function whose(card, mod) {
    if (mod === bankCards) {
        const src = bankCards.accountOf(card);
        if (card.account_kind === "company") return `Compte Pro **${src?.name || "—"}**${card.kind === "secondary" ? ` (${card.relation})` : ""}`;
        return card.kind === "secondary" ? `Compte de **${src?.name || "—"}** (${card.relation})` : "Ta carte principale";
    }
    if (mod === sovereign) return `Entreprise **${companies.getCompany(card.company_id)?.name || "—"}** (${card.role})`;
    return card.kind === "secondary" ? `Compte de **${ownerName(card)}** (${card.relation})` : "Ta carte principale";
}

// Qui doit voir son solde bouger après un paiement ou un retrait
function payerIds(card, mod) {
    if (mod === bankCards) return bankCards.payerIds(card);
    return mod === sovereign ? companies.peopleOf(card.company_id) : [card.owner_id];
}

module.exports = {
    data: new SlashCommandBuilder()
        .setName("carte")
        .setDescription("💳 Ta carte bancaire : payer, retirer du liquide, voir tes plafonds")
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
                const list = allCards(user.id);
                if (!list.length) return reply(ui.info("💳 Cartes bancaires", "Tu n'as aucune carte."));
                return reply(ui.info("💳 Tes cartes", null, list.map(({ card: c, mod }) => {
                    const u = mod.usage(c);
                    return {
                        name: `${mod.cardName(c)} · ${mod.STATUS_LABELS[c.status]}`,
                        value: [
                            whose(c, mod),
                            `Paiements : reste **${bank.formatMoney(u.payLeft)}** sur ${bank.formatMoney(c.pay_limit)} (30 jours)`,
                            `Retraits : reste **${bank.formatMoney(u.withdrawLeft)}** sur ${bank.formatMoney(c.withdraw_limit)} (30 jours)`,
                            `Expire fin ${c.expires}`
                        ].join("\n"),
                        inline: false
                    };
                })));
            }

            if (sub === "payer") {
                const { card, mod } = pickCard(user.id, interaction.options.getString("carte"));
                const cents = Math.round(interaction.options.getNumber("montant") * 100);
                const result = mod.pay({
                    cardId: card.id, holderId: user.id,
                    toAccount: interaction.options.getString("compte"),
                    amountCents: cents, note: interaction.options.getString("motif")
                });
                live.emit(payerIds(card, mod), "bank", {});
                live.emit(payerIds(card, mod), "imperial", {});
                const t = result.target;
                if (t.kind === "company") live.emit([t.row.owner_id, ...bank.getMembers(t.row.id).map((m) => m.discord_id)], "bank", {});
                else if (t.kind === "imperial_company") live.emit(companies.peopleOf(t.row.id), "imperial", {});
                else if (t.row.discord_id) live.emit(t.row.discord_id, "bank", {});
                const fields = [
                    { name: "💳 Carte", value: mod.cardName(card), inline: true },
                    { name: "🏦 Payé à", value: t.name, inline: true },
                    { name: "💵 Montant", value: `**${bank.formatMoney(cents)}**`, inline: false },
                    { name: "📊 Reste à dépenser (30 j)", value: bank.formatMoney(result.usage.payLeft), inline: true }
                ];
                await reply(ui.success("💳 Paiement accepté", null, fields));
                return ui.sendLog(interaction.client, ui.logEmbed({ title: `💳 Paiement par carte · ${mod.cardName(card)}`, color: GOLD, member: user, fields }));
            }

            if (sub === "retirer") {
                const { card, mod } = pickCard(user.id, interaction.options.getString("carte"));
                const dollars = interaction.options.getInteger("montant");
                const family = mod === sovereign ? "sovereign" : mod === bankCards ? "buckme" : "noir";
                const result = inv.withdrawCashImperialCard({ discordId: user.id, cardId: card.id, dollars, family });
                live.emit(payerIds(card, mod), "bank", {});
                live.emit(payerIds(card, mod), "imperial", {});
                const fields = [
                    { name: "💳 Carte", value: mod.cardName(card), inline: true },
                    { name: "💵 Retiré", value: `**${bank.formatMoney(dollars * 100)}**`, inline: true },
                    { name: "💵 Liquide sur toi", value: bank.formatMoney(result.cash * 100), inline: true }
                ];
                await reply(ui.success("💵 Retrait effectué", "Le liquide est dans ton inventaire.", fields));
                return ui.sendLog(interaction.client, ui.logEmbed({ title: `💵 Retrait par carte · ${mod.cardName(card)}`, color: GOLD, member: user, fields }));
            }
        } catch (error) {
            if (error instanceof bank.BankError || error instanceof inv.InventoryError) {
                return ui.replyPrivate(interaction, ui.error(error.message));
            }
            throw error;
        }
    }
};
