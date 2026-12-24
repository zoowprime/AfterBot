const { MessageFlags, SlashCommandBuilder } = require("discord.js");
const ui = require("../utils/embeds");
const store = require("../planning/store");
const { canManage } = require("../planning/planning");
const { sessionMessage } = require("../planning/view");
const { parseDate, parseTime, fromParis } = require("../planning/dates");

const refuse = (interaction, text) => ui.replyPrivate(interaction, ui.error(text, "❌ Session impossible"));

module.exports = {
    data: new SlashCommandBuilder()
        .setName("session")
        .setDescription("📅 Annonce une session et laisse les joueurs voter présent ou absent")
        .addStringOption(option =>
            option
                .setName("date")
                .setDescription("📅 Ex. : 24/12, samedi, demain")
                .setRequired(true)
                .setAutocomplete(true)
        )
        .addStringOption(option =>
            option
                .setName("heure")
                .setDescription("🕘 Heure de Paris. Ex. : 21h, 21h30")
                .setRequired(true)
                .setAutocomplete(true)
        )
        .addStringOption(option =>
            option
                .setName("titre")
                .setDescription("🏷️ Le nom de la session (sinon : Session RP)")
                .setMaxLength(80)
        )
        .addStringOption(option =>
            option
                .setName("message")
                .setDescription("📝 Un mot pour les joueurs")
                .setMaxLength(600)
        )
        .addRoleOption(option =>
            option
                .setName("mention")
                .setDescription("🔔 Le rôle à prévenir avec une notification")
        ),

    async execute(interaction) {
        if (!canManage(interaction)) return refuse(interaction, "Cette commande est réservée aux gérants session et au staff (Modérateur et plus).");

        const date = parseDate(interaction.options.getString("date"));
        if (!date) return refuse(interaction, "Je ne comprends pas cette date. Écris par exemple **24/12**, **samedi** ou **demain**.");
        const time = parseTime(interaction.options.getString("heure"));
        if (!time) return refuse(interaction, "Je ne comprends pas cette heure. Écris par exemple **21h** ou **21h30**.");
        const startsAt = fromParis(date, time);
        const at = Math.floor(startsAt / 1000);
        if (startsAt <= Date.now()) return refuse(interaction, `Cette heure est déjà passée : <t:${at}:F>.`);

        await interaction.deferReply({ flags: MessageFlags.Ephemeral });
        const role = interaction.options.getRole("mention");
        const everyone = role && role.id === interaction.guild.id;
        const session = store.create({
            channelId: interaction.channelId,
            title: interaction.options.getString("titre")?.trim() || "Session RP",
            note: interaction.options.getString("message")?.trim() || "",
            startsAt,
            createdBy: interaction.user.id
        });

        let message;
        try {
            const channel = await interaction.client.channels.fetch(interaction.channelId);
            message = await channel.send(await sessionMessage(session, {
                mention: role ? `🔔 ${everyone ? "@everyone" : `<@&${role.id}>`}` : "",
                allowedMentions: everyone ? { parse: ["everyone"] } : { roles: role ? [role.id] : [] }
            }));
        } catch (error) {
            store.remove(session.id);
            console.error("Erreur commande /session :", error);
            return refuse(interaction, "L'annonce n'a pas pu partir. AfterBot doit pouvoir voir ce salon, y envoyer des messages et joindre des fichiers.");
        }
        store.setMessage(session.id, message.id);

        await ui.replyPrivate(interaction, ui.success("✅ Session annoncée", `Rendez-vous <t:${at}:F>. Les joueurs peuvent voter dès maintenant.`));
        await ui.sendLog(interaction.client, ui.logEmbed({
            title: "📅 Session annoncée", staff: interaction.user,
            fields: [
                { name: "🏷️ Titre", value: session.title, inline: true },
                { name: "🕘 Début", value: `<t:${at}:F>`, inline: true },
                { name: "💬 Salon", value: `<#${interaction.channelId}>`, inline: true }
            ]
        }));
    }
};
