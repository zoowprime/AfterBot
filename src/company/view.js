// =========================================
// AFFICHAGE DES ENTREPRISES DANS DISCORD (image du stockage + boutons + menus)
// -----------------------------------------
// Utilisé par /mon-entreprise, /entreprise voir et tous les boutons.
// Identifiants des boutons/menus : « ent:… » (voir src/events/companyInteractions.js)
// =========================================

const {
    ActionRowBuilder,
    AttachmentBuilder,
    ButtonBuilder,
    ButtonStyle,
    EmbedBuilder,
    StringSelectMenuBuilder
} = require("discord.js");
const ui = require("../utils/embeds");
const inv = require("../inventory/inventory");
const bank = require("../economy/bank");
const { getItem } = require("../inventory/catalogue");
const co = require("./company");
const { renderStorage, PER_PAGE } = require("./render");

const IMAGE = "stockage.webp";

// ---------- Petits textes ----------

const when = (ms) => `<t:${Math.floor(ms / 1000)}:R>`;
const date = (ms) => `<t:${Math.floor(ms / 1000)}:d>`;

// « Lenzo Martinez (@Lenzo) » ou juste la mention si pas de personnage
function who(discordId) {
    if (!discordId) return "Inconnu";
    const name = co.nameOf(discordId);
    return name ? `**${name}** (<@${discordId}>)` : `<@${discordId}>`;
}

function qtyText(item, quantity) {
    if (!item) return inv.formatCount(quantity);
    return item.cash ? bank.formatMoney(quantity * 100) : `${inv.formatCount(quantity)} × ${item.name}`;
}

function pagesOf(slots) {
    return Math.max(1, Math.ceil(slots.length / PER_PAGE));
}

const clampPage = (page, slots) => Math.min(Math.max(0, Number(page) || 0), pagesOf(slots) - 1);

// Une ligne du journal
function logLine(row) {
    const item = row.item_id ? getItem(row.item_id) : null;
    const what = item ? `${item.emoji} ${qtyText(item, row.quantity)}` : "";
    const actor = row.actor_id ? who(row.actor_id) : "Staff";
    const target = row.target_id ? who(row.target_id) : "";
    const text = {
        create: `🏢 Entreprise créée par <@${row.actor_id}> pour ${target}`,
        hire: `🤝 ${actor} a recruté ${target}`,
        fire: `🚪 ${actor} a viré ${target}${row.note ? ` (${row.note})` : ""}`,
        quit: `👋 ${actor} a quitté l'entreprise`,
        deposit: `📥 ${actor} a déposé ${what}`,
        withdraw: `📤 ${actor} a retiré ${what}`,
        destroy: `🔥 ${actor} a détruit ${what}`,
        lock: `🔒 ${actor} a bloqué les retraits des employés`,
        unlock: `🔓 ${actor} a ouvert les retraits aux employés`,
        rename: `✏️ Renommée par <@${row.actor_id}> : ${row.note}`,
        sector: `🏷️ Secteur changé par <@${row.actor_id}> : ${row.note}`,
        boss: `👑 Nouveau patron (staff <@${row.actor_id}>) : ${target}`,
        delete: `🗑️ Entreprise fermée par <@${row.actor_id}>`
    }[row.action] || `${row.action}`;
    return `${when(row.at)} ${text}`;
}

function journalText(companyId, limit = 15) {
    const rows = co.getLogs(companyId, limit);
    if (!rows.length) return "Aucune action pour l'instant.";
    // Un embed accepte 4 096 caractères : on s'arrête avant
    let out = "";
    for (const row of rows) {
        const line = `${logLine(row)}\n`;
        if (out.length + line.length > 3900) break;
        out += line;
    }
    return out;
}

function employeesText(company) {
    const employees = co.getEmployees(company.id);
    const lines = [`👑 ${who(company.boss_id)} — **Patron**`];
    for (const e of employees) lines.push(`👷 ${who(e.discord_id)} — depuis ${date(e.hired_at)}`);
    let out = "";
    for (const line of lines) {
        if (out.length + line.length > 3900) { out += "…"; break; }
        out += `${line}\n`;
    }
    return { text: out, count: employees.length };
}

// ---------- Embed + image du stockage ----------

async function storageCard(company, { page = 0, title, note } = {}) {
    const data = co.stockSummary(company.id);
    const current = clampPage(page, data.slots);
    const file = new AttachmentBuilder(await renderStorage({ ...data, page: current }), { name: IMAGE });
    const employees = co.getEmployees(company.id).length;
    const free = Math.max(0, data.maxWeight - data.weight);

    const embed = new EmbedBuilder()
        .setColor(ui.COLORS.company)
        .setTitle(title || `🏢 ${company.name} — Stockage`)
        .setImage(`attachment://${IMAGE}`)
        .addFields(
            { name: "👑 Patron", value: who(company.boss_id), inline: true },
            { name: "👷 Employés", value: String(employees), inline: true },
            { name: "🔐 Retraits employés", value: company.withdraw_open ? "🔓 Ouverts" : "🔒 Bloqués", inline: true },
            { name: "⚖️ Poids", value: `${inv.formatWeight(data.weight)} / ${inv.formatWeight(data.maxWeight)}`, inline: true },
            { name: "📦 Objets différents", value: String(data.slots.length), inline: true },
            { name: "🪶 Place libre", value: inv.formatWeight(free), inline: true }
        )
        .setFooter({ text: `${ui.FOOTER}${pagesOf(data.slots) > 1 ? ` • Page ${current + 1}/${pagesOf(data.slots)}` : ""}` })
        .setTimestamp();
    if (note) embed.setDescription(note);
    return { embed, file, data, page: current };
}

