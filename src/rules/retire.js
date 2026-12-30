// =========================================
// RÈGLEMENT : il se lit dans le wiki du panel, plus sur Discord
// -----------------------------------------
// Les anciens posts du forum ne partent qu'une fois le wiki vraiment en ligne (sa fiche
// de patch note est servie avec le site). Le bot met d'abord un post qui y renvoie, puis
// retire les siens, et seulement les siens. Coupé en route, il reprend au passage suivant.
// Le texte reste dans reglement/ : rien n'est perdu.
// =========================================

const { ActionRowBuilder, AttachmentBuilder, ButtonBuilder, ButtonStyle, ChannelFlags, ChannelType, ContainerBuilder, MessageFlags } = require("discord.js");
const ui = require("../utils/embeds");
const { ruleBanner } = require("../visuals/banners");
const { fetchPanelNotes } = require("../patchnotes/notes");

const WIKI_NOTE = "2026-12-30-wiki-candidatures";
const OLD_POST = /reglement-[a-z-]+_\d+-[0-9a-f]{10}\./; // image d'un message de l'ancien règlement
const POINTER = "wiki-du-panel.jpg";
const COLOR = "#FF6B9D";

const wikiUrl = (phoneUrl) => { const url = ui.panelUrl(phoneUrl); return url && `${url}/?page=wiki`; };
const contentOf = (message) => JSON.stringify((message?.components || []).map((c) => (c.toJSON ? c.toJSON() : c)));

async function pointerMessage(url) {
    const picture = await ruleBanner({ scene: 4, color: COLOR, kicker: "WIKI", title: "Règlement After Story" });
    return {
        components: [new ContainerBuilder()
            .setAccentColor(parseInt(COLOR.slice(1), 16))
            .addMediaGalleryComponents(ui.image(POINTER, "Règlement After Story"))
            .addTextDisplayComponents(ui.text("### 📖 Le règlement est dans le wiki du panel\nTout est rangé par catégorie, avec une recherche. Pas besoin de compte pour le lire."))
            .addActionRowComponents(new ActionRowBuilder().addComponents(
                new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel("Lire le règlement").setEmoji("📖").setURL(url)
            ))],
        files: [new AttachmentBuilder(picture, { name: POINTER })],
        flags: MessageFlags.IsComponentsV2,
        allowedMentions: { parse: [] }
    };
}

// true quand il n'y a plus rien à faire, false si le wiki n'est pas encore en ligne
async function retireRules(client, { notes = fetchPanelNotes } = {}) {
    const url = wikiUrl(client.config.api?.phoneUrl);
    if (!url || !(await notes(client.config.api.phoneUrl)).some((n) => n.id === WIKI_NOTE)) return false;

    const forum = await client.channels.fetch(client.config.channels.rules);
    if (forum?.type !== ChannelType.GuildForum) throw new Error("ce salon n'est pas un forum");
    const active = await forum.threads.fetchActive();
    const archived = await forum.threads.fetchArchived({ limit: 100 });
    const old = [];
    let pointer = false;
    for (const thread of new Map([...active.threads, ...archived.threads]).values()) {
        if (thread.parentId !== forum.id || thread.ownerId !== client.user.id) continue;
        // Le premier message d'un post porte le même identifiant que le post
        const first = contentOf(await thread.messages.fetch(thread.id).catch(() => null));
        if (first.includes(POINTER)) pointer = true;
        else if (OLD_POST.test(first)) old.push(thread);
    }
    if (!pointer) {
        const tag = forum.flags?.has(ChannelFlags.RequireTag) ? forum.availableTags[0]?.id : null;
        const thread = await forum.threads.create({ name: "📖・Lire le règlement", message: await pointerMessage(url), ...(tag ? { appliedTags: [tag] } : {}) });
        await thread.setLocked(true).catch(() => {});
    }
    for (const thread of old) await thread.delete("Le règlement est dans le wiki du panel");
    return true;
}

module.exports = { WIKI_NOTE, wikiUrl, retireRules };
