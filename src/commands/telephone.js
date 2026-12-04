const { SlashCommandBuilder } = require("discord.js");
const bank = require("../economy/bank");
const ui = require("../utils/embeds");

// /telephone : le joueur reçoit son téléphone.
// Numéro 555-XXXX et numéro de compte Buckme : uniques et définitifs.
// Qui peut l'utiliser : réglé dans Discord (Paramètres du serveur > Intégrations).
module.exports = {
    data: new SlashCommandBuilder()
        .setName("telephone")
        .setDescription("📱 Récupère ton AfterPhone : numéro 555, compte Buckme et lien de connexion")
        .addStringOption(option =>
            option.setName("prenom").setDescription("👤 Prénom de ton personnage (seulement la première fois)")
                .setMinLength(2).setMaxLength(20))
        .addStringOption(option =>
            option.setName("nom").setDescription("👤 Nom de ton personnage (seulement la première fois)")
                .setMinLength(2).setMaxLength(20)),

    async execute(interaction) {
        const config = interaction.client.config;

        let player = bank.getPlayer(interaction.user.id);
        let created = false;

        if (!player) {
            const prenom = interaction.options.getString("prenom");
            const nom = interaction.options.getString("nom");
            if (!prenom || !nom) {
                return ui.replyPrivate(interaction, ui.info(
                    "📱 Première activation",
                    "Pour créer ton téléphone, indique le **prénom** et le **nom** de ton personnage.",
                    [{ name: "✏️ Exemple", value: "`/telephone prenom:Ana nom:Diaz`", inline: false }]
                ));
            }
            try {
                ({ player, created } = bank.createPlayer({
                    discordId: interaction.user.id,
                    firstName: prenom,
                    lastName: nom
                }));
            } catch (error) {
                if (error instanceof bank.BankError) return ui.replyPrivate(interaction, ui.error(error.message));
                throw error;
            }
        }

        const embed = ui.success(
            created ? "📱 Ton téléphone est prêt !" : "📱 Ton AfterPhone",
            created
                ? "Bienvenue sur **AfterPhone**. Garde bien ces informations, elles sont à toi pour toujours."
                : null,
            [
                { name: "👤 Titulaire", value: bank.fullName(player), inline: true },
                { name: "☎️ Numéro", value: `\`${player.phone_number}\``, inline: true },
                { name: "🏦 Compte Buckme", value: `\`${player.account_number.match(/.{2}/g).join(" ")}\``, inline: false },
                {
                    name: "🔒 État du compte",
                    value: player.buckme_unlocked
                        ? "✅ Compte ouvert"
                        : "⏳ Verrouillé : un banquier doit ouvrir ton compte.",
                    inline: false
                },
                { name: "🔗 Ouvrir le téléphone", value: `${config.api.phoneUrl}\nConnecte-toi avec Discord.`, inline: false }
            ]
        ).setThumbnail(interaction.user.displayAvatarURL({ size: 256 }));

        await ui.replyPrivate(interaction, embed);

        if (created) {
            await ui.sendLog(interaction.client, ui.logEmbed({
                title: "📱 Nouveau téléphone",
                member: interaction.user,
                fields: [
                    { name: "🪪 Identité RP", value: bank.fullName(player), inline: true },
                    { name: "☎️ Numéro", value: player.phone_number, inline: true },
                    { name: "🏦 Compte Buckme", value: player.account_number.match(/.{2}/g).join(" "), inline: false }
                ]
            }));
        }
    }
};
