// =========================================
// PANEL : LOGS DISCORD ET MESSAGES PRIVÉS
// -----------------------------------------
// Les actions faites depuis le panel envoient les mêmes fiches de log que
// les commandes Discord (salon de logs), avec « via le panel » en plus.
// Une erreur de log ou de MP n'annule jamais l'action.
// =========================================

const ui = require("../utils/embeds");

// Un utilisateur Discord (ou, s'il est introuvable, un remplaçant qui
// s'affiche quand même correctement dans une fiche de log)
async function userOf(client, discordId) {
    const id = String(discordId);
    const user = client.users?.fetch ? await client.users.fetch(id).catch(() => null) : null;
    if (user) return user;
    return {
        id,
        tag: id,
        username: id,
        toString: () => `<@${id}>`,
        displayAvatarURL: () => null,
        send: async () => { throw new Error("Utilisateur introuvable"); }
    };
}

async function sendLog(client, { title, memberId = null, staffId = null, fields = [], color }) {
    try {
        const member = memberId ? await userOf(client, memberId) : null;
        const staff = staffId ? await userOf(client, staffId) : null;
        await ui.sendLog(client, ui.logEmbed({
            title,
            color,
            member,
            staff,
            fields: [...fields, { name: "🖥️ Depuis", value: "Panel After Story", inline: true }]
        }));
    } catch (error) {
        console.error("Log panel impossible :", error);
    }
}

// MP au joueur : carte avec le bandeau du thème et un bouton vers le panel.
// Renvoie true si le message est parti.
async function sendDm(client, discordId, { embeds: [embed] }) {
    try {
        const user = await userOf(client, discordId);
        const panel = client.config?.api?.phoneUrl;
        await user.send(await ui.toMessage(embed, { banner: true, panel }));
        return true;
    } catch {
        return false;
    }
}

module.exports = { userOf, sendLog, sendDm };
