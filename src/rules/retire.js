// =========================================
// RÈGLEMENT : il se lit dans le wiki du panel, plus sur Discord
// -----------------------------------------
// Les anciens posts du forum ne partent qu'une fois le wiki vraiment en ligne (sa fiche
// de patch note est servie avec le site). Le bot met d'abord un message qui y renvoie dans
// le salon « wiki » (config.channels.wiki), puis retire les siens, et seulement les siens. Coupé en route, il reprend au passage suivant.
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

// Les posts du bot dans un forum, avec leur premier message (il porte le même identifiant que le post)
async function ownPosts(client, forum) {
    const active = await forum.threads.fetchActive();
    const archived = await forum.threads.fetchArchived({ limit: 100 });
    const threads = [...new Map([...active.threads, ...archived.threads]).values()].filter((t) => t.parentId === forum.id && t.ownerId === client.user.id);
    return Promise.all(threads.map(async (thread) => ({ thread, first: contentOf(await thread.messages.fetch(thread.id).catch(() => null)) })));
}

// Un seul message : rien n'est republié s'il est déjà dans le salon
async function publishPointer(client, url) {
    const channel = await client.channels.fetch(client.config.channels.wiki);
    if (channel.type === ChannelType.GuildForum) {
        if ((await ownPosts(client, channel)).some((p) => p.first.includes(POINTER))) return;
        const tag = channel.flags?.has(ChannelFlags.RequireTag) ? channel.availableTags[0]?.id : null;
        const thread = await channel.threads.create({ name: "📖・Lire le règlement", message: await pointerMessage(url), ...(tag ? { appliedTags: [tag] } : {}) });
        await thread.setLocked(true).catch(() => {});
        return;
    }
    const recent = await channel.messages.fetch({ limit: 100 });
    if ([...recent.values()].some((m) => m.author.id === client.user.id && contentOf(m).includes(POINTER))) return;
    await channel.send(await pointerMessage(url));
}

// true quand il n'y a plus rien à faire, false si le wiki n'est pas encore en ligne
async function retireRules(client, { notes = fetchPanelNotes } = {}) {
    const url = wikiUrl(client.config.api?.phoneUrl);
    if (!url || !(await notes(client.config.api.phoneUrl)).some((n) => n.id === WIKI_NOTE)) return false;

    await publishPointer(client, url);
    const forum = await client.channels.fetch(client.config.channels.rules).catch((error) => {
        if (error.code === 10003) return null; // forum supprimé : plus rien à retirer
        throw error;
    });
    if (forum?.type !== ChannelType.GuildForum) return true;
    for (const { thread, first } of await ownPosts(client, forum)) {
        if (OLD_POST.test(first)) await thread.delete("Le règlement est dans le wiki du panel");
    }
    return true;
}

module.exports = { WIKI_NOTE, wikiUrl, retireRules };
