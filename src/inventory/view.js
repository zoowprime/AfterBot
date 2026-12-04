// =========================================
// AFFICHAGE DE L'INVENTAIRE DANS DISCORD (image + boutons + menus)
// -----------------------------------------
// Utilisé par /inventaire, /inventaire-staff voir et tous les boutons.
// Identifiants des boutons/menus : « inv:… » (voir src/events/inventoryInteractions.js)
// =========================================

const {
    ActionRowBuilder,
    AttachmentBuilder,
    ButtonBuilder,
    ButtonStyle,
    EmbedBuilder,
    StringSelectMenuBuilder,
    UserSelectMenuBuilder
} = require("discord.js");
const ui = require("../utils/embeds");
const inv = require("./inventory");
const bank = require("../economy/bank");
const { renderInventory } = require("./render");

const IMAGE = "inventaire.webp";

// ---------- Embed + image ----------

async function inventoryCard(discordId, { title, note } = {}) {
    const data = inv.summary(discordId);
    const character = inv.getCharacter(discordId);
    const file = new AttachmentBuilder(await renderInventory(data), { name: IMAGE });
    const cash = inv.countOf(discordId, "argent");

    const embed = new EmbedBuilder()
        .setColor(ui.COLORS.bank)
        .setTitle(title || `🎒 Inventaire${character ? ` de ${inv.fullName(character)}` : ""}`)
        .setImage(`attachment://${IMAGE}`)
        .addFields(
            { name: "⚖️ Poids", value: `${inv.formatWeight(data.weight)} / ${inv.formatWeight(data.maxWeight)}`, inline: true },
            { name: "📦 Cases", value: `${data.slots.length} / ${data.maxSlots}`, inline: true },
            { name: "💵 Liquide", value: bank.formatMoney(cash * 100), inline: true }
        )
        .setFooter({ text: ui.FOOTER })
        .setTimestamp();
    if (note) embed.setDescription(note);
    return { embed, file, data };
}

// ---------- Vue principale : image + boutons ----------

const canDrop = (s) => !s.item.document;
const canGive = (s) => !s.item.document;
const canUse = (s) => Boolean(s.item.use);

async function mainView(discordId, note) {
    const { embed, file, data } = await inventoryCard(discordId, { note });
    const drops = inv.getDrops(discordId);

    const buttons = [
        new ButtonBuilder().setCustomId("inv:menu:use").setLabel("Utiliser").setEmoji("✋").setStyle(ButtonStyle.Success)
            .setDisabled(!data.slots.some(canUse)),
        new ButtonBuilder().setCustomId("inv:menu:give").setLabel("Donner").setEmoji("🤝").setStyle(ButtonStyle.Primary)
            .setDisabled(!data.slots.some(canGive)),
        new ButtonBuilder().setCustomId("inv:menu:drop").setLabel("Jeter").setEmoji("🗑️").setStyle(ButtonStyle.Danger)
            .setDisabled(!data.slots.some(canDrop))
    ];
    if (drops.length) {
        buttons.push(new ButtonBuilder().setCustomId("inv:menu:recover").setLabel(`Récupérer (${drops.length})`)
            .setEmoji("↩️").setStyle(ButtonStyle.Secondary));
    }
    buttons.push(new ButtonBuilder().setCustomId("inv:home").setEmoji("🔄").setStyle(ButtonStyle.Secondary));

    return { embeds: [embed], files: [file], attachments: [], components: [new ActionRowBuilder().addComponents(buttons)] };
}

// ---------- Choisir un objet (menu déroulant) ----------

const ACTIONS = {
    use: { filter: canUse, placeholder: "✋ Quel objet utiliser ?", note: "✋ **Utiliser** : choisis un objet dans le menu." },
    give: { filter: canGive, placeholder: "🤝 Quel objet donner ?", note: "🤝 **Donner** : choisis l'objet, puis la quantité, puis le joueur." },
    drop: { filter: canDrop, placeholder: "🗑️ Quel objet jeter ?", note: `🗑️ **Jeter** : tu pourras le récupérer pendant **${inv.DROP_MINUTES} minutes**, ensuite il disparaît.` }
};

function slotOption(slot) {
    const qty = slot.item.stackable ? ` (x${inv.formatCount(slot.quantity)})` : "";
    const label = slot.item.cash
        ? `${slot.item.name} (${bank.formatMoney(slot.quantity * 100)})`
        : `${slot.item.name}${qty}`;
    return { label: label.slice(0, 100), value: String(slot.id), emoji: slot.item.emoji };
}

function backButton() {
    return new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId("inv:home").setLabel("Retour").setEmoji("↩️").setStyle(ButtonStyle.Secondary)
    );
}

async function pickView(discordId, action) {
    const conf = ACTIONS[action];
    const slots = inv.getSlots(discordId).filter(conf.filter);
    if (!slots.length) return mainView(discordId, "Aucun objet ne convient pour cette action.");
    const { embed, file } = await inventoryCard(discordId, { note: conf.note });
    const menu = new StringSelectMenuBuilder()
        .setCustomId(`inv:pick:${action}`)
        .setPlaceholder(conf.placeholder)
        .addOptions(slots.slice(0, 25).map(slotOption));
    return {
        embeds: [embed], files: [file], attachments: [],
        components: [new ActionRowBuilder().addComponents(menu), backButton()]
    };
}

async function recoverView(discordId) {
    const drops = inv.getDrops(discordId);
    if (!drops.length) return mainView(discordId, "⌛ Il n'y a plus rien à récupérer.");
    const { embed, file } = await inventoryCard(discordId, {
        note: `↩️ **Récupérer** : objets jetés il y a moins de ${inv.DROP_MINUTES} minutes.`
    });
    const menu = new StringSelectMenuBuilder()
        .setCustomId("inv:pick:recover")
        .setPlaceholder("↩️ Quel objet récupérer ?")
        .addOptions(drops.slice(0, 25).map((d) => {
            const minutes = Math.max(1, Math.ceil((d.expires_at - Date.now()) / 60_000));
            const qty = d.item.cash ? bank.formatMoney(d.quantity * 100) : `x${inv.formatCount(d.quantity)}`;
            return {
                label: `${d.item.name} (${qty})`.slice(0, 100),
                description: `Disparaît dans ${minutes} min`,
                value: String(d.id),
                emoji: d.item.emoji
            };
        }));
    return {
        embeds: [embed], files: [file], attachments: [],
        components: [new ActionRowBuilder().addComponents(menu), backButton()]
    };
}

// ---------- Choisir un joueur (donner / montrer) ----------

async function targetView(discordId, { customId, note, placeholder }) {
    const { embed, file } = await inventoryCard(discordId, { note });
    const menu = new UserSelectMenuBuilder()
        .setCustomId(customId)
        .setPlaceholder(placeholder)
        .setMinValues(1)
        .setMaxValues(1);
    return {
        embeds: [embed], files: [file], attachments: [],
        components: [new ActionRowBuilder().addComponents(menu), backButton()]
    };
}

module.exports = { inventoryCard, mainView, pickView, recoverView, targetView, IMAGE };
