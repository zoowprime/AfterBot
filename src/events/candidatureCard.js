// Conditions pour candidater : le bot publie la carte au démarrage si elle n'est pas dans le salon.

const { publishCandidature } = require("../members/candidatureCard");

module.exports = {
    name: "clientReady",
    once: true,

    async execute(client) {
        const id = client.config.channels.candidature;
        if (!id) return;
        try {
            console.log(`📝 Carte « Accéder à la whitelist » : ${await publishCandidature(client)}.`);
        } catch (error) {
            console.error(`❌ Carte « Accéder à la whitelist » impossible à publier (${error.message}). Le bot doit pouvoir voir le salon ${id}, y lire l'historique, y écrire et y joindre des fichiers.`);
        }
    }
};
