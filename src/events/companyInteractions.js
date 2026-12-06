// =========================================
// BOUTONS ET MENUS DES ENTREPRISES (identifiants « ent:… »)
// -----------------------------------------
// ent:page:<page>                   afficher le stockage (page)
// ent:menu:<dep|wd|des>:<page>      ouvrir le menu Déposer / Retirer / Détruire
// ent:pick:<dep|wd|des>:<page>      menu déroulant : l'objet choisi
// ent:qty:<dep|wd|des>:<id>:<page>  fenêtre « combien ? »
// ent:lock:<page>                   patron : bloquer / ouvrir les retraits des employés
// ent:journal:<page>                patron : journal de l'entreprise
// ent:s:<stock|team|log>:<id>:<page>  vue staff (/entreprise voir)
// Les droits sont vérifiés à CHAQUE clic (un employé viré ne peut plus rien faire).
// =========================================

const {
    LabelBuilder,
    ModalBuilder,
    TextInputBuilder,
    TextInputStyle
} = require("discord.js");
const co = require("../company/company");
const view = require("../company/view");
const inv = require("../inventory/inventory");
const bank = require("../economy/bank");
const ui = require("../utils/embeds");

const VERBS = { dep: "déposer", wd: "retirer", des: "détruire" };

// Met à jour le message éphémère du stockage
async function show(interaction, payloadPromise) {
    if (!interaction.deferred && !interaction.replied) await interaction.deferUpdate();
    await interaction.editReply(await payloadPromise);
}

function quantityModal(action, id, page, item, max) {
    const input = new TextInputBuilder()
        .setCustomId("qty")
        .setStyle(TextInputStyle.Short)
        .setRequired(true)
        .setMaxLength(9)
        .setPlaceholder(`Entre 1 et ${max}`)
        .setValue(String(max));
    const label = new LabelBuilder()
        .setLabel(`Combien ? (${action === "dep" ? "tu en as" : "il y en a"} ${inv.formatCount(max)})`)
        .setTextInputComponent(input);
    return new ModalBuilder()
        .setCustomId(`ent:qty:${action}:${id}:${page}`)
        .setTitle(`${item.cash ? "Montant" : "Quantité"} à ${VERBS[action]} : ${item.name}`.slice(0, 45))
        .addLabelComponents(label);
}

// Log dans le salon staff (une erreur de log ne doit jamais annuler l'action)
async function log(interaction, company, title, fields = []) {
    try {
        const character = inv.getCharacter(interaction.user.id);
        await ui.sendLog(interaction.client, ui.logEmbed({
            title,
            color: ui.COLORS.company,
            member: interaction.user,
            fields: [
                { name: "🏢 Entreprise", value: `${company.name} (#${company.id})`, inline: true },
                character ? { name: "🪪 Identité RP", value: inv.fullName(character), inline: true } : null,
                ...fields
            ]
        }));
    } catch (error) {
        console.error("Log entreprise impossible :", error);
    }
}

// L'action une fois l'objet et la quantité connus
async function act(interaction, action, id, quantity, page) {
    const user = interaction.user;
    const map = {
        dep: () => co.deposit({ discordId: user.id, slotId: id, quantity }),
        wd: () => co.withdraw({ discordId: user.id, stockId: id, quantity }),
        des: () => co.destroy({ bossId: user.id, stockId: id, quantity })
    };
    const result = map[action]();
    const what = view.qtyText(result.item, result.quantity);
    const text = {
        dep: `📥 Tu as déposé **${what}** dans le stockage.`,
        wd: `📤 Tu as retiré **${what}** : c'est dans ton inventaire.`,
        des: `🔥 Tu as détruit **${what}**.`
    }[action];
    await show(interaction, view.mainView(user.id, { page, note: text }));
    const titles = { dep: "📥 Dépôt dans le stockage", wd: "📤 Retrait du stockage", des: "🔥 Objet détruit (stockage)" };
    const data = co.stockSummary(result.company.id);
    return log(interaction, result.company, titles[action], [
        { name: "📦 Objet", value: `${result.item.emoji} ${what}`, inline: true },
        { name: "⚖️ Stockage", value: `${inv.formatWeight(data.weight)} / ${inv.formatWeight(data.maxWeight)}`, inline: true }
    ]);
}

