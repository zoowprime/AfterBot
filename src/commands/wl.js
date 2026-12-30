const {
    ActionRowBuilder,
    AttachmentBuilder,
    ChannelType,
    ContainerBuilder,
    MessageFlags,
    SlashCommandBuilder
} = require("discord.js");
const ui = require("../utils/embeds");
const { sendDm } = require("../api/panelLog");
const { THEMES } = require("../visuals/themes");
const { avatarBanner, readableName } = require("../visuals/banners");

// « 📜・whitelist » => « whitelist »
const plainName = (name) => name.normalize("NFKD").toLowerCase().replace(/[^a-z0-9]/g, "");

// Salon des annonces : CHANNEL_WHITELIST_ID, sinon le seul salon textuel nommé « whitelist »
async function whitelistChannel(interaction) {
    const id = interaction.client.config.channels?.whitelist;
    if (id) return interaction.client.channels.fetch(id);
    const channels = await interaction.guild.channels.fetch();
    const found = [...channels.values()].filter((c) => c
        && [ChannelType.GuildText, ChannelType.GuildAnnouncement].includes(c.type)
        && plainName(c.name) === "whitelist");
    if (found.length !== 1) throw new Error(`${found.length} salon(s) nommé(s) « whitelist »`);
    return found[0];
}

module.exports = {
    data: new SlashCommandBuilder()
        .setName("wl")
        .setDescription("📜 Ajoute un membre à la whitelist d'After Story")
        .addUserOption(option =>
            option
                .setName("membre")
                .setDescription("👤 Le membre à whitelist")
                .setRequired(true)
        )
        .addStringOption(option =>
            option
                .setName("type")
                .setDescription("🏷️ Légale ou illégale")
                .setRequired(true)
                .addChoices(
                    { name: "Whitelist légale", value: "Whitelist légale" },
                    { name: "Whitelist illégale", value: "Whitelist illégale" }
                )
        )
        .addStringOption(option =>
            option
                .setName("informations")
                .setDescription("ℹ️ Informations complémentaires (facultatif)")
                .setRequired(false)
                .setMaxLength(900)
        )
        .addUserOption(option =>
            option
                .setName("parrain")
                .setDescription("🤝 Le membre qui l'a parrainé (facultatif)")
                .setRequired(false)
        ),

    async execute(interaction) {
        const { roles, api } = interaction.client.config;
        const joueur = interaction.options.getMember("membre");
        const typeWL = interaction.options.getString("type");
        const informations = interaction.options.getString("informations");
        const parrain = interaction.options.getUser("parrain");

        let problem = null;
        if (!joueur || !joueur.manageable) problem = "Ce membre ne peut pas être modifié par AfterBot.";
        else if (joueur.user.bot) problem = "Les bots ne peuvent pas recevoir de whitelist.";
        else if (joueur.roles.cache.has(roles.whitelist)) problem = `${joueur} possède déjà le rôle Whitelist.`;
        if (problem) return ui.replyPrivate(interaction, ui.error(problem));

        await interaction.deferReply({ flags: MessageFlags.Ephemeral });

        try {
            await joueur.roles.add(roles.whitelist);
            for (const old of [roles.arrivant, roles.oralEnCours, roles.candidatureValidee]) {
                if (old && joueur.roles.cache.has(old)) await joueur.roles.remove(old);
            }
        } catch (error) {
            console.error("Erreur lors de l'attribution de la whitelist :", error);
            return ui.replyPrivate(interaction, ui.error("Une erreur est survenue lors de l'attribution de la whitelist."));
        }

        const fields = [
            { name: "🏷️ Type", value: typeWL, inline: true },
            { name: "🤝 Parrain", value: parrain ? `${parrain}` : "Aucun", inline: true },
            informations ? { name: "ℹ️ Informations", value: informations, inline: false } : null
        ];
        const steps = "**Pour commencer**\n1. Ouvre le panel et connecte-toi avec Discord.\n2. Crée ton personnage : ton téléphone arrive tout seul.\n3. Clique sur « Je suis en jeu » et entre en scène.";
        const wl = ui.themed("whitelist");

        const sent = await sendDm(interaction.client, joueur.id, { embeds: [wl.card({
            title: "🎉 Tu es whitelisté sur After Story",
            description: steps,
            fields: [...fields, { name: "✅ Validé par", value: `${interaction.user}`, inline: true }]
        })] });
        await ui.sendLog(interaction.client, ui.logEmbed({
            title: "📜 Whitelist accordée", color: ui.COLORS.success,
            member: joueur.user, staff: interaction.user, fields
        }));

        // Annonce visible de tous dans le salon whitelist, avec l'avatar du joueur
        let announced;
        try {
            const channel = await whitelistChannel(interaction);
            const banner = await avatarBanner({
                ...THEMES.whitelist,
                kicker: "WHITELIST",
                title: `Bienvenue ${readableName(joueur.displayName, joueur.user.username)}`,
                subtitle: "Ton histoire commence maintenant.",
                avatarUrl: joueur.user.displayAvatarURL({ extension: "png", size: 256 })
            });
            const box = new ContainerBuilder()
                .setAccentColor(THEMES.whitelist.color)
                .addMediaGalleryComponents(ui.image("bienvenue.jpg", `Bienvenue ${joueur.displayName}`))
                .addTextDisplayComponents(ui.text(`### 🎉 Félicitations ${joueur} !\nTu rejoins la whitelist d'**After Story** en tant que **${typeWL}**.`))
                .addSeparatorComponents(ui.line())
                .addTextDisplayComponents(ui.text(steps));
            const url = ui.panelUrl(api?.phoneUrl);
            if (url) box.addActionRowComponents(new ActionRowBuilder().addComponents(ui.panelButton(url)));
            await channel.send({
                components: [box],
                files: [new AttachmentBuilder(banner, { name: "bienvenue.jpg" })],
                flags: MessageFlags.IsComponentsV2,
                allowedMentions: { users: [joueur.id] }
            });
            announced = `Envoyée dans ${channel}`;
        } catch (error) {
            // La whitelist est déjà donnée : seule l'annonce a échoué, et on le dit au staff
            console.error("Annonce de whitelist impossible :", error);
            announced = "⚠️ Non envoyée : le salon whitelist est introuvable, ou AfterBot ne peut pas y écrire.";
        }

        await ui.replyPrivate(interaction, ui.success("📜 Whitelist accordée", `${joueur} est maintenant whitelisté.`, [
            ...fields,
            { name: "📨 Message privé", value: sent ? "Envoyé" : "Non reçu (MP fermés)", inline: true },
            { name: "📣 Annonce", value: announced, inline: true }
        ])).catch((error) => console.error("Réponse à /wl impossible :", error));
    }
};
