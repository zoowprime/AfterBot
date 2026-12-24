// =========================================
// PATCH NOTES — publication automatique sur Discord
// -----------------------------------------
// Au démarrage du bot, puis toutes les 5 minutes : chaque fiche jamais
// publiée part dans le salon des patch notes, une seule fois.
// Le bot vérifie aussi le salon lui-même : si la base repart de zéro ou s'il
// tourne sur une autre machine, il ne republie pas les mêmes fiches.
// =========================================

const { ActionRowBuilder, AttachmentBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder } = require("discord.js");
const { db } = require("../database/db");
const { noteText, readLocalNotes, fetchPanelNotes } = require("./notes");
const { renderBanner } = require("./render");

const COLOR = 0xA45CFF;
const EVERY_MS = 5 * 60_000;
const MAX_AGE_MS = 30 * 24 * 3600_000;   // une vieille fiche n'est plus une nouveauté

db.exec(`
    CREATE TABLE IF NOT EXISTS patch_notes (
        id         TEXT PRIMARY KEY,
        posted_at  INTEGER NOT NULL
    );
`);

const isPosted = (id) => Boolean(db.prepare("SELECT 1 FROM patch_notes WHERE id = ?").get(id));
const markPosted = (id) => db.prepare("INSERT OR IGNORE INTO patch_notes (id, posted_at) VALUES (?, ?)").run(id, Date.now());

// Le nom de l'image sert aussi à reconnaître une fiche déjà publiée
const bannerName = (id) => `patchnote-${id}.jpg`;

async function buildMessage(note, phoneUrl = "") {
    const name = bannerName(note.id);
    const banner = new AttachmentBuilder(await renderBanner(note), { name, description: `Patch note After Story : ${note.title}` });
    const message = {
        embeds: [
            new EmbedBuilder().setColor(COLOR).setImage(`attachment://${name}`),
            new EmbedBuilder()
                .setColor(COLOR)
                .setTitle(`🌴 ${note.title}`)
                .setDescription(noteText(note))
                .setFooter({ text: "After Story • Patch note" })
                .setTimestamp()
        ],
        files: [banner],
        allowedMentions: { parse: [] }
    };
    // Discord n'accepte pas de bouton vers une adresse locale
    if (phoneUrl.startsWith("https://")) {
        message.components = [new ActionRowBuilder().addComponents(
            new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel("Ouvrir le panel").setEmoji("🎮").setURL(phoneUrl)
        )];
    }
    return message;
}

// Fiches déjà visibles dans les 100 derniers messages du salon
async function idsInChannel(channel, botId) {
    const ids = new Set();
    const messages = await channel.messages.fetch({ limit: 100 });
    for (const message of messages.values()) {
        if (message.author?.id !== botId) continue;
        const urls = [...(message.embeds || []).map((e) => e.image?.url), ...(message.attachments?.values() || [])].map((v) => v?.url || v || "");
        for (const url of urls) {
            const found = /patchnote-([a-z0-9-]+)\.jpg/.exec(url);
            if (found) ids.add(found[1]);
        }
    }
    return ids;
}

async function publishNew(client, { now = Date.now(), localNotes = readLocalNotes() } = {}) {
    const channelId = client.config?.channels?.patchNotes;
    if (!channelId) return 0;
    const phoneUrl = client.config.api?.phoneUrl || "";

    const byId = new Map();
    for (const note of [...await fetchPanelNotes(phoneUrl), ...localNotes]) byId.set(note.id, note);
    const waiting = [...byId.values()]
        .filter((note) => !isPosted(note.id) && now - Date.parse(note.date) < MAX_AGE_MS)
        .sort((a, b) => a.id.localeCompare(b.id));
    if (!waiting.length) return 0;

    const channel = await client.channels.fetch(channelId);
    const already = await idsInChannel(channel, client.user.id);

    let sent = 0;
    for (const note of waiting) {
        if (!already.has(note.id)) {
            await channel.send(await buildMessage(note, phoneUrl));
            sent += 1;
            console.log(`📰 Patch note publié : ${note.title}`);
        }
        markPosted(note.id);
    }
    return sent;
}

function startPatchNotes(client, everyMs = EVERY_MS) {
    let busy = false;
    const run = async () => {
        if (busy) return;
        busy = true;
        try {
            await publishNew(client);
        } catch (error) {
            console.error(`❌ Patch notes : publication impossible (${error.message}). Le bot doit pouvoir voir le salon ${client.config.channels.patchNotes}, lire l'historique, envoyer des messages, intégrer des liens et joindre des fichiers.`);
        } finally {
            busy = false;
        }
    };
    run();
    const timer = setInterval(run, everyMs);
    timer.unref();
    return timer;
}

module.exports = { buildMessage, publishNew, startPatchNotes };
