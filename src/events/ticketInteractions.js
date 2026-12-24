// =========================================
// TICKETS — boutons et fenêtres
// -----------------------------------------
// Joueur : motif → fenêtre à remplir → salon privé créé.
// Staff  : prendre en charge, mettre en attente, fermer, rouvrir, supprimer.
// À chaque étape, la carte d'état est renvoyée en bas du salon et l'ancienne
// disparaît : les boutons restent près de la discussion.
// =========================================

const { ButtonStyle, ChannelType, MessageFlags, OverwriteType, PermissionFlagsBits } = require("discord.js");
const ui = require("../utils/embeds");
const store = require("../tickets/store");
const view = require("../tickets/view");
const { TYPES, typeOf } = require("../tickets/types");
const { sendDm } = require("../api/panelLog");

const card = ui.themed("tickets");
const P = PermissionFlagsBits;
const TALK = [P.ViewChannel, P.SendMessages, P.ReadMessageHistory, P.AttachFiles, P.EmbedLinks];
const DELETE_DELAY_MS = 3000;

const staffRolesOf = (config) => [config.roles.moderateur, config.roles.respStaff, config.roles.admin].filter(Boolean);
const isStaff = (interaction, config) => {
    const roles = staffRolesOf(config);
    return Boolean(interaction.member?.roles?.cache?.some((role) => roles.includes(role.id)));
};

function log(client, { title, color, member, staff, fields }) {
    return ui.sendLog(client, ui.logEmbed({ title, color, member, staff, fields }));
}

const field = (name, value, inline = true) => ({ name, value: String(value), inline });

function linkTo(channel) {
    return [ui.panelButton(`https://discord.com/channels/${channel.guild.id}/${channel.id}`).setLabel("Aller au ticket").setEmoji("🎫")];
}

// ---------- Ouverture (joueur) ----------

function openTicketOf(guild, userId, categoryId) {
    return guild.channels.cache.find((c) => c.parentId === categoryId && c.topic?.includes(`TicketUser:${userId}`));
}

const refuse = (interaction, text) => ui.replyPrivate(interaction, card.error(text, "❌ Ticket impossible"));

function alreadyOpen(interaction, channel) {
    return ui.replyPrivate(interaction, card.warning("🎫 Tu as déjà un ticket ouvert", `Continue la discussion dans ${channel}.`), { buttons: linkTo(channel) });
}

async function startTicket(client, interaction, typeId) {
    const type = TYPES.find((t) => t.id === typeId);
    if (!type) return refuse(interaction, "Ce motif n'existe plus. Recharge Discord et réessaie.");
    const category = client.config.ticketCategories.open;
    if (!category) return refuse(interaction, "La catégorie des tickets ouverts n'est pas configurée. Préviens le staff.");
    const existing = openTicketOf(interaction.guild, interaction.user.id, category);
    if (existing) return alreadyOpen(interaction, existing);
    return interaction.showModal(view.formModal(type));
}

// Un joueur qui valide deux fenêtres en même temps n'ouvre qu'un ticket
const opening = new Set();

async function createTicket(client, interaction, typeId) {
    const { config } = client;
    const type = TYPES.find((t) => t.id === typeId);
    const category = config.ticketCategories.open;
    if (!type || !category) return refuse(interaction, "Ce motif n'est plus disponible.");
    const { guild, user } = interaction;
    if (opening.has(user.id)) return refuse(interaction, "Ton ticket est déjà en cours de création.");
    opening.add(user.id);

    try {
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });
        const existing = openTicketOf(guild, user.id, category);
        if (existing) return await alreadyOpen(interaction, existing);

        const answers = type.form.map((q) => ({ label: q.label, value: interaction.fields.getTextInputValue(q.id).trim() }));
        const name = user.username.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 20) || "joueur";

        const channel = await guild.channels.create({
            name: `${type.emoji}・${name}`,
            type: ChannelType.GuildText,
            parent: category,
            topic: store.topicOf(user.id, type.id),
            permissionOverwrites: [
                { id: guild.id, type: OverwriteType.Role, deny: [P.ViewChannel] },
                { id: user.id, type: OverwriteType.Member, allow: TALK },
                { id: client.user.id, type: OverwriteType.Member, allow: [...TALK, P.ManageChannels, P.ManageMessages] },
                ...staffRolesOf(config).map((id) => ({ id, type: OverwriteType.Role, allow: TALK }))
            ]
        });
        store.create({ channelId: channel.id, userId: user.id, type: type.id });

        try {
            await channel.send(await view.welcomeMessage({ type, userId: user.id, answers }));
            await channel.send(view.statusMessage(store.find(channel)));
        } catch (error) {
            // Sans message ni boutons, le salon ne servirait à rien
            store.remove(channel.id);
            await channel.delete("Ticket incomplet").catch(() => {});
            throw error;
        }

        await ui.replyPrivate(interaction, card.success("✅ Ton ticket est ouvert", `L'équipe te répond dans ${channel}.`), { buttons: linkTo(channel) });
        await log(client, {
            title: "🎫 Ticket ouvert", color: type.color, member: user,
            fields: [field("🏷️ Motif", `${type.emoji} ${type.name}`), field("💬 Salon", channel)]
        });
    } catch (error) {
        console.error("Erreur lors de la création du ticket :", error);
        await refuse(interaction, "Ton ticket n'a pas pu être créé. Réessaie dans un instant, et préviens le staff si ça continue.");
    } finally {
        opening.delete(user.id);
    }
}

