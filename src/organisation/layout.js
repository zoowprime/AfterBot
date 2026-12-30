// =========================================
// ORGANISATION DU DISCORD : le plan voulu
// -----------------------------------------
// Tout est décrit ici : catégories, salons, droits et rôles des pôles.
// La commande /ranger-discord compare ce plan au serveur et corrige l'écart.
// id     : salon qui existe déjà (gardé avec ses messages). Sans id : le bot le crée.
// rights : null = droits laissés tels quels ; "synced" = ceux de la catégorie ;
//          sinon { rôle: [autorisés, refusés] }. Les noms de rôles viennent de
//          src/config.js (roles), de ROLES ci-dessous, ou « everyone ».
// =========================================

const { ChannelType } = require("discord.js");

const TEXT = ChannelType.GuildText;
const NEWS = ChannelType.GuildAnnouncement;
const FORUM = ChannelType.GuildForum;
const VOICE = ChannelType.GuildVoice;

// Rôles des pôles. Aucun droit par eux-mêmes : ils ouvrent seulement leur pôle.
// Les rôles de l'illégal n'ont pas de couleur, pour rester discrets dans la liste des membres.
const ROLES = {
    leadPolice: { name: "Lead VDPD", color: 0x4C8DFF },
    coleadPolice: { name: "Co-lead VDPD", color: 0x7FB0FF },
    leadIllegal: { name: "Lead illégal", color: 0 },
    coleadIllegal: { name: "Co-lead illégal", color: 0 },
    owner: { name: "Propriétaire entreprise", color: 0xF5A524 },
    coOwner: { name: "Copatron", color: 0xFFC66B }
};

const WRITE = ["SendMessages", "SendMessagesInThreads", "CreatePublicThreads", "CreatePrivateThreads"];
const SEE = ["ViewChannel", "ReadMessageHistory"];
const TALK = [...SEE, "SendMessages", "SendMessagesInThreads", "AttachFiles", "EmbedLinks"];
const JOIN = ["ViewChannel", "Connect", "Speak", "UseVAD"];

const HIDDEN = [[], ["ViewChannel", "Connect"]];
const EXAM = [[], ["ViewChannel"]];          // caché pendant l'entretien, comme avant
const STAFF_TALK = { respStaff: [TALK, []], moderateur: [TALK, []] };

// Lecture pour tous, écriture pour le staff
const reading = (extra = {}) => ({ everyone: [SEE, WRITE], ...STAFF_TALK, ...extra });

function pole(key, name, roles) {
    const members = (allow, deny = []) => Object.fromEntries(roles.map((r) => [r, [allow, deny]]));
    const staff = { respStaff: [[...TALK, ...JOIN], []], moderateur: [[...TALK, ...JOIN], []] };
    return {
        key, name,
        rights: { everyone: HIDDEN, ...members([...TALK, ...JOIN]), ...staff },
        channels: [
            { key: `${key}Infos`, name: "📌・infos-staff", type: TEXT, topic: "Les informations du staff pour les responsables du pôle.",
                rights: { everyone: HIDDEN, ...members(SEE, WRITE), ...staff } },
            { key: `${key}Reunions`, name: "📅・réunions", type: TEXT, topic: "Dates, ordres du jour et comptes rendus.", rights: "synced" },
            { key: `${key}Retours`, name: "💬・retours", type: TEXT, topic: "Retours et idées, lus par tout le pôle. Pour une plainte, utilise le bouton.", rights: "synced" },
            { key: `${key}Vocal`, name: "🔊・Salle de réunion", type: VOICE, rights: "synced" }
        ]
    };
}

const POLES = [
    pole("illegal", "🔫 PÔLE ILLÉGAL", ["leadIllegal", "coleadIllegal"]),
    pole("companies", "🏢 PÔLE ENTREPRISES", ["owner", "coOwner"]),
    pole("police", "🚔 PÔLE POLICE", ["leadPolice", "coleadPolice"])
];

