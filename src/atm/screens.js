// =========================================
// DISTRIBUTEUR (/atm) — sessions et écrans Discord
// -----------------------------------------
// Tout est éphémère (visible seulement par le joueur) :
//   1. écran du code (clavier en boutons, ronds qui se remplissent)
//   2. écran du compte : menu pour choisir le compte, Dépôt, Retrait, Déconnexion
// customId : atm:<session>:<action>[:<valeur>]
// =========================================

const crypto = require("crypto");
const {
    ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder,
    EmbedBuilder, AttachmentBuilder, ModalBuilder, TextInputBuilder, TextInputStyle
} = require("discord.js");
const bank = require("../economy/bank");
const inv = require("../inventory/inventory");
const { FOOTER } = require("../utils/embeds");
const { THEMES, renderPin, renderInterface } = require("./render");

const SESSION_MINUTES = 10;
const MAX_DOLLARS = 1_000_000;
const COLORS = { buckme: 0x9b4dff, pro: 0xc0182b, imperial: 0xc9a45c };
const EMOJIS = { buckme: "💜", pro: "🟥", imperial: "👑" };

// ---------- Sessions (en mémoire : un redémarrage du bot déconnecte) ----------

const sessions = new Map();

function createSession(userId) {
    const now = Date.now();
    for (const [id, s] of sessions) if (s.expires < now) sessions.delete(id);
    const id = crypto.randomBytes(5).toString("hex");
    const session = { id, userId: String(userId), digits: "", unlocked: false, account: null, expires: now + SESSION_MINUTES * 60_000 };
    sessions.set(id, session);
    return session;
}

function getSession(id, userId) {
    const s = sessions.get(id);
    if (!s || s.userId !== String(userId) || s.expires < Date.now()) return null;
    s.expires = Date.now() + SESSION_MINUTES * 60_000;
    return s;
}

const endSession = (id) => sessions.delete(id);

// ---------- Écran du code ----------

function keypad(sid) {
    const key = (value, label = value, style = ButtonStyle.Secondary) =>
        new ButtonBuilder().setCustomId(`atm:${sid}:key:${value}`).setLabel(label).setStyle(style);
    return [
        new ActionRowBuilder().addComponents(key("1"), key("2"), key("3")),
        new ActionRowBuilder().addComponents(key("4"), key("5"), key("6")),
        new ActionRowBuilder().addComponents(key("7"), key("8"), key("9")),
        new ActionRowBuilder().addComponents(
            key("clear", "✖", ButtonStyle.Danger),
            key("0"),
            key("ok", "OK", ButtonStyle.Success)
        ),
        new ActionRowBuilder().addComponents(
            new ButtonBuilder().setCustomId(`atm:${sid}:logout`).setLabel("Annuler").setEmoji("⏻").setStyle(ButtonStyle.Secondary)
        )
    ];
}

async function pinScreen(session, { message = "", error = false } = {}) {
    const image = await renderPin({ theme: "buckme", filled: session.digits.length, message, error });
    const embed = new EmbedBuilder()
        .setColor(COLORS.buckme)
        .setTitle("🏧 Distributeur Winchester Bank")
        .setDescription(message
            ? `${error ? "❌" : "ℹ️"} ${message}`
            : "Tape ton **code à 4 chiffres** puis **OK**.\n-# Ton code se choisit et se revoit dans les apps Buckme, Buckme Pro et Buck Me Imperial.")
        .setImage("attachment://atm.webp")
        .setFooter({ text: FOOTER });
    return {
        embeds: [embed],
        components: keypad(session.id),
        files: [new AttachmentBuilder(image, { name: "atm.webp" })],
        attachments: []
    };
}

// ---------- Écran du compte ----------

function accountLabel(acc) {
    if (acc.key === "pro") return `Buckme Pro — ${acc.name}`;
    return THEMES[acc.key].label;
}