async function handle(interaction) {
    const user = interaction.user;
    const [, kind, a, b, c] = interaction.customId.split(":");

    // ---- Vue staff ----
    if (kind === "s") {
        return show(interaction, view.staffView(b, { tab: a, page: Number(c) || 0 }));
    }

    if (kind === "page") return show(interaction, view.mainView(user.id, { page: Number(a) || 0 }));
    if (kind === "menu") return show(interaction, view.pickView(user.id, a, Number(b) || 0));
    if (kind === "journal") {
        await interaction.deferUpdate();
        return interaction.editReply(view.journalView(user.id, Number(a) || 0));
    }

    if (kind === "lock") {
        const m = co.requireBoss(user.id);
        const open = !m.company.withdraw_open;
        const { company } = co.setWithdrawOpen({ bossId: user.id, open });
        await show(interaction, view.mainView(user.id, {
            page: Number(a) || 0,
            note: open ? "🔓 Les employés peuvent de nouveau **retirer** du stockage." : "🔒 Les employés ne peuvent plus **retirer** du stockage (ils peuvent toujours déposer)."
        }));
        return log(interaction, company, open ? "🔓 Retraits ouverts aux employés" : "🔒 Retraits bloqués pour les employés");
    }

    // ---- Objet choisi ----
    if (kind === "pick") {
        const id = interaction.values[0];
        const page = Number(b) || 0;
        if (a === "dep") {
            const slot = inv.getSlot(user.id, id);
            if (slot.item.stackable && slot.quantity > 1) return interaction.showModal(quantityModal("dep", slot.id, page, slot.item, slot.quantity));
            return act(interaction, "dep", slot.id, 1, page);
        }
        const { company } = co.requireMembership(user.id);
        const row = co.getStockRow(company.id, id);
        if (row.quantity > 1) return interaction.showModal(quantityModal(a, row.id, page, row.item, row.quantity));
        return act(interaction, a, row.id, 1, page);
    }

    // ---- Quantité tapée ----
    if (kind === "qty") {
        const page = Number(c) || 0;
        const raw = interaction.fields.getTextInputValue("qty").replace(/[\s  ]/g, "");
        const quantity = Number(raw);
        if (!/^\d+$/.test(raw) || quantity < 1) {
            return show(interaction, view.mainView(user.id, { page, note: "❌ Quantité invalide : tape un nombre entier." }));
        }
        return act(interaction, a, b, quantity, page);
    }
}

module.exports = {
    name: "interactionCreate",

    async execute(client, interaction) {
        if (!interaction.customId?.startsWith("ent:")) return;
        if (!(interaction.isButton() || interaction.isAnySelectMenu() || interaction.isModalSubmit())) return;

        try {
            await handle(interaction);
        } catch (error) {
            const known = error instanceof co.CompanyError || error instanceof inv.InventoryError || error instanceof bank.BankError;
            if (!known) console.error("Erreur entreprise :", error);
            const text = known ? `❌ ${error.message}` : "❌ Une erreur inattendue est survenue. Réessaie, et préviens le staff si ça continue.";
            try {
                // On réaffiche le stockage avec le message ; si ce n'est plus possible (viré…), simple message
                if (!interaction.customId.startsWith("ent:s:") && co.membershipOf(interaction.user.id)) {
                    await show(interaction, view.mainView(interaction.user.id, { note: text }));
                } else {
                    await ui.replyPrivate(interaction, ui.error(text.replace(/^❌ /, "")));
                }
            } catch {
                // rien de plus à faire
            }
        }
    }
};
