// =========================================
// RÈGLEMENT : ce qui s'affiche sur Discord
// -----------------------------------------
// Un message d'accueil (image animée + sommaire), puis un message par chapitre.
// Le nom de chaque image porte l'empreinte du message (reglement-<id>-<empreinte>) :
// c'est ce qui permet de savoir si un message en place est à jour.
// =========================================

const crypto = require("crypto");
const path = require("path");
const { ActionRowBuilder, AttachmentBuilder, ButtonBuilder, ButtonStyle, ContainerBuilder, MessageFlags } = require("discord.js");
const ui = require("../utils/embeds");
const { rulesText } = require("./rules");

const WELCOME_IMAGE = path.join(__dirname, "..", "..", "assets", "reglement", "accueil.webp");
const VIOLET = 0xA45CFF;
const PER_ROW = 3;

const link = (label, emoji, url) => new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel(label).setEmoji(emoji).setURL(url);

function addButtons(box, buttons) {
    for (let i = 0; i < buttons.length; i += PER_ROW) {
        box.addActionRowComponents(new ActionRowBuilder().addComponents(buttons.slice(i, i + PER_ROW)));
    }
    return box;
}

// build(nom de l'image) donne la carte ; image : ses octets
function page(id, extension, image, build) {
    const version = crypto.createHash("sha1").update(JSON.stringify(build("x").toJSON())).update(image).digest("hex").slice(0, 10);
    const name = `reglement-${id}-${version}.${extension}`;
    return {
        id,
        version,
        message: {
            components: [build(name)],
            files: [new AttachmentBuilder(image, { name })],
            flags: MessageFlags.IsComponentsV2,
            allowedMentions: { parse: [] }
        }
    };
}

// links : { id du chapitre: adresse de son message }. Vide tant que les chapitres ne sont pas envoyés.
function welcomePage(rules, image, links = {}) {
    const { titre, texte, note } = rules.accueil;
    return page("accueil", "webp", image, (name) => {
        const box = new ContainerBuilder()
            .setAccentColor(VIOLET)
            .addMediaGalleryComponents(ui.image(name, `After Story, ${titre}`))
            .addTextDisplayComponents(ui.text(`## 📜 Règlement\n${texte}`))
            .addSeparatorComponents(ui.line());
        const buttons = rules.chapitres.filter((c) => links[c.id]).map((c) => link(c.titre, c.emoji, links[c.id]));
        if (buttons.length) {
            box.addTextDisplayComponents(ui.text("### Sommaire\nTouche un chapitre pour y aller directement."));
            addButtons(box, buttons).addSeparatorComponents(ui.line());
        }
        return box.addTextDisplayComponents(ui.text(`-# ${note}`));
    });
}

// top : adresse du message d'accueil. tickets : adresse du salon des tickets. (dernier chapitre)
function chapterPage(rules, index, image, { top, tickets } = {}) {
    const chapter = rules.chapitres[index];
    return page(chapter.id, "jpg", image, (name) => {
        const box = new ContainerBuilder()
            .setAccentColor(parseInt(chapter.couleur.slice(1), 16))
            .addMediaGalleryComponents(ui.image(name, `Chapitre ${index + 1} : ${chapter.titre}`));
        for (const text of rulesText(chapter, index + 1)) box.addTextDisplayComponents(ui.text(text));
        if (index < rules.chapitres.length - 1) return box;
        const buttons = [
            top && link("Retour au sommaire", "⬆️", top),
            tickets && link("Une question ?", "🎫", tickets)
        ].filter(Boolean);
        return buttons.length ? addButtons(box.addSeparatorComponents(ui.line()), buttons) : box;
    });
}

module.exports = { WELCOME_IMAGE, welcomePage, chapterPage };
