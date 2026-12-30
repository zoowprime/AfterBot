// =========================================
// CARTES FIXES DU DISCORD
// -----------------------------------------
// homeMessage  : la carte du salon d'accueil (prochaine session, joueurs en ville, boutons)
// guideCard    : la réponse privée à « Par où je commence ? », selon le joueur
// poleMessage  : la carte du salon « retours » de chaque pôle (plainte en privé, copatron)
// refreshCards : envoie ou corrige ces cartes, seulement quand leur contenu change
// Boutons : « home_… » et « pole_… » (voir src/events/organisationInteractions.js)
// =========================================

const {
    ActionRowBuilder, AttachmentBuilder, ButtonBuilder, ButtonStyle, ContainerBuilder,
    MessageFlags, StringSelectMenuBuilder
} = require("discord.js");
const crypto = require("crypto");
const { db } = require("../database/db");
const ui = require("../utils/embeds");
const inv = require("../inventory/inventory");
const company = require("../company/company");
const presence = require("../session/presence");
require("../planning/store"); // crée la table des sessions
const { button } = require("../tickets/view");
const { ruleBanner } = require("../visuals/banners");
const store = require("./store");
const roles = require("./roles");
const { LAYOUT, POLES } = require("./layout");
const { channelOf } = require("./organizer");
const { wikiUrl } = require("../rules/retire");

const VIOLET = 0xA45CFF;
const UNKNOWN_MESSAGE = 10008;

const specs = new Map(LAYOUT.flatMap((c) => c.channels).map((c) => [c.key, c]));
const place = (guild, key) => channelOf(guild, specs.get(key));
const mention = (guild, key, fallback) => { const c = place(guild, key); return c ? `<#${c.id}>` : fallback; };

function linkTo(guild, key, label, emoji) {
    const channel = place(guild, key);
    return channel && new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel(label).setEmoji(emoji)
        .setURL(`https://discord.com/channels/${guild.id}/${channel.id}`);
}

const nextSession = (now) => db.prepare("SELECT * FROM planned_sessions WHERE status = 'open' AND message_id IS NOT NULL AND starts_at > ? ORDER BY starts_at LIMIT 1").get(now) || null;

// ---------- Accueil ----------

function homeText(guild, now) {
    const session = nextSession(now);
    const inCity = presence.activeIds().length;
    return [
        "## 🌴 Bienvenue à After Story",
        "Ta nouvelle vie commence ici. Clique sur **Par où je commence ?** : la réponse est faite pour toi, et toi seul la vois.",
        "",
        session
            ? `📅 **Prochaine session** : <t:${Math.floor(session.starts_at / 1000)}:F> dans <#${session.channel_id}>`
            : "📅 **Prochaine session** : pas encore annoncée",
        `🎮 **En ville** : ${inCity ? `${inCity} joueur${inCity > 1 ? "s" : ""}` : "personne pour l'instant"}`
    ].join("\n");
}

const once = new Map();
function banner(key, look) {
    if (!once.has(key)) once.set(key, ruleBanner(look).catch((error) => { once.delete(key); throw error; }));
    return once.get(key);
}

async function withBanner(name, look, box) {
    const picture = await banner(name, look).catch((error) => {
        console.error("Bandeau impossible :", error);
        return null;
    });
    const card = new ContainerBuilder().setAccentColor(parseInt(look.color.slice(1), 16));
    if (picture) card.addMediaGalleryComponents(ui.image(`${name}.jpg`, look.title));
    box(card);
    return {
        components: [card],
        files: picture ? [new AttachmentBuilder(picture, { name: `${name}.jpg` })] : [],
        flags: MessageFlags.IsComponentsV2,
        allowedMentions: { parse: [] }
    };
}

