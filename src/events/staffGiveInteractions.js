// Menus de /inventaire-staff donner (choix de l'objet). Ne réagit qu'aux customId « invstaff:… »
const inv = require("../inventory/inventory");
const { getItem } = require("../inventory/catalogue");
const give = require("../inventory/staffGive");
const ui = require("../utils/embeds");

const EXPIRED = {
    embeds: [ui.error("Ce menu a expiré (ou le bot a redémarré). Refais `/inventaire-staff donner`.")],
    components: []
};

async function handle(interaction) {
    const [, sid, action, value] = interaction.customId.split(":");
    const session = give.getSession(sid, interaction.user.id);
    if (!session) return interaction.update(EXPIRED);
    const target = await interaction.client.users.fetch(session.targetId);

    if (action === "cancel") {
        give.endSession(sid);
        return interaction.update({ embeds: [ui.info("✖️ Annulé", `Rien n'a été donné à ${target}.`)], components: [] });
    }
    if (action === "back") return interaction.update(give.categoryScreen(session, target));
    if (action === "items") return interaction.update(give.itemScreen(session, target));

    if (action === "cat" && interaction.isStringSelectMenu()) {
        session.category = interaction.values[0];
        session.page = 0;
        return interaction.update(give.itemScreen(session, target));
    }
    if (action === "page") {
        session.page += value === "next" ? 1 : -1;
        return interaction.update(give.itemScreen(session, target));
    }

    if (action === "item" && interaction.isStringSelectMenu()) {
        const item = getItem(interaction.values[0]);
        if (!item || item.document) return interaction.update(give.categoryScreen(session, target, "❌ Cet objet ne peut pas être donné."));
        session.itemId = item.id;
        session.quantity = session.presetQuantity ?? 1;
        // Objet qui s'empile, sans quantité donnée dans la commande : on la demande
        if (item.stackable && session.presetQuantity == null) return interaction.showModal(give.quantityModal(session));
        return interaction.update(give.confirmScreen(session, target));
    }
    if (action === "editqty" && session.itemId) return interaction.showModal(give.quantityModal(session));

    if (action === "qty" && interaction.isModalSubmit()) {
        const quantity = give.parseQuantity(interaction.fields.getTextInputValue("quantite"));
        if (!quantity) {
            const screen = give.itemScreen(session, target);
            screen.embeds.unshift(ui.error("Quantité invalide : écris un nombre entier entre 1 et 1 000 000."));
            return interaction.update(screen);
        }
        session.quantity = quantity;
        return interaction.update(give.confirmScreen(session, target));
    }

    if (action === "confirm" && session.itemId) {
        const embed = await give.giveAndLog({
            client: interaction.client, staff: interaction.user, target,
            itemId: session.itemId, quantity: session.quantity, motif: session.motif
        });
        give.endSession(sid);
        return interaction.update({ embeds: [embed], components: [] });
    }
}

module.exports = {
    name: "interactionCreate",

    async execute(client, interaction) {
        if (!interaction.customId?.startsWith("invstaff:")) return;
        if (!(interaction.isButton() || interaction.isStringSelectMenu() || interaction.isModalSubmit())) return;
        try {
            await handle(interaction);
        } catch (error) {
            const known = error instanceof inv.InventoryError;
            if (!known) console.error("Erreur menu staff (donner) :", error);
            const payload = {
                embeds: [ui.error(known ? error.message : "Une erreur inattendue est survenue. Refais `/inventaire-staff donner`.")],
                components: []
            };
            // Erreur connue (ex. trop lourd entre-temps) : on garde le menu pour réessayer
            const [, sid] = interaction.customId.split(":");
            const session = known && give.getSession(sid, interaction.user.id);
            if (session) {
                const target = await client.users.fetch(session.targetId).catch(() => null);
                if (target) Object.assign(payload, give.categoryScreen(session, target, `❌ ${error.message}`));
            }
            if (interaction.deferred || interaction.replied) await interaction.editReply(payload).catch(() => {});
            else await interaction.update(payload).catch(() => {});
        }
    }
};
