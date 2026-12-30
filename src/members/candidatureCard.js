// =========================================
// CARTE « ACCÉDER À LA WHITELIST » : conditions pour candidater
// -----------------------------------------
// Texte de Lenzo, mot pour mot. Au démarrage, le bot l'envoie s'il n'est pas dans le salon,
// et corrige le message en place si le texte ci-dessous a changé.
// =========================================

const crypto = require("crypto");
const { ActionRowBuilder, AttachmentBuilder, ButtonBuilder, ButtonStyle, ContainerBuilder, MessageFlags } = require("discord.js");
const ui = require("../utils/embeds");
const { wikiUrl } = require("../rules/retire");
const { ruleBanner } = require("../visuals/banners");

const LOOK = { scene: 2, color: "#FF6B9D", kicker: "CANDIDATURE", title: "Accéder à la whitelist" };
const MARK = "acces-whitelist-";

const TEXTS = [
    "Pour accéder à la whitelist, quelques conditions sont nécessaires : avoir **17 ans**, disposer d’une **première expérience en roleplay** ainsi que d’un **équipement correct** (connexion stable et micro de qualité).\n\nVotre personnage devra également rester **cohérent avec un univers américain**, et **les règlements doivent être lus** avant toute candidature.",
    "L’ensemble de la procédure se fait directement sur notre site : https://afterphone.onrender.com",
    "Une fois votre candidature envoyée, elle sera étudiée par le staff. Si elle est retenue, vous recevrez le grade {role} vous donnant accès aux salons d'entretien."
];

const contentOf = (message) => JSON.stringify(message.components.map((c) => (c.toJSON ? c.toJSON() : c)));

function candidatureCard(config, picture) {
    const url = ui.panelUrl(config.api?.phoneUrl);
    const texts = TEXTS.map((t) => t.replace("{role}", `<@&${config.roles.candidatureValidee}>`));
    const version = crypto.createHash("sha1").update(JSON.stringify([texts, LOOK, url])).digest("hex").slice(0, 10);
    const name = `${MARK}${version}.jpg`;
    const card = new ContainerBuilder().setAccentColor(parseInt(LOOK.color.slice(1), 16)).addMediaGalleryComponents(ui.image(name, LOOK.title));
    texts.forEach((t, i) => {
        if (i) card.addSeparatorComponents(ui.line());
        card.addTextDisplayComponents(ui.text(t));
    });
    const link = (label, emoji, to) => new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel(label).setEmoji(emoji).setURL(to);
    if (url) card.addActionRowComponents(new ActionRowBuilder().addComponents(link("Déposer ma candidature", "📝", url), link("Lire le règlement", "📖", wikiUrl(config.api.phoneUrl))));
    return {
        name,
        payload: { components: [card], files: [new AttachmentBuilder(picture, { name })], flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } }
    };
}

// "envoyée" | "corrigée" | "à jour"
async function publishCandidature(client) {
    const channel = await client.channels.fetch(client.config.channels.candidature);
    if (!channel.isTextBased()) throw new Error("ce salon n'est pas un salon écrit");
    const { name, payload } = candidatureCard(client.config, await ruleBanner(LOOK));
    const recent = [...(await channel.messages.fetch({ limit: 100 })).values()].filter((m) => m.author.id === client.user.id);
    if (recent.some((m) => contentOf(m).includes(name))) return "à jour";
    const old = recent.find((m) => contentOf(m).includes(MARK));
    if (old) await old.edit({ ...payload, attachments: [] }); // attachments vide : la nouvelle image remplace l'ancienne
    else await channel.send(payload);
    return old ? "corrigée" : "envoyée";
}

module.exports = { publishCandidature };