function homeMessage(guild, now = Date.now()) {
    const url = ui.panelUrl(guild.client.config.api?.phoneUrl);
    const wiki = wikiUrl(guild.client.config.api?.phoneUrl);
    const links = [wiki && new ButtonBuilder().setStyle(ButtonStyle.Link).setLabel("Règlement").setEmoji("📖").setURL(wiki), linkTo(guild, "tickets", "Tickets", "🎫"), linkTo(guild, "sessions", "Sessions", "📅"), url && ui.panelButton(url)].filter(Boolean);
    return withBanner("accueil", { scene: 4, color: "#A45CFF", kicker: "ACCUEIL", title: "Ta nouvelle vie" }, (card) => {
        card.addTextDisplayComponents(ui.text(homeText(guild, now)))
            .addActionRowComponents(new ActionRowBuilder().addComponents(button("home_start", "Par où je commence ?", "🧭", ButtonStyle.Primary)));
        if (links.length) card.addActionRowComponents(new ActionRowBuilder().addComponents(links));
    });
}

// ---------- « Par où je commence ? » ----------

function guideCard(member, now = Date.now()) {
    const { guild } = member;
    const id = member.id;
    const mine = member.roles.cache;
    const tick = (ok, text) => `${ok ? "✅" : "⬜"} ${text}`;
    const lines = [];
    let title;

    if (mine.has(guild.client.config.roles.whitelist)) {
        const character = inv.getCharacter(id);
        const session = nextSession(now);
        title = character ? `🧭 Te revoilà, ${inv.fullName(character)}` : "🧭 Bienvenue en ville";
        lines.push(
            tick(true, "Whitelist obtenue"),
            tick(character, character ? "Personnage créé" : "Crée ton personnage sur le panel : ton téléphone arrive tout seul"),
            tick(presence.isActive(id, now), "Quand tu entres en jeu, clique sur « Je suis en jeu » dans le panel"),
            "",
            session
                ? `📅 Prochaine session : <t:${Math.floor(session.starts_at / 1000)}:F>. Vote dans <#${session.channel_id}>.`
                : `📅 Les sessions sont annoncées dans ${mention(guild, "sessions", "le salon des sessions")}.`,
            `🎫 Une question, un souci ? ${mention(guild, "tickets", "Ouvre un ticket")}.`
        );
        const own = POLES.filter((p) => mine.some((role) => Object.keys(p.rights).some((key) => store.get(`role:${key}`) === role.id)));
        for (const p of own) {
            lines.push("", `**${p.name}**`, `Infos du staff : ${mention(guild, `${p.key}Infos`, "bientôt")} • Réunions : ${mention(guild, `${p.key}Reunions`, "bientôt")} • Retours : ${mention(guild, `${p.key}Retours`, "bientôt")}`);
        }
    } else {
        title = "🧭 Tes premiers pas";
        const wiki = wikiUrl(guild.client.config.api?.phoneUrl);
        lines.push(
            `**1.** Lis la mentalité et le règlement ${wiki ? `dans [le wiki du panel](${wiki})` : "dans le wiki du panel"}.`,
            `**2.** Découvre l'histoire de la ville : ${mention(guild, "lore", "le lore")}.`,
            "**3.** Remplis ta candidature sur le panel : toi, puis ton personnage. Le staff te répond en message privé.",
            `**4.** Candidature acceptée ? Rejoins ${mention(guild, "attenteEntretien", "le vocal d'attente")} : un membre du staff vient te chercher pour ton entretien.`,
            "",
            "Une fois whitelisté, la ville s'ouvre à toi.",
            `🎫 Une question avant de te lancer ? ${mention(guild, "tickets", "Ouvre un ticket")}.`
        );
    }
    return ui.card({ title, description: lines.join("\n") });
}

// ---------- Pôles ----------

const POLE_LOOKS = {
    illegal: { scene: 3, color: "#FF4D8D", kicker: "PÔLE ILLÉGAL", title: "Chefs et co-chefs" },
    companies: { scene: 5, color: "#F5A524", kicker: "PÔLE ENTREPRISES", title: "Patrons et copatrons" },
    police: { scene: 2, color: "#4C8DFF", kicker: "PÔLE POLICE", title: "Direction du VDPD" }
};