function pageButtons(prefix, page, slots) {
    const pages = pagesOf(slots);
    return [
        new ButtonBuilder().setCustomId(`${prefix}:${page - 1}`).setEmoji("◀️").setStyle(ButtonStyle.Secondary).setDisabled(page <= 0),
        new ButtonBuilder().setCustomId(`${prefix}:${page + 1}`).setEmoji("▶️").setStyle(ButtonStyle.Secondary).setDisabled(page >= pages - 1)
    ];
}

// ---------- Vue du patron / de l'employé ----------

async function mainView(discordId, { page = 0, note } = {}) {
    const m = co.requireMembership(discordId);
    const boss = m.role === "boss";
    const { embed, file, data, page: current } = await storageCard(m.company, {
        page,
        note: note || (boss
            ? "👑 Tu es le **patron** : tu déposes, retires et gères le stock (blocage des retraits, destruction d'objets)."
            : `👷 Tu es **employé** : tu peux déposer${m.company.withdraw_open ? " et retirer" : ""} des objets.`)
    });
    const empty = !data.slots.length;
    const hasItems = inv.getSlots(discordId).some((s) => !s.item.document);

    const row1 = [
        new ButtonBuilder().setCustomId(`ent:menu:dep:${current}`).setLabel("Déposer").setEmoji("📥").setStyle(ButtonStyle.Success)
            .setDisabled(!hasItems),
        new ButtonBuilder().setCustomId(`ent:menu:wd:${current}`).setLabel("Retirer").setEmoji("📤").setStyle(ButtonStyle.Primary)
            .setDisabled(empty || (!boss && !m.company.withdraw_open))
    ];
    if (boss) {
        row1.push(
            new ButtonBuilder().setCustomId(`ent:menu:des:${current}`).setLabel("Détruire").setEmoji("🔥").setStyle(ButtonStyle.Danger)
                .setDisabled(empty),
            new ButtonBuilder().setCustomId(`ent:lock:${current}`)
                .setLabel(m.company.withdraw_open ? "Bloquer les retraits" : "Ouvrir les retraits")
                .setEmoji(m.company.withdraw_open ? "🔒" : "🔓").setStyle(ButtonStyle.Secondary)
        );
    }
    const row2 = [...pageButtons("ent:page", current, data.slots)];
    if (boss) row2.push(new ButtonBuilder().setCustomId(`ent:journal:${current}`).setLabel("Journal").setEmoji("📜").setStyle(ButtonStyle.Secondary));
    row2.push(new ButtonBuilder().setCustomId(`ent:page:${current}`).setEmoji("🔄").setStyle(ButtonStyle.Secondary));

    return {
        embeds: [embed], files: [file], attachments: [],
        components: [new ActionRowBuilder().addComponents(row1), new ActionRowBuilder().addComponents(row2)]
    };
}

function backButton(page) {
    return new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId(`ent:page:${page}`).setLabel("Retour").setEmoji("↩️").setStyle(ButtonStyle.Secondary)
    );
}

// Choix de l'objet : dep = depuis l'inventaire ; wd / des = depuis le stock (page affichée)
async function pickView(discordId, action, page = 0) {
    const m = co.requireMembership(discordId);
    let options;
    let placeholder;
    let note;

    if (action === "dep") {
        const slots = inv.getSlots(discordId).filter((s) => !s.item.document);
        if (!slots.length) return mainView(discordId, { page, note: "❌ Tu n'as rien à déposer dans ton inventaire." });
        options = slots.slice(0, 25).map((s) => ({
            label: (s.item.cash ? `${s.item.name} (${bank.formatMoney(s.quantity * 100)})` : `${s.item.name}${s.item.stackable ? ` (x${inv.formatCount(s.quantity)})` : ""}`).slice(0, 100),
            description: `Poids : ${inv.formatWeight(inv.rowWeight(s.item_id, s.quantity))}`,
            value: String(s.id),
            emoji: s.item.emoji
        }));
        placeholder = "📥 Quel objet de ton inventaire déposer ?";
        note = "📥 **Déposer** : choisis un objet de ton inventaire, puis la quantité.";
    } else {
        if (action === "des") co.requireBoss(discordId);
        const stock = co.getStock(m.company.id);
        const current = clampPage(page, stock);
        const shown = stock.slice(current * PER_PAGE, (current + 1) * PER_PAGE);
        if (!shown.length) return mainView(discordId, { page, note: "❌ Le stockage est vide." });
        options = shown.map((s) => ({
            label: `${s.item.name} (${s.item.cash ? bank.formatMoney(s.quantity * 100) : `x${inv.formatCount(s.quantity)}`})`.slice(0, 100),
            description: `Poids : ${inv.formatWeight(inv.rowWeight(s.item_id, s.quantity))}`,
            value: String(s.id),
            emoji: s.item.emoji
        }));
        placeholder = action === "wd" ? "📤 Quel objet retirer du stockage ?" : "🔥 Quel objet détruire ?";
        note = action === "wd"
            ? "📤 **Retirer** : l'objet va dans ton inventaire (15 cases, 8 kg maximum)."
            : "🔥 **Détruire** : l'objet disparaît définitivement du stockage.";
    }

    const { embed, file, page: current } = await storageCard(m.company, { page, note });
    const menu = new StringSelectMenuBuilder()
        .setCustomId(`ent:pick:${action}:${current}`)
        .setPlaceholder(placeholder)
        .addOptions(options);
    return {
        embeds: [embed], files: [file], attachments: [],
        components: [new ActionRowBuilder().addComponents(menu), backButton(current)]
    };
}

