// =========================================
// PLAN DU SERVEUR DISCORD : LECTURE SEULE
// -----------------------------------------
// Décrit les catégories, salons, rôles et permissions dans un texte, pour
// pouvoir réfléchir à leur organisation. Ne modifie jamais rien sur Discord.
// Le texte ne contient ni pseudo, ni identifiant de membre, ni message.
// =========================================

const { ChannelType, OverwriteType, PermissionsBitField, SnowflakeUtil } = require("discord.js");

const DAY = 86_400_000;
const LISTED_POSTS = 25;

const TYPES = {
    [ChannelType.GuildText]: "texte",
    [ChannelType.GuildVoice]: "vocal",
    [ChannelType.GuildAnnouncement]: "annonces",
    [ChannelType.GuildStageVoice]: "conférence",
    [ChannelType.GuildForum]: "forum",
    [ChannelType.GuildMedia]: "médias"
};
const VOICE = new Set([ChannelType.GuildVoice, ChannelType.GuildStageVoice]);

// Permissions qui disent ce qu'un rôle peut vraiment faire
const KEY_PERMISSIONS = [
    "Administrator", "ManageGuild", "ManageRoles", "ManageChannels", "ManageMessages", "ManageThreads",
    "ManageWebhooks", "ManageNicknames", "ModerateMembers", "KickMembers", "BanMembers", "ViewAuditLog",
    "MentionEveryone", "MoveMembers", "MuteMembers"
];

// Une seule ligne, sans mention ni identifiant de membre
const clean = (value) => String(value || "").replace(/TicketUser:\d+/g, "").replace(/<@!?\d+>/g, "@membre").replace(/\s+/g, " ").trim();
const byPosition = (a, b) => a.rawPosition - b.rawPosition || (BigInt(a.id) < BigInt(b.id) ? -1 : 1);

function lastActivity(channel, now) {
    if (!channel.lastMessageId) return "aucun message";
    const days = Math.max(0, Math.floor((now - SnowflakeUtil.timestampFrom(channel.lastMessageId)) / DAY));
    return days === 0 ? "actif aujourd'hui" : `dernier message il y a ${days} j`;
}

function overwriteLines(channel, guild) {
    const lines = [];
    let members = 0;
    for (const o of channel.permissionOverwrites.cache.values()) {
        const allow = o.allow.toArray();
        const deny = o.deny.toArray();
        if (!allow.length && !deny.length) continue;
        if (o.type === OverwriteType.Member) { members++; continue; }
        const name = o.id === guild.id ? "@everyone" : guild.roles.cache.get(o.id)?.name || "rôle supprimé";
        lines.push(`${name} : ${[allow.length && `+ ${allow.join(", ")}`, deny.length && `- ${deny.join(", ")}`].filter(Boolean).join(" | ")}`);
    }
    if (members) lines.push(`(${members} réglage(s) pour des membres précis)`);
    return lines;
}

const sameRights = (channel) => {
    const flat = (c) => c.permissionOverwrites.cache.map((o) => `${o.id}:${o.allow.bitfield}:${o.deny.bitfield}`).sort().join();
    return Boolean(channel.parent) && flat(channel) === flat(channel.parent);
};

function channelLines(channel, guild, now, used) {
    const facts = [TYPES[channel.type] || `type ${channel.type}`];
    if (!VOICE.has(channel.type)) facts.push(lastActivity(channel, now));
    if (channel.nsfw) facts.push("18+");
    if (channel.rateLimitPerUser) facts.push(`mode lent ${channel.rateLimitPerUser} s`);
    if (channel.userLimit) facts.push(`${channel.userLimit} places`);
    if (used.has(channel.id)) facts.push(`utilisé par le bot : ${used.get(channel.id)}`);
    const lines = [`- ${channel.name} [${facts.join(", ")}] (${channel.id})`];
    if (clean(channel.topic)) lines.push(`    sujet : ${clean(channel.topic)}`);
    if (channel.availableTags?.length) lines.push(`    étiquettes : ${channel.availableTags.map((t) => t.name).join(", ")}`);
    if (channel.type === ChannelType.GuildForum) {
        const posts = [...(channel.threads?.cache.values() || [])];
        lines.push(`    posts actifs : ${posts.length}`);
        // Seuls les posts du bot (règlement) sont nommés : ceux des joueurs restent privés
        for (const p of posts.filter((t) => t.ownerId === guild.client.user.id).slice(0, LISTED_POSTS)) lines.push(`      · ${p.name}`);
    }
    if (channel.parent && sameRights(channel)) return lines;
    const rights = overwriteLines(channel, guild);
    if (rights.length) lines.push(`    droits${channel.parent ? " différents de la catégorie" : ""} :`, ...rights.map((r) => `      ${r}`));
    else if (channel.parent) lines.push("    droits différents de la catégorie : aucun réglage");
    return lines;
}

// Les salons et rôles branchés sur le bot : à ne pas supprimer sans prévenir
function usedByBot(config) {
    const used = new Map();
    const add = (ids, label) => [].concat(ids || []).filter(Boolean).forEach((id) => used.set(id, label));
    for (const [key, id] of Object.entries(config.channels || {})) add(id, key);
    for (const [key, id] of Object.entries(config.ticketCategories || {})) add(id, `tickets ${key}`);
    add(config.voiceChannels?.entretien, "entretien");
    for (const [key, id] of Object.entries(config.roles || {})) add(id, key);
    return used;
}

