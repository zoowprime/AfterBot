// =========================================
// ORGANISATION DU DISCORD : aperçu, rangement, retour en arrière, suppression
// -----------------------------------------
// preview : ce qui changerait, sans rien toucher
// apply   : sauvegarde l'état actuel, puis corrige l'écart avec src/organisation/layout.js.
//           Peut être relancé : ce qui est déjà bon n'est pas retouché.
// undo    : remet noms, places et droits d'avant. Les salons créés partent aux archives.
// purge   : supprime les anciens salons roleplay (DOOMED), et rien d'autre
// Une étape ratée n'arrête pas les suivantes : elle est rapportée à la fin.
// =========================================

const { ChannelType, OverwriteType, PermissionsBitField } = require("discord.js");
const store = require("./store");
const { ROLES, LAYOUT, DOOMED } = require("./layout");

const REASON = "Rangement du Discord (/ranger-discord)";
const bits = (names) => new PermissionsBitField(names).bitfield;
const fixName = (name) => name.replace(/rolepay/gi, "Roleplay");

let busy = false;
// Deux rangements en même temps se marcheraient dessus
async function exclusive(work) {
    if (busy) throw new Error("Un rangement est déjà en cours.");
    busy = true;
    try { return await work(); } finally { busy = false; }
}

// ---------- Lecture ----------

const roleId = (guild, key) => (key === "everyone" ? guild.id : ROLES[key] ? store.get(`role:${key}`) : guild.client.config.roles[key]);

function channelOf(guild, spec) {
    const id = spec.id || store.get(spec.key);
    return (id && guild.channels.cache.get(id)) || null;
}

const rowsOf = (channel) => [...channel.permissionOverwrites.cache.values()]
    .map((o) => ({ id: o.id, type: o.type, allow: BigInt(o.allow.bitfield), deny: BigInt(o.deny.bitfield) }));
const signature = (rows) => rows.filter((r) => r.allow || r.deny).map((r) => `${r.id}:${r.allow}:${r.deny}`).sort().join();

// Droits voulus, ou null s'il ne faut pas y toucher. Les réglages pour un membre précis sont gardés.
function wantedRights(guild, spec, category, channel) {
    if (spec.rights === null) return null;
    const rights = spec.rights === "synced" ? category.rights : spec.rights;
    if (rights === null) return null;
    const rows = Object.entries(rights)
        .map(([key, [allow, deny]]) => ({ id: roleId(guild, key), type: OverwriteType.Role, allow: bits(allow), deny: bits(deny) }))
        .filter((r) => r.id);
    const members = channel ? rowsOf(channel).filter((r) => r.type === OverwriteType.Member) : [];
    return [...rows, ...members];
}

// Ce qu'il faut changer sur un salon existant
function changesFor(guild, spec, category, channel) {
    const changes = {};
    if (spec.name && channel.name !== spec.name) changes.name = spec.name;
    if (category !== spec) {
        const parent = channelOf(guild, category);
        if (!parent || channel.parentId !== parent.id) changes.parent = parent?.id || category.key;
    }
    const rights = wantedRights(guild, spec, category, channel);
    if (rights && signature(rights) !== signature(rowsOf(channel))) changes.permissionOverwrites = rights;
    return changes;
}

const everySpec = () => LAYOUT.flatMap((category) => [[category, category], ...category.channels.map((c) => [c, category])]);

function doomed(guild) {
    return DOOMED.map((group) => ({
        ...group,
        category: guild.channels.cache.get(group.id) || null,
        channels: group.channels.map((id) => guild.channels.cache.get(id)).filter(Boolean)
    })).filter((group) => group.category || group.channels.length);
}

function preview(guild) {
    const out = { create: [], change: [], archive: [], roles: [], missing: [], name: null };
    for (const [key, role] of Object.entries(ROLES)) if (!findRole(guild, key)) out.roles.push(role.name);
    for (const [spec, category] of everySpec()) {
        const channel = channelOf(guild, spec);
        if (!channel) {
            if (spec.id) out.missing.push(spec.name || spec.id);
            else out.create.push(spec.name);
            continue;
        }
        const changes = changesFor(guild, spec, category, channel);
        if (!Object.keys(changes).length) continue;
        if (category.key === "archives" && spec !== category) out.archive.push(channel.name);
        else out.change.push({ from: channel.name, to: spec.name || channel.name, moved: Boolean(changes.parent), rights: Boolean(changes.permissionOverwrites) });
    }
    if (fixName(guild.name) !== guild.name) out.name = fixName(guild.name);
    return out;
}

// ---------- Rangement ----------

function findRole(guild, key) {
    const saved = store.get(`role:${key}`);
    return (saved && guild.roles.cache.get(saved)) || guild.roles.cache.find((r) => r.name === ROLES[key].name && !r.managed) || null;
}

function takeBackup(guild) {
    if (store.backup()) return;
    store.saveBackup({
        name: guild.name,
        channels: [...guild.channels.cache.values()].filter((c) => c.permissionOverwrites).map((c) => ({
            id: c.id, name: c.name, parent: c.parentId || null, position: c.rawPosition,
            rights: rowsOf(c).map((r) => ({ ...r, allow: String(r.allow), deny: String(r.deny) }))
        }))
    });
}

function runner() {
    const failed = [];
    let done = 0;
    const step = async (label, work) => {
        try {
            const result = await work();
            done += 1;
            return result;
        } catch (error) {
            console.error(`❌ Rangement du Discord, ${label} :`, error.message);
            failed.push(`${label} (${error.message})`);
            return null;
        }
    };
    return { step, report: () => ({ done, failed }) };
}

