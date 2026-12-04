// =========================================
// BOUTONS ET MENUS DE L'INVENTAIRE (identifiants « inv:… »)
// -----------------------------------------
// inv:home                 retour à l'inventaire
// inv:menu:<action>        use | give | drop | recover : ouvre le menu de choix
// inv:pick:<action>        menu déroulant : l'objet choisi
// inv:qty:<action>:<case>  fenêtre « combien ? » (objets empilables)
// inv:to:give:<case>:<n>   choix du joueur à qui donner
// inv:to:show:<case>       choix du joueur à qui montrer ses papiers
// inv:view:<doc>:<owner>:<target>  bouton public « Voir le document »
// + les suggestions d'objets de /inventaire-staff
// =========================================

const {
    ActionRowBuilder,
    AttachmentBuilder,
    ButtonBuilder,
    ButtonStyle,
    LabelBuilder,
    MessageFlags,
    ModalBuilder,
    TextInputBuilder,
    TextInputStyle
} = require("discord.js");
const inv = require("../inventory/inventory");
const view = require("../inventory/view");
const bank = require("../economy/bank");
const ui = require("../utils/embeds");
const { renderDocument } = require("../inventory/render");

const DOC_NAMES = { carte_identite: "sa carte d'identité", permis: "son permis de conduire" };
const MY_DOC_NAMES = { carte_identite: "ta carte d'identité", permis: "ton permis de conduire" };

const qtyText = (item, qty) => item.cash ? bank.formatMoney(qty * 100) : `${inv.formatCount(qty)} × ${item.name}`;

// Met à jour le message éphémère de l'inventaire
async function show(interaction, payloadPromise) {
    if (!interaction.deferred && !interaction.replied) await interaction.deferUpdate();
    await interaction.editReply(await payloadPromise);
}

function quantityModal(action, slot) {
    const verb = { give: "donner", drop: "jeter" }[action];
    const max = slot.quantity;
    const input = new TextInputBuilder()
        .setCustomId("qty")
        .setStyle(TextInputStyle.Short)
        .setRequired(true)
        .setMaxLength(9)
        .setPlaceholder(`Entre 1 et ${max}`)
        .setValue(String(max));
    const label = new LabelBuilder()
        .setLabel(`Combien ? (tu en as ${inv.formatCount(max)})`)
        .setTextInputComponent(input);
    return new ModalBuilder()
        .setCustomId(`inv:qty:${action}:${slot.id}`)
        .setTitle(`${slot.item.cash ? "Montant" : "Quantité"} à ${verb} : ${slot.item.name}`.slice(0, 45))
        .addLabelComponents(label);
}

// Après le choix de l'objet et de la quantité
async function afterQuantity(interaction, action, slot, quantity) {
    const user = interaction.user;
    if (action === "drop") {
        const result = inv.drop({ discordId: user.id, slotId: slot.id, quantity });
        await show(interaction, view.mainView(user.id,
            `🗑️ Tu as jeté **${qtyText(result.item, result.quantity)}**. Tu peux le récupérer jusqu'à <t:${Math.floor(result.expiresAt / 1000)}:t> (bouton **Récupérer**).`));
        return log(interaction, "🗑️ Objet jeté", [
            { name: "📦 Objet", value: `${result.item.emoji} ${qtyText(result.item, result.quantity)}`, inline: true },
            { name: "⏳ Disparaît", value: `<t:${Math.floor(result.expiresAt / 1000)}:R>`, inline: true }
        ]);
    }
    if (action === "give") {
        return show(interaction, view.targetView(user.id, {
            customId: `inv:to:give:${slot.id}:${quantity}`,
            note: `🤝 À qui donner **${qtyText(slot.item, quantity)}** ? Choisis le joueur dans le menu.`,
            placeholder: "👤 Choisis le joueur"
        }));
    }
}

