const { SlashCommandBuilder, MessageFlags } = require("discord.js");
const inv = require("../inventory/inventory");
const view = require("../inventory/view");
const { ITEMS, getItem } = require("../inventory/catalogue");
const ui = require("../utils/embeds");

// /inventaire-staff : voir, donner, retirer, vider un inventaire, et réinitialiser un personnage.
// Qui peut l'utiliser : réglé dans Discord (Paramètres du serveur > Intégrations).

const userOpt = (o) => o.setName("joueur").setDescription("👤 Le joueur concerné").setRequired(true);
const itemOpt = (o) => o.setName("objet").setDescription("📦 L'objet (tape pour chercher)").setRequired(true).setAutocomplete(true);
const qtyOpt = (o) => o.setName("quantite").setDescription("🔢 Quantité (pour l'argent : en $)").setMinValue(1).setMaxValue(1_000_000);
const reasonOpt = (o) => o.setName("motif").setDescription("📝 Pourquoi (visible dans les logs)").setRequired(true).setMaxLength(200);

const itemLabel = (item, qty) => item.cash ? `${item.emoji} ${inv.formatCount(qty)} $` : `${item.emoji} ${item.name}${qty > 1 || item.stackable ? ` × ${inv.formatCount(qty)}` : ""}`;

module.exports = {
    data: new SlashCommandBuilder()
        .setName("inventaire-staff")
        .setDescription("🛠️ Staff : voir, donner, retirer ou vider l'inventaire d'un joueur")
        .addSubcommand(s => s.setName("voir").setDescription("🔎 Affiche l'inventaire d'un joueur").addUserOption(userOpt))
        .addSubcommand(s => s.setName("donner").setDescription("➕ Ajoute un objet dans l'inventaire d'un joueur")
            .addUserOption(userOpt).addStringOption(itemOpt).addStringOption(reasonOpt).addIntegerOption(qtyOpt))
        .addSubcommand(s => s.setName("retirer").setDescription("➖ Retire un objet de l'inventaire d'un joueur")
            .addUserOption(userOpt).addStringOption(itemOpt).addStringOption(reasonOpt).addIntegerOption(qtyOpt))
        .addSubcommand(s => s.setName("vider").setDescription("🧹 Vide l'inventaire d'un joueur (ses papiers restent)")
            .addUserOption(userOpt).addStringOption(reasonOpt))
        .addSubcommand(s => s.setName("reset-personnage").setDescription("♻️ Efface le personnage et ses papiers : le joueur refait /personnage")
            .addUserOption(userOpt).addStringOption(reasonOpt)),

    // Suggestions pendant qu'on tape le nom de l'objet
    async autocomplete(interaction) {
        const typed = String(interaction.options.getFocused() || "").toLowerCase();
        const choices = ITEMS
            .filter((i) => !i.document)
            .filter((i) => i.name.toLowerCase().includes(typed) || i.id.includes(typed))
            .slice(0, 25)
            .map((i) => ({ name: `${i.emoji} ${i.name}`, value: i.id }));
        await interaction.respond(choices);
    },

    async execute(interaction) {
        const sub = interaction.options.getSubcommand();
        const target = interaction.options.getUser("joueur");
        const staff = interaction.user;
        const motif = interaction.options.getString("motif");
        const log = (options, extra) => ui.sendLog(interaction.client, ui.logEmbed({ staff, member: target, ...options }), extra);
        const character = inv.getCharacter(target.id);
        const identity = character ? { name: "🪪 Identité RP", value: inv.fullName(character), inline: true } : null;

        try {
            switch (sub) {
                case "voir": {
                    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
                    const { embed, file } = await view.inventoryCard(target.id, {
                        title: `🔎 Inventaire de ${character ? inv.fullName(character) : target.username}`,
                        note: `${target}${character ? "" : " n'a pas encore de personnage."}`
                    });
                    return interaction.editReply({ embeds: [embed], files: [file] });
                }

                case "donner":
                case "retirer": {
                    const add = sub === "donner";
                    const item = getItem(interaction.options.getString("objet"));
                    if (!item) return ui.replyPrivate(interaction, ui.error("Cet objet n'existe pas dans le catalogue."));
                    const quantity = interaction.options.getInteger("quantite") ?? 1;
                    if (add) inv.staffAdd({ discordId: target.id, itemId: item.id, quantity, staffId: staff.id });
                    else inv.staffRemove({ discordId: target.id, itemId: item.id, quantity, staffId: staff.id });

                    const fields = [
                        identity,
                        { name: add ? "➕ Ajouté" : "➖ Retiré", value: itemLabel(item, quantity), inline: true },
                        { name: "📝 Motif", value: motif, inline: false }
                    ];
                    await ui.replyPrivate(interaction, ui.success(
                        add ? "➕ Objet donné" : "➖ Objet retiré",
                        add ? `${itemLabel(item, quantity)} ajouté dans l'inventaire de ${target}.` : `${itemLabel(item, quantity)} retiré de l'inventaire de ${target}.`,
                        fields
                    ));
                    return log({ title: add ? "➕ Objet donné par le staff" : "➖ Objet retiré par le staff", fields });
                }

                case "vider": {
                    const { removed } = inv.staffClear({ discordId: target.id, staffId: staff.id });
                    const list = removed.map((s) => itemLabel(s.item, s.quantity)).join("\n").slice(0, 1000) || "Rien (inventaire déjà vide)";
                    const fields = [identity, { name: "🗑️ Objets supprimés", value: list, inline: false }, { name: "📝 Motif", value: motif, inline: false }];
                    await ui.replyPrivate(interaction, ui.success("🧹 Inventaire vidé", `L'inventaire de ${target} est vide (ses papiers restent).`, fields));
                    return log({ title: "🧹 Inventaire vidé", fields });
                }

                case "reset-personnage": {
                    const old = inv.resetCharacter({ discordId: target.id, staffId: staff.id });
                    const fields = [
                        { name: "🪪 Ancienne identité", value: inv.fullName(old), inline: true },
                        { name: "📝 Motif", value: motif, inline: false }
                    ];
                    await ui.replyPrivate(interaction, ui.success(
                        "♻️ Personnage réinitialisé",
                        `${target} peut refaire \`/personnage\`. Sa carte d'identité et son permis ont été supprimés ; le reste de son inventaire ne change pas.`,
                        fields
                    ));
                    return log({ title: "♻️ Personnage réinitialisé", fields });
                }
            }
        } catch (error) {
            if (error instanceof inv.InventoryError) return ui.replyPrivate(interaction, ui.error(error.message));
            throw error;
        }
    }
};
