// =========================================
// STAFF — donner un objet avec un menu (/inventaire-staff donner, sans « objet »)
// -----------------------------------------
// Tout est éphémère (visible seulement par le staff) :
//   1. un menu de catégories par famille (Discord : 25 choix maximum par menu)
//   2. menu des objets de la catégorie
//   3. quantité (fenêtre) si l'objet s'empile
//   4. récapitulatif avec le poids après ajout, puis « Donner »
// customId : invstaff:<session>:<action>[:<valeur>]
// =========================================

const crypto = require("crypto");
const {
    ActionRowBuilder, ButtonBuilder, ButtonStyle, StringSelectMenuBuilder,
    ModalBuilder, TextInputBuilder, TextInputStyle
} = require("discord.js");
const inv = require("./inventory");
const { ITEMS, CATEGORIES, GROUPS, getItem, categoryOf } = require("./catalogue");
const ui = require("../utils/embeds");

const SESSION_MINUTES = 15;
const PAGE = 25;            // maximum d'options dans un menu Discord
const MAX_QUANTITY = 1_000_000;

// ---------- Sessions (en mémoire : un redémarrage du bot ferme les menus) ----------

const sessions = new Map();

function createSession({ staffId, targetId, motif, quantity = null }) {
    const now = Date.now();
    for (const [id, s] of sessions) if (s.expires < now) sessions.delete(id);
    const id = crypto.randomBytes(5).toString("hex");
    const session = {
        id, staffId: String(staffId), targetId: String(targetId), motif,
        presetQuantity: quantity, category: null, page: 0, itemId: null, quantity: null,
        expires: now + SESSION_MINUTES * 60_000
    };
    sessions.set(id, session);
    return session;
}

function getSession(id, staffId) {
    const s = sessions.get(id);
    if (!s || s.staffId !== String(staffId) || s.expires < Date.now()) return null;
    s.expires = Date.now() + SESSION_MINUTES * 60_000;
    return s;
}

const endSession = (id) => sessions.delete(id);

// ---------- Outils ----------

// Objets qu'on peut donner (pas les papiers), rangés par catégorie
const giveable = () => ITEMS.filter((i) => !i.document && !i.serial);
const itemsOf = (categoryId) => giveable().filter((i) => categoryOf(i).id === categoryId);
function categories() {
    const list = [...CATEGORIES, { group: "quotidien", id: "autres", name: "Autres", emoji: "📦" }];
    return list.map((c) => ({ ...c, count: itemsOf(c.id).length })).filter((c) => c.count > 0);
}

const label = (item, qty) => item.cash
    ? `${item.emoji} ${inv.formatCount(qty)} $`
    : `${item.emoji} ${item.name}${qty > 1 || item.stackable ? ` × ${inv.formatCount(qty)}` : ""}`;

function itemDetail(item) {
    if (item.cash) return "Liquide · ne pèse rien jusqu'à 2 500 $";
    return `${inv.formatWeight(item.weight)} · ${item.stackable ? "s'empile" : "une case par objet"}`;
}

// Ce que deviendrait l'inventaire après l'ajout (mêmes règles que inv.addRaw)
function preview(discordId, itemId, quantity) {
    const item = getItem(itemId);
    const slots = inv.getSlots(discordId);
    const before = slots.reduce((sum, s) => sum + inv.rowWeight(s.item_id, s.quantity), 0);
    const stack = item.stackable ? slots.find((s) => s.item_id === itemId) : null;
    const after = stack
        ? before - inv.rowWeight(itemId, stack.quantity) + inv.rowWeight(itemId, stack.quantity + quantity)
        : before + inv.rowWeight(itemId, quantity);
    const slotsAfter = slots.length + (item.stackable ? (stack ? 0 : 1) : quantity);
    let problem = null;
    if (slotsAfter > inv.MAX_SLOTS) problem = `Inventaire plein : il faudrait ${slotsAfter} cases sur ${inv.MAX_SLOTS}.`;
    else if (after > inv.MAX_WEIGHT) problem = `Trop lourd : il porterait ${inv.formatWeight(after)} sur ${inv.formatWeight(inv.MAX_WEIGHT)}.`;
    return { before, after, slotsBefore: slots.length, slotsAfter, problem };
}

