const { SlashCommandBuilder, EmbedBuilder, MessageFlags } = require("discord.js");
const bank = require("../economy/bank");

// /banque : commandes du banquier (rôle Banquier, ou Admin / Resp. staff)

const userOpt = (o) => o.setName("joueur").setDescription("Le joueur concerné.").setRequired(true);
const money = (cents) => bank.formatMoney(cents);
const spaced = (n) => n.match(/.{2}/g).join(" ");

module.exports = {
    data: new SlashCommandBuilder()
        .setName("banque")
        .setDescription("Commandes du banquier Buckme.")
        .addSubcommand(s => s.setName("ouvrir-compte").setDescription("Ouvre le compte Buckme d'un joueur.").addUserOption(userOpt))
        .addSubcommand(s => s.setName("fermer-compte").setDescription("Verrouille le compte Buckme d'un joueur.").addUserOption(userOpt))
        .addSubcommand(s => s.setName("epargne-ouvrir").setDescription("Déverrouille le compte épargne d'un joueur.").addUserOption(userOpt))
        .addSubcommand(s => s.setName("epargne-fermer").setDescription("Verrouille le compte épargne d'un joueur.").addUserOption(userOpt))
        .addSubcommand(s => s.setName("crediter").setDescription("Dépose de l'argent sur un compte (salaire, espèces…).")
            .addNumberOption(o => o.setName("montant").setDescription("Montant en $.").setRequired(true).setMinValue(0.01))
            .addUserOption(o => o.setName("joueur").setDescription("Compte courant de ce joueur."))
            .addStringOption(o => o.setName("compte").setDescription("Ou un numéro de compte (ex. entreprise)."))
            .addStringOption(o => o.setName("raison").setDescription("Libellé visible dans l'historique.").setMaxLength(80)))
        .addSubcommand(s => s.setName("debiter").setDescription("Retire de l'argent d'un compte.")
            .addNumberOption(o => o.setName("montant").setDescription("Montant en $.").setRequired(true).setMinValue(0.01))
            .addUserOption(o => o.setName("joueur").setDescription("Compte courant de ce joueur."))
            .addStringOption(o => o.setName("compte").setDescription("Ou un numéro de compte (ex. entreprise)."))
            .addStringOption(o => o.setName("raison").setDescription("Libellé visible dans l'historique.").setMaxLength(80)))
        .addSubcommand(s => s.setName("compte").setDescription("Affiche les comptes d'un joueur.").addUserOption(userOpt))
        .addSubcommand(s => s.setName("pro-creer").setDescription("Crée un compte entreprise Buckme Pro et envoie le code au patron.")
            .addStringOption(o => o.setName("nom").setDescription("Nom de l'entreprise.").setRequired(true).setMaxLength(40))
            .addUserOption(o => o.setName("patron").setDescription("Le patron de l'entreprise.").setRequired(true)))
        .addSubcommand(s => s.setName("pro-code").setDescription("Génère un nouveau code d'accès Buckme Pro (envoyé au patron).")
            .addStringOption(o => o.setName("compte").setDescription("Numéro du compte entreprise.").setRequired(true))),

    async execute(interaction) {
        const config = interaction.client.config;
        const ephemeral = { flags: MessageFlags.Ephemeral };
        const allowed = [config.roles.banquier, config.roles.admin, config.roles.respStaff].filter(Boolean);

        if (!interaction.member?.roles?.cache?.some(r => allowed.includes(r.id))) {
            return interaction.reply({ content: "❌ Cette commande est réservée aux banquiers.", ...ephemeral });
        }

        const sub = interaction.options.getSubcommand();
        const target = interaction.options.getUser("joueur");

        const log = (text) => {
            const channel = interaction.client.channels.cache.get(config.channels.logs);
            channel?.send(`🏦 ${text} — par ${interaction.user}`).catch(() => {});
        };
        const reply = (content) => interaction.reply({ content, ...ephemeral });

        // Envoie un code en MP ; si les MP sont fermés, le banquier le reçoit
        const sendCode = async (user, company, code, title) => {
            const embed = new EmbedBuilder()
                .setColor(0x1F2A44)
                .setTitle(title)
                .addFields(
                    { name: "🏢 Entreprise", value: company.name, inline: true },
                    { name: "🏦 Compte", value: spaced(company.account_number), inline: true },
                    { name: "🔑 Code d'accès", value: `||${code}||`, inline: false }
                )
                .setDescription("Ouvre Buckme Pro sur ton téléphone et tape ce code. Ne le partage pas.")
                .setFooter({ text: "After Story • Buckme Pro" });
            try {
                await user.send({ embeds: [embed] });
                return true;
            } catch {
                return false;
            }
        };

        try {
            switch (sub) {
                case "ouvrir-compte":
                case "fermer-compte": {
                    const open = sub === "ouvrir-compte";
                    const p = bank.setBuckmeUnlocked(target.id, open);
                    log(`Compte Buckme de ${target} ${open ? "ouvert" : "verrouillé"} (${spaced(p.account_number)}).`);
                    return reply(`✅ Compte Buckme de ${target} ${open ? "**ouvert**" : "**verrouillé**"}.`);
                }
                case "epargne-ouvrir":
                case "epargne-fermer": {
                    const open = sub === "epargne-ouvrir";
                    bank.setSavingsUnlocked(target.id, open);
                    log(`Épargne de ${target} ${open ? "déverrouillée" : "verrouillée"}.`);
                    return reply(`✅ Épargne de ${target} ${open ? "**déverrouillée**" : "**verrouillée**"}.`);
                }
                case "crediter":
                case "debiter": {
                    const credit = sub === "crediter";
                    const cents = Math.round(interaction.options.getNumber("montant") * 100);
                    const accountText = interaction.options.getString("compte");
                    let accountNumber;
                    if (target) {
                        const p = bank.getPlayer(target.id);
                        if (!p) return reply("❌ Ce joueur n'a pas encore de téléphone (/telephone).");
                        accountNumber = p.account_number;
                    } else if (accountText) {
                        accountNumber = bank.cleanAccount(accountText);
                    } else {
                        return reply("❌ Indique un `joueur` ou un numéro de `compte`.");
                    }
                    const account = bank.staffMove({
                        accountNumber,
                        amountCents: cents,
                        reason: interaction.options.getString("raison"),
                        staffId: interaction.user.id,
                        staffName: interaction.member.displayName,
                        credit
                    });
                    const balance = account.kind === "player" ? account.row.current_balance : account.row.balance;
                    log(`${credit ? "Crédit" : "Débit"} de **${money(cents)}** sur le compte de **${account.name}** (${spaced(account.row.account_number)}).`);
                    return reply(`✅ ${credit ? "Crédité" : "Débité"} : **${money(cents)}** — ${account.name}. Nouveau solde : **${money(balance)}**.`);
                }
                case "compte": {
                    const p = bank.getPlayer(target.id);
                    if (!p) return reply("❌ Ce joueur n'a pas encore de téléphone (/telephone).");
                    const link = bank.getCompanyFor(target.id);
                    const embed = new EmbedBuilder()
                        .setColor(0x2ECC71)
                        .setTitle(`🏦 ${bank.fullName(p)}`)
                        .addFields(
                            { name: "☎️ Téléphone", value: p.phone_number, inline: true },
                            { name: "🏦 Compte", value: spaced(p.account_number), inline: true },
                            { name: "🔒 Buckme", value: p.buckme_unlocked ? "Ouvert" : "Verrouillé", inline: true },
                            { name: "💵 Compte courant", value: money(p.current_balance), inline: true },
                            { name: "🐷 Épargne", value: `${money(p.savings_balance)} (${p.savings_unlocked ? "ouverte" : "verrouillée"})`, inline: true },
                            {
                                name: "🏢 Buckme Pro",
                                value: link
                                    ? `${link.company.name} — ${link.role === "boss" ? "patron" : "membre"}\n${spaced(link.company.account_number)} · ${money(link.company.balance)}`
                                    : "Aucun",
                                inline: false
                            }
                        );
                    return interaction.reply({ embeds: [embed], ...ephemeral });
                }
                case "pro-creer": {
                    const boss = interaction.options.getUser("patron");
                    const { company, code } = bank.createCompany({
                        name: interaction.options.getString("nom"),
                        ownerId: boss.id
                    });
                    const sent = await sendCode(boss, company, code, "🏢 Ton compte Buckme Pro est ouvert");
                    log(`Compte entreprise **${company.name}** créé (${spaced(company.account_number)}), patron ${boss}.`);
                    return reply(
                        `✅ Compte entreprise **${company.name}** créé : \`${spaced(company.account_number)}\`, patron ${boss}.\n` +
                        (sent ? "🔑 Le code d'accès lui a été envoyé en MP." : `⚠️ Ses MP sont fermés : donne-lui ce code en privé : ||${code}||`)
                    );
                }
                case "pro-code": {
                    const { company, code } = bank.regenerateCode(interaction.options.getString("compte"));
                    const boss = await interaction.client.users.fetch(company.owner_id);
                    const sent = await sendCode(boss, company, code, "🔑 Nouveau code Buckme Pro");
                    log(`Nouveau code Buckme Pro pour **${company.name}**.`);
                    return reply(
                        `✅ Nouveau code généré pour **${company.name}** (l'ancien ne marche plus).\n` +
                        (sent ? `🔑 Envoyé en MP à ${boss}.` : `⚠️ MP fermés : donne-lui ce code en privé : ||${code}||`)
                    );
                }
            }
        } catch (error) {
            if (error instanceof bank.BankError) return reply(`❌ ${error.message}`);
            throw error;
        }
    }
};
