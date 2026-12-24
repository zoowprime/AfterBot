// =========================================
// SESSIONS ANNONCÉES — la carte Discord
// -----------------------------------------
// Bandeau avec la date et l'heure, listes des présents et des absents, boutons.
// Identifiants des boutons : « planning_… » (voir src/events/planningInteractions.js)
// =========================================

const { ActionRowBuilder, AttachmentBuilder, ButtonBuilder, ButtonStyle, ContainerBuilder, MessageFlags, escapeMarkdown } = require("discord.js");
const ui = require("../utils/embeds");
const store = require("./store");
const { dayLabel, timeLabel } = require("./dates");
const { sessionBanner } = require("../visuals/banners");

const LOOKS = {
    open: { color: 0xA45CFF, kicker: "SESSION" },
    started: { color: 0x3DDC97, kicker: "C'EST PARTI" },
    cancelled: { color: 0xE5484D, kicker: "ANNULÉE" }
};
// Discord limite tout le texte de la carte à 4 000 caractères : chaque liste a sa part
const LIST_MAX = 1400;

const button = (id, label, emoji, style) => new ButtonBuilder().setCustomId(id).setLabel(label).setEmoji(emoji).setStyle(style);

function list(userIds) {
    if (!userIds.length) return "-# Personne pour l'instant";
    let out = "";
    for (const [i, id] of userIds.entries()) {
        const next = `${out ? " " : ""}<@${id}>`;
        if (out.length + next.length > LIST_MAX) return `${out} et **${userIds.length - i}** de plus`;
        out += next;
    }
    return out;
}

function statusLine(session, at) {
    if (session.status === "cancelled") return "❌ **Cette session est annulée.**";
    if (session.status === "started") return `🟢 **La session a commencé** <t:${at}:R>. Les votes sont clos.`;
    return `⏳ Début <t:${at}:R>`;
}

function container(session, { image, mention }) {
    const at = Math.floor(session.starts_at / 1000);
    const { present, absent } = store.votes(session.id);
    const box = new ContainerBuilder().setAccentColor(LOOKS[session.status].color);
    if (image) box.addMediaGalleryComponents(ui.image(image, `${dayLabel(session.starts_at)} à ${timeLabel(session.starts_at)}`));
    box.addTextDisplayComponents(ui.text([
        `## 📅 ${escapeMarkdown(session.title)}`,
        `<t:${at}:F>`,
        statusLine(session, at),
        mention
    ].filter(Boolean).join("\n")));
    if (session.note) box.addTextDisplayComponents(ui.text(`>>> ${session.note}`));
    box.addSeparatorComponents(ui.line())
        .addTextDisplayComponents(ui.text(`### ✅ Présents : ${present.length}\n${list(present)}`))
        .addTextDisplayComponents(ui.text(`### ❌ Absents : ${absent.length}\n${list(absent)}`));
    if (session.status === "open") {
        box.addSeparatorComponents(ui.line()).addActionRowComponents(new ActionRowBuilder().addComponents(
            button(`planning_present:${session.id}`, "Présent", "✅", ButtonStyle.Success),
            button(`planning_absent:${session.id}`, "Absent", "✖️", ButtonStyle.Danger),
            button(`planning_cancel:${session.id}`, "Annuler la session", "🗑️", ButtonStyle.Secondary)
        ));
    }
    return box.addTextDisplayComponents(ui.text(
        `-# Annoncée par <@${session.created_by}> • After Story${session.status === "open" ? " • Tu peux changer ton vote jusqu'au début." : ""}`
    ));
}

async function sessionMessage(session, { mention = "", allowedMentions = { parse: [] } } = {}) {
    const look = LOOKS[session.status];
    // Une image ratée n'empêche jamais l'annonce de partir
    const picture = await sessionBanner({
        ...look, title: dayLabel(session.starts_at), subtitle: `${timeLabel(session.starts_at)}, heure de Paris`
    }).catch((error) => {
        console.error("Bandeau de session impossible :", error);
        return null;
    });
    const image = picture ? `session-${session.status}.jpg` : null;
    return {
        components: [container(session, { image, mention })],
        files: picture ? [new AttachmentBuilder(picture, { name: image })] : [],
        flags: MessageFlags.IsComponentsV2,
        allowedMentions
    };
}

module.exports = { sessionMessage, button };
