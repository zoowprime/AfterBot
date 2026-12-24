const { SlashCommandBuilder } = require("discord.js");
const ui = require("../utils/embeds");
const sanctions = require("../utils/sanctions");

module.exports = {
    data: new SlashCommandBuilder()
        .setName("warn")
        .setDescription("⚠️ Avertit un membre (Warn 1 → Warn 2 → expulsion au 3e)")
        .addUserOption(option =>
            option
                .setName("membre")
                .setDescription("👤 Le membre à avertir")
                .setRequired(true)
        )
        .addStringOption(option =>
            option
                .setName("motif")
                .setDescription("📝 Le motif de l'avertissement (envoyé au membre)")
                .setRequired(true)
                .setMaxLength(400)
        ),

    async execute(interaction) {
        const { warn1, warn2 } = interaction.client.config.roles;
        const levelOf = (m) => (m.roles.cache.has(warn2) ? 3 : m.roles.cache.has(warn1) ? 2 : 1);

        const target = await sanctions.prepare(interaction, {
            botMessage: "Les bots ne peuvent pas recevoir d'avertissement.",
            // Le 3e avertissement expulse : on vérifie avant de prévenir le membre
            check: (m) => (levelOf(m) === 3 && !m.kickable
                ? "AfterBot ne peut pas expulser ce membre. Vérifie la hiérarchie des rôles."
                : null)
        });
        if (!target) return;
        const { user, motif, member } = target;
        const level = levelOf(member);
        const fields = [
            { name: "📊 Niveau", value: `${"🟥".repeat(level)}${"⬛".repeat(3 - level)} Warn ${level} sur 3`, inline: true },
            { name: "📝 Motif", value: motif, inline: false }
        ];
        const dm = {
            title: level === 3 ? "⛔ Troisième avertissement" : "⚠️ Tu as reçu un avertissement",
            description: {
                1: "C'est ton premier avertissement sur After Story. Au troisième, tu es expulsé.",
                2: "C'est ton deuxième avertissement sur After Story. Au prochain, tu es expulsé.",
                3: "Tu as été expulsé du serveur After Story."
            }[level],
            fields
        };

        try {
            let sent;
            if (level === 3) {
                // Message privé et log avant l'expulsion
                sent = await sanctions.warnMember(interaction, user, dm);
                await sanctions.log(interaction, user, { title: "⛔ Troisième avertissement : expulsion", fields });
                await member.kick(`Warn 3 | ${motif} | Staff : ${interaction.user.tag}`);
            } else {
                if (level === 2) await member.roles.remove(warn1);
                await member.roles.add(level === 2 ? warn2 : warn1);
                sent = await sanctions.warnMember(interaction, user, dm);
                await sanctions.log(interaction, user, { title: "⚠️ Avertissement", fields });
            }

            await sanctions.confirm(interaction, user, {
                title: level === 3 ? "⛔ Warn 3 : membre expulsé" : `⚠️ Warn ${level} attribué`,
                description: {
                    1: "Premier avertissement. Au 3e, le membre est expulsé.",
                    2: "Deuxième avertissement. Au prochain, le membre est expulsé.",
                    3: "Troisième avertissement : le membre a été expulsé du serveur."
                }[level],
                fields,
                sent
            });
        } catch (error) {
            console.error("Erreur commande /warn :", error);
            await ui.replyPrivate(interaction, ui.error("Une erreur est survenue lors de l'exécution du warn."));
        }
    }
};
