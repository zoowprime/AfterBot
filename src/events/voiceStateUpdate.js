
const ui = require("../utils/embeds");

const VOICE = 0x4CC9F0;
const ORAL = 0xF5A524;

module.exports = {
    name: "voiceStateUpdate",

    async execute(client, oldState, newState) {
        const config = client.config;

        const entretienChannels = config.voiceChannels.entretien;
        const arrivantRole = config.roles.arrivant;
        const oralRole = config.roles.oralEnCours;

        const member = newState.member || oldState.member;

        if (!member || member.user.bot) return;

        const oldChannel = oldState.channel;
        const newChannel = newState.channel;

        const wasInEntretien = entretienChannels.includes(oldState.channelId);
        const isInEntretien = entretienChannels.includes(newState.channelId);

        const sendLog = (title, fields, color = VOICE) =>
            ui.sendLog(client, ui.logEmbed({ title, color, member: member.user, fields }));
        const field = (name, value) => ({ name, value: `${value}`, inline: true });

        // ================================
        // LOGS VOCAUX
        // ================================

        // Entrée dans un salon vocal
        if (!oldChannel && newChannel) {
            await sendLog("🔊 Entrée en vocal", [field("🔊 Salon", newChannel)]);
        }

        // Sortie d'un salon vocal
        else if (oldChannel && !newChannel) {
            await sendLog("🔇 Sortie du vocal", [field("🔇 Salon quitté", oldChannel)]);
        }

        // Déplacement entre salons
        else if (oldChannel && newChannel && oldChannel.id !== newChannel.id) {
            await sendLog("🔀 Déplacement vocal", [field("↩️ Départ", oldChannel), field("➡️ Arrivée", newChannel)]);
        }

        // ================================
        // GESTION AUTOMATIQUE DE L'ORAL
        // ================================

        // Entrée dans un salon d'entretien
        if (!wasInEntretien && isInEntretien) {
            if (member.roles.cache.has(arrivantRole)) {
                try {
                    await member.roles.remove(arrivantRole, "Entrée dans un salon d'entretien");

                    await sendLog("📋 Rôle retiré", [field("➖ Rôle retiré", `<@&${arrivantRole}>`), field("📝 Motif", "Entrée en entretien")], ORAL);
                } catch (error) {
                    console.error("Erreur lors du retrait du rôle Arrivant :", error);
                }
            }

            if (!member.roles.cache.has(oralRole)) {
                try {
                    await member.roles.add(oralRole, "Début de l'entretien");

                    await sendLog("🎙️ Oral commencé", [field("➕ Rôle ajouté", `<@&${oralRole}>`), field("🎙️ Salon", newChannel)], ORAL);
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

                    await sendLog("🎙️ Oral terminé", [field("➖ Rôle retiré", `<@&${oralRole}>`), field("🎙️ Salon quitté", oldChannel)], ORAL);
                } catch (error) {
                    console.error("Erreur lors du retrait du rôle Oral en cours :", error);
                }
            }

            if (!member.roles.cache.has(arrivantRole)) {
                try {
                    await member.roles.add(arrivantRole, "Retour après l'entretien");

                    await sendLog("📋 Rôle restauré", [field("➕ Rôle ajouté", `<@&${arrivantRole}>`), field("📝 Motif", "Fin de l'entretien")], ORAL);
                } catch (error) {
                    console.error("Erreur lors de la restauration du rôle Arrivant :", error);
                }
            }
        }
    }
};
