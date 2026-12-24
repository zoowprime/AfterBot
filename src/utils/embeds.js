// =========================================
// MESSAGES AFTERBOT — un seul style pour tout le bot
// -----------------------------------------
// - logEmbed / sendLog : les fiches du salon de logs (compactes)
// - success / error / info / warning / card : le contenu d'un message
// - toMessage : transforme ce contenu en carte Discord moderne
//   (bandeau, titre, texte, boutons). Utilisé par replyPrivate et sendDm.
// - themed("banque") : les mêmes fonctions, aux couleurs d'un thème
//   (voir src/visuals/themes.js)
// =========================================

const {
    ActionRowBuilder,
    AttachmentBuilder,
    ButtonBuilder,
    ButtonStyle,
    ContainerBuilder,
    EmbedBuilder,
    MediaGalleryBuilder,
    MediaGalleryItemBuilder,
    MessageFlags,
    SectionBuilder,
    SeparatorBuilder,
    TextDisplayBuilder,
    ThumbnailBuilder
} = require("discord.js");
const config = require("../config");
const { THEMES } = require("../visuals/themes");
const { themeBanner } = require("../visuals/banners");

const COLORS = {
    bank: 0x3DDC97,        // vert : tout ce qui touche à la banque / au téléphone
    moderation: 0xE5484D,  // rouge : sanctions
    success: 0x3DDC97,
    error: 0xE5484D,
    warning: 0xF5A524,
    info: 0xA45CFF,        // violet After Story
    company: 0x4C8DFF      // bleu : entreprises
};

const FOOTER = "AfterBot • After Story";
const MAX_TEXT = 4000;     // limite de Discord pour tout le texte d'une carte

const memberLine = (user) => `${user} (${user.tag})`;

// Adresse publique du panel ; null en local (Discord refuse les adresses locales)
const panelUrl = (url = config.api.phoneUrl) => (String(url || "").startsWith("https://") ? url : null);

function panelButton(url) {
    return new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel("Ouvrir le panel").setEmoji("🎮").setURL(url);
}

// ---------- Fiche de log ----------

// Titre, membre et staff en tête, puis les détails en colonnes
function logEmbed({ title, color = COLORS.info, member, fields = [], staff, description }) {
    const url = panelUrl();
    const head = [
        member ? `👤 **Membre** : ${member} (\`${member.tag}\`)` : null,
        staff ? `👮 **Staff** : ${staff}` : null
    ].filter(Boolean).join("\n");

    const embed = new EmbedBuilder()
        .setColor(color)
        .setAuthor({ name: "Journal After Story", ...(url ? { iconURL: `${url}/aftericon.png` } : {}) })
        .setTitle(title)
        .setFooter({ text: FOOTER })
        .setTimestamp();

    const text = [head, description].filter(Boolean).join("\n\n");
    if (text) embed.setDescription(text);
    if (member) embed.setThumbnail(member.displayAvatarURL({ size: 256 }));
    const clean = fields.filter(Boolean);
    if (clean.length) embed.addFields(clean);
    return embed;
}

// Envoie une fiche dans le salon de logs (sans jamais faire planter la commande)
// extra : autres options du message (ex. files pour joindre une image)
async function sendLog(client, embed, extra = {}) {
    const id = client.config?.channels?.logs;
    if (!id) return;
    const channel = await client.channels.fetch(id).catch(() => null);
    await channel?.send({ embeds: [embed], allowedMentions: { parse: [] }, ...extra }).catch(() => {});
}

// ---------- Contenu d'un message ----------

const themeOf = new WeakMap();

function card({ title, description, fields = [], theme = "after", color = THEMES[theme].color, thumbnail, footer }) {
    const embed = new EmbedBuilder()
        .setColor(color)
        .setTitle(title)
        .setFooter({ text: footer || (theme === "after" ? "After Story" : `After Story • ${THEMES[theme].label}`) });
    if (description) embed.setDescription(description);
    if (thumbnail) embed.setThumbnail(thumbnail);
    const clean = fields.filter(Boolean);
    if (clean.length) embed.addFields(clean);
    themeOf.set(embed, theme);
    return embed;
}

function themed(theme) {
    return {
        ...module.exports,
        card: (options) => card({ theme, ...options }),
        success: (title, description, fields) => card({ title, description, fields, theme, color: COLORS.success }),
        info: (title, description, fields) => card({ title, description, fields, theme }),
        warning: (title, description, fields) => card({ title, description, fields, theme, color: COLORS.warning }),
        error: (description, title = "❌ Action impossible") => card({ title, description, theme, color: COLORS.error })
    };
}

