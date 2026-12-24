// Nouveau membre sur le serveur Discord : carte de bienvenue et rôle « arrivant » automatiques.
// Il faut l'intent « Server Members » (Developer Portal > Bot > Privileged Gateway Intents)
// et que le rôle du bot soit placé AU-DESSUS du rôle arrivant.

const { sendMemberCard } = require("../members/cards");

module.exports = {
    name: "guildMemberAdd",

    async execute(client, member) {
        if (!member || member.user?.bot) return;

        const config = client.config;
        if (config.discord.guildId && member.guild?.id !== config.discord.guildId) return;

        // Le rôle n'attend pas la carte, et l'un n'empêche jamais l'autre
        const card = sendMemberCard(client, member, "arrival");
        await giveRole(config, member);
        await card;
    }
};

async function giveRole(config, member) {
    const roleId = config.roles.arrivant;
    if (!roleId) {
        console.warn("⚠️ ROLE_ARRIVANT manquant dans le .env : rôle arrivant non donné.");
        return;
    }

    try {
        await member.roles.add(roleId, "Nouvel arrivant sur le serveur");
        console.log(`👋 Rôle arrivant donné à ${member.user?.tag || member.id}`);
    } catch (error) {
        // 50013 : le rôle du bot est sous le rôle arrivant, ou permission « Gérer les rôles » manquante
        const hint = error?.code === 50013
            ? " (place le rôle du bot au-dessus du rôle arrivant et donne-lui « Gérer les rôles »)"
            : "";
        console.error(`❌ Impossible de donner le rôle arrivant à ${member.user?.tag || member.id}${hint} :`, error?.message || error);
    }
}