function bagLine(discordId) {
    const s = inv.summary(discordId);
    return `${inv.formatWeight(s.weight)} / ${inv.formatWeight(s.maxWeight)} · ${s.slots.length}/${s.maxSlots} cases`;
}

function header(session, target) {
    const character = inv.getCharacter(session.targetId);
    return [
        { name: "👤 Joueur", value: `${target}`, inline: true },
        character ? { name: "🪪 Identité RP", value: inv.fullName(character), inline: true } : null,
        { name: "🎒 Inventaire actuel", value: bagLine(session.targetId), inline: true },
        { name: "📝 Motif", value: session.motif, inline: false }
    ];
}

const button = (sid, action, text, style = ButtonStyle.Secondary) =>
    new ButtonBuilder().setCustomId(`invstaff:${sid}:${action}`).setLabel(text).setStyle(style);
const cancelButton = (sid) => button(sid, "cancel", "✖️ Annuler", ButtonStyle.Danger);

// ---------- Écrans ----------

// 1. Catégories
function categoryScreen(session, target, notice) {
    const embed = ui.info("➕ Donner un objet", `${notice ? `${notice}\n\n` : ""}Choisis une **catégorie**, puis l'objet à donner à ${target}.`, header(session, target));
    const all = categories();
    const menus = GROUPS.map((g) => {
        const list = all.filter((c) => c.group === g.id);
        return list.length && new ActionRowBuilder().addComponents(new StringSelectMenuBuilder()
            .setCustomId(`invstaff:${session.id}:cat:${g.id}`)
            .setPlaceholder(`${g.emoji} ${g.name}`)
            .addOptions(list.slice(0, PAGE).map((c) => ({
                label: c.name, value: c.id, emoji: c.emoji,
                description: `${c.count} objet${c.count > 1 ? "s" : ""}`
            }))));
    }).filter(Boolean);
    return {
        embeds: [embed],
        components: [...menus, new ActionRowBuilder().addComponents(cancelButton(session.id))]
    };
}

// 2. Objets d'une catégorie (pages de 25 si besoin)
function itemScreen(session, target) {
    const cat = categories().find((c) => c.id === session.category) || categories()[0];
    const items = itemsOf(cat.id);
    const pages = Math.max(1, Math.ceil(items.length / PAGE));
    session.page = Math.min(Math.max(0, session.page), pages - 1);
    const shown = items.slice(session.page * PAGE, (session.page + 1) * PAGE);

    const embed = ui.info(
        `${cat.emoji} ${cat.name}`,
        `Choisis l'objet à donner à ${target}.${pages > 1 ? `\nPage ${session.page + 1}/${pages}.` : ""}`,
        header(session, target)
    );
    const menu = new StringSelectMenuBuilder()
        .setCustomId(`invstaff:${session.id}:item`)
        .setPlaceholder("📦 Choisis l'objet")
        .addOptions(shown.map((i) => ({ label: i.name.slice(0, 100), value: i.id, emoji: i.emoji, description: itemDetail(i) })));

    const buttons = [button(session.id, "back", "⬅️ Catégories")];
    if (pages > 1) {
        buttons.push(button(session.id, "page:prev", "◀️").setDisabled(session.page === 0));
        buttons.push(button(session.id, "page:next", "▶️").setDisabled(session.page >= pages - 1));
    }
    buttons.push(cancelButton(session.id));
    return {
        embeds: [embed],
        components: [new ActionRowBuilder().addComponents(menu), new ActionRowBuilder().addComponents(buttons)]
    };
}

