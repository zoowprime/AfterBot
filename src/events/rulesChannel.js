// Règlement : il est dans le wiki du panel. Une fois le wiki en ligne, le bot met un message
// qui y renvoie dans le salon prévu, puis retire ses anciens posts du forum.

const { retireRules } = require("../rules/retire");

const EVERY_MS = 10 * 60_000;

module.exports = {
    name: "clientReady",
    once: true,

    async execute(client) {
        const { wiki, rules } = client.config.channels;
        if (!wiki) return;
        let timer = null;
        const run = async () => {
            try {
                if (!(await retireRules(client))) return;
                clearInterval(timer);
                console.log("📖 Règlement : tout est dans le wiki du panel.");
            } catch (error) {
                console.error(`❌ Message du wiki ou ancien règlement (${error.message}). Le bot doit pouvoir voir le salon ${wiki}, y lire l'historique, y écrire et y joindre des fichiers, et gérer les fils du forum ${rules}.`);
            }
        };
        timer = setInterval(run, EVERY_MS);
        timer.unref();
        await run();
    }
};
