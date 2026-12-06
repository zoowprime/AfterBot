const { SlashCommandBuilder, MessageFlags, EmbedBuilder } = require("discord.js");
const co = require("../company/company");
const view = require("../company/view");
const inv = require("../inventory/inventory");
const ui = require("../utils/embeds");

// /entreprise : staff. Créer, lister, inspecter, renommer, changer de patron, fermer.
// Qui peut l'utiliser : réglé dans Discord (Paramètres du serveur > Intégrations).

const companyOpt = (o) => o.setName("entreprise").setDescription("🏢 L'entreprise (tape pour chercher)").setRequired(true).setAutocomplete(true);
const nameOpt = (o) => o.setName("nom").setDescription("✏️ Nom de l'entreprise").setRequired(true).setMinLength(2).setMaxLength(co.NAME_MAX);

module.exports = {
    data: new SlashCommandBuilder()
        .setName("entreprise")
        .setDescription("🏢 Staff : créer, inspecter et gérer les entreprises")
        .addSubcommand(s => s.setName("creer").setDescription("🏗️ Crée une entreprise : le joueur en devient le patron")
            .addUserOption(o => o.setName("patron").setDescription("👑 Le joueur qui sera le patron").setRequired(true))
            .addStringOption(nameOpt))
        .addSubcommand(s => s.setName("liste").setDescription("📋 Toutes les entreprises du serveur"))
        .addSubcommand(s => s.setName("voir").setDescription("🔎 Tout voir : stockage, équipe, journal")
            .addStringOption(companyOpt))
        .addSubcommand(s => s.setName("renommer").setDescription("✏️ Change le nom d'une entreprise")
            .addStringOption(companyOpt).addStringOption(nameOpt))
        .addSubcommand(s => s.setName("changer-patron").setDescription("👑 Donne l'entreprise à un autre patron")
            .addStringOption(companyOpt)
            .addUserOption(o => o.setName("patron").setDescription("👑 Le nouveau patron").setRequired(true))
            .addBooleanOption(o => o.setName("garder-ancien").setDescription("L'ancien patron reste employé ? (oui par défaut)")))
        .addSubcommand(s => s.setName("fermer").setDescription("🗑️ Ferme une entreprise (le stock est perdu)")
            .addStringOption(companyOpt)
            .addStringOption(o => o.setName("motif").setDescription("📝 Pourquoi (visible dans les logs)").setRequired(true).setMaxLength(200))),

    // Suggestions pendant qu'on tape le nom de l'entreprise
    async autocomplete(interaction) {
        const typed = String(interaction.options.getFocused() || "").toLowerCase();
        const choices = co.listCompanies()
            .filter((c) => c.name.toLowerCase().includes(typed))
            .slice(0, 25)
            .map((c) => ({ name: `${c.name} (#${c.id})`.slice(0, 100), value: String(c.id) }));
        await interaction.respond(choices);
    },

    async execute(interaction) {
        const sub = interaction.options.getSubcommand();
        const staff = interaction.user;
        const log = (title, company, fields, member) => ui.sendLog(interaction.client, ui.logEmbed({
            title, color: ui.COLORS.company, staff, member,
            fields: [{ name: "🏢 Entreprise", value: `${company.name} (#${company.id})`, inline: true }, ...fields]
        })).catch(() => {});
        const getCompany = () => {
            const company = co.getCompany(interaction.options.getString("entreprise"));
            if (!company) throw new co.CompanyError("Entreprise introuvable : choisis-la dans la liste proposée.");
            return company;
        };

        try {
            switch (sub) {
                case "creer": {
                    const boss = interaction.options.getUser("patron");
                    if (boss.bot) return ui.replyPrivate(interaction, ui.error("Choisis un vrai joueur."));
                    const company = co.createCompany({ bossId: boss.id, name: interaction.options.getString("nom"), staffId: staff.id });
                    await ui.replyPrivate(interaction, ui.success(
                        "🏗️ Entreprise créée",
                        `**${company.name}** appartient maintenant à ${view.who(boss.id)}.`,
                        [
                            { name: "📦 Stockage", value: `${inv.formatWeight(co.MAX_WEIGHT)} maximum`, inline: true },
                            { name: "🆔 Numéro", value: `#${company.id}`, inline: true }
                        ]
                    ));
                    await boss.send({ embeds: [ui.success(
                        "🏢 Ton entreprise est ouverte !",
                        `Tu es le patron de **${company.name}**.\n\n` +
                        "• `/mon-entreprise stockage` : déposer, retirer et gérer le stock\n" +
                        "• `/mon-entreprise recruter` / `virer` : ton équipe\n" +
                        "• `/mon-entreprise employes` : la liste de tes employés"
                    )] }).catch(() => {});
                    return log("🏗️ Entreprise créée", company, [{ name: "👑 Patron", value: view.who(boss.id), inline: true }], boss);
                }

                case "liste": {
                    const list = co.listCompanies();
                    const lines = list.map((c) => {
                        const { weight } = co.stockSummary(c.id);
                        return `**${c.name}** (#${c.id}) — 👑 ${view.who(c.boss_id)} • 👷 ${c.employees} • ⚖️ ${inv.formatWeight(weight)}`;
                    });
                    let text = "";
                    for (const line of lines) {
                        if (text.length + line.length > 3900) { text += "…"; break; }
                        text += `${line}\n`;
                    }
                    const embed = new EmbedBuilder()
                        .setColor(ui.COLORS.company)
                        .setTitle(`📋 Entreprises (${list.length})`)
                        .setDescription(text || "Aucune entreprise pour l'instant. Crée-en une avec `/entreprise creer`.")
                        .setFooter({ text: `${ui.FOOTER} • /entreprise voir pour le détail` })
                        .setTimestamp();
                    return ui.replyPrivate(interaction, embed);
                }

                case "voir": {
                    const company = getCompany();
                    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
                    return interaction.editReply(await view.staffView(company.id));
                }

                case "renommer": {
                    const { old, company } = co.renameCompany({
                        companyId: getCompany().id, name: interaction.options.getString("nom"), staffId: staff.id
                    });
                    await ui.replyPrivate(interaction, ui.success("✏️ Entreprise renommée", `**${old}** s'appelle maintenant **${company.name}**.`));
                    return log("✏️ Entreprise renommée", company, [{ name: "📝 Ancien nom", value: old, inline: true }]);
                }

                case "changer-patron": {
                    const boss = interaction.options.getUser("patron");
                    if (boss.bot) return ui.replyPrivate(interaction, ui.error("Choisis un vrai joueur."));
                    const keep = interaction.options.getBoolean("garder-ancien") ?? true;
                    const { oldBossId, company } = co.changeBoss({ companyId: getCompany().id, newBossId: boss.id, staffId: staff.id, keepOldBoss: keep });
                    await ui.replyPrivate(interaction, ui.success(
                        "👑 Nouveau patron",
                        `${view.who(boss.id)} dirige maintenant **${company.name}**.\nAncien patron : ${view.who(oldBossId)} (${keep ? "reste employé" : "quitte l'entreprise"}).`
                    ));
                    await boss.send({ embeds: [ui.success("👑 Tu es patron !", `Le staff t'a confié **${company.name}**. Ouvre \`/mon-entreprise stockage\`.`)] }).catch(() => {});
                    return log("👑 Changement de patron", company, [
                        { name: "👑 Nouveau patron", value: view.who(boss.id), inline: true },
                        { name: "↩️ Ancien patron", value: `${view.who(oldBossId)} (${keep ? "reste employé" : "parti"})`, inline: true }
                    ], boss);
                }

                case "fermer": {
                    const motif = interaction.options.getString("motif");
                    const { company, stock, employees } = co.deleteCompany({ companyId: getCompany().id, staffId: staff.id, reason: motif });
                    const lost = stock.map((s) => `${s.item.emoji} ${view.qtyText(s.item, s.quantity)}`).join("\n").slice(0, 1000) || "Stockage vide";
                    const fields = [
                        { name: "👑 Patron", value: view.who(company.boss_id), inline: true },
                        { name: "👷 Employés", value: String(employees.length), inline: true },
                        { name: "🗑️ Stock perdu", value: lost, inline: false },
                        { name: "📝 Motif", value: motif, inline: false }
                    ];
                    await ui.replyPrivate(interaction, ui.success("🗑️ Entreprise fermée", `**${company.name}** n'existe plus.`, fields));
                    return log("🗑️ Entreprise fermée", company, fields);
                }
            }
        } catch (error) {
            if (error instanceof co.CompanyError) {
                if (interaction.deferred) return interaction.editReply({ embeds: [ui.error(error.message)] });
                return ui.replyPrivate(interaction, ui.error(error.message));
            }
            throw error;
        }
    }
};
