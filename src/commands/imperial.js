const { SlashCommandBuilder, EmbedBuilder } = require("discord.js");
const bank = require("../economy/bank");
const imperial = require("../economy/imperial");
const live = require("../api/live");
const ui = require("../utils/embeds");

// /imperial : commandes des banquiers de la Banque Winchester (Buck Me Imperial).
// Qui peut les voir/utiliser : réglé dans Discord (Paramètres du serveur > Intégrations).
// Chaque action est écrite dans le journal d'audit Imperial + le salon de logs.

const GOLD = 0xC9A45C;
const userOpt = (o) => o.setName("joueur").setDescription("👤 Le client concerné").setRequired(true);
const noteOpt = (o) => o.setName("motif").setDescription("📝 Motif (gardé dans l'historique du dossier)").setMaxLength(200);
const spaced = (n) => n.match(/.{2}/g).join(" ");
const date = (ms) => `<t:${Math.floor(ms / 1000)}:f>`;

module.exports = {
    data: new SlashCommandBuilder()
        .setName("imperial")
        .setDescription("👑 Banque Winchester : accès des clients à Buck Me Imperial")
        .addSubcommand(s => s.setName("activer").setDescription("👑 Donne l'accès Buck Me Imperial à un client (code envoyé en MP)")
            .addUserOption(userOpt).addStringOption(noteOpt))
        .addSubcommand(s => s.setName("suspendre").setDescription("⏸️ Suspend temporairement l'accès d'un client")
            .addUserOption(userOpt).addStringOption(noteOpt))
        .addSubcommand(s => s.setName("reactiver").setDescription("▶️ Réactive un accès suspendu")
            .addUserOption(userOpt).addStringOption(noteOpt))
        .addSubcommand(s => s.setName("revoquer").setDescription("⛔ Révoque définitivement l'accès d'un client")
            .addUserOption(userOpt).addStringOption(noteOpt))
        .addSubcommand(s => s.setName("code").setDescription("🔑 Envoie un nouveau code d'accès au client (l'ancien ne marche plus)")
            .addUserOption(userOpt).addStringOption(noteOpt))
        .addSubcommand(s => s.setName("dossier").setDescription("🔎 Dossier du client : statut, activation, historique")
            .addUserOption(userOpt)),

    async execute(interaction) {
        const client = interaction.client;
        const sub = interaction.options.getSubcommand();
        const target = interaction.options.getUser("joueur");
        const note = interaction.options.getString("motif") || "";
        const staffUser = interaction.user;
        const staff = { id: staffUser.id, name: interaction.member?.displayName || staffUser.username };

        const reply = (embed) => ui.replyPrivate(interaction, embed.setColor(GOLD));
        const log = (options) => ui.sendLog(client, ui.logEmbed({ staff: staffUser, color: GOLD, member: target, ...options }));

        const sendCode = async (code, title) => {
            const embed = new EmbedBuilder()
                .setColor(GOLD)
                .setTitle(title)
                .setDescription("Ouvre **Buck Me Imperial** sur ton téléphone et tape ce code. Ne le partage avec personne.")
                .addFields({ name: "🔑 Code d'accès", value: `||${code}||` })
                .setFooter({ text: "Winchester Bank • Buck Me Imperial" })
                .setTimestamp();
            try {
                await target.send({ embeds: [embed] });
                return true;
            } catch {
                return false;
            }
        };
        const codeField = (sent, code) => sent
            ? { name: "🔑 Code d'accès", value: "Envoyé en MP au client.", inline: false }
            : { name: "⚠️ MP fermés", value: `Donne-lui ce code en privé : ||${code}||`, inline: false };
        const noteField = note ? { name: "📝 Motif", value: note, inline: false } : null;

        try {
            switch (sub) {
                case "activer": {
                    const { player, code } = imperial.activate({ discordId: target.id, staff, note });
                    const sent = await sendCode(code, "👑 Bienvenue chez Buck Me Imperial");
                    live.emit(target.id, "imperial", {});
                    const fields = [
                        { name: "🪪 Client", value: bank.fullName(player), inline: true },
                        { name: "👑 Compte Imperial", value: spaced(imperial.getClient(target.id).account_number), inline: true },
                        noteField
                    ];
                    await reply(ui.success("👑 Accès Buck Me Imperial activé", `${target} peut ouvrir l'app.`, [...fields, codeField(sent, code)]));
                    return log({ title: "👑 Activation Buck Me Imperial", fields });
                }
                case "suspendre":
                case "reactiver":
                case "revoquer": {
                    const action = { suspendre: "suspend", reactiver: "reactivate", revoquer: "revoke" }[sub];
                    const { player, client: row } = imperial.changeStatus({ discordId: target.id, action, staff, note });
                    live.emit(target.id, "imperial", {});
                    const titles = {
                        suspend: "⏸️ Accès Buck Me Imperial suspendu",
                        reactivate: "▶️ Accès Buck Me Imperial réactivé",
                        revoke: "⛔ Accès Buck Me Imperial révoqué"
                    };
                    const fields = [
                        { name: "🪪 Client", value: bank.fullName(player), inline: true },
                        { name: "📌 Statut", value: imperial.STATUS_LABELS[row.status], inline: true },
                        noteField
                    ];
                    await reply(ui.success(titles[action], action === "revoke" ? "Cette révocation est définitive." : null, fields));
                    return log({ title: titles[action], fields });
                }
                case "code": {
                    const { player, code } = imperial.newCode({ discordId: target.id, staff, note });
                    const sent = await sendCode(code, "🔑 Nouveau code Buck Me Imperial");
                    live.emit(target.id, "imperial", {});
                    const fields = [{ name: "🪪 Client", value: bank.fullName(player), inline: true }, noteField];
                    await reply(ui.success("🔑 Nouveau code envoyé", "L'ancien code ne fonctionne plus.", [...fields, codeField(sent, code)]));
                    return log({ title: "🔑 Nouveau code Buck Me Imperial", fields });
                }
                case "dossier": {
                    const player = bank.getPlayer(target.id);
                    if (!player) return reply(ui.error("Ce joueur n'a pas encore de téléphone : il doit d'abord faire `/telephone`."));
                    const row = imperial.getClient(target.id);
                    const history = imperial.getHistory(target.id, 10).map((h) =>
                        `${date(h.at)} · **${imperial.ACTION_LABELS[h.action] || h.action}** par ${h.staff_name}${h.note ? ` — ${h.note}` : ""}`
                    );
                    return reply(ui.info(`👑 Dossier Imperial de ${bank.fullName(player)}`, `${target}`, [
                        { name: "📌 Statut", value: imperial.STATUS_LABELS[row?.status || "none"], inline: true },
                        { name: "👑 Compte Imperial", value: row?.account_number ? `${spaced(row.account_number)} · ${bank.formatMoney(row.balance)}` : "—", inline: true },
                        { name: "📅 Activé le", value: row ? `${date(row.activated_at)} par ${row.activated_by_name}` : "—", inline: false },
                        { name: "🗂️ Historique", value: history.length ? history.join("\n").slice(0, 1024) : "Aucune intervention", inline: false }
                    ]).setThumbnail(target.displayAvatarURL({ size: 256 })));
                }
            }
        } catch (error) {
            if (error instanceof bank.BankError) return ui.replyPrivate(interaction, ui.error(error.message));
            throw error;
        }
    }
};