// Les entretiens : le joueur attend, le staff le déplace. Pendant l'entretien il a le rôle « Oral en cours ».
const RECRUIT = [[...JOIN, "MoveMembers"], []];
const recruiters = { respStaff: RECRUIT, moderateur: RECRUIT, recruteur: RECRUIT };
const interview = { everyone: HIDDEN, oralEnCours: [["ViewChannel", "Speak", "UseVAD"], ["Connect"]], ...recruiters };

// Vocaux du staff : les joueurs ne les voient plus
const staffVoice = { everyone: HIDDEN, respStaff: [JOIN, []], moderateur: [JOIN, []], recruteur: [JOIN, []] };

const LAYOUT = [
    {
        key: "hall", id: "1577925048294047754", name: "🌴 LE HALL", rights: {},
        channels: [
            { key: "accueil", name: "🌴・accueil", type: TEXT, topic: "Par où commencer sur After Story.", rights: reading() },
            { key: "reglement", id: "1585706801024733306", name: "📜・wiki-règlement", type: FORUM, rights: null },
            // Porte les conditions pour candidater : reste visible, et garde son nom
            { key: "candidature", id: "1575646354221305960", type: TEXT, rights: reading({ oralEnCours: EXAM }) },
            { key: "tickets", id: "1575700110803734628", name: "🎫・tickets", type: TEXT, rights: reading({ oralEnCours: EXAM }) },
            { key: "arrivees", id: "1570252867632111628", name: "👋・arrivées", type: TEXT, rights: reading() },
            { key: "lore", id: "1575333948819513565", name: "🏝️・lore", type: TEXT, rights: reading({ oralEnCours: EXAM }) },
            { key: "attenteEntretien", id: "1575645168378445844", name: "🪑・Attente entretien", type: VOICE,
                rights: { everyone: HIDDEN, arrivant: [JOIN, []], ...recruiters } },
            { key: "entretien1", id: "1575639206552801310", name: "🎙️・Entretien 1", type: VOICE, rights: interview },
            { key: "entretien2", id: "1575639311716589708", name: "🎙️・Entretien 2", type: VOICE, rights: interview },
            { key: "entretien3", id: "1575639356079743170", name: "🎙️・Entretien 3", type: VOICE, rights: interview }
        ]
    },
    {
        key: "actu", id: "1574857917205717033", name: "📰 L'ACTU", rights: {},
        channels: [
            { key: "annonces", id: "1574858517024874526", name: "📣・annonces", type: NEWS, rights: reading() },
            { key: "sessions", id: "1577883445101858867", name: "📅・sessions", type: TEXT, rights: reading({ gerantSession: [TALK, []] }) },
            // /wl cherche un salon nommé « whitelist » : garder ce mot seul
            { key: "whitelist", id: "1574858909410140221", name: "🎉・whitelist", type: NEWS, rights: reading() },
            { key: "patchNotes", id: "1585520708367290408", name: "🛠️・patch-notes", type: TEXT, rights: reading({ oralEnCours: EXAM }) },
            { key: "spoilers", id: "1578270756050047058", name: "👀・spoilers", type: TEXT, rights: reading({ oralEnCours: EXAM }) }
        ]
    },
    {
        key: "quartier", id: "1577880529976430622", name: "💬 LE QUARTIER", rights: {},
        channels: [
            { key: "discussion", id: "1577883775315222632", name: "💬・discussion", type: TEXT, rights: "synced" },
            { key: "photos", id: "1577884075392503877", name: "📸・photos-et-clips", type: TEXT, rights: "synced" },
            { key: "suggestions", id: "1577884034695041127", name: "💡・suggestions", type: TEXT, rights: "synced" },
            { key: "salon", name: "🔊・Le salon", type: VOICE, rights: "synced" },
            { key: "attenteStaff", id: "1575668938694463579", name: "🪑・Attente staff", type: VOICE, rights: null }
        ]
    },
    ...POLES,
    {
        key: "staff", id: "1574981394646437999", name: "🛡️ STAFF", rights: null,
        channels: [
            { key: "moderation", id: "1575184806747177052", name: "🛡️・modération", type: TEXT, rights: null },
            { key: "admin", id: "1575184762925097051", name: "👑・admin", type: TEXT, rights: null },
            { key: "logs", id: "1575661922769178655", name: "💻・logs", type: TEXT, rights: null },
            { key: "testBot", id: "1575628856747098173", name: "🤖・test-bot", type: TEXT, rights: null },
            { key: "infosDiscord", id: "1574853473869234300", name: "📮・infos-discord", type: TEXT, rights: null },
            { key: "bureauAdmin", id: "1575668058213720175", name: "🗣️・Bureau admin", type: VOICE,
                rights: { everyone: HIDDEN, respStaff: [JOIN, []], moderateur: [["ViewChannel"], []], recruteur: [["ViewChannel"], []] } },
            { key: "vocalStaff", id: "1575668243928973393", name: "🗣️・Vocal staff", type: VOICE, rights: staffVoice },
            { key: "convocation", id: "1575668346379305080", name: "🚨・Convocation", type: VOICE, rights: staffVoice }
        ]
    },
    // Les salons de ticket gardent leurs propres droits : seul le nom de la catégorie change
    { key: "ticketsOuverts", id: "1574981439286673598", name: "🎫 TICKETS OUVERTS", rights: null, channels: [] },
    { key: "ticketsFermes", id: "1574981473423851610", name: "🗄️ TICKETS FERMÉS", rights: null, channels: [] },
    {
        key: "archives", name: "📦 ARCHIVES", rights: { everyone: HIDDEN, respStaff: [SEE, WRITE], moderateur: [SEE, WRITE] },
        // Gardés avec leurs messages, sous leur ancien nom
        channels: [
            "1574858710793191564", // nos-réseaux
            "1574858819681525881", // recrutement-staff
            "1575185199644549180", // informations (WL)
            "1575185680471167158", // recherche-trame
            "1575185374911660052", // rejoindre-groupe
            "1577885511589306481", // annonces (HRP)
            "1577881396230361200", // information (HRP)
            "1577884157126770789"  // lanceurs
        ].map((id) => ({ key: `archive-${id}`, id, rights: "synced" }))
    }
];

