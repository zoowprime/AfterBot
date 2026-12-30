// Une fois le Discord rangé : rôles des pôles et cartes tenus à jour toutes les minutes

const store = require("./store");
const { syncRoles } = require("./roles");
const { refreshCards } = require("./home");

const EVERY_MS = 60_000;

let busy = false;
async function tick(client) {
    if (busy || !store.isActive()) return;
    const guild = client.guilds.cache.get(client.config.discord.guildId);
    if (!guild) return;
    busy = true;
    try {
        await syncRoles(guild);
        await refreshCards(guild);
    } catch (error) {
        console.error("❌ Organisation du Discord :", error);
    } finally {
        busy = false;
    }
}

function startOrganisation(client, everyMs = EVERY_MS) {
    tick(client);
    const timer = setInterval(() => tick(client), everyMs);
    timer.unref();
    return timer;
}

module.exports = { startOrganisation, tick };
