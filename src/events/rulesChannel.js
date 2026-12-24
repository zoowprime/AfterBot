// Règlement : publié au démarrage dans le salon CHANNEL_RULES_ID, puis corrigé sur
// place quand reglement/reglement.json change. Sans salon configuré, rien n'est publié.

const fs = require("fs");
const { loadRules } = require("../rules/rules");
const { WELCOME_IMAGE, welcomePage, chapterPage } = require("../rules/view");
const { chapterBanner } = require("../visuals/banners");

const MARK = /reglement-([a-z]+)-([0-9a-f]{10})\./;

function readMark(message) {
    const found = MARK.exec(JSON.stringify(message.components.map((c) => (c.toJSON ? c.toJSON() : c))));
    return found && { message, id: found[1], version: found[2] };
}

async function publish(client, channel) {
    const rules = loadRules();
    const welcomeImage = fs.readFileSync(WELCOME_IMAGE);
    const banners = [];
    for (let i = 0; i < rules.chapitres.length; i += 1) banners.push(await chapterBanner(rules.chapitres[i], i + 1, rules.chapitres.length));

    const url = (id) => `https://discord.com/channels/${channel.guildId}/${id}`;
    const { tickets } = client.config.channels;
    const chapter = (i, top) => chapterPage(rules, i, banners[i], { top: url(`${channel.id}/${top.id}`), tickets: tickets && url(tickets) });
    const welcome = (messages) => welcomePage(rules, welcomeImage,
        Object.fromEntries(rules.chapitres.map((c, i) => [c.id, url(`${channel.id}/${messages[i].id}`)])));

    const history = await channel.messages.fetch({ limit: 100 });
    const placed = [...history.values()]
        .filter((m) => m.author.id === client.user.id)
        .sort((a, b) => a.createdTimestamp - b.createdTimestamp)
        .map(readMark)
        .filter(Boolean);

    // Mêmes messages dans le même ordre : on corrige seulement ceux qui ont changé
    const wanted = ["accueil", ...rules.chapitres.map((c) => c.id)];
    if (placed.map((p) => p.id).join() === wanted.join()) {
        const [top, ...rest] = placed.map((p) => p.message);
        const pages = [welcome(rest), ...rest.map((_, i) => chapter(i, top))];
        let changed = 0;
        for (const [i, page] of pages.entries()) {
            if (page.version === placed[i].version) continue;
            // attachments vide : l'ancienne image est remplacée par la nouvelle
            await placed[i].message.edit({ ...page.message, attachments: [] });
            changed += 1;
        }
        return changed ? `mis à jour (${changed} message(s))` : "déjà à jour";
    }

    // Sinon on publie tout, et l'ancien règlement n'est retiré qu'une fois le nouveau complet
    const sent = [];
    try {
        for (let i = -1; i < rules.chapitres.length; i += 1) {
            sent.push(await channel.send((i < 0 ? welcomePage(rules, welcomeImage) : chapter(i, sent[0])).message));
        }
        await sent[0].edit({ ...welcome(sent.slice(1)).message, attachments: [] });
    } catch (error) {
        for (const message of sent) await message.delete().catch(() => {});
        throw error;
    }
    for (const old of placed) await old.message.delete().catch(() => {});
    return "publié";
}

module.exports = {
    name: "clientReady",
    once: true,

    async execute(client) {
        const id = client.config.channels.rules;
        if (!id) return;
        try {
            const channel = await client.channels.fetch(id);
            console.log(`📜 Règlement ${await publish(client, channel)}.`);
        } catch (error) {
            console.error(`❌ Règlement impossible à publier (${error.message}). Le bot doit pouvoir voir le salon ${id}, lire l'historique, envoyer des messages et joindre des fichiers.`);
        }
    }
};
