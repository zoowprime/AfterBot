// Règlement : les posts du forum CHANNEL_RULES_ID, vérifiés au démarrage puis une fois
// par jour (Discord range les posts sans activité au bout d'une semaine, on les ressort).

const { publishRules } = require("../rules/publisher");

const EVERY_MS = 24 * 3600_000;

module.exports = {
    name: "clientReady",
    once: true,

    async execute(client) {
        const id = client.config.channels.rules;
        if (!id) return;
        const run = async () => {
            try {
                const changed = await publishRules(client);
                console.log(`📜 Règlement ${changed ? `mis à jour (${changed} message(s))` : "déjà à jour"}.`);
            } catch (error) {
                console.error(`❌ Règlement impossible à publier (${error.message}). Le bot doit pouvoir voir le forum ${id}, lire l'historique, créer des posts, y écrire, joindre des fichiers et gérer les fils.`);
            }
        };
        setInterval(run, EVERY_MS).unref();
        await run();
    }
};