// Journal du patron (sans image)
function journalView(discordId, page = 0) {
    const { company } = co.requireBoss(discordId);
    const embed = new EmbedBuilder()
        .setColor(ui.COLORS.company)
        .setTitle(`📜 Journal de ${company.name}`)
        .setDescription(journalText(company.id))
        .setFooter({ text: `${ui.FOOTER} • 15 dernières actions` })
        .setTimestamp();
    return { embeds: [embed], files: [], attachments: [], components: [backButton(page)] };
}

// ---------- Liste des employés (patron) ----------

function employeesEmbed(company) {
    const { text, count } = employeesText(company);
    return new EmbedBuilder()
        .setColor(ui.COLORS.company)
        .setTitle(`👥 Équipe de ${company.name}`)
        .setDescription(text)
        .addFields({ name: "👷 Employés", value: `${count} / ${co.MAX_EMPLOYEES}`, inline: true })
        .setFooter({ text: ui.FOOTER })
        .setTimestamp();
}

// ---------- Vue staff : tout voir sur une entreprise ----------

async function staffView(companyId, { page = 0, tab = "stock" } = {}) {
    const company = co.getCompany(companyId);
    if (!company) throw new co.CompanyError("Cette entreprise n'existe plus.");
    const tabs = new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId(`ent:s:stock:${company.id}:0:tab`).setLabel("Stockage").setEmoji("📦")
            .setStyle(tab === "stock" ? ButtonStyle.Primary : ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId(`ent:s:team:${company.id}:0:tab`).setLabel("Équipe").setEmoji("👥")
            .setStyle(tab === "team" ? ButtonStyle.Primary : ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId(`ent:s:log:${company.id}:0:tab`).setLabel("Journal").setEmoji("📜")
            .setStyle(tab === "log" ? ButtonStyle.Primary : ButtonStyle.Secondary)
    );

    if (tab === "team") {
        const embed = employeesEmbed(company)
            .setTitle(`🔎 ${company.name} — Équipe`)
            .addFields(
                { name: "🆔 Numéro", value: `#${company.id}`, inline: true },
                { name: "📅 Créée", value: `${date(company.created_at)} par <@${company.created_by}>`, inline: true }
            );
        return { embeds: [embed], files: [], attachments: [], components: [tabs] };
    }

    if (tab === "log") {
        const embed = new EmbedBuilder()
            .setColor(ui.COLORS.company)
            .setTitle(`🔎 ${company.name} — Journal`)
            .setDescription(journalText(company.id, 25))
            .setFooter({ text: `${ui.FOOTER} • 25 dernières actions` })
            .setTimestamp();
        return { embeds: [embed], files: [], attachments: [], components: [tabs] };
    }

    const { embed, file, data, page: current } = await storageCard(company, {
        page,
        title: `🔎 ${company.name} — Stockage (#${company.id})`,
        note: stockList(company.id)
    });
    const nav = new ActionRowBuilder().addComponents(
        ...pageButtons(`ent:s:stock:${company.id}`, current, data.slots)
    );
    return { embeds: [embed], files: [file], attachments: [], components: [tabs, nav] };
}

// Liste texte complète du stock (le staff voit tout, même au-delà de 20 cases)
function stockList(companyId) {
    const stock = co.getStock(companyId);
    if (!stock.length) return "📦 Le stockage est vide.";
    let out = "📋 **Contenu complet :**\n";
    for (const s of stock) {
        const line = `${s.item.emoji} ${qtyText(s.item, s.quantity)} — ${inv.formatWeight(inv.rowWeight(s.item_id, s.quantity))}\n`;
        if (out.length + line.length > 3900) { out += "…"; break; }
        out += line;
    }
    return out;
}

module.exports = { IMAGE, who, qtyText, mainView, pickView, journalView, employeesEmbed, staffView, storageCard };
