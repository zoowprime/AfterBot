// =========================================
// SANCTIONS (/warn, /mute, /kick, /ban) — partie commune
// -----------------------------------------
// Vérifications, message privé au membre, fiche dans les logs et réponse au staff.
// =========================================

const { MessageFlags } = require("discord.js");
const ui = require("./embeds");
const { sendDm } = require("../api/panelLog");

const dmCard = ui.themed("sanction");

const avatar = (user) => user.displayAvatarURL({ size: 256 });

// Prépare la commande. Renvoie null (après avoir répondu) si la sanction est impossible.
// check(membre) : message d'erreur propre à la commande, ou null
async function prepare(interaction, { botMessage, check }) {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const user = interaction.options.getUser("membre");
    const motif = interaction.options.getString("motif");
    const member = await interaction.guild.members.fetch(user.id).catch(() => null);

    let problem = null;
    if (!member) problem = "Ce membre est introuvable sur le serveur.";
    else if (user.bot) problem = botMessage;
    else problem = check(member);
    if (problem) {
        await ui.replyPrivate(interaction, ui.error(problem));
        return null;
    }
    return { user, motif, member };
}

// Message privé au membre. À envoyer AVANT une expulsion ou un ban (après, Discord le refuse).
async function warnMember(interaction, user, { title, description, fields }) {
    const sent = await sendDm(interaction.client, user.id, { embeds: [dmCard.card({ title, description, fields })] });
    if (!sent) console.warn(`DM impossible à envoyer à ${user.tag}.`);
    return sent;
}

function log(interaction, user, { title, fields }) {
    return ui.sendLog(interaction.client, ui.logEmbed({
        title, fields, color: ui.COLORS.moderation, member: user, staff: interaction.user
    }));
}

// Confirmation visible seulement par le staff
function confirm(interaction, user, { title, description, fields = [], sent }) {
    return ui.replyPrivate(interaction, ui.card({
        title,
        description,
        color: ui.COLORS.success,
        thumbnail: avatar(user),
        fields: [
            { name: "👤 Membre", value: ui.memberLine(user), inline: true },
            ...fields,
            { name: "📨 Message privé", value: sent ? "Envoyé" : "Non reçu (MP fermés)", inline: true }
        ]
    }));
}

module.exports = { prepare, warnMember, log, confirm };
