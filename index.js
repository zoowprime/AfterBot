
const { Client, GatewayIntentBits } = require("discord.js");
const config = require("./src/config");

if (!config.discord.token) {
    console.error("❌ Le token Discord est absent du fichier .env.");
    process.exit(1);
}

const client = new Client({
    intents: [
        GatewayIntentBits.Guilds
    ]
});

client.config = config;

client.once("clientReady", (readyClient) => {
    console.log(`✅ AfterBot est connecté en tant que ${readyClient.user.tag}`);
    console.log(`📡 Bot connecté à ${readyClient.guilds.cache.size} serveur(s).`);
});

client.login(config.discord.token);
