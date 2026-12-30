// Boutons de /ranger-discord (organise_…), de la carte d'accueil (home_…) et des pôles (pole_…).
// Les boutons organise_… n'existent que dans la réponse privée de la commande.

const { MessageFlags } = require("discord.js");
const ui = require("../utils/embeds");
const { CompanyError } = require("../company/company");
const organizer = require("../organisation/organizer");
const view = require("../organisation/view");
const home = require("../organisation/home");
const roles = require("../organisation/roles");
const { tick } = require("../organisation/start");

async function run(client, interaction, work, title, logTitle, next) {
    // La carte perd ses boutons pendant le travail, qui peut prendre une minute ou deux
    await interaction.update(await ui.toMessage(ui.info("⏳ C'est en cours", "Ça peut prendre une ou deux minutes. Tu peux laisser ce message ouvert.")));
    const outcome = await work(interaction.guild);
    await ui.sendLog(client, ui.logEmbed({
        title: logTitle, staff: interaction.user,
        description: `${outcome.done} changement(s), ${outcome.failed.length} échec(s).`
    }));
    await interaction.editReply(await ui.toMessage(view.result(title, outcome, next)));
    return tick(client);
}

const ACTIONS = {
    organise_apply: (client, i) => run(client, i, organizer.apply, "✨ Le Discord est rangé", "🧹 Discord rangé",
        "Fais un tour du serveur. Ensuite, relance `/ranger-discord` pour supprimer les anciens salons RP, ou pour revenir en arrière."),
    organise_undo: (client, i) => run(client, i, organizer.undo, "↩️ Le Discord est comme avant", "↩️ Rangement du Discord annulé",
        "Les salons créés par le rangement sont dans les archives."),
    organise_purge: async (client, i) => i.update(await view.confirmPurge(i.guild)),
    organise_purge_yes: (client, i) => run(client, i, organizer.purge, "🗑️ Anciens salons supprimés", "🗑️ Anciens salons RP supprimés"),

    home_start: (client, i) => ui.replyPrivate(i, home.guideCard(i.member), { panel: client.config.api?.phoneUrl }),

    pole_copatron: async (client, i) => {
        const message = await home.copatronPicker(i.user.id);
        return i.reply({ ...message, flags: message.flags | MessageFlags.Ephemeral });
    },
    pole_copatron_pick: async (client, i) => {
        const choice = i.values[0] === home.COPATRON_NONE ? null : i.values[0];
        const { company, name } = roles.setCopatron(i.user.id, choice);
        await i.update(await ui.toMessage(name
            ? ui.success("🤝 Copatron nommé", `**${name}** est copatron de **${company.name}**.`)
            : ui.success("🤝 C'est noté", `**${company.name}** n'a plus de copatron.`)));
        return tick(client);
    }
};

module.exports = {
    name: "interactionCreate",

    async execute(client, interaction) {
        if (!interaction.isButton() && !interaction.isStringSelectMenu()) return;
        const action = ACTIONS[interaction.customId];
        if (!action) return;
        try {
            await action(client, interaction);
        } catch (error) {
            const known = error instanceof CompanyError;
            if (!known) console.error(`Erreur ${interaction.customId} :`, error);
            const text = known || interaction.customId.startsWith("organise_") ? error.message : "Une erreur est survenue. Réessaie dans un instant.";
            await ui.replyPrivate(interaction, ui.error(text)).catch(() => {});
        }
    }
};
