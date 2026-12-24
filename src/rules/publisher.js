// =========================================
// RÈGLEMENT : les posts du forum
// -----------------------------------------
// Chaque message en place est corrigé là où il est, les manquants sont ajoutés à la
// fin du post et ceux en trop sont retirés. Relancer après une coupure reprend donc
// simplement là où ça s'était arrêté.
// =========================================

const { ChannelFlags, ChannelType, ThreadAutoArchiveDuration } = require("discord.js");
const { loadRules } = require("./rules");
const { readMark, pagePicture, pageMessage } = require("./view");

const OLD_MARK = /reglement-[a-z-]+-[0-9a-f]{10}\./;

const own = (messages, client) => [...messages.values()]
    .filter((m) => m.author.id === client.user.id)
    .sort((a, b) => a.createdTimestamp - b.createdTimestamp);

// Posts du règlement déjà dans le forum : { nom du post: { thread, placed } }
async function existingPosts(client, forum) {
    const active = await forum.threads.fetchActive();
    const archived = await forum.threads.fetchArchived({ limit: 100 });
    const found = new Map();
    for (const thread of [...active.threads.values(), ...archived.threads.values()]) {
        if (thread.parentId !== forum.id || thread.ownerId !== client.user.id) continue;
        const placed = own(await thread.messages.fetch({ limit: 100 }), client).map(readMark).filter(Boolean);
        if (placed.length && !found.has(placed[0].post)) found.set(placed[0].post, { thread, placed });
    }
    return found;
}

async function publishPost(forum, post, existing, context) {
    const pictures = [];
    for (const page of post.pages) pictures.push(await pagePicture(page, post.color));
    const build = (i, links) => pageMessage(post, i, pictures[i], { ...context, links });

    let { thread, placed } = existing || { thread: null, placed: [] };
    let changed = 0;
    if (!thread) {
        const { version, payload } = build(0, []);
        const tag = forum.flags?.has(ChannelFlags.RequireTag) ? forum.availableTags[0]?.id : null;
        thread = await forum.threads.create({
            name: post.title,
            autoArchiveDuration: ThreadAutoArchiveDuration.OneWeek,
            message: payload,
            ...(tag ? { appliedTags: [tag] } : {})
        });
        // Le premier message d'un post porte le même identifiant que le post
        placed = [{ message: await thread.messages.fetch(thread.id), version }];
        changed += 1;
    }
    if (thread.archived) await thread.setArchived(false);
    if (thread.name !== post.title) await thread.setName(post.title);

    for (let i = placed.length; i < post.pages.length; i += 1) {
        const { version, payload } = build(i, []);
        placed.push({ message: await thread.send(payload), version });
        changed += 1;
    }
    for (const { message } of placed.splice(post.pages.length)) {
        await message.delete();
        changed += 1;
    }

    // Les boutons demandent l'adresse de chaque message : ils arrivent ici
    const links = placed.map((p) => `https://discord.com/channels/${forum.guildId}/${thread.id}/${p.message.id}`);
    for (let i = 0; i < placed.length; i += 1) {
        const { version, payload } = build(i, links);
        if (version === placed[i].version) continue;
        // attachments vide : l'ancienne image est remplacée par la nouvelle
        await placed[i].message.edit({ ...payload, attachments: [] });
        changed += 1;
    }
    // Post en lecture seule. Sans la permission de gérer les posts, il reste ouvert, sans gravité
    if (!thread.locked) await thread.setLocked(true).catch(() => console.warn(`⚠️ Règlement : impossible de verrouiller « ${post.title} » (permission « Gérer les fils »).`));
    return { url: `https://discord.com/channels/${forum.guildId}/${thread.id}`, changed };
}

// Premier salon du règlement : les messages du bot y feraient doublon
async function cleanOldChannel(client, forumId) {
    const id = client.config.channels.oldRules;
    if (!id || id === forumId) return;
    const channel = await client.channels.fetch(id).catch(() => null);
    const messages = await channel?.messages?.fetch({ limit: 100 }).catch(() => null);
    if (!messages) return;
    for (const message of own(messages, client)) {
        const content = JSON.stringify(message.components.map((c) => (c.toJSON ? c.toJSON() : c)));
        if (OLD_MARK.test(content)) await message.delete().catch(() => {});
    }
}

// Renvoie le nombre de messages envoyés, corrigés ou retirés
async function publishRules(client) {
    const posts = loadRules();
    const { rules: forumId, tickets } = client.config.channels;
    const forum = await client.channels.fetch(forumId);
    if (forum?.type !== ChannelType.GuildForum) throw new Error("ce salon n'est pas un forum");

    const existing = await existingPosts(client, forum);
    const context = { tickets: tickets && `https://discord.com/channels/${forum.guildId}/${tickets}`, others: [] };
    let changed = 0;
    // Du dernier au premier : le forum montre le plus récent en haut, et le premier
    // post porte les boutons vers tous les autres
    for (const post of [...posts].reverse()) {
        const done = await publishPost(forum, post, existing.get(post.id), context);
        changed += done.changed;
        context.others.unshift({ title: post.title, url: done.url });
    }
    await cleanOldChannel(client, forumId);
    return changed;
}

module.exports = { publishRules };