async function accountScreen(session, { message = "", error = false } = {}) {
    const accounts = bank.atmAccounts(session.userId);
    if (!accounts.length) {
        const embed = new EmbedBuilder()
            .setColor(0xe74c3c)
            .setTitle("🏧 Aucun compte disponible")
            .setDescription("Tu n'as aucun compte ouvert (Buckme, Buckme Pro ou Buck Me Imperial). Va voir un banquier.")
            .setFooter({ text: FOOTER });
        return { embeds: [embed], components: [], files: [], attachments: [] };
    }
    let acc = accounts.find((a) => a.key === session.account);
    if (!acc) {
        acc = accounts[0];
        session.account = acc.key;
    }

    const history = bank.getTransactions(acc.row.account_number, acc.wallet, 5);
    const image = await renderInterface({
        theme: acc.key,
        holder: acc.key === "pro" ? `${acc.name} · ${acc.role === "boss" ? "Patron" : "Membre"}` : acc.name,
        accountNumber: acc.row.account_number,
        balance: bank.balanceOf(acc),
        history,
        cash: inv.countOf(session.userId, "argent"),
        message,
        error
    });

    const embed = new EmbedBuilder()
        .setColor(COLORS[acc.key])
        .setTitle(`🏧 Winchester Bank — ${accountLabel(acc)}`)
        .setDescription(message
            ? `${error ? "❌" : "✅"} ${message}`
            : "Choisis ton compte dans le menu, puis **Dépôt** ou **Retrait**.")
        .setImage("attachment://atm.webp")
        .setFooter({ text: FOOTER });

    const menu = new StringSelectMenuBuilder()
        .setCustomId(`atm:${session.id}:account`)
        .setPlaceholder("Choisis un compte")
        .addOptions(accounts.map((a) => ({
            label: accountLabel(a).slice(0, 100),
            description: `N° ${a.row.account_number} · ${bank.formatMoney(bank.balanceOf(a))}`,
            value: a.key,
            emoji: EMOJIS[a.key],
            default: a.key === acc.key
        })));

    const buttons = new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId(`atm:${session.id}:deposit`).setLabel("Dépôt").setEmoji("🪙").setStyle(ButtonStyle.Success),
        new ButtonBuilder().setCustomId(`atm:${session.id}:withdraw`).setLabel("Retrait").setEmoji("💵").setStyle(ButtonStyle.Primary),
        new ButtonBuilder().setCustomId(`atm:${session.id}:logout`).setLabel("Déconnexion").setEmoji("⏻").setStyle(ButtonStyle.Danger)
    );

    return {
        embeds: [embed],
        components: [new ActionRowBuilder().addComponents(menu), buttons],
        files: [new AttachmentBuilder(image, { name: "atm.webp" })],
        attachments: []
    };
}

// Fenêtre pour taper le montant
function amountModal(session, withdraw) {
    const acc = bank.atmAccounts(session.userId).find((a) => a.key === session.account);
    const label = acc ? accountLabel(acc) : "compte";
    return new ModalBuilder()
        .setCustomId(`atm:${session.id}:${withdraw ? "withdraw" : "deposit"}`)
        .setTitle(`${withdraw ? "Retrait" : "Dépôt"} — ${label}`.slice(0, 45))
        .addComponents(new ActionRowBuilder().addComponents(
            new TextInputBuilder()
                .setCustomId("amount")
                .setLabel("Montant en $ (nombre entier)")
                .setPlaceholder("ex : 500")
                .setStyle(TextInputStyle.Short)
                .setRequired(true)
                .setMaxLength(9)
        ));
}

// « 1 500 », « 1500 $ » => 1500 ; sinon null
function parseDollars(input) {
    const clean = String(input || "").replace(/[\s  $]/g, "");
    if (!/^\d+$/.test(clean)) return null;
    const n = Number(clean);
    return n >= 1 && n <= MAX_DOLLARS ? n : null;
}

module.exports = {
    MAX_DOLLARS,
    createSession,
    getSession,
    endSession,
    pinScreen,
    accountScreen,
    amountModal,
    accountLabel,
    parseDollars
};
