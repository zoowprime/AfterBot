
const fs = require("fs");
const path = require("path");
const {
    Client,
    GatewayIntentBits,
    Collection,
    REST,
    Routes
} = require("discord.js");

const config = require("./src/config");

if (!config.discord.token || !config.discord.clientId || !config.discord.guildId) {
    console.error("❌ Configuration Discord incomplète dans le fichier .env.");
    process.exit(1);
}

const client = new Client({
    intents: [
        GatewayIntentBits.Guilds,
        GatewayIntentBits.GuildVoiceStates
    ]
});

client.config = config;
client.commands = new Collection();

// ================================
// CHARGEMENT AUTOMATIQUE COMMANDES
// ================================

const commandsPath = path.join(__dirname, "src", "commands");
const commandFiles = fs.readdirSync(commandsPath).filter(file => file.endsWith(".js"));

const commandsData = [];

for (const file of commandFiles) {
    const filePath = path.join(commandsPath, file);
    const command = require(filePath);

    if (!command.data || !command.execute) {
        console.warn(`⚠️ Commande ignorée : ${file}`);
        continue;
    }

    client.commands.set(command.data.name, command);
    commandsData.push(command.data.toJSON());

    console.log(`📦 Commande chargée : /${command.data.name}`);
}

// ================================
// CHARGEMENT AUTOMATIQUE EVENTS
// ================================

const eventsPath = path.join(__dirname, "src", "events");

if (fs.existsSync(eventsPath)) {
    const eventFiles = fs.readdirSync(eventsPath).filter(file => file.endsWith(".js"));

    for (const file of eventFiles) {
        const filePath = path.join(eventsPath, file);
        const event = require(filePath);

        if (!event.name || !event.execute) {
            console.warn(`⚠️ Event ignoré : ${file}`);
            continue;
        }

        if (event.once) {
            client.once(event.name, (...args) => event.execute(client, ...args));
        } else {
            client.on(event.name, (...args) => event.execute(client, ...args));
        }

        console.log(`⚡ Event chargé : ${event.name}`);
    }
} else {
    console.log("📂 Aucun dossier events trouvé.");
}

// ================================
// ENREGISTREMENT COMMANDES DISCORD
// ================================

async function registerCommands() {
    const rest = new REST({ version: "10" }).setToken(config.discord.token);

    try {
        console.log("🔄 Enregistrement des commandes Slash...");

        await rest.put(
            Routes.applicationGuildCommands(
                config.discord.clientId,
                config.discord.guildId
            ),
            { body: commandsData }
        );

        console.log(`✅ ${commandsData.length} commande(s) enregistrée(s) sur Discord.`);
    } catch (error) {
        console.error("❌ Erreur lors de l'enregistrement des commandes :", error);
    }
}

// ================================
// CONNEXION DU BOT
// ================================

client.once("clientReady", async (readyClient) => {
    console.log(`\n✅ AfterBot est connecté en tant que ${readyClient.user.tag}`);
    console.log(`📡 Bot connecté à ${readyClient.guilds.cache.size} serveur(s).`);

    console.log("\n========== CONFIGURATION ==========");
    console.log(`✅ ${Object.keys(config.roles).length} rôles chargés`);
    console.log(`✅ ${Object.keys(config.channels).length} salons chargés`);
    console.log(`✅ ${Object.keys(config.ticketCategories).length} catégories de tickets chargées`);
    console.log(`✅ ${config.voiceChannels.entretien.length} salons d'entretien chargés`);
    console.log(`✅ ${client.commands.size} commande(s) chargée(s)`);
    console.log("=================================\n");

    await registerCommands();
});

// ================================
// GESTION DES INTERACTIONS
// ================================

client.on("interactionCreate", async (interaction) => {
    if (!interaction.isChatInputCommand()) return;

    const command = client.commands.get(interaction.commandName);

    if (!command) {
        return interaction.reply({
            content: "❌ Cette commande n'est pas reconnue.",
            ephemeral: true
        });
    }

    try {
        await command.execute(interaction);
    } catch (error) {
        console.error(`Erreur sur /${interaction.commandName} :`, error);

        const message = {
            content: "❌ Une erreur est survenue lors de l'exécution de cette commande.",
            ephemeral: true
        };

        if (interaction.replied || interaction.deferred) {
            await interaction.followUp(message);
        } else {
            await interaction.reply(message);
        }
    }
});

// ================================
// SERVEUR DU TÉLÉPHONE (AfterPhone)
// ================================

const { startApiServer } = require("./src/api/server");
startApiServer(client);

client.login(config.discord.token);
