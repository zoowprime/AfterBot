require("dotenv").config();

const config = {
    discord: {
        token: process.env.DISCORD_TOKEN,
        clientId: process.env.CLIENT_ID,
        guildId: process.env.GUILD_ID
    },

    roles: {
        admin: process.env.ROLE_ADMIN,
        respStaff: process.env.ROLE_RESP_STAFF,
        moderateur: process.env.ROLE_MODERATEUR,
        // Peut annoncer une session avec /session, en plus du staff
        gerantSession: process.env.ROLE_GERANT_SESSION || "1585801853835157674",
        recruteur: process.env.ROLE_RECRUTEUR,
        arrivant: process.env.ROLE_ARRIVANT,
        oralEnCours: process.env.ROLE_ORAL_EN_COURS,
        // Donné quand le staff accepte une candidature, retiré à l'entrée en entretien
        candidatureValidee: process.env.ROLE_CANDIDATURE_VALIDEE || "1587878816402120815",
        whitelist: process.env.ROLE_WHITELIST,
        warn1: process.env.ROLE_WARN_1,
        warn2: process.env.ROLE_WARN_2,
        nitroBooster: process.env.ROLE_NITRO_BOOSTER
    },

    // Serveur du téléphone (AfterPhone)
    api: {
        port: Number(process.env.PORT || process.env.API_PORT || 3001),
        // Adresse publique du téléphone (dev : Vite ; prod : site Render)
        phoneUrl: (process.env.PHONE_URL || "http://localhost:5173").replace(/\/+$/, ""),
        clientSecret: process.env.CLIENT_SECRET
    },

    channels: {
        logs: process.env.CHANNEL_LOGS_ID,
        // Salon des logs de la Banque Winchester (sinon : salon de logs staff)
        bankLogs: process.env.CHANNEL_BANK_LOGS_ID,
        tickets: process.env.CHANNEL_TICKETS_ID,
        // Salon des patch notes automatiques (voir patchnotes/LISEZMOI.md)
        patchNotes: process.env.CHANNEL_PATCH_NOTES_ID || "1585520708367290408",
        // Salon des arrivées et des départs
        welcome: process.env.CHANNEL_WELCOME_ID || "1570252867632111628",
        // Salon des annonces de /wl (sinon : le salon du serveur nommé « whitelist »)
        whitelist: process.env.CHANNEL_WHITELIST_ID,
        // Salon des spoilers (/spoiler)
        spoilers: process.env.CHANNEL_SPOILERS_ID || "1578270756050047058",
        // Conditions pour candidater (src/members/candidatureCard.js)
        candidature: process.env.CHANNEL_CANDIDATURE_ID || "1575646354221305960",
        // Message du bot qui renvoie vers le règlement, dans le wiki du panel
        wiki: process.env.CHANNEL_WIKI_ID || "1587887479510532136",
        // Forum de l'ancien règlement : le bot en retire ses anciens posts
        rules: process.env.CHANNEL_RULES_ID || "1585706801024733306"
    },

    ticketCategories: {
        open: process.env.CATEGORY_TICKETS_OPEN_ID,
        closed: process.env.CATEGORY_TICKETS_CLOSE_ID
    },

    voiceChannels: {
        entretien: [
            process.env.VOICE_ENTRETIEN_1,
            process.env.VOICE_ENTRETIEN_2,
            process.env.VOICE_ENTRETIEN_3
        ].filter(Boolean)
    }
};

module.exports = config;