// Log dans le salon staff (une erreur de log ne doit jamais annuler l'action du joueur)
async function log(interaction, title, fields, extra) {
    try {
        const character = inv.getCharacter(interaction.user.id);
        await ui.sendLog(interaction.client, ui.logEmbed({
            title,
            member: interaction.user,
            fields: [character ? { name: "🪪 Identité RP", value: inv.fullName(character), inline: true } : null, ...fields]
        }), extra);
    } catch (error) {
        console.error("Log inventaire impossible :", error);
    }
}

async function handle(interaction) {
    const user = interaction.user;
    const parts = interaction.customId.split(":");
    const [, kind, a, b, c] = parts;

    // ---- Retour / menus ----
    if (kind === "home") return show(interaction, view.mainView(user.id));
    if (kind === "menu") {
        if (a === "recover") return show(interaction, view.recoverView(user.id));
        return show(interaction, view.pickView(user.id, a));
    }

    // ---- Objet choisi dans un menu ----
    if (kind === "pick") {
        const id = interaction.values[0];
        if (a === "recover") {
            const result = inv.recover({ discordId: user.id, dropId: id });
            await show(interaction, view.mainView(user.id, `↩️ Tu as récupéré **${qtyText(result.item, result.quantity)}**.`));
            return log(interaction, "↩️ Objet récupéré", [
                { name: "📦 Objet", value: `${result.item.emoji} ${qtyText(result.item, result.quantity)}`, inline: true }
            ]);
        }

        const slot = inv.getSlot(user.id, id);
        if (a === "use") {
            if (slot.item.use?.kind === "show") {
                return show(interaction, view.targetView(user.id, {
                    customId: `inv:to:show:${slot.id}`,
                    note: `🪪 À qui veux-tu montrer **${MY_DOC_NAMES[slot.item_id] || slot.item.name}** ? Choisis le joueur.`,
                    placeholder: "👤 Montrer à…"
                }));
            }
            const result = inv.consume({ discordId: user.id, slotId: slot.id });
            const left = result.left > 0 ? ` (il t'en reste ${inv.formatCount(result.left)})` : "";
            await show(interaction, view.mainView(user.id, `${result.item.emoji} Tu ${result.item.use.text} : **${result.item.name}**${left}.`));
            return log(interaction, "✋ Objet utilisé", [
                { name: "📦 Objet", value: `${result.item.emoji} ${result.item.name}`, inline: true }
            ]);
        }

        // Donner / jeter : quantité à choisir si l'objet est empilé
        if (slot.item.stackable && slot.quantity > 1) return interaction.showModal(quantityModal(a, slot));
        return afterQuantity(interaction, a, slot, slot.item.stackable ? slot.quantity : 1);
    }

    // ---- Quantité tapée ----
    if (kind === "qty") {
        const slot = inv.getSlot(user.id, b);
        const raw = interaction.fields.getTextInputValue("qty").replace(/[\s  ]/g, "");
        const quantity = Number(raw);
        if (!/^\d+$/.test(raw) || quantity < 1 || quantity > slot.quantity) {
            return show(interaction, view.mainView(user.id, `❌ Quantité invalide : entre 1 et ${inv.formatCount(slot.quantity)}.`));
        }
        return afterQuantity(interaction, a, slot, quantity);
    }

    // ---- Joueur choisi ----
    if (kind === "to") {
        const target = interaction.users.first();
        if (!target || target.bot) return show(interaction, view.mainView(user.id, "❌ Choisis un vrai joueur."));

        if (a === "give") {
            const result = inv.give({ fromId: user.id, toId: target.id, slotId: b, quantity: Number(c) });
            const what = qtyText(result.item, result.quantity);
            await show(interaction, view.mainView(user.id, `🤝 Tu as donné **${what}** à **${inv.fullName(result.receiver)}** (${target}).`));

            const giver = inv.getCharacter(user.id);
            await target.send({ embeds: [ui.success(
                "🎁 Tu as reçu un objet",
                `**${giver ? inv.fullName(giver) : user.username}** t'a donné **${what}**. Ouvre \`/inventaire\` pour le voir.`
            )] }).catch(() => {});

            return log(interaction, "🤝 Objet donné", [
                { name: "📦 Objet", value: `${result.item.emoji} ${what}`, inline: true },
                { name: "🎯 À", value: `${target} (${inv.fullName(result.receiver)})`, inline: true }
            ]);
        }

        if (a === "show") {
            const slot = inv.getSlot(user.id, b);
            if (slot.item.use?.kind !== "show") throw new inv.InventoryError("Ce n'est pas un document.");
            if (target.id === user.id) return show(interaction, view.mainView(user.id, "❌ Choisis un autre joueur que toi."));
            const owner = inv.getCharacter(user.id);
            const docName = DOC_NAMES[slot.item_id] || slot.item.name;

            await show(interaction, view.mainView(user.id, `🪪 Tu montres ${MY_DOC_NAMES[slot.item_id] || slot.item.name} à ${target}.`));
            const button = new ActionRowBuilder().addComponents(
                new ButtonBuilder()
                    .setCustomId(`inv:view:${slot.item_id}:${user.id}:${target.id}`)
                    .setLabel("Voir le document")
                    .setEmoji(slot.item.emoji)
                    .setStyle(ButtonStyle.Primary)
            );
            // Message public dans le salon : seul le joueur visé peut ouvrir le document
            await interaction.followUp({
                content: `${slot.item.emoji} **${owner ? inv.fullName(owner) : user.username}** montre ${docName} à ${target}.`,
                components: [button],
                allowedMentions: { users: [target.id] }
            });
            return log(interaction, "🪪 Papiers montrés", [
                { name: "📄 Document", value: slot.item.name, inline: true },
                { name: "👀 À", value: `${target}`, inline: true }
            ]);
        }
    }

    // ---- Bouton public « Voir le document » ----
    if (kind === "view") {
        const [docId, ownerId, targetId] = [a, b, c];
        if (user.id !== targetId && user.id !== ownerId) {
            return ui.replyPrivate(interaction, ui.error("Ce document ne t'est pas montré."));
        }
        const owner = inv.getCharacter(ownerId);
        if (!owner || !inv.countOf(ownerId, docId)) {
            return ui.replyPrivate(interaction, ui.error("Ce document n'existe plus."));
        }
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });
        const file = new AttachmentBuilder(await renderDocument(docId, owner), { name: "document.webp" });
        return interaction.editReply({
            embeds: [ui.info(`${docId === "permis" ? "🚗 Permis de conduire" : "🪪 Carte d'identité"} de ${inv.fullName(owner)}`)
                .setImage("attachment://document.webp")],
            files: [file]
        });
    }
}

