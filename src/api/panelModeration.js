// =========================================
// PANEL : BAN DISCORD (onglet Staff, Resp. staff et Admin)
// -----------------------------------------
// Vrai bannissement du serveur Discord, fait par AfterBot (comme /ban).
// Le joueur banni perd l'accès au panel (il n'est plus sur le serveur),
// mais ses données (personnage, téléphone, inventaire) sont gardées.
// Vérifie avant : permission « Bannir des membres » du bot et rôle du bot
// au-dessus du rôle le plus haut du joueur.
// =========================================

const { PermissionFlagsBits } = require("discord.js");
const { StaffError } = require("../staff/panelStaff");

// Messages supprimés avec le ban : choix proposés dans le panel (secondes)
const DELETE_CHOICES = [0, 3600, 6 * 3600, 86400, 3 * 86400, 7 * 86400];

const UNKNOWN_BAN = 10026;

function createModeration(client) {
    async function guild() {
        const guildId = client.config?.discord?.guildId;
        if (!guildId || !client.guilds) throw new StaffError("GUILD_ID manquant dans le .env du bot.");
        return client.guilds.fetch(guildId);
    }

    async function me(g) {
        return g.members.me || g.members.fetchMe();
    }

    // Le ban du joueur (null s'il n'est pas banni)
    async function banOf(discordId) {
        const g = await guild();
        const ban = await g.bans.fetch({ user: String(discordId), force: true }).catch((error) => {
            if (error?.code === UNKNOWN_BAN) return null;
            throw error;
        });
        return ban ? { reason: ban.reason || "" } : null;
    }

    // Peut-on bannir ce joueur ? Renvoie le membre (null s'il n'est plus sur le serveur)
    async function check(discordId) {
        const g = await guild();
        const bot = await me(g);
        if (!bot.permissions.has(PermissionFlagsBits.BanMembers)) {
            throw new StaffError("AfterBot n'a pas la permission « Bannir des membres » sur le serveur. Donne-la à son rôle.");
        }
        const member = await g.members.fetch({ user: String(discordId), force: true }).catch(() => null);
        if (member) {
            if (member.id === g.ownerId) throw new StaffError("Impossible de bannir le propriétaire du serveur.");
            if (member.user?.bot) throw new StaffError("Impossible de bannir un bot depuis le panel.");
            if (bot.roles.highest.comparePositionTo(member.roles.highest) <= 0) {
                throw new StaffError("Le rôle d'AfterBot est en dessous (ou au même niveau) que celui de ce joueur. Monte le rôle d'AfterBot dans Paramètres du serveur > Rôles.");
            }
        }
        return { g, member };
    }

    async function ban(discordId, { reason, deleteMessageSeconds = 0 }) {
        const { g } = await check(discordId);
        if (await banOf(discordId)) throw new StaffError("Ce joueur est déjà banni du serveur.");
        const seconds = DELETE_CHOICES.includes(Number(deleteMessageSeconds)) ? Number(deleteMessageSeconds) : 0;
        try {
            await g.members.ban(String(discordId), { reason: reason.slice(0, 500), deleteMessageSeconds: seconds });
        } catch (error) {
            if (error?.code === 50013) throw new StaffError("Discord refuse : AfterBot n'a pas les droits pour bannir ce joueur (permission ou hiérarchie des rôles).");
            if (error?.code === 10013) throw new StaffError("Ce compte Discord n'existe pas.");
            throw error;
        }
    }

    async function unban(discordId, reason) {
        const existing = await banOf(discordId);
        if (!existing) throw new StaffError("Ce joueur n'est pas banni du serveur.");
        const g = await guild();
        try {
            await g.bans.remove(String(discordId), reason.slice(0, 500));
        } catch (error) {
            if (error?.code === 50013) throw new StaffError("AfterBot n'a pas la permission « Bannir des membres » pour débannir.");
            throw error;
        }
        return existing;
    }

    // Derniers bannis du serveur (pour les retrouver et les débannir)
    async function list() {
        const g = await guild();
        const bans = await g.bans.fetch({ limit: 100 });
        return [...bans.values()].map((b) => ({
            id: b.user.id,
            username: b.user.username,
            avatar: typeof b.user.displayAvatarURL === "function" ? b.user.displayAvatarURL({ size: 128 }) : null,
            reason: b.reason || ""
        }));
    }

    return { banOf, check, ban, unban, list };
}

module.exports = { createModeration, DELETE_CHOICES };
