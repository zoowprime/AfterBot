
const {
    ChannelType,
    EmbedBuilder,
    PermissionFlagsBits,
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle
} = require("discord.js");

module.exports = {
    name: "interactionCreate",

    async execute(client, interaction) {
        const config = client.config;

        const staffRoles = [
            config.roles.moderateur,
            config.roles.respStaff,
            config.roles.admin
        ].filter(Boolean);

        const isStaff = interaction.member?.roles?.cache?.some(role =>
            staffRoles.includes(role.id)
        );

        async function sendLog(title, description) {
            const logChannelId = config.channels.logs;
            if (!logChannelId) return;

            const logChannel = await interaction.guild.channels
                .fetch(logChannelId)
                .catch(() => null);

            if (!logChannel) return;

            const embed = new EmbedBuilder()
                .setColor(0x8B0000)
                .setTitle(title)
                .setDescription(description)
                .setTimestamp();

            await logChannel.send({ embeds: [embed] }).catch(console.error);
        }

        // ================================
        // MENU DE CRÉATION
        // ================================

        if (interaction.isStringSelectMenu() &&
            interaction.customId === "tickets_create") {

            const ticketTypes = {
                question: {
                    name: "Question",
                    emoji: "❓",
                    description: "Une question concernant After Story ou son fonctionnement."
                },
                plainte: {
                    name: "Plainte",
                    emoji: "⚖️",
                    description: "Un signalement concernant un joueur ou une situation."
                },
                wipe: {
                    name: "Wipe",
                    emoji: "🧹",
                    description: "Une demande de wipe de personnage."
                },
                mort_rp: {
                    name: "Mort RP",
                    emoji: "💀",
                    description: "Une demande ou démarche concernant une Mort RP."
                },
                scene: {
                    name: "Demande de scène",
                    emoji: "🎬",
                    description: "Une demande d'accompagnement pour une scène RP."
                },
                entreprise: {
                    name: "Création d'entreprise",
                    emoji: "🏢",
                    description: "Un dossier de création d'entreprise."
                },
                groupe: {
                    name: "Création de groupe",
                    emoji: "👥",
                    description: "Un projet de création de groupe."
                },
                staff: {
                    name: "Candidature STAFF",
                    emoji: "🛡️",
                    description: "Une candidature pour rejoindre l'équipe STAFF."
                }
            };

            const type = ticketTypes[interaction.values[0]];

            if (!type) {
                return interaction.reply({
                    content: "❌ Le motif sélectionné est invalide.",
                    ephemeral: true
                });
            }

            const openCategoryId = config.ticketCategories.open;

            if (!openCategoryId) {
                return interaction.reply({
                    content: "❌ La catégorie des tickets ouverts n'est pas configurée.",
                    ephemeral: true
                });
            }

            await interaction.deferReply({ ephemeral: true });

            const guild = interaction.guild;
            const member = interaction.member;

            // Anti-doublon
            const existingTicket = guild.channels.cache.find(channel =>
                channel.parentId === openCategoryId &&
                channel.topic &&
                channel.topic.includes(`TicketUser:${member.id}`)
            );

            if (existingTicket) {
                return interaction.editReply({
                    content: `❌ Vous avez déjà un ticket ouvert : ${existingTicket}`
                });
            }

            const permissionOverwrites = [
                {
                    id: guild.id,
                    deny: [PermissionFlagsBits.ViewChannel]
                },
                {
                    id: member.id,
                    allow: [
                        PermissionFlagsBits.ViewChannel,
                        PermissionFlagsBits.SendMessages,
                        PermissionFlagsBits.ReadMessageHistory,
                        PermissionFlagsBits.AttachFiles,
                        PermissionFlagsBits.EmbedLinks
                    ]
                },
                {
                    id: client.user.id,
                    allow: [
                        PermissionFlagsBits.ViewChannel,
                        PermissionFlagsBits.SendMessages,
                        PermissionFlagsBits.ReadMessageHistory,
                        PermissionFlagsBits.ManageChannels,
                        PermissionFlagsBits.ManageMessages
                    ]
                }
            ];

            for (const roleId of staffRoles) {
                permissionOverwrites.push({
                    id: roleId,
                    allow: [
                        PermissionFlagsBits.ViewChannel,
                        PermissionFlagsBits.SendMessages,
                        PermissionFlagsBits.ReadMessageHistory,
                        PermissionFlagsBits.AttachFiles,
                        PermissionFlagsBits.EmbedLinks
                    ]
                });
            }

            const username = member.user.username
                .toLowerCase()
                .replace(/[^a-z0-9]/g, "-")
                .replace(/-+/g, "-")
                .slice(0, 20);

            let ticketChannel;

            try {
                ticketChannel = await guild.channels.create({
                    name: `ticket-${username}`,
                    type: ChannelType.GuildText,
                    parent: openCategoryId,
                    topic: `TicketUser:${member.id} | Motif:${interaction.values[0]} | Statut:Ouvert`,
                    permissionOverwrites
                });
            } catch (error) {
                console.error("Erreur lors de la création du ticket :", error);

                return interaction.editReply({
                    content: "❌ Une erreur est survenue lors de la création de votre ticket."
                });
            }

            const ticketEmbed = new EmbedBuilder()
                .setColor(0x3498DB)
                .setTitle(`${type.emoji} ${type.name}`)
                .setDescription(
                    `Bienvenue ${member} !\n\n` +
                    "Votre ticket a été créé. L'équipe d'After Story pourra bientôt prendre en charge votre demande.\n\n" +
                    `**Motif :** ${type.name}\n` +
                    `**Créateur :** ${member}\n\n` +
                    `${type.description}\n\n` +
                    "Merci de détailler votre demande afin de faciliter sa prise en charge."
                )
                .setFooter({ text: "After Story • Assistance" })
                .setTimestamp();

            if (interaction.values[0] === "entreprise") {
                ticketEmbed.addFields({
                    name: "🏢 Condition de dépôt",
                    value: "La validation préalable d'un banquier en RP est obligatoire pour déposer votre dossier."
                });
            }

            const buttons = new ActionRowBuilder().addComponents(
                new ButtonBuilder()
                    .setCustomId("ticket_wait")
                    .setLabel("Mettre en attente")
                    .setEmoji("⏳")
                    .setStyle(ButtonStyle.Secondary),

                new ButtonBuilder()
                    .setCustomId("ticket_close")
                    .setLabel("Fermer le ticket")
                    .setEmoji("🔒")
                    .setStyle(ButtonStyle.Danger)
            );

            await ticketChannel.send({
                content: `${member}`,
                embeds: [ticketEmbed],
                components: [buttons]
            });

            await sendLog(
                "🎫 Ouverture d'un ticket",
                `**Membre :** ${member} (\`${member.id}\`)\n` +
                `**Motif :** ${type.emoji} ${type.name}\n` +
                `**Salon :** ${ticketChannel}`
            );

            return interaction.editReply({
                content: `✅ Votre ticket a été créé : ${ticketChannel}`
            });
        }

        // ================================
        // BOUTONS
        // ================================

        // Seulement les boutons des tickets (les autres commandes gèrent les leurs)
        if (!interaction.isButton() || !interaction.customId.startsWith("ticket_")) return;

        const channel = interaction.channel;
        const topic = channel?.topic || "";

        const userMatch = topic.match(/TicketUser:(\d+)/);
        const ticketUserId = userMatch?.[1];

        if (!ticketUserId) {
            return interaction.reply({
                content: "❌ Impossible de retrouver le propriétaire de ce ticket.",
                ephemeral: true
            });
        }

        // ================================
        // STAFF UNIQUEMENT
        // ================================

        if (!isStaff) {
            return interaction.reply({
                content: "❌ Seul le staff Modérateur et supérieur peut utiliser ces boutons.",
                ephemeral: true
            });
        }

        // ================================
        // MISE EN ATTENTE
        // ================================

        if (interaction.customId === "ticket_wait") {
            if (topic.includes("Statut:Attente")) {
                return interaction.reply({
                    content: "⏳ Ce ticket est déjà en attente.",
                    ephemeral: true
                });
            }

            await channel.setTopic(
                topic.replace("Statut:Ouvert", "Statut:Attente")
            ).catch(() => null);

            const waitEmbed = new EmbedBuilder()
                .setColor(0x3498DB)
                .setTitle("⏳ Ticket mis en attente")
                .setDescription(
                    `Ce ticket a été mis en attente par ${interaction.member}.\n` +
                    "L'équipe pourra reprendre son traitement ultérieurement."
                )
                .setTimestamp();

            await channel.send({ embeds: [waitEmbed] });

            await sendLog(
                "⏳ Ticket mis en attente",
                `**Staff :** ${interaction.member}\n**Ticket :** ${channel}`
            );

            return interaction.reply({
                content: "⏳ Le ticket a été mis en attente.",
                ephemeral: true
            });
        }

        // ================================
        // FERMETURE
        // ================================

        if (interaction.customId === "ticket_close") {
            const closedCategoryId = config.ticketCategories.closed;

            if (!closedCategoryId) {
                return interaction.reply({
                    content: "❌ La catégorie des tickets fermés n'est pas configurée.",
                    ephemeral: true
                });
            }

            await interaction.deferReply({ ephemeral: true });

            try {
                await channel.permissionOverwrites.edit(ticketUserId, {
                    ViewChannel: false,
                    SendMessages: false
                });

                await channel.setParent(closedCategoryId, {
                    lockPermissions: false
                });

                await channel.setTopic(
                    topic.replace(/Statut:(Ouvert|Attente)/, "Statut:Fermé")
                );

                const closedButtons = new ActionRowBuilder().addComponents(
                    new ButtonBuilder()
                        .setCustomId("ticket_reopen")
                        .setLabel("Rouvrir")
                        .setEmoji("🔓")
                        .setStyle(ButtonStyle.Success),

                    new ButtonBuilder()
                        .setCustomId("ticket_delete")
                        .setLabel("Supprimer")
                        .setEmoji("🗑️")
                        .setStyle(ButtonStyle.Danger)
                );

                const closedEmbed = new EmbedBuilder()
                    .setColor(0x3498DB)
                    .setTitle("🔒 Ticket fermé")
                    .setDescription(
                        `Ce ticket a été fermé par ${interaction.member}.\n\n` +
                        "Le ticket est désormais archivé. Le staff peut le rouvrir ou le supprimer."
                    )
                    .setTimestamp();

                await channel.send({
                    embeds: [closedEmbed],
                    components: [closedButtons]
                });

                await sendLog(
                    "🔒 Ticket fermé",
                    `**Staff :** ${interaction.member}\n**Ticket :** ${channel}\n**Propriétaire :** <@${ticketUserId}>`
                );

                return interaction.editReply({
                    content: "🔒 Le ticket a été fermé et archivé."
                });
            } catch (error) {
                console.error("Erreur fermeture ticket :", error);

                return interaction.editReply({
                    content: "❌ Une erreur est survenue lors de la fermeture du ticket."
                });
            }
        }

        // ================================
        // RÉOUVERTURE
        // ================================

        if (interaction.customId === "ticket_reopen") {
            const openCategoryId = config.ticketCategories.open;

            await interaction.deferReply({ ephemeral: true });

            try {
                await channel.permissionOverwrites.edit(ticketUserId, {
                    ViewChannel: true,
                    SendMessages: true,
                    ReadMessageHistory: true,
                    AttachFiles: true,
                    EmbedLinks: true
                });

                await channel.setParent(openCategoryId, {
                    lockPermissions: false
                });

                await channel.setTopic(
                    topic.replace("Statut:Fermé", "Statut:Ouvert")
                );

                const reopenEmbed = new EmbedBuilder()
                    .setColor(0x3498DB)
                    .setTitle("🔓 Ticket rouvert")
                    .setDescription(`Ce ticket a été rouvert par ${interaction.member}.`)
                    .setTimestamp();

                const openButtons = new ActionRowBuilder().addComponents(
                    new ButtonBuilder()
                        .setCustomId("ticket_wait")
                        .setLabel("Mettre en attente")
                        .setEmoji("⏳")
                        .setStyle(ButtonStyle.Secondary),

                    new ButtonBuilder()
                        .setCustomId("ticket_close")
                        .setLabel("Fermer le ticket")
                        .setEmoji("🔒")
                        .setStyle(ButtonStyle.Danger)
                );

                await channel.send({
                    embeds: [reopenEmbed],
                    components: [openButtons]
                });

                await sendLog(
                    "🔓 Ticket rouvert",
                    `**Staff :** ${interaction.member}\n**Ticket :** ${channel}\n**Propriétaire :** <@${ticketUserId}>`
                );

                return interaction.editReply({
                    content: "🔓 Le ticket a été rouvert."
                });
            } catch (error) {
                console.error("Erreur réouverture ticket :", error);

                return interaction.editReply({
                    content: "❌ Une erreur est survenue lors de la réouverture."
                });
            }
        }

        // ================================
        // SUPPRESSION
        // ================================

        if (interaction.customId === "ticket_delete") {
            await interaction.reply({
                content: "🗑️ Le ticket sera supprimé dans quelques secondes.",
                ephemeral: true
            });

            await sendLog(
                "🗑️ Ticket supprimé",
                `**Staff :** ${interaction.member}\n**Ticket :** ${channel}\n**Propriétaire :** <@${ticketUserId}>`
            );

            setTimeout(() => {
                channel.delete("Ticket supprimé par le staff").catch(console.error);
            }, 3000);
        }
    }
};
