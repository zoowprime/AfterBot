// Règlement : publié au démarrage dans le salon CHANNEL_RULES_ID, puis corrigé sur
// place quand un fichier du dossier reglement/ change (voir reglement/LISEZMOI.md).

const { loadRules } = require("../rules/rules");
const { pagePicture, pageMessage } = require("../rules/view");

const MARK = /reglement-([a-z-]+)-([0-9a-f]{10})\./;

function readMark(message) {
    const found = MARK.exec(JSON.stringify(message.components.map((c) => (c.toJSON ? c.toJSON() : c))));
    return found && { message, id: found[1], version: found[2] };
}

async function publish(client, channel) {
    const pages = loadRules();
    const pictures = [];
    for (const page of pages) pictures.push(await pagePicture(page));

    const url = (id) => `https://discord.com/channels/${channel.guildId}/${id}`;
    const tickets = client.config.channels.tickets && url(client.config.channels.tickets);
    const build = (links) => pages.map((page, i) => pageMessage(page, pages, pictures[i], { links, tickets }));

    // Corrige les messages qui ne sont pas à jour (placed : dans l'ordre des fichiers)
    const update = async (placed) => {
        const links = Object.fromEntries(placed.map((p) => [p.id, url(`${channel.id}/${p.message.id}`)]));
        let changed = 0;
        for (const [i, { version, payload }] of build(links).entries()) {
            if (version === placed[i].version) continue;
            // attachments vide : l'ancienne image est remplacée par la nouvelle
            await placed[i].message.edit({ ...payload, attachments: [] });
            changed += 1;
        }
        return changed;
    };

    const history = await channel.messages.fetch({ limit: 100 });
    const placed = [...history.values()]
        .filter((m) => m.author.id === client.user.id)
        .sort((a, b) => a.createdTimestamp - b.createdTimestamp)
        .map(readMark)
        .filter(Boolean);

    if (placed.map((p) => p.id).join() === pages.map((p) => p.id).join()) {
        const changed = await update(placed);
        return changed ? `mis à jour (${changed} message(s))` : "déjà à jour";
    }

    // Sinon on publie tout, et l'ancien règlement n'est retiré qu'une fois le nouveau complet.
    // Les boutons du sommaire sont ajoutés à la fin : il faut l'adresse de chaque message.
    const sent = [];
    try {
        for (const [i, { version, payload }] of build({}).entries()) {
            sent.push({ id: pages[i].id, version, message: await channel.send(payload) });
        }
        await update(sent);
    } catch (error) {
        for (const { message } of sent) await message.delete().catch(() => {});
        throw error;
    }
    for (const { message } of placed) await message.delete().catch(() => {});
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
