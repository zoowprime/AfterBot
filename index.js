
const fs = require("fs");
const path = require("path");
const {
    Client,
    GatewayIntentBits,
    IntentsBitField,
    Partials,
    Collection,
    REST,
    Routes
} = require("discord.js");

const config = require("./src/config");
const ui = require("./src/utils/embeds");
const { startPatchNotes } = require("./src/patchnotes/publisher");
const { startPlanning } = require("./src/planning/planning");
const { startOrganisation } = require("./src/organisation/start");

if (!config.discord.token || !config.discord.clientId || !config.discord.guildId) {
    console.error("❌ Configuration Discord incomplète dans le fichier .env.");
    process.exit(1);
}

// GuildMembers : nécessaire pour les arrivées (rôle arrivant, carte) et les départs.
// C'est un intent « privilégié » : il doit être activé dans le Developer Portal.
const BASE_INTENTS = [GatewayIntentBits.Guilds, GatewayIntentBits.GuildVoiceStates];
const client = new Client({
    intents: [...BASE_INTENTS, GatewayIntentBits.GuildMembers],
    // Sans ça, le départ d'un membre arrivé avant le démarrage du bot passerait inaperçu
    partials: [Partials.GuildMember]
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
    startPatchNotes(client);
    startPlanning(client);
    startOrganisation(client);
});

// ================================
// GESTION DES INTERACTIONS
// ================================

client.on("interactionCreate", async (interaction) => {
    if (!interaction.isChatInputCommand()) return;

    const command = client.commands.get(interaction.commandName);

    if (!command) {
        return ui.replyPrivate(interaction, ui.error("Cette commande n'est pas reconnue."));
    }

    try {
        await command.execute(interaction);
    } catch (error) {
        console.error(`Erreur sur /${interaction.commandName} :`, error);

        await ui.replyPrivate(
            interaction,
            ui.error("Une erreur inattendue est survenue. Réessaie, et préviens le staff si ça continue.", "❌ Oups…")
        ).catch(() => {});
    }
});

// ================================
// SERVEUR DU TÉLÉPHONE (AfterPhone)
// ================================

const { startApiServer } = require("./src/api/server");
startApiServer(client);

// Si l'intent « Server Members » n'est pas activé dans le Developer Portal,
// Discord ferme la connexion (code 4014) : le bot se reconnecte alors sans lui
// (tout marche sauf le rôle arrivant automatique) au lieu de rester hors ligne.
const DISALLOWED_INTENTS = 4014;
let membersIntentDropped = false;

async function loginWithoutMembersIntent() {
    if (membersIntentDropped) return;
    membersIntentDropped = true;
    console.error("⚠️ Intent « Server Members » non activé (Developer Portal > Bot > Privileged Gateway Intents) : connexion sans lui, pas de rôle arrivant automatique ni de cartes d'arrivée et de départ.");
    await client.destroy().catch(() => {});
    client.options.intents = new IntentsBitField(BASE_INTENTS);
    await client.login(config.discord.token);
}

client.on("shardDisconnect", (event) => {
    if (event?.code !== DISALLOWED_INTENTS) return;
    loginWithoutMembersIntent().catch((error) => {
        console.error("❌ Connexion du bot impossible :", error);
        process.exit(1);
    });
});

client.login(config.discord.token).catch((error) => {
    if (error?.code === "DisallowedIntents") return loginWithoutMembersIntent();
    // Première connexion interrompue par la reconnexion sans l'intent : normal
    if (membersIntentDropped) return undefined;
    throw error;
}).catch((error) => {
    console.error("❌ Connexion du bot impossible :", error);
    process.exit(1);
});