// ---------- Suivi (staff) ----------

// Nouvelle carte d'état en bas du salon, puis l'ancienne est retirée
async function moveCard(interaction, ticket, options) {
    await interaction.channel.send(view.statusMessage(ticket, options));
    const old = interaction.message;
    if (!old) return;
    // Tickets ouverts avant cette version : on garde le message, sans ses boutons
    if (old.flags?.has(MessageFlags.IsComponentsV2)) await old.delete().catch(() => {});
    else await old.edit({ components: [] }).catch(() => {});
}

// Déplace le salon et montre (ou cache) le ticket à son propriétaire.
// Le type est précisé : après un redémarrage, le bot ne connaît plus ce membre.
async function shelve(channel, ticket, { category, visible }) {
    await channel.setParent(category, { lockPermissions: false });
    await channel.permissionOverwrites.edit(ticket.user_id, visible
        ? { ViewChannel: true, SendMessages: true, ReadMessageHistory: true, AttachFiles: true, EmbedLinks: true }
        : { ViewChannel: false, SendMessages: false }, { type: OverwriteType.Member });
}

const ACTIONS = {
    async ticket_claim(client, interaction, ticket) {
        const staff = interaction.user;
        if (ticket.status === "closed") return stale(interaction);
        if (ticket.claimed_by === staff.id) return ui.replyPrivate(interaction, card.info("🙋 Tu suis déjà ce ticket", "Les autres membres du staff le voient sur la carte."));
        await interaction.deferUpdate();
        const first = !ticket.claimed_by;
        await moveCard(interaction, change(interaction, { claimed_by: staff.id }), {
            note: first ? `<@${ticket.user_id}>, ${staff} s'occupe de ta demande.` : `${staff} prend le relais.`,
            ping: first ? [ticket.user_id] : []
        });
        return logStep(client, interaction, ticket, "🙋 Ticket pris en charge", 0x4C8DFF);
    },

    async ticket_wait(client, interaction, ticket) {
        if (ticket.status !== "open") return stale(interaction);
        await interaction.deferUpdate();
        await moveCard(interaction, change(interaction, { status: "wait" }), { note: `Mis en attente par ${interaction.user}. On revient vers toi dès que possible.` });
        return logStep(client, interaction, ticket, "⏳ Ticket mis en attente", 0xF5A524);
    },

    async ticket_resume(client, interaction, ticket) {
        if (ticket.status !== "wait") return stale(interaction);
        await interaction.deferUpdate();
        await moveCard(interaction, change(interaction, { status: "open" }), {
            note: `<@${ticket.user_id}>, ${interaction.user} reprend ta demande.`, ping: [ticket.user_id]
        });
        return logStep(client, interaction, ticket, "▶️ Ticket repris", 0x3DDC97);
    },

    async ticket_close(client, interaction, ticket) {
        if (ticket.status === "closed") return stale(interaction);
        return interaction.showModal(view.closeModal());
    },

    async ticket_close_form(client, interaction, ticket) {
        if (ticket.status === "closed") return stale(interaction);
        const category = client.config.ticketCategories.closed;
        if (!category) return refuse(interaction, "La catégorie des tickets fermés n'est pas configurée.");
        const reason = interaction.fields.getTextInputValue("reason").trim() || null;
        await interaction.deferUpdate();
        await shelve(interaction.channel, ticket, { category, visible: false });
        await moveCard(interaction, change(interaction, { status: "closed", closed_by: interaction.user.id, reason }));

        const type = typeOf(ticket.type);
        await sendDm(client, ticket.user_id, { embeds: [card.card({
            title: "🔒 Ton ticket est fermé",
            description: "Merci d'avoir contacté l'équipe. Tu peux rouvrir un ticket à tout moment.",
            fields: [field("🏷️ Motif", `${type.emoji} ${type.name}`), reason ? field("💬 Mot du staff", reason, false) : null]
        })] });
        return logStep(client, interaction, ticket, "🔒 Ticket fermé", 0x6B6F80, reason ? [field("💬 Mot de la fin", reason, false)] : []);
    },

    async ticket_reopen(client, interaction, ticket) {
        if (ticket.status !== "closed") return stale(interaction);
        await interaction.deferUpdate();
        await shelve(interaction.channel, ticket, { category: client.config.ticketCategories.open, visible: true });
        await moveCard(interaction, change(interaction, { status: "open", closed_by: null, reason: null }), {
            note: `<@${ticket.user_id}>, ${interaction.user} a rouvert ton ticket.`, ping: [ticket.user_id]
        });
        return logStep(client, interaction, ticket, "🔓 Ticket rouvert", 0x3DDC97);
    },

    async ticket_delete(client, interaction, ticket) {
        if (ticket.status !== "closed") return stale(interaction);
        return ui.replyPrivate(interaction, card.warning("🗑️ Supprimer ce ticket ?", "Le salon et tous ses messages seront perdus. C'est définitif."), {
            buttons: [view.button("ticket_delete_yes", "Supprimer définitivement", "🗑️", ButtonStyle.Danger)]
        });
    },

    async ticket_delete_yes(client, interaction, ticket) {
        // Rouvert entre-temps par un collègue : on ne supprime rien
        if (ticket.status !== "closed") return stale(interaction);
        const { channel } = interaction;
        await interaction.update(await ui.toMessage(card.info("🗑️ Suppression en cours", "Le salon disparaît dans quelques secondes.")));
        await logStep(client, interaction, ticket, "🗑️ Ticket supprimé", ui.COLORS.moderation);
        setTimeout(() => {
            channel.delete("Ticket supprimé par le staff")
                .then(() => store.remove(channel.id))
                .catch((error) => console.error("Suppression du ticket impossible :", error));
        }, DELETE_DELAY_MS);
    }
};