function poleMessage(guild, key) {
    return withBanner(`pole-${key}`, POLE_LOOKS[key], (card) => {
        const buttons = [button("ticket_open:plainte", "Plainte en privé", "⚖️", ButtonStyle.Danger)];
        if (key === "companies") buttons.push(button("pole_copatron", "Nommer mon copatron", "🤝"));
        card.addTextDisplayComponents(ui.text(
            "### 💬 Vos retours au staff\n" +
            "Écrivez ici vos idées et vos retours : tout le pôle peut les lire.\n" +
            "**Une plainte ?** Utilisez le bouton. Elle ouvre un ticket que seuls vous et le staff voyez."
        )).addActionRowComponents(new ActionRowBuilder().addComponents(buttons));
    });
}

const COPATRON_NONE = "aucun";

// Choix du copatron parmi les employés de l'entreprise (25 au plus : limite de Discord)
async function copatronPicker(bossId) {
    const mine = roles.businessOf(bossId);
    if (!mine) return ui.toMessage(ui.error("Ce bouton est réservé aux patrons d'entreprise.", "❌ Pas d'entreprise"));
    const current = roles.copatronOf(mine.id);
    const employees = company.getEmployees(mine.id).slice(0, 24);
    if (!employees.length) return ui.toMessage(ui.warning("🤝 Personne à nommer", `**${mine.name}** n'a pas encore d'employé. Recrute sur le panel, puis reviens ici.`));
    const message = await ui.toMessage(ui.info(`🤝 Copatron de ${mine.name}`, "Choisis un de tes employés. Il aura accès au pôle entreprises dans la minute."));
    message.components.push(new ActionRowBuilder().addComponents(new StringSelectMenuBuilder()
        .setCustomId("pole_copatron_pick")
        .setPlaceholder("Ton copatron")
        .addOptions([
            ...employees.map((e) => ({ label: (company.nameOf(e.discord_id) || "Sans nom").slice(0, 100), value: e.discord_id, default: e.discord_id === current })),
            { label: "Aucun copatron", value: COPATRON_NONE, default: false }
        ])));
    return message;
}

// ---------- Envoi et mise à jour ----------

async function refreshCard(guild, channelKey, message, version) {
    const channel = place(guild, channelKey);
    if (!channel) return;
    const key = `message:${channelKey}`;
    const [savedChannel, savedId, savedVersion] = (store.get(key) || "").split(":");
    if (savedId && savedChannel === channel.id) {
        if (savedVersion === version) return;
        try {
            // attachments vide : l'image renvoyée remplace l'ancienne
            await channel.messages.edit(savedId, { ...await message(), attachments: [] });
            store.set(key, `${channel.id}:${savedId}:${version}`);
            return;
        } catch (error) {
            if (error.code !== UNKNOWN_MESSAGE) throw error; // carte supprimée : on la renvoie
        }
    }
    const sent = await channel.send(await message());
    store.set(key, `${channel.id}:${sent.id}:${version}`);
}

const versionOf = (payload) => crypto.createHash("sha1").update(JSON.stringify(payload.components.map((c) => c.toJSON()))).digest("hex").slice(0, 10);

async function refreshCards(guild, now = Date.now()) {
    const cards = [["accueil", () => homeMessage(guild, now)], ...POLES.map((p) => [`${p.key}Retours`, () => poleMessage(guild, p.key)])];
    for (const [key, make] of cards) {
        try {
            const payload = await make();
            await refreshCard(guild, key, async () => payload, versionOf(payload));
        } catch (error) {
            console.error(`❌ Carte « ${key} » impossible à publier :`, error.message);
        }
    }
}

module.exports = { COPATRON_NONE, homeMessage, guideCard, poleMessage, copatronPicker, refreshCards };
