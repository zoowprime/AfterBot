
const {
    EmbedBuilder,
    ActionRowBuilder,
    StringSelectMenuBuilder
} = require("discord.js");

module.exports = {
    name: "clientReady",
    once: true,

    async execute(client) {
        const channelId = client.config.channels.tickets;

        if (!channelId) {
            console.error("❌ Aucun salon de tickets configuré.");
            return;
        }

        const channel = await client.channels.fetch(channelId).catch(() => null);

        if (!channel || !channel.isTextBased()) {
            console.error("❌ Salon de tickets introuvable ou invalide.");
            return;
        }

        // Vérification de l'existence du panel
        const messages = await channel.messages.fetch({ limit: 100 }).catch(() => null);

        if (!messages) {
            console.error("❌ Impossible de vérifier les messages du salon de tickets.");
            return;
        }

        const panelExists = messages.some(message =>
            message.author.id === client.user.id &&
            message.components.some(row =>
                row.components.some(component =>
                    component.customId === "tickets_create"
                )
            )
        );

        if (panelExists) {
            console.log("🎫 Panel de tickets déjà présent.");
            return;
        }

        // Embed du panel
        const embed = new EmbedBuilder()
            .setColor(0x3498DB)
            .setTitle("🎫 Assistance After Story")
            .setDescription(
                "Bienvenue dans le centre d'assistance d'**After Story**.\n\n" +
                "Vous souhaitez poser une question, signaler une situation ou effectuer une demande particulière ? Notre équipe est là pour vous accompagner.\n\n" +
                "📩 **Pour ouvrir un ticket :**\n" +
                "Sélectionnez le motif correspondant à votre demande dans le menu déroulant ci-dessous. Un salon privé sera automatiquement créé afin que vous puissiez échanger avec notre équipe.\n\n" +
                "🏢 **Création d'entreprise :**\n" +
                "Vous devez impérativement obtenir la validation préalable d'un **banquier en RP** avant de pouvoir déposer votre dossier de création d'entreprise.\n\n" +
                "⚠️ Merci de choisir le motif correspondant à votre demande et de fournir toutes les informations nécessaires une fois votre ticket ouvert."
            )
            .setFooter({
                text: "After Story • Centre d'assistance"
            })
            .setTimestamp();

        // Menu de sélection
        const menu = new StringSelectMenuBuilder()
            .setCustomId("tickets_create")
            .setPlaceholder("📩 Sélectionnez le motif de votre ticket")
            .setMinValues(1)
            .setMaxValues(1)
            .addOptions(
                {
                    label: "Question",
                    description: "Poser une question concernant le serveur ou le RP.",
                    value: "question",
                    emoji: "❓"
                },
                {
                    label: "Plainte",
                    description: "Signaler un joueur ou une situation.",
                    value: "plainte",
                    emoji: "⚖️"
                },
                {
                    label: "Wipe",
                    description: "Effectuer une demande de wipe de personnage.",
                    value: "wipe",
                    emoji: "🧹"
                },
                {
                    label: "Mort RP",
                    description: "Effectuer une démarche concernant une Mort RP.",
                    value: "mort_rp",
                    emoji: "💀"
                },
                {
                    label: "Demande de scène",
                    description: "Proposer ou demander une scène RP spécifique.",
                    value: "scene",
                    emoji: "🎬"
                },
                {
                    label: "Création d'entreprise",
                    description: "Déposer un dossier validé par un banquier en RP.",
                    value: "entreprise",
                    emoji: "🏢"
                },
                {
                    label: "Création de groupe",
                    description: "Présenter un projet de création de groupe.",
                    value: "groupe",
                    emoji: "👥"
                },
                {
                    label: "Candidature STAFF",
                    description: "Soumettre une candidature pour rejoindre le staff.",
                    value: "staff",
                    emoji: "🛡️"
                }
            );

        const row = new ActionRowBuilder().addComponents(menu);

        // Envoi automatique du panel
        await channel.send({
            embeds: [embed],
            components: [row]
        });

        console.log("✅ Panel de tickets envoyé automatiquement.");
    }
};
