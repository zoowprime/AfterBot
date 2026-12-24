// Panneau des tickets : envoyé au démarrage du bot s'il n'est pas dans le salon,
// remplacé tout seul quand son texte, ses motifs ou son image changent.

const fs = require("fs");
const { PANEL_IMAGE, panelMessage, panelVersion } = require("../tickets/view");

// Un panneau contient les boutons « ticket_open: » (ou l'ancien menu « tickets_create »)
const contentOf = (message) => JSON.stringify(message.components.map((c) => (c.toJSON ? c.toJSON() : c)));
const isPanel = (content) => content.includes("ticket_open:") || content.includes("tickets_create");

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

        const messages = await channel.messages.fetch({ limit: 100 }).catch(() => null);
        if (!messages) {
            console.error("❌ Impossible de vérifier les messages du salon de tickets.");
            return;
        }

        const image = fs.readFileSync(PANEL_IMAGE);
        const version = panelVersion(image);
        const panels = [...messages.values()]
            .filter((m) => m.author.id === client.user.id)
            .map((m) => ({ message: m, content: contentOf(m) }))
            .filter((p) => isPanel(p.content));
        const current = panels.find((p) => p.content.includes(`tickets-${version}`));

        if (current) console.log("🎫 Panneau de tickets déjà à jour.");
        else {
            try {
                await channel.send(panelMessage(image));
                console.log("✅ Panneau de tickets envoyé.");
            } catch (error) {
                // L'ancien panneau reste en place : les joueurs peuvent toujours ouvrir un ticket
                console.error(`❌ Panneau de tickets impossible à envoyer (${error.message}). Le bot doit pouvoir envoyer des messages et joindre des fichiers dans ce salon.`);
                return;
            }
        }

        for (const old of panels) {
            if (old !== current) await old.message.delete().catch(() => {});
        }
    }
};
