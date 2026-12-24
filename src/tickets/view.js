// =========================================
// TICKETS — tout ce qui s'affiche sur Discord
// -----------------------------------------
// panelMessage   : le panneau du salon des tickets (image animée + boutons)
// formModal      : la fenêtre à remplir, selon le motif
// welcomeMessage : l'accueil dans le ticket, avec les réponses du joueur
// statusMessage  : la carte d'état et les boutons du staff
// Identifiants des boutons : « ticket_… » (voir src/events/ticketInteractions.js)
// =========================================

const crypto = require("crypto");
const path = require("path");
const {
    ActionRowBuilder,
    AttachmentBuilder,
    ButtonBuilder,
    ButtonStyle,
    ContainerBuilder,
    LabelBuilder,
    MessageFlags,
    ModalBuilder,
    TextInputBuilder,
    TextInputStyle
} = require("discord.js");
const ui = require("../utils/embeds");
const { ticketBanner } = require("../visuals/banners");
const { GROUPS, TYPES } = require("./types");

const VIOLET = 0xA45CFF;
const PANEL_IMAGE = path.join(__dirname, "..", "..", "assets", "tickets", "accueil.webp");

const button = (id, label, emoji, style = ButtonStyle.Secondary) =>
    new ButtonBuilder().setCustomId(id).setLabel(label).setEmoji(emoji).setStyle(style);
const row = (...buttons) => new ActionRowBuilder().addComponents(buttons);
const v2 = (container, extra = {}) => ({ components: [container], flags: MessageFlags.IsComponentsV2, ...extra });

// ---------- Panneau du salon des tickets ----------

function panelContainer(imageName) {
    const box = new ContainerBuilder()
        .setAccentColor(VIOLET)
        .addMediaGalleryComponents(ui.image(imageName, "After Story, centre d'assistance"))
        .addTextDisplayComponents(ui.text(
            "## 🎫 Centre d'assistance\n" +
            "Clique sur ton motif et remplis la petite fenêtre : un **salon privé** s'ouvre aussitôt entre toi et l'équipe."
        ));
    for (const group of GROUPS) {
        const types = TYPES.filter((t) => t.group === group.id);
        box.addSeparatorComponents(ui.line())
            .addTextDisplayComponents(ui.text(`### ${group.title}\n${types.map((t) => `**${t.name}** : ${t.summary}`).join("\n")}`))
            .addActionRowComponents(row(...types.map((t) => button(`ticket_open:${t.id}`, t.button || t.name, t.emoji))));
    }
    return box.addSeparatorComponents(ui.line())
        .addTextDisplayComponents(ui.text("-# After Story • Un seul ticket ouvert à la fois. Plus ta demande est précise, plus la réponse est rapide."));
}

// Change dès que le texte, les motifs ou l'image changent : le nom de l'image
// porte cette empreinte, ce qui permet de reconnaître un panneau à jour.
function panelVersion(imageBytes) {
    return crypto.createHash("sha1")
        .update(JSON.stringify(panelContainer("x").toJSON()))
        .update(imageBytes)
        .digest("hex")
        .slice(0, 10);
}

function panelMessage(imageBytes) {
    const name = `tickets-${panelVersion(imageBytes)}.webp`;
    return v2(panelContainer(name), { files: [new AttachmentBuilder(imageBytes, { name })] });
}

// ---------- Fenêtre à remplir ----------

function formModal(type) {
    const modal = new ModalBuilder().setCustomId(`ticket_form:${type.id}`).setTitle(type.name);
    for (const q of type.form) {
        const input = new TextInputBuilder()
            .setCustomId(q.id)
            .setStyle(q.long ? TextInputStyle.Paragraph : TextInputStyle.Short)
            .setMaxLength(q.max)
            .setRequired(!q.optional);
        if (q.example) input.setPlaceholder(q.example);
        const label = new LabelBuilder().setLabel(q.label).setTextInputComponent(input);
        if (q.help) label.setDescription(q.help);
        modal.addLabelComponents(label);
    }
    return modal;
}

