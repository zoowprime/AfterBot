const { SlashCommandBuilder, MessageFlags } = require("discord.js");
const co = require("../company/company");
const view = require("../company/view");
const inv = require("../inventory/inventory");
const ui = require("../utils/embeds");

// /mon-entreprise : le patron et ses employés.
// - stockage : tout le monde (déposer, retirer ; le patron gère en plus)
// - employes, recruter, virer : le patron seulement (vérifié par le bot)
// - quitter : un employé quitte l'entreprise
// Les boutons sont gérés dans src/events/companyInteractions.js

const userOpt = (desc) => (o) => o.setName("joueur").setDescription(desc).setRequired(true);

async function log(interaction, company, title, fields = [], member = interaction.user) {
    const character = inv.getCharacter(interaction.user.id);
    await ui.sendLog(interaction.client, ui.logEmbed({
        title,
        color: ui.COLORS.company,
        member,
        fields: [
            { name: "🏢 Entreprise", value: `${company.name} (#${company.id})`, inline: true },
            { name: "👑 Par", value: `${interaction.user}${character ? ` (${inv.fullName(character)})` : ""}`, inline: true },
            ...fields
        ]
    })).catch(() => {});
}

module.exports = {
    data: new SlashCommandBuilder()
        .setName("mon-entreprise")
        .setDescription("🏢 Ton entreprise : stockage, équipe, recrutement")
        .addSubcommand(s => s.setName("stockage").setDescription("📦 Ouvre le stockage : déposer, retirer, gérer"))
        .addSubcommand(s => s.setName("employes").setDescription("👥 Patron : la liste de tes employés"))
        .addSubcommand(s => s.setName("recruter").setDescription("🤝 Patron : recrute un joueur dans ton entreprise")
            .addUserOption(userOpt("👤 Le joueur à recruter")))
        .addSubcommand(s => s.setName("virer").setDescription("🚪 Patron : renvoie un employé")
            .addUserOption(userOpt("👤 L'employé à renvoyer"))
            .addStringOption(o => o.setName("motif").setDescription("📝 Pourquoi (facultatif)").setMaxLength(200)))
        .addSubcommand(s => s.setName("quitter").setDescription("👋 Employé : quitte ton entreprise")),

    async execute(interaction) {
        const sub = interaction.options.getSubcommand();
        const user = interaction.user;

        try {
            switch (sub) {
                case "stockage": {
                    co.requireMembership(user.id);
                    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
                    return interaction.editReply(await view.mainView(user.id));
                }

                case "employes": {
                    const { company } = co.requireBoss(user.id);
                    return ui.replyPrivate(interaction, view.employeesEmbed(company));
                }

                case "recruter": {
                    const target = interaction.options.getUser("joueur");
                    if (target.bot) return ui.replyPrivate(interaction, ui.error("Choisis un vrai joueur."));
                    const { company } = co.hire({ bossId: user.id, employeeId: target.id });
                    const name = co.nameOf(target.id);
                    await ui.replyPrivate(interaction, ui.success(
                        "🤝 Nouvel employé",
                        `${view.who(target.id)} travaille maintenant pour **${company.name}**.\nIl peut ouvrir le stockage avec \`/mon-entreprise stockage\`.`
                    ));
                    await target.send({ embeds: [ui.success(
                        "🏢 Tu as été recruté !",
                        `Tu travailles maintenant pour **${company.name}**.\nOuvre le stockage avec \`/mon-entreprise stockage\`.`
                    )] }).catch(() => {});
                    return log(interaction, company, "🤝 Employé recruté", [
                        { name: "👷 Employé", value: `${target}${name ? ` (${name})` : ""}`, inline: true }
                    ], target);
                }

                case "virer": {
                    const target = interaction.options.getUser("joueur");
                    const motif = interaction.options.getString("motif") || "";
                    const name = co.nameOf(target.id);
                    const { company } = co.fire({ bossId: user.id, employeeId: target.id, reason: motif });
                    await ui.replyPrivate(interaction, ui.success(
                        "🚪 Employé renvoyé",
                        `${view.who(target.id)} ne travaille plus pour **${company.name}**.`,
                        [motif ? { name: "📝 Motif", value: motif, inline: false } : null]
                    ));
                    await target.send({ embeds: [ui.warning(
                        "🚪 Tu as été renvoyé",
                        `Tu ne travailles plus pour **${company.name}**.${motif ? `\n📝 Motif : ${motif}` : ""}`
                    )] }).catch(() => {});
                    return log(interaction, company, "🚪 Employé renvoyé", [
                        { name: "👷 Employé", value: `${target}${name ? ` (${name})` : ""}`, inline: true },
                        motif ? { name: "📝 Motif", value: motif, inline: false } : null
                    ], target);
                }

                case "quitter": {
                    const { company } = co.quit({ discordId: user.id });
                    await ui.replyPrivate(interaction, ui.success("👋 Tu as quitté ton entreprise", `Tu ne travailles plus pour **${company.name}**.`));
                    await interaction.client.users.fetch(company.boss_id)
                        .then((boss) => boss.send({ embeds: [ui.info("👋 Départ d'un employé", `${view.who(user.id)} a quitté **${company.name}**.`)] }))
                        .catch(() => {});
                    return log(interaction, company, "👋 Employé parti de lui-même");
                }
            }
        } catch (error) {
            if (error instanceof co.CompanyError || error instanceof inv.InventoryError) {
                if (interaction.deferred) return interaction.editReply({ embeds: [ui.error(error.message)] });
                return ui.replyPrivate(interaction, ui.error(error.message));
            }
            throw error;
        }
    }
};