// ---------- Carte Discord (Components V2) ----------

const text = (content) => new TextDisplayBuilder().setContent(content);
const line = () => new SeparatorBuilder().setDivider(true);

function image(file, description) {
    const item = new MediaGalleryItemBuilder().setURL(`attachment://${file}`);
    if (description) item.setDescription(description);
    return new MediaGalleryBuilder().addItems(item);
}

// Champs : ceux en ligne tiennent sur une ligne, les autres passent dessous
function fieldsText(fields) {
    return fields.map((f) => (f.inline ? `**${f.name}** : ${f.value}` : `**${f.name}**\n${f.value}`)).join("\n");
}

function cut(value, max) {
    return value.length <= max ? value : `${value.slice(0, Math.max(0, max - 1))}…`;
}

function toContainer(embed, { banner = null, buttons = [] } = {}) {
    const data = embed.toJSON();
    const title = data.title ? `### ${data.title}` : "";
    const footer = data.footer?.text ? `-# ${data.footer.text}` : "";
    // Le total ne doit jamais dépasser la limite, sinon Discord refuse le message
    const fields = cut(fieldsText(data.fields || []), MAX_TEXT - title.length - footer.length - 200);
    const description = cut(data.description || "", MAX_TEXT - title.length - footer.length - fields.length - 10);

    const box = new ContainerBuilder().setAccentColor(data.color ?? COLORS.info);
    if (banner) box.addMediaGalleryComponents(image(banner));
    const main = [title, description].filter(Boolean).join("\n");
    if (data.thumbnail?.url) {
        box.addSectionComponents(new SectionBuilder().addTextDisplayComponents(text(main))
            .setThumbnailAccessory(new ThumbnailBuilder().setURL(data.thumbnail.url)));
    } else box.addTextDisplayComponents(text(main));
    if (fields) box.addSeparatorComponents(line()).addTextDisplayComponents(text(fields));
    if (buttons.length) box.addActionRowComponents(new ActionRowBuilder().addComponents(buttons));
    if (footer) box.addTextDisplayComponents(text(footer));
    return box;
}

// banner : ajoute le bandeau du thème. panel : adresse du panel pour le bouton.
async function toMessage(embed, { banner = false, panel = null, buttons = [] } = {}) {
    const theme = themeOf.get(embed) || "after";
    let file = null;
    if (banner) {
        // Une image ratée n'empêche jamais le message de partir
        const picture = await themeBanner(theme).catch((error) => {
            console.error("Bandeau impossible :", error);
            return null;
        });
        if (picture) file = new AttachmentBuilder(picture, { name: `bandeau-${theme}.jpg` });
    }
    const url = THEMES[theme].panel === false ? null : panelUrl(panel);
    return {
        components: [toContainer(embed, { banner: file?.name, buttons: url ? [...buttons, panelButton(url)] : buttons })],
        files: file ? [file] : [],
        flags: MessageFlags.IsComponentsV2
    };
}

// ---------- Réponses éphémères ----------

const success = (title, description, fields) => card({ title, description, fields, color: COLORS.success });
const info = (title, description, fields) => card({ title, description, fields });
const warning = (title, description, fields) => card({ title, description, fields, color: COLORS.warning });
const error = (description, title = "❌ Action impossible") => card({ title, description, color: COLORS.error });

// Répond en privé (éphémère), que la commande ait déjà répondu ou non.
async function replyPrivate(interaction, embed, options) {
    const payload = await toMessage(embed, options);
    // Réponse privée en attente (deferReply) : on la remplit. Après un deferUpdate, au
    // contraire, « editReply » écraserait le message du bouton : on envoie un message à part.
    if (interaction.deferred && !interaction.replied && interaction.ephemeral) return interaction.editReply(payload);
    payload.flags |= MessageFlags.Ephemeral;
    return interaction.replied || interaction.deferred ? interaction.followUp(payload) : interaction.reply(payload);
}

module.exports = {
    COLORS,
    FOOTER,
    logEmbed,
    sendLog,
    card,
    themed,
    success,
    info,
    warning,
    error,
    text,
    line,
    image,
    toMessage,
    replyPrivate,
    panelUrl,
    panelButton,
    memberLine
};
