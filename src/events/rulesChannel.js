// Règlement : il est dans le wiki du panel. Une fois le wiki en ligne, le bot retire ses anciens posts du forum.

const { retireRules } = require("../rules/retire");

const EVERY_MS = 10 * 60_000;

module.exports = {
    name: "clientReady",
    once: true,

    async execute(client) {
        const id = client.config.channels.rules;
        if (!id) return;
        let timer = null;
        const run = async () => {
            try {
                if (!(await retireRules(client))) return;
                clearInterval(timer);
                console.log("📖 Règlement : tout est dans le wiki du panel.");
            } catch (error) {
                console.error(`❌ Ancien règlement impossible à retirer (${error.message}). Le bot doit pouvoir voir le forum ${id}, lire l'historique, créer des posts, joindre des fichiers et gérer les fils.`);
            }
        };
        timer = setInterval(run, EVERY_MS);
        timer.unref();
        await run();
    }
};