const apply = (guild) => exclusive(async () => {
    // Sans sauvegarde, pas de rangement
    takeBackup(guild);
    const { step, report } = runner();

    const above = guild.roles.cache.get(guild.client.config.roles.whitelist)?.position;
    for (const [key, role] of Object.entries(ROLES)) {
        const found = findRole(guild, key) || await step(`rôle ${role.name}`, () => guild.roles.create({
            name: role.name, permissions: [], hoist: false, mentionable: false, reason: REASON,
            ...(role.color ? { colors: { primaryColor: role.color } } : {}),
            ...(above ? { position: above + 1 } : {})
        }));
        if (found) store.set(`role:${key}`, found.id);
    }
    // Un pôle sans ses rôles serait fermé à ses responsables : mieux vaut s'arrêter là
    if (report().failed.length) return report();

    for (const [spec, category] of everySpec()) {
        const isCategory = spec === category;
        const channel = channelOf(guild, spec);
        if (channel) {
            const changes = changesFor(guild, spec, category, channel);
            if (changes.parent && !channelOf(guild, category)) continue; // sa catégorie n'a pas pu être créée
            if (Object.keys(changes).length) await step(channel.name, () => channel.edit({ ...changes, reason: REASON }));
        } else if (!spec.id) {
            if (!isCategory && !channelOf(guild, category)) continue;
            const made = await step(spec.name, () => guild.channels.create({
                name: spec.name,
                type: isCategory ? ChannelType.GuildCategory : spec.type,
                topic: spec.topic,
                parent: isCategory ? undefined : channelOf(guild, category).id,
                permissionOverwrites: wantedRights(guild, spec, category, null) || undefined,
                reason: REASON
            }));
            if (made) store.set(spec.key, made.id);
        }
    }

    // Ordre d'affichage : celui du plan, puis les anciens salons roleplay tout en bas
    const order = [
        ...LAYOUT.map((c) => channelOf(guild, c)),
        ...DOOMED.map((g) => guild.channels.cache.get(g.id))
    ].filter(Boolean);
    const inside = LAYOUT.flatMap((c) => c.channels.map((s) => channelOf(guild, s)).filter(Boolean).map((channel, position) => ({ channel, position })));
    const moves = [...order.map((channel, position) => ({ channel, position })), ...inside].filter((m) => m.channel.rawPosition !== m.position);
    if (moves.length) await step("ordre des salons", () => guild.channels.setPositions(moves));

    if (fixName(guild.name) !== guild.name) await step("nom du serveur", () => guild.edit({ name: fixName(guild.name), reason: REASON }));
    store.set("active", "1");
    return report();
});

// ---------- Retour en arrière ----------

const undo = (guild) => exclusive(async () => {
    const saved = store.backup();
    if (!saved) throw new Error("Aucune sauvegarde : le Discord n'a pas été rangé.");
    store.unset("active");
    const { step, report } = runner();
    const alive = (id) => guild.channels.cache.get(id);

    const positions = [];
    for (const old of saved.channels) {
        const channel = alive(old.id);
        if (!channel) continue;
        const rights = old.rights
            .filter((r) => r.type === OverwriteType.Member || guild.roles.cache.has(r.id))
            .map((r) => ({ ...r, allow: BigInt(r.allow), deny: BigInt(r.deny) }));
        const changes = {};
        if (channel.name !== old.name) changes.name = old.name;
        const parent = old.parent && alive(old.parent) ? old.parent : null;
        if ((channel.parentId || null) !== parent) changes.parent = parent;
        if (signature(rights) !== signature(rowsOf(channel))) changes.permissionOverwrites = rights;
        if (Object.keys(changes).length) await step(channel.name, () => channel.edit({ ...changes, reason: REASON }));
        if (channel.rawPosition !== old.position) positions.push({ channel, position: old.position });
    }
    if (positions.length) await step("ordre des salons", () => guild.channels.setPositions(positions));

    // Les salons créés par le rangement ne sont pas supprimés : ils peuvent contenir des messages
    const archives = LAYOUT.find((c) => c.key === "archives");
    const box = channelOf(guild, archives);
    for (const [spec, category] of everySpec()) {
        const channel = !spec.id && category !== archives && spec !== category && channelOf(guild, spec);
        if (channel && box) {
            await step(channel.name, () => channel.edit({ parent: box.id, permissionOverwrites: wantedRights(guild, archives, archives, null), reason: REASON }));
        }
    }
    for (const spec of LAYOUT) {
        const category = !spec.id && spec !== archives && channelOf(guild, spec);
        if (category && !guild.channels.cache.some((c) => c.parentId === category.id)) {
            await step(category.name, () => category.delete(REASON));
            store.unset(spec.key);
        }
    }
    if (guild.name !== saved.name && guild.name === fixName(saved.name)) await step("nom du serveur", () => guild.edit({ name: saved.name, reason: REASON }));
    const result = report();
    if (!result.failed.length) store.clearBackup();
    return result;
});

// ---------- Suppression des anciens salons roleplay ----------

const purge = (guild) => exclusive(async () => {
    if (!store.isActive()) throw new Error("Range d'abord le Discord.");
    const { step, report } = runner();
    const kept = [];
    for (const group of doomed(guild)) {
        for (const channel of group.channels) await step(channel.name, () => channel.delete(REASON));
        if (!group.category) continue;
        // Un salon ajouté depuis dans la catégorie : on n'y touche pas
        const left = guild.channels.cache.filter((c) => c.parentId === group.id);
        if (left.size) kept.push(`${group.category.name} (${left.map((c) => c.name).join(", ")})`);
        else await step(group.category.name, () => group.category.delete(REASON));
    }
    return { ...report(), kept };
});

module.exports = { preview, apply, undo, purge, doomed, channelOf };