function closeModal() {
    return new ModalBuilder().setCustomId("ticket_close_form").setTitle("Fermer le ticket").addLabelComponents(
        new LabelBuilder()
            .setLabel("Mot de la fin")
            .setDescription("Facultatif. Envoyé au joueur en message privé.")
            .setTextInputComponent(new TextInputBuilder()
                .setCustomId("reason")
                .setStyle(TextInputStyle.Paragraph)
                .setPlaceholder("Ex. : demande traitée, bon jeu !")
                .setMaxLength(500)
                .setRequired(false))
    );
}

// ---------- Accueil dans le ticket ----------

async function welcomeMessage({ type, userId, answers }) {
    const picture = await ticketBanner(type).catch((error) => {
        console.error("Image du ticket impossible :", error);
        return null;
    });
    const box = new ContainerBuilder().setAccentColor(type.color);
    if (picture) box.addMediaGalleryComponents(ui.image("ticket.jpg", type.name));
    box.addTextDisplayComponents(ui.text(
        `### ${type.emoji} Bienvenue <@${userId}>\n` +
        `Ta demande est bien arrivée. Un membre du staff te répond ici dès que possible.${type.next ? `\n${type.next}` : ""}`
    ));
    const filled = answers.filter((a) => a.value);
    if (filled.length) {
        box.addSeparatorComponents(ui.line());
        for (const a of filled) box.addTextDisplayComponents(ui.text(`**${a.label}**\n>>> ${a.value}`));
    }
    return v2(box, {
        files: picture ? [new AttachmentBuilder(picture, { name: "ticket.jpg" })] : [],
        allowedMentions: { users: [userId] }
    });
}

// ---------- Carte d'état ----------

const claimedText = (ticket) => (ticket.claimed_by ? `Suivi par <@${ticket.claimed_by}>.` : "Pas encore pris en charge.");

function statusMessage(ticket, { note = "", ping = [] } = {}) {
    const close = button("ticket_close", "Fermer", "🔒", ButtonStyle.Danger);
    const claim = ticket.claimed_by
        ? button("ticket_claim", "Prendre le relais", "🔁")
        : button("ticket_claim", "Prendre en charge", "🙋", ButtonStyle.Success);
    const looks = {
        open: ticket.claimed_by
            ? { color: 0x4C8DFF, title: "🔵 Ticket suivi", text: note ? "" : claimedText(ticket), buttons: [claim, button("ticket_wait", "Mettre en attente", "⏳"), close] }
            : { color: 0x3DDC97, title: "🟢 Ticket ouvert", text: "En attente d'un membre du staff.", buttons: [claim, button("ticket_wait", "Mettre en attente", "⏳"), close] },
        wait: { color: 0xF5A524, title: "🟠 Ticket en attente", text: claimedText(ticket), buttons: [button("ticket_resume", "Reprendre", "▶️", ButtonStyle.Success), claim, close] },
        closed: {
            color: 0x6B6F80, title: "🔴 Ticket fermé",
            text: `${ticket.closed_by ? `Fermé par <@${ticket.closed_by}>.` : "Archivé."}${ticket.reason ? `\n>>> ${ticket.reason}` : ""}`,
            buttons: [button("ticket_reopen", "Rouvrir", "🔓", ButtonStyle.Success), button("ticket_delete", "Supprimer", "🗑️", ButtonStyle.Danger)]
        }
    };
    const look = looks[ticket.status] || looks.open;
    const box = new ContainerBuilder()
        .setAccentColor(look.color)
        .addTextDisplayComponents(ui.text([`**${look.title}**`, note, look.text].filter(Boolean).join("\n")))
        .addActionRowComponents(row(...look.buttons));
    return v2(box, { allowedMentions: { users: ping } });
}

module.exports = { PANEL_IMAGE, panelMessage, panelVersion, formModal, closeModal, welcomeMessage, statusMessage, button };