module.exports = {
    name: "interactionCreate",

    async execute(client, interaction) {
        // Suggestions d'objets pour les commandes qui en ont (ex. /inventaire-staff)
        if (interaction.isAutocomplete()) {
            const command = client.commands.get(interaction.commandName);
            if (command?.autocomplete) await command.autocomplete(interaction).catch(() => {});
            return;
        }

        if (!interaction.customId?.startsWith("inv:")) return;
        if (!(interaction.isButton() || interaction.isAnySelectMenu() || interaction.isModalSubmit())) return;

        try {
            await handle(interaction);
        } catch (error) {
            const message = error instanceof inv.InventoryError || error instanceof bank.BankError
                ? `❌ ${error.message}`
                : null;
            if (!message) console.error("Erreur inventaire :", error);
            const text = message || "❌ Une erreur inattendue est survenue. Réessaie, et préviens le staff si ça continue.";
            try {
                // Bouton public : réponse privée ; inventaire : on réaffiche avec le message
                if (interaction.customId.startsWith("inv:view:")) {
                    await ui.replyPrivate(interaction, ui.error(text.replace(/^❌ /, "")));
                } else {
                    await show(interaction, view.mainView(interaction.user.id, text));
                }
            } catch {
                // rien de plus à faire
            }
        }
    }
};
