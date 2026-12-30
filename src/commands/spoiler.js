const {
    AttachmentBuilder,
    ContainerBuilder,
    GuildPremiumTier,
    MessageFlags,
    PermissionFlagsBits,
    SlashCommandBuilder,
    SnowflakeUtil
} = require("discord.js");
const ui = require("../utils/embeds");
const { THEMES } = require("../visuals/themes");
const { themeBanner } = require("../visuals/banners");

// Formats que Discord affiche directement dans une carte (type du fichier => extension)
const FORMATS = {
    "image/png": "png",
    "image/jpeg": "jpg",
    "image/webp": "webp",
    "image/gif": "gif",
    "video/mp4": "mp4",
    "video/webm": "webm",
    "video/quicktime": "mov"
};

// Taille maximale d'un fichier envoyé par un bot, selon les boosts du serveur (en Mo)
const MAX_MB = { [GuildPremiumTier.Tier2]: 50, [GuildPremiumTier.Tier3]: 100 };
const maxMb = (guild) => MAX_MB[guild.premiumTier] || 10;

const refuse = (interaction, text) => ui.replyPrivate(interaction, ui.error(text, "❌ Spoiler impossible"));

const extensionOf = (file) => FORMATS[String(file.contentType || "").split(";")[0].trim().toLowerCase()];

// Le fichier joint à une commande est temporaire : on le renvoie dans le salon pour qu'il y reste
async function download(file) {
    const response = await fetch(file.url);
    if (!response.ok) throw new Error(`fichier illisible (${response.status})`);
    return Buffer.from(await response.arrayBuffer());
}

module.exports = {
    data: new SlashCommandBuilder()
        .setName("spoiler")
        .setDescription("👀 Publie un spoiler dans le salon spoilers et prévient tout le monde")
        // La commande notifie @everyone : cachée aux joueurs tant que Lenzo ne l'ouvre pas dans Intégrations
        .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
        .addStringOption(option =>
            option
                .setName("titre")
                .setDescription("🏷️ Le titre du spoiler")
                .setRequired(true)
                .setMaxLength(100)
        )
        .addStringOption(option =>
            option
                .setName("texte")
                .setDescription("📝 Le texte du spoiler (écris \\n pour aller à la ligne)")
                .setMaxLength(2000)
        )
        .addAttachmentOption(option =>
            option
                .setName("fichier")
                .setDescription("📎 Une image, un GIF ou une vidéo depuis ton appareil")
        ),

    async execute(interaction) {
        const title = interaction.options.getString("titre").trim();
        const body = (interaction.options.getString("texte") || "").replaceAll("\\n", "\n").trim();
        const file = interaction.options.getAttachment("fichier");

        if (!title) return refuse(interaction, "Le titre est vide.");
        if (file && !extensionOf(file)) {
            return refuse(interaction, "Ce fichier ne peut pas être affiché. Envoie une image (PNG, JPG, WEBP), un GIF ou une vidéo (MP4, WEBM, MOV).");
        }
        const limit = maxMb(interaction.guild);
        if (file && file.size > limit * 1024 * 1024) {
            return refuse(interaction, `Ce fichier est trop lourd : ${Math.ceil(file.size / 1024 / 1024)} Mo. Sur ce serveur, un bot peut envoyer ${limit} Mo au maximum.`);
        }

        await interaction.deferReply({ flags: MessageFlags.Ephemeral });

        let channel;
        let message;
        try {
            channel = await interaction.client.channels.fetch(interaction.client.config.channels.spoilers);
            const files = [new AttachmentBuilder(await themeBanner("spoiler"), { name: "bandeau-spoiler.jpg" })];
            const box = new ContainerBuilder()
                .setAccentColor(THEMES.spoiler.color)
                .addMediaGalleryComponents(ui.image("bandeau-spoiler.jpg"))
                .addTextDisplayComponents(ui.text(`## 👀 ${title}${body ? `\n${body}` : ""}`));
            if (file) {
                const name = `apercu.${extensionOf(file)}`;
                files.push(new AttachmentBuilder(await download(file), { name }));
                box.addMediaGalleryComponents(ui.image(name));
            }
            box.addSeparatorComponents(ui.line())
                .addTextDisplayComponents(ui.text(`-# After Story • Spoiler de ${interaction.user} • <t:${Math.floor(Date.now() / 1000)}:D>`));

            message = await channel.send({
                components: [ui.text("@everyone"), box],
                files,
                flags: MessageFlags.IsComponentsV2,
                allowedMentions: { parse: ["everyone"] },
                // Un envoi lent peut être retenté : Discord ignore le doublon, donc une seule notification
                nonce: SnowflakeUtil.generate().toString(),
                enforceNonce: true
            });
        } catch (error) {
            console.error("Erreur commande /spoiler :", error);
            return refuse(interaction, "Le spoiler n'a pas pu partir. AfterBot doit pouvoir voir le salon spoilers, y envoyer des messages et joindre des fichiers.");
        }

        // Sans cette permission, Discord affiche « @everyone » mais ne prévient personne
        const pinged = channel.permissionsFor(interaction.client.user)?.has(PermissionFlagsBits.MentionEveryone);
        await ui.replyPrivate(interaction, pinged
            ? ui.success("✅ Spoiler publié", `Il est en ligne : ${message.url}`)
            : ui.warning("⚠️ Spoiler publié sans notification", `Il est en ligne : ${message.url}\nDonne à AfterBot la permission « Mentionner @everyone » dans ${channel} pour prévenir tout le monde.`));
        await ui.sendLog(interaction.client, ui.logEmbed({
            title: "👀 Spoiler publié", staff: interaction.user,
            fields: [
                { name: "🏷️ Titre", value: title, inline: true },
                { name: "💬 Salon", value: `${channel}`, inline: true }
            ]
        }));
    }
};
