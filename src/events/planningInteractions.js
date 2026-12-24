// Sessions annoncées avec /session : propositions de dates, votes et annulation.
// Tout le monde peut voter ; annuler est réservé aux gérants session et au staff.

const { ButtonStyle } = require("discord.js");
const ui = require("../utils/embeds");
const store = require("../planning/store");
const { canManage, refresh } = require("../planning/planning");
const { button } = require("../planning/view");
const { suggestDates, suggestTimes } = require("../planning/dates");

const CHOICES = { planning_present: "present", planning_absent: "absent" };
const closed = (interaction) => ui.replyPrivate(interaction, ui.warning("🔒 Les votes sont clos", "Cette session a déjà commencé ou a été annulée."));

function suggest(interaction) {
    const { name, value } = interaction.options.getFocused(true);
    const choices = name === "date" ? suggestDates(value) : suggestTimes(value);
    return interaction.respond(choices.slice(0, 25));
}

async function vote(client, interaction, session, choice) {
    if (session.status !== "open" || session.starts_at <= Date.now()) return closed(interaction);
    if (!store.vote(session.id, interaction.user.id, choice)) {
        return ui.replyPrivate(interaction, ui.info("👍 C'est déjà noté", `Tu es dans la liste des ${choice === "present" ? "présents" : "absents"}. Clique sur l'autre bouton pour changer.`));
    }
    await interaction.deferUpdate();
    return refresh(client, session.id);
}

async function cancel(client, interaction, session, confirmed) {
    if (!canManage(interaction)) return ui.replyPrivate(interaction, ui.error("Seuls les gérants session et le staff (Modérateur et plus) peuvent annuler."));
    if (session.status !== "open") return closed(interaction);
    if (!confirmed) {
        return ui.replyPrivate(interaction, ui.warning("🗑️ Annuler cette session ?", "La carte passe en « annulée » et les votes sont clos. C'est définitif."), {
            buttons: [button(`planning_cancel_yes:${session.id}`, "Oui, annuler la session", "🗑️", ButtonStyle.Danger)]
        });
    }
    if (!store.close(session.id, "cancelled")) return closed(interaction);
    await interaction.update(await ui.toMessage(ui.success("✅ Session annulée", "La carte est à jour pour tout le monde.")));
    await refresh(client, session.id);
    return ui.sendLog(client, ui.logEmbed({
        title: "🗑️ Session annulée", color: ui.COLORS.moderation, staff: interaction.user,
        fields: [
            { name: "🏷️ Titre", value: session.title, inline: true },
            { name: "🕘 Début prévu", value: `<t:${Math.floor(session.starts_at / 1000)}:F>`, inline: true }
        ]
    }));
}

module.exports = {
    name: "interactionCreate",

    async execute(client, interaction) {
        const typing = interaction.isAutocomplete() && interaction.commandName === "session";
        const ours = interaction.isButton() && interaction.customId.startsWith("planning_");
        if (!typing && !ours) return;

        try {
            if (typing) return await suggest(interaction);
            const [action, id] = interaction.customId.split(":");
            const session = store.find(id);
            if (!session) return await ui.replyPrivate(interaction, ui.error("Cette session n'existe plus."));
            if (CHOICES[action]) return await vote(client, interaction, session, CHOICES[action]);
            return await cancel(client, interaction, session, action === "planning_cancel_yes");
        } catch (error) {
            console.error("Erreur session annoncée :", error);
            if (ours) await ui.replyPrivate(interaction, ui.error("Une erreur est survenue. Réessaie dans un instant.")).catch(() => {});
        }
    }
};
