// Membre parti du serveur (de lui-même, expulsé ou banni) : carte de départ.

const { sendMemberCard } = require("../members/cards");

module.exports = {
    name: "guildMemberRemove",

    async execute(client, member) {
        if (!member || member.user?.bot) return;
        const guildId = client.config.discord.guildId;
        if (guildId && member.guild?.id !== guildId) return;
        await sendMemberCard(client, member, "departure");
    }
};