// 3. Fenêtre de quantité (objet qui s'empile)
function quantityModal(session) {
    const item = getItem(session.itemId);
    return new ModalBuilder()
        .setCustomId(`invstaff:${session.id}:qty`)
        .setTitle(`Donner : ${item.name}`.slice(0, 45))
        .addComponents(new ActionRowBuilder().addComponents(
            new TextInputBuilder()
                .setCustomId("quantite")
                .setLabel(item.cash ? "Montant en $ (nombre entier)" : "Quantité (nombre entier)")
                .setPlaceholder(item.cash ? "ex : 500" : "ex : 5")
                .setValue(String(session.quantity || 1))
                .setStyle(TextInputStyle.Short)
                .setRequired(true)
                .setMaxLength(9)
        ));
}

// « 1 500 », « 12 » => nombre ; sinon null
function parseQuantity(input) {
    const clean = String(input || "").replace(/[\s  $]/g, "");
    if (!/^\d+$/.test(clean)) return null;
    const n = Number(clean);
    return n >= 1 && n <= MAX_QUANTITY ? n : null;
}

// 4. Récapitulatif avant de donner
function confirmScreen(session, target) {
    const item = getItem(session.itemId);
    const p = preview(session.targetId, item.id, session.quantity);
    const fields = [
        ...header(session, target),
        { name: "📦 Objet", value: label(item, session.quantity), inline: true },
        { name: "⚖️ Poids ajouté", value: inv.formatWeight(p.after - p.before), inline: true },
        { name: "🎒 Après l'ajout", value: `${inv.formatWeight(p.after)} / ${inv.formatWeight(inv.MAX_WEIGHT)} · ${p.slotsAfter}/${inv.MAX_SLOTS} cases`, inline: true }
    ];
    const embed = p.problem
        ? ui.warning("⚠️ Impossible de donner ça", `${p.problem}\nBaisse la quantité ou choisis un autre objet.`, fields)
        : ui.info("✅ Vérifie avant de donner", `Tu vas donner ${label(item, session.quantity)} à ${target}.`, fields);

    const buttons = [button(session.id, "confirm", "✅ Donner", ButtonStyle.Success).setDisabled(Boolean(p.problem))];
    if (item.stackable) buttons.push(button(session.id, "editqty", "🔢 Changer la quantité", ButtonStyle.Primary));
    buttons.push(button(session.id, "items", "⬅️ Changer d'objet"));
    buttons.push(cancelButton(session.id));
    return { embeds: [embed], components: [new ActionRowBuilder().addComponents(buttons)] };
}

// ---------- Donner (aussi utilisé par /inventaire-staff donner avec « objet ») ----------

// Ajoute l'objet, renvoie l'embed de réussite et envoie le log
async function giveAndLog({ client, staff, target, itemId, quantity, motif }) {
    const item = getItem(itemId);
    if (!item) throw new inv.InventoryError("Cet objet n'existe pas dans le catalogue.");
    inv.staffAdd({ discordId: target.id, itemId: item.id, quantity, staffId: staff.id });

    const character = inv.getCharacter(target.id);
    const fields = [
        character ? { name: "🪪 Identité RP", value: inv.fullName(character), inline: true } : null,
        { name: "➕ Ajouté", value: label(item, quantity), inline: true },
        { name: "🎒 Inventaire maintenant", value: bagLine(target.id), inline: true },
        { name: "📝 Motif", value: motif, inline: false }
    ];
    await ui.sendLog(client, ui.logEmbed({ title: "➕ Objet donné par le staff", staff, member: target, fields }));
    return ui.success("➕ Objet donné", `${label(item, quantity)} ajouté dans l'inventaire de ${target}.`, fields);
}

module.exports = {
    createSession,
    getSession,
    endSession,
    categories,
    itemsOf,
    preview,
    parseQuantity,
    categoryScreen,
    itemScreen,
    quantityModal,
    confirmScreen,
    giveAndLog,
    label
};
