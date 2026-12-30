// =========================================
// ARRIVÉES ET DÉPARTS
// -----------------------------------------
// Le texte de départ reste neutre : il sert aussi pour une expulsion ou un ban.
// Une carte avec l'avatar du membre sur un fond du panel, différent pour
// l'arrivée et pour le départ. Salon : CHANNEL_WELCOME_ID (voir src/config.js).
// =========================================

const { ActionRowBuilder, AttachmentBuilder, ContainerBuilder, MessageFlags, escapeMarkdown } = require("discord.js");
const ui = require("../utils/embeds");
const { avatarBanner, readableName } = require("../visuals/banners");

const CARDS = {
    arrival: { scene: 4, color: 0x4CC9F0, kicker: "ARRIVÉE", file: "arrivee.jpg" },
    departure: { scene: 1, color: 0xFF8A5C, kicker: "DÉPART", file: "depart.jpg" }
};

const count = (n) => Number(n).toLocaleString("fr-FR");

function textOf(kind, member, config) {
    const total = member.guild.memberCount;
    if (kind === "departure") {
        // Une mention d'un membre parti s'affiche mal : on écrit son pseudo
        return `### 👋 À bientôt **${escapeMarkdown(readableName(member.displayName, member.user.username))}**\n` +
            `Une page se tourne, la ville continue.${total ? `\n-# Nous sommes maintenant ${count(total)} membres.` : ""}`;
    }
    const tickets = config.channels.tickets;
    return `### 🌴 Bienvenue ${member}\n` +
        "Pose tes valises, ta nouvelle vie commence ici. Prochaine étape : ta **candidature sur le panel**, puis ton entretien vocal pour obtenir la whitelist." +
        (tickets ? `\n-# Une question ? Ouvre un ticket dans <#${tickets}>.` : "");
}

async function memberCard(kind, member, config) {
    const { file, ...look } = CARDS[kind];
    const name = readableName(member.displayName, member.user.username);
    const total = member.guild.memberCount;
    const arrival = kind === "arrival";
    const picture = await avatarBanner({
        ...look,
        title: `${arrival ? "Bienvenue" : "À bientôt"} ${name}`,
        subtitle: arrival ? (total ? `Tu es le membre n° ${count(total)}` : "Ton histoire commence ici.") : "Une histoire se termine.",
        avatarUrl: member.user.displayAvatarURL({ extension: "png", size: 256 })
    });
    const box = new ContainerBuilder()
        .setAccentColor(look.color)
        .addMediaGalleryComponents(ui.image(file, `${arrival ? "Arrivée" : "Départ"} de ${name}`))
        .addTextDisplayComponents(ui.text(textOf(kind, member, config)));
    const url = arrival && ui.panelUrl(config.api?.phoneUrl);
    if (url) box.addActionRowComponents(new ActionRowBuilder().addComponents(ui.panelButton(url)));
    return {
        components: [box],
        files: [new AttachmentBuilder(picture, { name: file })],
        flags: MessageFlags.IsComponentsV2,
        allowedMentions: { users: arrival ? [member.id] : [] }
    };
}

// Ne plante jamais : une carte ratée ne bloque ni le rôle ni le bot
async function sendMemberCard(client, member, kind) {
    const id = client.config.channels?.welcome;
    if (!id) return;
    try {
        const channel = await client.channels.fetch(id);
        await channel.send(await memberCard(kind, member, client.config));
    } catch (error) {
        console.error(`❌ Carte d'arrivée ou de départ impossible (${error.message}). Le bot doit pouvoir voir le salon ${id}, envoyer des messages et joindre des fichiers.`);
    }
}

module.exports = { memberCard, sendMemberCard };
