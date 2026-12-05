// =========================================
// DISTRIBUTEUR (/atm) — boutons, menu et fenêtres
// Ne réagit qu'aux customId « atm:… »
// =========================================

const bank = require("../economy/bank");
const atm = require("../economy/atm");
const inv = require("../inventory/inventory");
const screens = require("../atm/screens");
const ui = require("../utils/embeds");
const live = require("../api/live");

const EXPIRED = {
    embeds: [ui.info("🏧 Session terminée", "Le distributeur s'est déconnecté. Refais `/atm`.")],
    components: [],
    files: [],
    attachments: []
};

async function logout(interaction, sid) {
    screens.endSession(sid);
    await interaction.deferUpdate();
    // Ferme le message éphémère ; s'il ne peut pas être supprimé, on le vide
    await interaction.deleteReply().catch(() => interaction.editReply({
        embeds: [ui.info("🏧 Déconnecté", "À bientôt chez Winchester Bank.")],
        components: [], files: [], attachments: []
    }).catch(() => {}));
}

async function pressKey(interaction, session, key) {
    if (key === "clear") {
        session.digits = "";
        return interaction.update(await screens.pinScreen(session));
    }
    if (key !== "ok") {
        if (session.digits.length < 4) session.digits += key;
        return interaction.update(await screens.pinScreen(session));
    }

    // OK : vérification du code
    if (session.digits.length !== 4) {
        return interaction.update(await screens.pinScreen(session, { message: "Le code a 4 chiffres.", error: true }));
    }
    await interaction.deferUpdate();
    const result = atm.verifyPin(session.userId, session.digits);
    session.digits = "";
    if (result.ok) {
        session.unlocked = true;
        return interaction.editReply(await screens.accountScreen(session));
    }
    if (result.lockedMinutes) {
        screens.endSession(session.id);
        return interaction.editReply({
            embeds: [ui.error(`Trop de codes faux : distributeur bloqué **${result.lockedMinutes} min**. Tu peux revoir ton code dans ton téléphone (Face ID).`, "🔒 Distributeur bloqué")],
            components: [], files: [], attachments: []
        });
    }
    const message = `Code incorrect : ${result.left} essai${result.left > 1 ? "s" : ""} restant${result.left > 1 ? "s" : ""}.`;
    return interaction.editReply(await screens.pinScreen(session, { message, error: true }));
}

async function moveCash(interaction, session, withdraw) {
    const dollars = screens.parseDollars(interaction.fields.getTextInputValue("amount"));
    if (!dollars) {
        return interaction.update(await screens.accountScreen(session, {
            message: `Montant invalide : un nombre entier entre 1 et ${screens.MAX_DOLLARS.toLocaleString("fr-FR")} $.`,
            error: true
        }));
    }
    const account = session.account;
    let result;
    try {
        result = withdraw
            ? inv.withdrawCash({ discordId: session.userId, dollars, account })
            : inv.depositCash({ discordId: session.userId, dollars, account });
    } catch (error) {
        if (error instanceof inv.InventoryError || error instanceof bank.BankError) {
            return interaction.update(await screens.accountScreen(session, { message: error.message, error: true }));
        }
        throw error;
    }

    const amount = bank.formatMoney(dollars * 100);
    await interaction.update(await screens.accountScreen(session, {
        message: `${withdraw ? "Retrait" : "Dépôt"} de ${amount} effectué.`
    }));

    // Les téléphones concernés rechargent le solde et l'historique
    const target = result.target;
    if (target.key === "pro") {
        live.emit([target.row.owner_id, ...bank.getMembers(target.row.id).map((m) => m.discord_id)], "bank", {});
    } else {
        live.emit(session.userId, target.key === "imperial" ? "imperial" : "bank", {});
    }

    await ui.sendLog(interaction.client, ui.logEmbed({
        title: withdraw ? "🏧 Retrait au distributeur" : "🏧 Dépôt au distributeur",
        member: interaction.user,
        fields: [
            { name: "🪪 Titulaire", value: bank.fullName(result.player), inline: true },
            { name: "🏦 Compte", value: `${screens.accountLabel(target)}\n${target.row.account_number.match(/.{2}/g).join(" ")}`, inline: true },
            { name: withdraw ? "💵 Retiré" : "🏦 Déposé", value: `**${amount}**`, inline: true },
            { name: "💵 Liquide sur lui", value: bank.formatMoney(result.cash * 100), inline: true },
            { name: "🏦 Solde du compte", value: bank.formatMoney(bank.balanceOf(target)), inline: true }
        ]
    }));
}

async function handle(interaction) {
    const [, sid, action, value] = interaction.customId.split(":");
    if (action === "logout") return logout(interaction, sid);

    const session = screens.getSession(sid, interaction.user.id);
    if (!session) return interaction.update(EXPIRED);

    if (action === "key") return pressKey(interaction, session, value);
    if (!session.unlocked) return interaction.update(await screens.pinScreen(session));

    if (action === "account" && interaction.isStringSelectMenu()) {
        session.account = interaction.values[0];
        return interaction.update(await screens.accountScreen(session));
    }
    if ((action === "deposit" || action === "withdraw") && interaction.isButton()) {
        return interaction.showModal(screens.amountModal(session, action === "withdraw"));
    }
    if ((action === "deposit" || action === "withdraw") && interaction.isModalSubmit()) {
        return moveCash(interaction, session, action === "withdraw");
    }
}

module.exports = {
    name: "interactionCreate",

    async execute(client, interaction) {
        if (!interaction.customId?.startsWith("atm:")) return;
        if (!(interaction.isButton() || interaction.isStringSelectMenu() || interaction.isModalSubmit())) return;
        try {
            await handle(interaction);
        } catch (error) {
            console.error("Erreur distributeur :", error);
            const payload = {
                embeds: [ui.error("Une erreur inattendue est survenue. Refais `/atm`, et préviens le staff si ça continue.")],
                components: [], files: [], attachments: []
            };
            if (interaction.deferred || interaction.replied) await interaction.editReply(payload).catch(() => {});
            else await interaction.update(payload).catch(() => {});
        }
    }
};
