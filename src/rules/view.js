// =========================================
// RÈGLEMENT : ce qui s'affiche sur Discord
// -----------------------------------------
// Le nom de chaque image porte l'empreinte du message (reglement-<nom>-<empreinte>) :
// c'est ce qui permet de savoir si un message en place est à jour.
// =========================================

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { ActionRowBuilder, AttachmentBuilder, ButtonBuilder, ButtonStyle, ContainerBuilder, MessageFlags } = require("discord.js");
const ui = require("../utils/embeds");
const { ruleBanner } = require("../visuals/banners");
const { IMAGES } = require("./rules");

const PER_ROW = 3;

const link = (label, emoji, url) => new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel(label).setEmoji(emoji).setURL(url);

async function pagePicture(page) {
    if (page.image) return { bytes: fs.readFileSync(path.join(IMAGES, page.image)), extension: path.extname(page.image) };
    return { bytes: await ruleBanner(page), extension: ".jpg" };
}

// Un sommaire mène aux messages qui le suivent, jusqu'au sommaire suivant compris
function chaptersOf(page, pages) {
    const after = pages.slice(pages.indexOf(page) + 1);
    const next = after.findIndex((p) => p.summary);
    return (next < 0 ? after : after.slice(0, next + 1)).filter((p) => p.button);
}

// links : { nom d'un message: son adresse }. Vide tant que les messages ne sont pas envoyés.
function buttonsOf(page, pages, { links = {}, tickets }) {
    if (page.summary) return chaptersOf(page, pages).filter((p) => links[p.id]).map((p) => link(p.button.label, p.button.emoji, links[p.id]));
    if (!page.back) return [];
    const top = links[pages.slice(0, pages.indexOf(page)).findLast((p) => p.summary)?.id];
    return [top && link("Retour au sommaire", "⬆️", top), tickets && link("Une question ?", "🎫", tickets)].filter(Boolean);
}

function container(page, imageName, buttons) {
    const box = new ContainerBuilder()
        .setAccentColor(parseInt(page.color.slice(1), 16))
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

function pageMessage(page, pages, picture, context = {}) {
    const buttons = buttonsOf(page, pages, context);
    const version = crypto.createHash("sha1")
        .update(JSON.stringify(container(page, "x", buttons).toJSON()))
        .update(picture.bytes)
        .digest("hex")
        .slice(0, 10);
    const name = `reglement-${page.id}-${version}${picture.extension}`;
    return {
        version,
        payload: {
            components: [container(page, name, buttons)],
            files: [new AttachmentBuilder(picture.bytes, { name })],
            flags: MessageFlags.IsComponentsV2,
            allowedMentions: { parse: [] }
        }
    };
}

module.exports = { chaptersOf, pagePicture, pageMessage };
