// =========================================
// RÈGLEMENT : ce qui s'affiche sur Discord
// -----------------------------------------
// Le nom de chaque image porte la place et l'empreinte du message
// (reglement-<post>_<numéro>-<empreinte>) : c'est ce qui permet de reconnaître
// un message en place et de savoir s'il est à jour.
// =========================================

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { ActionRowBuilder, AttachmentBuilder, ButtonBuilder, ButtonStyle, ContainerBuilder, MessageFlags } = require("discord.js");
const ui = require("../utils/embeds");
const { ruleBanner } = require("../visuals/banners");
const { IMAGES } = require("./rules");

const PER_ROW = 3;
const MARK = /reglement-([a-z-]+)_(\d+)-([0-9a-f]{10})\./;

const link = (label, emoji, url) => new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel(label).setEmoji(emoji).setURL(url);

function readMark(message) {
    const found = MARK.exec(JSON.stringify(message.components.map((c) => (c.toJSON ? c.toJSON() : c))));
    return found && { message, post: found[1], version: `${found[2]}-${found[3]}` };
}

async function pagePicture(page, color) {
    if (page.image) return { bytes: fs.readFileSync(path.join(IMAGES, page.image)), extension: path.extname(page.image) };
    return { bytes: await ruleBanner({ ...page, color }), extension: ".jpg" };
}

// links  : adresse de chaque message du post (vide tant qu'ils ne sont pas envoyés)
// others : [{ title, url }] les autres posts. tickets : adresse du salon des tickets
function buttonsOf(post, page, { links = [], tickets, others = [] }) {
    const buttons = [];
    if (page.summary) {
        post.pages.forEach((p, i) => {
            if (p.button && links[i]) buttons.push(link(p.button.label, p.button.emoji, links[i]));
        });
    }
    if (page.back) {
        const top = links[post.pages.findIndex((p) => p.summary)];
        if (top) buttons.push(link("Retour au sommaire", "⬆️", top));
        if (tickets) buttons.push(link(page.ticket, "🎫", tickets));
    }
    if (page.others) {
        // Nom d'un post : « 🚔・Règlement police »
        for (const { title, url } of others) buttons.push(link(title.split("・").at(-1), title.split("・")[0], url));
    }
    return buttons;
}

function container(page, color, imageName, buttons) {
    const box = new ContainerBuilder()
        .setAccentColor(parseInt(color.slice(1), 16))
        .addMediaGalleryComponents(ui.image(imageName, page.title));
    page.blocks.forEach((block, i) => {
        if (i) box.addSeparatorComponents(ui.line());
        box.addTextDisplayComponents(ui.text(block));
    });
    for (let i = 0; i < buttons.length; i += PER_ROW) {
        box.addActionRowComponents(new ActionRowBuilder().addComponents(buttons.slice(i, i + PER_ROW)));
    }
    return box;
}

function pageMessage(post, index, picture, context = {}) {
    const page = post.pages[index];
    const buttons = buttonsOf(post, page, context);
    const hash = crypto.createHash("sha1")
        .update(JSON.stringify(container(page, post.color, "x", buttons).toJSON()))
        .update(picture.bytes)
        .digest("hex")
        .slice(0, 10);
    const version = `${index + 1}-${hash}`;
    const name = `reglement-${post.id}_${version}${picture.extension}`;
    return {
        version,
        payload: {
            components: [container(page, post.color, name, buttons)],
            files: [new AttachmentBuilder(picture.bytes, { name })],
            flags: MessageFlags.IsComponentsV2,
            allowedMentions: { parse: [] }
        }
    };
}

module.exports = { readMark, pagePicture, pageMessage };
