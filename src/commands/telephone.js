const { SlashCommandBuilder, EmbedBuilder, MessageFlags } = require("discord.js");
const bank = require("../economy/bank");

// /telephone : le joueur whitelisté reçoit son téléphone.
// Numéro 555-XXXX et numéro de compte Buckme : uniques et définitifs.
module.exports = {
    data: new SlashCommandBuilder()
        .setName("telephone")
        .setDescription("Obtenir ton téléphone AfterPhone (numéro + compte Buckme).")
        .addStringOption(option =>
            option.setName("prenom").setDescription("Prénom de ton personnage (première fois seulement).")
                .setMinLength(2).setMaxLength(20))
        .addStringOption(option =>
            option.setName("nom").setDescription("Nom de ton personnage (première fois seulement).")
                .setMinLength(2).setMaxLength(20)),

    async execute(interaction) {
        const config = interaction.client.config;
        const ephemeral = { flags: MessageFlags.Ephemeral };

        if (!interaction.member?.roles?.cache?.has(config.roles.whitelist)) {
            return interaction.reply({ content: "❌ Il faut être whitelisté pour obtenir un téléphone.", ...ephemeral });
        }

        let player = bank.getPlayer(interaction.user.id);
        let created = false;

        if (!player) {
            const prenom = interaction.options.getString("prenom");
            const nom = interaction.options.getString("nom");
            if (!prenom || !nom) {
                return interaction.reply({
                    content: "📱 Première fois : indique le **prénom** et le **nom** de ton personnage.\nExemple : `/telephone prenom:Ana nom:Diaz`",
                    ...ephemeral
                });
            }
            ({ player, created } = bank.createPlayer({
                discordId: interaction.user.id,
                firstName: prenom,
                lastName: nom
            }));
        }

        const embed = new EmbedBuilder()
            .setColor(0x2ECC71)
            .setTitle(created ? "📱 Ton téléphone est prêt !" : "📱 Ton téléphone")
            .addFields(
                { name: "👤 Titulaire", value: bank.fullName(player), inline: true },
                { name: "☎️ Numéro", value: player.phone_number, inline: true },
                { name: "🏦 Compte Buckme", value: player.account_number.match(/.{2}/g).join(" "), inline: false },
                {
                    name: "🔒 Buckme",
                    value: player.buckme_unlocked
                        ? "Compte ouvert ✅"
                        : "Verrouillé : un banquier doit ouvrir ton compte.",
                    inline: false
                },
                { name: "🔗 Ouvrir le téléphone", value: `${config.api.phoneUrl}\nConnecte-toi avec Discord.`, inline: false }
            )
            .setFooter({ text: "After Story • AfterPhone" })
            .setTimestamp();

        await interaction.reply({ embeds: [embed], ...ephemeral });

        if (created) {
            const logs = interaction.client.channels.cache.get(config.channels.logs);
            logs?.send(`📱 ${interaction.user} a obtenu son téléphone : **${bank.fullName(player)}**, ${player.phone_number}.`).catch(() => {});
        }
    }
};