function channelSection(guild, config, now, used) {
    const all = [...guild.channels.cache.values()].filter((c) => !c.isThread?.());
    const categories = all.filter((c) => c.type === ChannelType.GuildCategory).sort(byPosition);
    // Dans une catégorie, Discord affiche les vocaux après les autres salons
    const inside = (id) => all.filter((c) => c.type !== ChannelType.GuildCategory && (c.parentId || null) === id)
        .sort((a, b) => VOICE.has(a.type) - VOICE.has(b.type) || byPosition(a, b));
    const tickets = new Set(Object.values(config.ticketCategories || {}).filter(Boolean));

    const lines = [`SALONS (${all.length - categories.length} salons, ${categories.length} catégories)`];
    const loose = inside(null);
    if (loose.length) lines.push("", "## Sans catégorie", ...loose.flatMap((c) => channelLines(c, guild, now, used)));
    for (const category of categories) {
        const children = inside(category.id);
        const label = used.has(category.id) ? `, utilisée par le bot : ${used.get(category.id)}` : "";
        lines.push("", `## ${category.name} (${children.length} salons${label}) (${category.id})`);
        const rights = overwriteLines(category, guild);
        if (rights.length) lines.push("  droits :", ...rights.map((r) => `    ${r}`));
        // Le nom d'un ticket contient le pseudo du joueur : on ne garde que le nombre,
        // sauf pour les salons fixes branchés sur le bot
        const shown = tickets.has(category.id) ? children.filter((c) => used.has(c.id)) : children;
        lines.push(...shown.flatMap((c) => channelLines(c, guild, now, used)));
        if (shown.length < children.length) lines.push(`- ${children.length - shown.length} salon(s) de ticket, noms masqués`);
    }
    return lines;
}

function roleSection(guild, used, membersKnown) {
    const roles = [...guild.roles.cache.values()].sort((a, b) => byPosition(b, a));
    const lines = [`RÔLES (${roles.length}, du plus haut au plus bas)`];
    for (const role of roles) {
        const facts = [];
        if (membersKnown) facts.push(`${role.members.size} membre(s)`);
        if (role.color) facts.push(role.hexColor);
        if (role.hoist) facts.push("affiché à part");
        if (role.mentionable) facts.push("mentionnable");
        if (role.managed) facts.push("géré par une appli ou Discord");
        if (used.has(role.id)) facts.push(`utilisé par le bot : ${used.get(role.id)}`);
        const rights = KEY_PERMISSIONS.filter((p) => role.permissions.has(PermissionsBitField.Flags[p], false));
        lines.push(`- ${role.name} [${facts.join(", ")}] (${role.id})${rights.length ? `\n    droits : ${rights.join(", ")}` : ""}`);
    }
    return lines;
}

function welcomeSection(guild, onboarding, welcome) {
    const name = (id) => guild.channels.cache.get(id)?.name || "salon supprimé";
    const lines = ["ARRIVÉE D'UN JOUEUR"];
    if (welcome) {
        lines.push(`- Écran de bienvenue : ${clean(welcome.description) || "sans texte"}`);
        for (const c of welcome.welcomeChannels.values()) lines.push(`    ${name(c.channelId)} : ${clean(c.description)}`);
    } else lines.push("- Écran de bienvenue : aucun ou illisible");
    if (!onboarding) return [...lines, "- Accueil guidé (onboarding) : illisible"];
    lines.push(`- Accueil guidé (onboarding) : ${onboarding.enabled ? "activé" : "désactivé"}`);
    if (onboarding.defaultChannels.size) lines.push(`    salons par défaut : ${onboarding.defaultChannels.map((c) => c.name).join(", ")}`);
    for (const prompt of onboarding.prompts.values()) {
        lines.push(`    question : ${prompt.title}`);
        for (const o of prompt.options.values()) {
            lines.push(`      · ${o.title} -> rôles : ${o.roles.map((r) => r.name).join(", ") || "aucun"} ; salons : ${o.channels.map((c) => c.name).join(", ") || "aucun"}`);
        }
    }
    return lines;
}

// Aucune de ces lectures n'est indispensable : le plan part même si l'une d'elles échoue
const attempt = (read) => Promise.resolve().then(read).catch(() => null);

async function snapshot(guild, config, now = Date.now()) {
    const [members, onboarding, welcome, me] = await Promise.all([
        attempt(() => guild.members.fetch({ time: 20_000 })),
        attempt(() => guild.fetchOnboarding()),
        attempt(() => guild.fetchWelcomeScreen()),
        attempt(() => guild.members.fetchMe())
    ]);
    const used = usedByBot(config);
    const channel = (id) => guild.channels.cache.get(id)?.name || "aucun";
    const head = [
        `PLAN DU SERVEUR ${guild.name}`,
        `Relevé le ${new Date(now).toISOString().slice(0, 10)}, en lecture seule`,
        "",
        `- Membres : ${guild.memberCount}${members ? ` (dont ${members.filter((m) => m.user.bot).size} bots)` : ""}`,
        `- Boosts : ${guild.premiumSubscriptionCount || 0} (niveau ${guild.premiumTier})`,
        `- Options Discord : ${guild.features.join(", ") || "aucune"}`,
        `- Salon du règlement : ${channel(guild.rulesChannelId)} ; messages système : ${channel(guild.systemChannelId)}`,
        `- Émojis : ${guild.emojis.cache.map((e) => e.name).join(", ") || "aucun"}`,
        `- Rôle le plus haut d'AfterBot : ${me ? `${me.roles.highest.name} ; droits : ${KEY_PERMISSIONS.filter((p) => me.permissions.has(PermissionsBitField.Flags[p], false)).join(", ") || "de base"}` : "inconnu"}`
    ];
    return [head, welcomeSection(guild, onboarding, welcome), channelSection(guild, config, now, used), roleSection(guild, used, Boolean(members))]
        .map((lines) => lines.join("\n")).join("\n\n\n") + "\n";
}

module.exports = { snapshot };
