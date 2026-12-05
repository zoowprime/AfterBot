const { SlashCommandBuilder, EmbedBuilder } = require("discord.js");
const bank = require("../economy/bank");
const imperial = require("../economy/imperial");
const cards = require("../economy/imperialCards");
const bankers = require("../economy/imperialBankers");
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
const cardOpt = (o) => o.setName("carte").setDescription("💳 Numéro de la carte (#, voir /imperial dossier)").setRequired(true).setMinValue(1);
const payOpt = (o) => o.setName("plafond-paiement").setDescription("💳 Plafond de paiement sur 30 jours, en $").setMinValue(0);
const withdrawOpt = (o) => o.setName("plafond-retrait").setDescription("💵 Plafond de retrait sur 30 jours, en $").setMinValue(0);
const toCents = (dollars) => (dollars === null || dollars === undefined ? undefined : Math.round(dollars * 100));
const cardLine = (c) => {
    const holder = bank.getPlayer(c.holder_id);
    const who = c.kind === "primary" ? "principale" : `secondaire · ${holder ? bank.fullName(holder) : "?"} (${c.relation})`;
    return `**#${c.id}** ${cards.cardName(c)} — ${who} — ${cards.STATUS_LABELS[c.status]}\n   paiement ${bank.formatMoney(c.pay_limit)} · retrait ${bank.formatMoney(c.withdraw_limit)} / 30 j`;
};
const requestLine = (r) => {
    const p = r.payload;
    const client = bank.getPlayer(r.client_id);
    const details = [
        p.holderName && `pour ${p.holderName} (${p.relation})`,
        p.cardId && `carte #${p.cardId}`,
        p.replaces && `remplace la carte perdue #${p.replaces}`,
        p.payLimit != null && `paiement ${bank.formatMoney(p.payLimit)}`,
        p.withdrawLimit != null && `retrait ${bank.formatMoney(p.withdrawLimit)}`
    ].filter(Boolean).join(" · ");
    return `**#${r.id}** ${cards.REQUEST_LABELS[r.kind]} — ${client ? bank.fullName(client) : "?"} · ${date(r.created_at)}${details ? `\n   ${details}` : ""}`;
};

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
        .addSubcommand(s => s.setName("dossier").setDescription("🔎 Dossier du client : statut, compte, cartes, historique")
            .addUserOption(userOpt))
        .addSubcommand(s => s.setName("carte-creer").setDescription("💳 Crée une carte IMPERIAL NOIR (principale, ou secondaire avec titulaire)")
            .addUserOption(userOpt)
            .addUserOption(o => o.setName("titulaire").setDescription("👥 Personne autorisée (vide = carte principale du client)"))
            .addStringOption(o => o.setName("lien").setDescription("🔗 Lien avec le client (conjoint, assistant…)").setMaxLength(40))
            .addNumberOption(payOpt).addNumberOption(withdrawOpt).addStringOption(noteOpt))
        .addSubcommand(s => s.setName("carte-plafonds").setDescription("📊 Modifie les plafonds d'une carte")
            .addIntegerOption(cardOpt).addNumberOption(payOpt).addNumberOption(withdrawOpt).addStringOption(noteOpt))
        .addSubcommand(s => s.setName("carte-statut").setDescription("⏸️ Suspend, réactive ou désactive une carte")
            .addIntegerOption(cardOpt)
            .addStringOption(o => o.setName("action").setDescription("Que faire ?").setRequired(true).addChoices(
                { name: "Suspendre", value: "suspend" },
                { name: "Réactiver", value: "reactivate" },
                { name: "Désactiver définitivement", value: "disable" }))
            .addStringOption(noteOpt))
        .addSubcommand(s => s.setName("demandes").setDescription("📥 Demandes des clients en attente (cartes, plafonds…)"))
        .addSubcommand(s => s.setName("demande").setDescription("✅ Accepte ou refuse une demande de client")
            .addIntegerOption(o => o.setName("numero").setDescription("# de la demande (voir /imperial demandes)").setRequired(true).setMinValue(1))
            .addStringOption(o => o.setName("decision").setDescription("Accepter ou refuser").setRequired(true).addChoices(
                { name: "Accepter", value: "accept" }, { name: "Refuser", value: "refuse" }))
            .addNumberOption(payOpt).addNumberOption(withdrawOpt).addStringOption(noteOpt))
        .addSubcommand(s => s.setName("banquier-ajouter").setDescription("🏛️ Nomme un banquier Winchester (accès à l'espace banquier de l'app)")
            .addUserOption(userOpt).addStringOption(noteOpt))
        .addSubcommand(s => s.setName("banquier-retirer").setDescription("🚪 Retire l'accès à l'espace banquier")
            .addUserOption(userOpt).addStringOption(noteOpt))
        .addSubcommand(s => s.setName("banquier-code").setDescription("🔑 Envoie un nouveau code banquier (l'ancien ne marche plus)")
            .addUserOption(userOpt).addStringOption(noteOpt)),

    async execute(interaction) {
        const client = interaction.client;
        const sub = interaction.options.getSubcommand();
        const target = interaction.options.getUser("joueur");
        const note = interaction.options.getString("motif") || "";
        const staffUser = interaction.user;
        const staff = { id: staffUser.id, name: interaction.member?.displayName || staffUser.username };

        const reply = (embed) => ui.replyPrivate(interaction, embed.setColor(GOLD));
        const log = (options) => ui.sendLog(client, ui.logEmbed({ staff: staffUser, color: GOLD, member: target, ...options }));

        const sendCode = async (code, title, text = "Ouvre **Buck Me Imperial** sur ton téléphone et tape ce code. Ne le partage avec personne.") => {
            const embed = new EmbedBuilder()
                .setColor(GOLD)
                .setTitle(title)
                .setDescription(text)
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
                    const cardList = row ? cards.cardsOfOwner(target.id) : [];
                    const pending = row ? cards.requestsOf(target.id).filter((r) => r.status === "pending") : [];
                    const history = imperial.getHistory(target.id, 10).map((h) =>
                        `${date(h.at)} · **${imperial.ACTION_LABELS[h.action] || h.action}** par ${h.staff_name}${h.note ? ` — ${h.note}` : ""}`
                    );
                    return reply(ui.info(`👑 Dossier Imperial de ${bank.fullName(player)}`, `${target}`, [
                        { name: "📌 Statut", value: imperial.STATUS_LABELS[row?.status || "none"], inline: true },
                        { name: "👑 Compte Imperial", value: row?.account_number ? `${spaced(row.account_number)} · ${bank.formatMoney(row.balance)}` : "—", inline: true },
                        { name: "📅 Activé le", value: row ? `${date(row.activated_at)} par ${row.activated_by_name}` : "—", inline: false },
                        { name: "💳 Cartes", value: cardList.length ? cardList.map(cardLine).join("\n").slice(0, 1024) : "Aucune carte", inline: false },
                        pending.length ? { name: "📥 Demandes en attente", value: pending.map(requestLine).join("\n").slice(0, 1024), inline: false } : null,
                        { name: "🗂️ Historique", value: history.length ? history.join("\n").slice(0, 1024) : "Aucune intervention", inline: false }
                    ]).setThumbnail(target.displayAvatarURL({ size: 256 })));
                }
                case "carte-creer": {
                    const holder = interaction.options.getUser("titulaire");
                    const card = cards.createCard({
                        ownerId: target.id,
                        holderId: holder?.id,
                        relation: interaction.options.getString("lien") || "",
                        payLimit: toCents(interaction.options.getNumber("plafond-paiement")) ?? cards.DEFAULT_PAY_LIMIT,
                        withdrawLimit: toCents(interaction.options.getNumber("plafond-retrait")) ?? cards.DEFAULT_WITHDRAW_LIMIT,
                        staff, note
                    });
                    live.emit([target.id, card.holder_id], "imperial", {});
                    live.emit([target.id, card.holder_id], "imperialNotice", { title: "Nouvelle carte IMPERIAL NOIR", body: `${cards.cardName(card)} est prête.` });
                    const fields = [{ name: "💳 Carte", value: cardLine(card), inline: false }, noteField];
                    await reply(ui.success("💳 Carte IMPERIAL NOIR créée", holder && holder.id !== target.id ? `${holder} peut payer avec \`/carte\`.` : `${target} peut payer avec \`/carte\`.`, fields));
                    return log({ title: "💳 Nouvelle carte IMPERIAL NOIR", fields });
                }
                case "carte-plafonds":
                case "carte-statut": {
                    const cardId = interaction.options.getInteger("carte");
                    const card = sub === "carte-plafonds"
                        ? cards.setLimits({
                            cardId,
                            payLimit: toCents(interaction.options.getNumber("plafond-paiement")),
                            withdrawLimit: toCents(interaction.options.getNumber("plafond-retrait")),
                            staff, note
                        })
                        : cards.staffSetStatus({ cardId, action: interaction.options.getString("action"), staff, note });
                    live.emit([card.owner_id, card.holder_id], "imperial", {});
                    const fields = [{ name: "💳 Carte", value: cardLine(card), inline: false }, noteField];
                    await reply(ui.success(sub === "carte-plafonds" ? "📊 Plafonds modifiés" : "💳 Statut de la carte modifié", null, fields));
                    return log({ title: sub === "carte-plafonds" ? "📊 Plafonds IMPERIAL NOIR" : "💳 Statut IMPERIAL NOIR", fields });
                }
                case "banquier-ajouter":
                case "banquier-code": {
                    const adding = sub === "banquier-ajouter";
                    const { player, code } = adding
                        ? bankers.addBanker({ discordId: target.id, staff, note })
                        : bankers.newBankerCode({ discordId: target.id, staff, note });
                    const sent = await sendCode(code, adding ? "🏛️ Espace banquier Winchester" : "🔑 Nouveau code banquier",
                        "Ouvre **Buck Me Imperial** sur ton téléphone, touche **Espace banquier** et tape ce code. Ne le partage avec personne.");
                    live.emit(target.id, "imperial", {});
                    const fields = [{ name: "🏛️ Banquier", value: bank.fullName(player), inline: true }, noteField];
                    const title = adding ? "🏛️ Banquier Winchester nommé" : "🔑 Nouveau code banquier";
                    await reply(ui.success(title, adding ? `${target} peut ouvrir l'espace banquier dans l'app.` : "L'ancien code ne fonctionne plus.", [...fields, codeField(sent, code)]));
                    return log({ title, fields });
                }
                case "banquier-retirer": {
                    const { player } = bankers.removeBanker({ discordId: target.id, staff, note });
                    live.emit(target.id, "imperial", {});
                    const fields = [{ name: "🏛️ Banquier", value: bank.fullName(player), inline: true }, noteField];
                    await reply(ui.success("🚪 Accès banquier retiré", "L'espace banquier se referme tout de suite.", fields));
                    return log({ title: "🚪 Banquier Winchester retiré", fields });
                }
                case "demandes": {
                    const list = cards.pendingRequests();
                    return reply(ui.info("📥 Demandes Buck Me Imperial en attente",
                        list.length ? list.map(requestLine).join("\n").slice(0, 4000) : "Aucune demande en attente."));
                }
                case "demande": {
                    const accept = interaction.options.getString("decision") === "accept";
                    const { request, result } = cards.handleRequest({
                        requestId: interaction.options.getInteger("numero"),
                        accept, staff, note,
                        payLimit: toCents(interaction.options.getNumber("plafond-paiement")),
                        withdrawLimit: toCents(interaction.options.getNumber("plafond-retrait"))
                    });
                    live.emit([request.client_id, result?.holder_id].filter(Boolean), "imperial", {});
                    live.emit([request.client_id, result?.holder_id].filter(Boolean), "imperialNotice", {
                        title: accept ? "Demande acceptée" : "Demande refusée",
                        body: cards.REQUEST_LABELS[request.kind] + (note ? ` · ${note}` : "")
                    });
                    const fields = [
                        { name: "📥 Demande", value: requestLine(request), inline: false },
                        result ? { name: "💳 Carte", value: cardLine(result), inline: false } : null,
                        noteField
                    ];
                    await reply(ui.success(accept ? "✅ Demande acceptée" : "❌ Demande refusée", null, fields));
                    return log({ title: accept ? "✅ Demande Imperial acceptée" : "❌ Demande Imperial refusée", fields });
                }
            }
        } catch (error) {
            if (error instanceof bank.BankError) return ui.replyPrivate(interaction, ui.error(error.message));
            throw error;
        }
    }
};
