// =========================================
// SESSIONS ANNONCÉES — droits, mise à jour de la carte, heure du début
// =========================================

const { PermissionFlagsBits } = require("discord.js");
const store = require("./store");
const { sessionMessage } = require("./view");

const EVERY_MS = 60 * 1000;
const UNKNOWN = new Set([10003, 10008]); // salon ou message supprimé

// Gérant session, ou staff de Modérateur à Owner (propriétaire et administrateurs compris)
function canManage(interaction) {
    const { roles } = interaction.client.config;
    const allowed = [roles.gerantSession, roles.moderateur, roles.respStaff, roles.admin].filter(Boolean);
    return interaction.guild?.ownerId === interaction.user.id
        || Boolean(interaction.memberPermissions?.has(PermissionFlagsBits.Administrator))
        || Boolean(interaction.member?.roles?.cache?.some((role) => allowed.includes(role.id)));
}

async function redraw(client, id) {
    const session = store.find(id);
    if (!session?.message_id) return;
    const channel = await client.channels.fetch(session.channel_id);
    // L'image est renvoyée à chaque fois : elle remplace l'ancienne au lieu de s'y ajouter
    await channel.messages.edit(session.message_id, { ...await sessionMessage(session), attachments: [] });
}

// Vingt votes d'un coup ne font pas vingt modifications : pendant qu'une est en
// cours, les suivantes attendent et partent en une seule fois, avec tous les votes.
const running = new Map();
function refresh(client, id) {
    const job = running.get(id);
    if (job) {
        job.next ||= job.current.catch(() => {}).then(() => {
            running.delete(id);
            return refresh(client, id);
        });
        return job.next;
    }
    const fresh = { next: null };
    fresh.current = redraw(client, id).finally(() => {
        if (!fresh.next) running.delete(id);
    });
    running.set(id, fresh);
    return fresh.current;
}

// Sessions dont l'heure est arrivée : votes clos, boutons retirés
async function startDue(client, now = Date.now()) {
    for (const session of store.due(now)) {
        store.close(session.id, "started");
        await refresh(client, session.id).catch((error) => {
            if (!UNKNOWN.has(error?.code)) console.error(`❌ Session ${session.id} : carte impossible à mettre à jour (${error.message}).`);
        });
    }
}

function startPlanning(client, everyMs = EVERY_MS) {
    const run = () => startDue(client).catch((error) => console.error("❌ Sessions annoncées :", error));
    run();
    const timer = setInterval(run, everyMs);
    timer.unref();
    return timer;
}

module.exports = { canManage, refresh, startDue, startPlanning };