const stale = (interaction) => ui.replyPrivate(interaction, card.warning("🔄 Le ticket a déjà changé", "Un autre membre du staff vient d'agir. Utilise la dernière carte, en bas du salon."));

function change(interaction, changes) {
    store.update(interaction.channel.id, changes);
    return store.find(interaction.channel);
}

async function logStep(client, interaction, ticket, title, color, extra = []) {
    const type = typeOf(ticket.type);
    const member = await client.users.fetch(ticket.user_id).catch(() => null);
    return log(client, {
        title, color, member, staff: interaction.user,
        fields: [field("🏷️ Motif", `${type.emoji} ${type.name}`), field("💬 Salon", `${interaction.channel} (${interaction.channel.name})`), ...extra]
    });
}

module.exports = {
    name: "interactionCreate",

    async execute(client, interaction) {
        // « tickets_create » : menu de l'ancien panneau, tant qu'il est encore affiché
        const oldMenu = interaction.isStringSelectMenu() && interaction.customId === "tickets_create";
        const ours = (interaction.isButton() || interaction.isModalSubmit()) && interaction.customId.startsWith("ticket_");
        if (!oldMenu && !ours) return;

        const [action, value] = interaction.customId.split(":");
        try {
            if (oldMenu) return await startTicket(client, interaction, interaction.values[0]);
            if (action === "ticket_open") return await startTicket(client, interaction, value);
            if (action === "ticket_form") return await createTicket(client, interaction, value);

            const run = ACTIONS[action];
            if (!run) return;
            if (!isStaff(interaction, client.config)) return await refuse(interaction, "Ces boutons sont réservés au staff (Modérateur et plus).");
            const ticket = interaction.channel && store.find(interaction.channel, client.config.ticketCategories.closed);
            if (!ticket) return await refuse(interaction, "Impossible de retrouver le propriétaire de ce ticket.");
            await run(client, interaction, ticket);
        } catch (error) {
            console.error(`Erreur ticket (${action}) :`, error);
            await ui.replyPrivate(interaction, card.error("Une erreur est survenue. Réessaie, et vérifie que la catégorie n'est pas pleine (50 salons maximum).")).catch(() => {});
        }
    }
};
