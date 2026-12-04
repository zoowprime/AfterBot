const { SlashCommandBuilder, EmbedBuilder } = require("discord.js");
const bank = require("../economy/bank");
const ui = require("../utils/embeds");

// /banque : commandes du banquier.
// Qui peut les voir/utiliser : réglé dans Discord (Paramètres du serveur > Intégrations).

const userOpt = (o) => o.setName("joueur").setDescription("👤 Le joueur concerné").setRequired(true);
const money = (cents) => bank.formatMoney(cents);
const spaced = (n) => n.match(/.{2}/g).join(" ");
const NO_PHONE = "Ce joueur n'a pas encore de téléphone : il doit d'abord faire `/telephone`.";

module.exports = {
    data: new SlashCommandBuilder()
        .setName("banque")
        .setDescription("🏦 Guichet du banquier Buckme : comptes, dépôts, retraits et entreprises")
        .addSubcommand(s => s.setName("ouvrir-compte").setDescription("🔓 Ouvre le compte Buckme d'un joueur").addUserOption(userOpt))
        .addSubcommand(s => s.setName("fermer-compte").setDescription("🔒 Verrouille le compte Buckme d'un joueur").addUserOption(userOpt))
        .addSubcommand(s => s.setName("epargne-ouvrir").setDescription("🐷 Déverrouille le compte épargne d'un joueur").addUserOption(userOpt))
        .addSubcommand(s => s.setName("epargne-fermer").setDescription("🔒 Verrouille le compte épargne d'un joueur").addUserOption(userOpt))
        .addSubcommand(s => s.setName("crediter").setDescription("💰 Dépose de l'argent sur un compte (salaire, espèces…)")
            .addNumberOption(o => o.setName("montant").setDescription("💵 Montant en $").setRequired(true).setMinValue(0.01))
            .addUserOption(o => o.setName("joueur").setDescription("👤 Compte courant de ce joueur"))
            .addStringOption(o => o.setName("compte").setDescription("🏢 Ou un numéro de compte (ex. entreprise)"))
            .addStringOption(o => o.setName("raison").setDescription("📝 Motif, visible dans l'historique du compte").setMaxLength(80)))
        .addSubcommand(s => s.setName("debiter").setDescription("💸 Retire de l'argent d'un compte")
            .addNumberOption(o => o.setName("montant").setDescription("💵 Montant en $").setRequired(true).setMinValue(0.01))
            .addUserOption(o => o.setName("joueur").setDescription("👤 Compte courant de ce joueur"))
            .addStringOption(o => o.setName("compte").setDescription("🏢 Ou un numéro de compte (ex. entreprise)"))
            .addStringOption(o => o.setName("raison").setDescription("📝 Motif, visible dans l'historique du compte").setMaxLength(80)))
        .addSubcommand(s => s.setName("compte").setDescription("🔎 Affiche les comptes et soldes d'un joueur").addUserOption(userOpt))
        .addSubcommand(s => s.setName("pro-creer").setDescription("🏢 Crée un compte entreprise Buckme Pro (code envoyé au patron)")
            .addStringOption(o => o.setName("nom").setDescription("🏷️ Nom de l'entreprise").setRequired(true).setMaxLength(40))
            .addUserOption(o => o.setName("patron").setDescription("👔 Le patron de l'entreprise").setRequired(true)))
        .addSubcommand(s => s.setName("pro-code").setDescription("🔑 Génère un nouveau code Buckme Pro (envoyé au patron)")
            .addStringOption(o => o.setName("compte").setDescription("🏢 Numéro du compte entreprise").setRequired(true))),

    async execute(interaction) {
        const client = interaction.client;
        const sub = interaction.options.getSubcommand();
        const target = interaction.options.getUser("joueur");
        const staff = interaction.user;

        const reply = (embed) => ui.replyPrivate(interaction, embed);
        const log = (options) => ui.sendLog(client, ui.logEmbed({ staff, ...options }));

        // Envoie un code en MP ; si les MP sont fermés, le banquier le reçoit
        const sendCode = async (user, company, code, title) => {
            const embed = new EmbedBuilder()
                .setColor(ui.COLORS.bank)
                .setTitle(title)
                .setDescription("Ouvre **Buckme Pro** sur ton téléphone et tape ce code. Ne le partage avec personne.")
                .addFields(
                    { name: "🏢 Entreprise", value: company.name, inline: true },
                    { name: "🏦 Compte", value: spaced(company.account_number), inline: true },
                    { name: "🔑 Code d'accès", value: `||${code}||`, inline: false }
                )
                .setFooter({ text: "After Story • Buckme Pro" })
                .setTimestamp();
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
                    const fields = [
                        { name: "🪪 Identité RP", value: bank.fullName(p), inline: true },
                        { name: "🏦 Compte", value: spaced(p.account_number), inline: true }
                    ];
                    await reply(ui.success(
                        open ? "🔓 Compte Buckme ouvert" : "🔒 Compte Buckme verrouillé",
                        open ? `${target} peut maintenant utiliser **Buckme** sur son téléphone.`
                            : `${target} ne peut plus utiliser **Buckme** jusqu'à réouverture.`,
                        fields
                    ));
                    return log({ title: open ? "🔓 Ouverture de compte Buckme" : "🔒 Fermeture de compte Buckme", member: target, fields });
                }
                case "epargne-ouvrir":
                case "epargne-fermer": {
                    const open = sub === "epargne-ouvrir";
                    const p = bank.setSavingsUnlocked(target.id, open);
                    const fields = [
                        { name: "🪪 Identité RP", value: bank.fullName(p), inline: true },
                        { name: "🐷 Solde épargne", value: money(p.savings_balance), inline: true }
                    ];
                    await reply(ui.success(
                        open ? "🐷 Épargne déverrouillée" : "🔒 Épargne verrouillée",
                        open ? `${target} peut maintenant mettre de l'argent de côté.` : `L'épargne de ${target} est verrouillée.`,
                        fields
                    ));
                    return log({ title: open ? "🐷 Ouverture de l'épargne" : "🔒 Fermeture de l'épargne", member: target, fields });
                }
                case "crediter":
                case "debiter": {
                    const credit = sub === "crediter";
                    const cents = Math.round(interaction.options.getNumber("montant") * 100);
                    const accountText = interaction.options.getString("compte");
                    const reason = interaction.options.getString("raison");
                    let accountNumber;
                    if (target) {
                        const p = bank.getPlayer(target.id);
                        if (!p) return reply(ui.error(NO_PHONE));
                        accountNumber = p.account_number;
                    } else if (accountText) {
                        accountNumber = bank.cleanAccount(accountText);
                    } else {
                        return reply(ui.error("Indique un `joueur` **ou** un numéro de `compte`."));
                    }
                    const account = bank.staffMove({
                        accountNumber,
                        amountCents: cents,
                        reason,
                        staffId: staff.id,
                        staffName: interaction.member?.displayName || staff.username,
                        credit
                    });
                    const balance = bank.balanceOf(account);
                    const owner = account.kind !== "company"
                        ? (target || await client.users.fetch(account.row.discord_id).catch(() => null))
                        : null;
                    const ownerLabel = { player: "🪪 Titulaire", company: "🏢 Entreprise", imperial: "👑 Client Imperial" }[account.kind];

                    const fields = [
                        { name: ownerLabel, value: account.name, inline: true },
                        { name: "🏦 Compte", value: spaced(account.row.account_number), inline: true },
                        { name: credit ? "💰 Montant déposé" : "💸 Montant retiré", value: `**${money(cents)}**`, inline: false },
                        { name: "📊 Nouveau solde", value: money(balance), inline: true },
                        { name: "📝 Motif", value: reason || "Aucun motif précisé", inline: false }
                    ];
                    await reply(ui.success(credit ? "💰 Dépôt effectué" : "💸 Retrait effectué", null, fields));
                    return log({ title: credit ? "💰 Dépôt Buckme" : "💸 Retrait Buckme", member: owner, fields });
                }
                case "compte": {
                    const p = bank.getPlayer(target.id);
                    if (!p) return reply(ui.error(NO_PHONE));
                    const link = bank.getCompanyFor(target.id);
                    return reply(ui.info(`🏦 Comptes de ${bank.fullName(p)}`, `${target}`, [
                        { name: "☎️ Téléphone", value: p.phone_number, inline: true },
                        { name: "🏦 Compte", value: spaced(p.account_number), inline: true },
                        { name: "🔒 Buckme", value: p.buckme_unlocked ? "✅ Ouvert" : "⏳ Verrouillé", inline: true },
                        { name: "💵 Compte courant", value: money(p.current_balance), inline: true },
                        { name: "🐷 Épargne", value: `${money(p.savings_balance)} (${p.savings_unlocked ? "ouverte" : "verrouillée"})`, inline: true },
                        {
                            name: "🏢 Buckme Pro",
                            value: link
                                ? `${link.company.name} — ${link.role === "boss" ? "patron" : "membre"}\n${spaced(link.company.account_number)} · ${money(link.company.balance)}`
                                : "Aucune entreprise",
                            inline: false
                        }
                    ]).setColor(ui.COLORS.bank).setThumbnail(target.displayAvatarURL({ size: 256 })));
                }
                case "pro-creer": {
                    const boss = interaction.options.getUser("patron");
                    const { company, code } = bank.createCompany({
                        name: interaction.options.getString("nom"),
                        ownerId: boss.id
                    });
                    const sent = await sendCode(boss, company, code, "🏢 Ton compte Buckme Pro est ouvert");
                    const fields = [
                        { name: "🏢 Entreprise", value: company.name, inline: true },
                        { name: "🏦 Compte", value: spaced(company.account_number), inline: true }
                    ];
                    await reply(ui.success("🏢 Compte entreprise créé", `Patron : ${boss}`, [
                        ...fields,
                        sent
                            ? { name: "🔑 Code d'accès", value: "Envoyé en MP au patron.", inline: false }
                            : { name: "⚠️ MP fermés", value: `Donne-lui ce code en privé : ||${code}||`, inline: false }
                    ]));
                    return log({ title: "🏢 Création d'un compte Buckme Pro", member: boss, fields });
                }
                case "pro-code": {
                    const { company, code } = bank.regenerateCode(interaction.options.getString("compte"));
                    const boss = await client.users.fetch(company.owner_id);
                    const sent = await sendCode(boss, company, code, "🔑 Nouveau code Buckme Pro");
                    const fields = [{ name: "🏢 Entreprise", value: company.name, inline: true }];
                    await reply(ui.success("🔑 Nouveau code généré", "L'ancien code ne fonctionne plus.", [
                        ...fields,
                        sent
                            ? { name: "📨 Envoi", value: `Envoyé en MP à ${boss}.`, inline: false }
                            : { name: "⚠️ MP fermés", value: `Donne-lui ce code en privé : ||${code}||`, inline: false }
                    ]));
                    return log({ title: "🔑 Nouveau code Buckme Pro", member: boss, fields });
                }
            }
        } catch (error) {
            if (error instanceof bank.BankError) return reply(ui.error(error.message));
            throw error;
        }
    }
};
