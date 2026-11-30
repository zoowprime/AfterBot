
const { EmbedBuilder } = require("discord.js");

module.exports = {
    name: "voiceStateUpdate",

    async execute(client, oldState, newState) {
        const config = client.config;

        const entretienChannels = config.voiceChannels.entretien;
        const arrivantRole = config.roles.arrivant;
        const oralRole = config.roles.oralEnCours;
        const logChannelId = config.channels.logs;

        const member = newState.member || oldState.member;

        if (!member || member.user.bot) return;

        const oldChannel = oldState.channel;
        const newChannel = newState.channel;

        const wasInEntretien = entretienChannels.includes(oldState.channelId);
        const isInEntretien = entretienChannels.includes(newState.channelId);

        // Récupération du salon de logs
        let logChannel = null;

        if (logChannelId) {
            logChannel = await newState.guild.channels.fetch(logChannelId).catch(() => null);
        }

        // Fonction de création des logs
        async function sendLog(title, description) {
            if (!logChannel) return;

            const embed = new EmbedBuilder()
                .setColor(0x8B0000)
                .setTitle(title)
                .setDescription(description)
                .setTimestamp();

            await logChannel.send({ embeds: [embed] }).catch(console.error);
        }

        // ================================
        // LOGS VOCAUX
        // ================================

        // Entrée dans un salon vocal
        if (!oldChannel && newChannel) {
            await sendLog(
                "🔊 Entrée en vocal",
                `**Membre :** ${member}\n**Salon :** ${newChannel}\n**ID :** \`${member.id}\``
            );
        }

        // Sortie d'un salon vocal
        else if (oldChannel && !newChannel) {
            await sendLog(
                "🔇 Sortie du vocal",
                `**Membre :** ${member}\n**Salon quitté :** ${oldChannel}\n**ID :** \`${member.id}\``
            );
        }

        // Déplacement entre salons
        else if (oldChannel && newChannel && oldChannel.id !== newChannel.id) {
            await sendLog(
                "🔀 Déplacement vocal",
                `**Membre :** ${member}\n**Départ :** ${oldChannel}\n**Arrivée :** ${newChannel}\n**ID :** \`${member.id}\``
            );
        }

        // ================================
        // GESTION AUTOMATIQUE DE L'ORAL
        // ================================

        // Entrée dans un salon d'entretien
        if (!wasInEntretien && isInEntretien) {
            if (member.roles.cache.has(arrivantRole)) {
                try {
                    await member.roles.remove(arrivantRole, "Entrée dans un salon d'entretien");

                    await sendLog(
                        "📋 Rôle retiré",
                        `**Membre :** ${member}\n**Rôle retiré :** <@&${arrivantRole}>\n**Motif :** Entrée en entretien`
                    );
                } catch (error) {
                    console.error("Erreur lors du retrait du rôle Arrivant :", error);
                }
            }

            if (!member.roles.cache.has(oralRole)) {
                try {
                    await member.roles.add(oralRole, "Début de l'entretien");

                    await sendLog(
                        "🎙️ Oral commencé",
                        `**Membre :** ${member}\n**Rôle ajouté :** <@&${oralRole}>\n**Salon :** ${newChannel}`
                    );
                } catch (error) {
                    console.error("Erreur lors de l'ajout du rôle Oral en cours :", error);
                }
            }
        }

        // Sortie des salons d'entretien
        if (wasInEntretien && !isInEntretien) {
            if (member.roles.cache.has(oralRole)) {
                try {
                    await member.roles.remove(oralRole, "Fin de l'entretien");

                    await sendLog(
                        "🎙️ Oral terminé",
                        `**Membre :** ${member}\n**Rôle retiré :** <@&${oralRole}>\n**Salon quitté :** ${oldChannel}`
                    );
                } catch (error) {
                    console.error("Erreur lors du retrait du rôle Oral en cours :", error);
                }
            }

            if (!member.roles.cache.has(arrivantRole)) {
                try {
                    await member.roles.add(arrivantRole, "Retour après l'entretien");

                    await sendLog(
                        "📋 Rôle restauré",
                        `**Membre :** ${member}\n**Rôle ajouté :** <@&${arrivantRole}>\n**Motif :** Fin de l'entretien`
                    );
                } catch (error) {
                    console.error("Erreur lors de la restauration du rôle Arrivant :", error);
                }
            }
        }
    }
};