// Suppression demandée par Lenzo le 30/12/2026 : tout ce roleplay se passe sur le panel.
// Identifiants écrits un par un : un salon ajouté depuis n'est jamais supprimé par surprise.
const DOOMED = [
    { id: "1577142410557788290", label: "Vice City Police Department", channels: [
        "1577448355699888283", "1577449051220086937", "1577449510039195709", "1577449836641263797", "1577448928083705887",
        "1577448480480174140", "1577449783809810513", "1577448518933684234", "1577448594921754715", "1577450627469156352",
        "1577450910731337738", "1577450978746175632", "1577451071310405673", "1577451197412016260", "1577451636006060062",
        "1577451710039990482"] },
    { id: "1576871659913347104", label: "Recueil législatif", channels: [
        "1578934140600852611", "1576871865966788688", "1576872139301064724", "1576872622724218973", "1576873880021110885",
        "1576872194611486832", "1576873765625929788", "1576872843696668772", "1576873293456089220", "1576873919837773896",
        "1577170004267245599"] },
    { id: "1578152521141067866", label: "AFTER - RP", channels: [
        "1578152794509283408", "1578152844932939948", "1578153104480796693", "1578153560711893153"] },
    // Catégories vidées par le rangement
    { id: "1574857981475033179", label: "AFTER - WL", channels: [] },
    { id: "1575639105436651530", label: "Entretiens", channels: [] }
];

module.exports = { ROLES, POLES, LAYOUT, DOOMED };
