// =========================================
// TÉLÉPHONE AUTOMATIQUE (remplace /telephone)
// -----------------------------------------
// Dès que le joueur a un personnage (créé sur le panel), il reçoit son
// téléphone : numéro 555 et numéro de compte Buckme, uniques et définitifs.
// Le prénom et le nom viennent du personnage, comme avant.
// Appelé à la création du personnage et à chaque connexion au panel
// (rattrape les joueurs qui ont un personnage mais pas encore de téléphone).
// =========================================

const bank = require("../economy/bank");
const inv = require("../inventory/inventory");
const handsets = require("./handsets");
const { sendLog } = require("../api/panelLog");

// Renvoie le joueur (players) ou null s'il n'a pas encore de personnage
function ensurePhone(client, discordId) {
    const existing = bank.getPlayer(discordId);
    if (existing) {
        // Joueur d'avant l'objet AfterPhone : il le reçoit dans son inventaire
        handsets.ensureHandset(discordId);
        return existing;
    }
    const character = inv.getCharacter(discordId);
    if (!character) return null;
    const { player, created } = bank.createPlayer({
        discordId: String(discordId),
        firstName: character.first_name,
        lastName: character.last_name
    });
    handsets.ensureHandset(discordId);
    if (created && client) {
        sendLog(client, {
            title: "📱 Nouveau téléphone",
            memberId: String(discordId),
            fields: [
                { name: "🪪 Identité RP", value: bank.fullName(player), inline: true },
                { name: "☎️ Numéro", value: player.phone_number, inline: true },
                { name: "🏦 Compte Buckme", value: player.account_number.match(/.{2}/g).join(" "), inline: false },
                { name: "🧭 Créé depuis", value: "Panel After Story (personnage créé)", inline: false }
            ]
        }).catch(() => {});
    }
    return player;
}

module.exports = { ensurePhone };
