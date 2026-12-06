// =========================================
// EMBEDS AFTERBOT — un seul style pour tout le bot
// -----------------------------------------
// - logEmbed / sendLog : les logs du salon staff (style « fiche »)
// - success / error / info : les réponses visibles seulement par toi
// =========================================

const { EmbedBuilder, MessageFlags } = require("discord.js");

const COLORS = {
    bank: 0x2ECC71,        // vert : tout ce qui touche à la banque / au téléphone
    moderation: 0x8B0000,  // rouge foncé : sanctions
    success: 0x2ECC71,
    error: 0xE74C3C,
    warning: 0xF39C12,
    info: 0x5865F2,
    company: 0x9B59B6     // violet : entreprises
};

const FOOTER = "AfterBot • After Story";

const now = () => `<t:${Math.floor(Date.now() / 1000)}:F>`;
const memberLine = (user) => `${user} (${user.tag})`;

// Fiche de log :
//   titre avec emoji, 👤 Membre, <champs>, 👮 Staff, 📅 Date, vignette, footer + heure
function logEmbed({ title, color = COLORS.bank, member, fields = [], staff, description }) {
    const embed = new EmbedBuilder()
        .setColor(color)
        .setTitle(title)
        .setFooter({ text: FOOTER })
        .setTimestamp();

    if (description) embed.setDescription(description);
    if (member) embed.setThumbnail(member.displayAvatarURL({ size: 256 }));

    const all = [];
    if (member) all.push({ name: "👤 Membre", value: memberLine(member), inline: false });
    all.push(...fields.filter(Boolean));
    if (staff) all.push({ name: "👮 Staff", value: `${staff}`, inline: false });
    all.push({ name: "📅 Date", value: now(), inline: false });

    return embed.addFields(all);
}

// Envoie un embed dans le salon de logs (sans jamais faire planter la commande)
// extra : autres options du message (ex. files pour joindre une image)
async function sendLog(client, embed, extra = {}) {
    const id = client.config?.channels?.logs;
    if (!id) return;
    const channel = await client.channels.fetch(id).catch(() => null);
    await channel?.send({ embeds: [embed], ...extra }).catch(() => {});
}

// ---------- Réponses éphémères ----------

function card(color, title, description, fields = []) {
    const embed = new EmbedBuilder()
        .setColor(color)
        .setTitle(title)
        .setFooter({ text: FOOTER })
        .setTimestamp();
    if (description) embed.setDescription(description);
    const clean = fields.filter(Boolean);
    if (clean.length) embed.addFields(clean);
    return embed;
}

const success = (title, description, fields) => card(COLORS.success, title, description, fields);
const info = (title, description, fields) => card(COLORS.info, title, description, fields);
const warning = (title, description, fields) => card(COLORS.warning, title, description, fields);
const error = (description, title = "❌ Action impossible") => card(COLORS.error, title, description);

// Répond en privé (éphémère) avec un ou plusieurs embeds,
// que la commande ait déjà répondu ou non.
function replyPrivate(interaction, embeds, extra = {}) {
    const payload = { embeds: [].concat(embeds), flags: MessageFlags.Ephemeral, ...extra };
    if (interaction.replied || interaction.deferred) return interaction.followUp(payload);
    return interaction.reply(payload);
}

module.exports = {
    COLORS,
    FOOTER,
    logEmbed,
    sendLog,
    success,
    info,
    warning,
    error,
    replyPrivate,
    memberLine
};
