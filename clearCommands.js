
require("dotenv").config();

const { REST, Routes } = require("discord.js");

const rest = new REST({ version: "10" }).setToken(process.env.DISCORD_TOKEN);

async function clearCommands() {
    try {
        console.log("Suppression des anciennes commandes...");

        await rest.put(
            Routes.applicationGuildCommands(
                process.env.CLIENT_ID,
                process.env.GUILD_ID
            ),
            { body: [] }
        );

        console.log("✅ Toutes les commandes du serveur ont été supprimées.");
    } catch (error) {
        console.error("❌ Erreur lors de la suppression :", error);
    }
}

clearCommands();
