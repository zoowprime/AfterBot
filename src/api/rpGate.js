// =========================================
// VERROU RP — « Tu dois être en jeu »
// -----------------------------------------
// Règle de Lenzo : tant que le joueur n'a pas pointé « Je suis en jeu »
// (src/session/presence.js), tout le RP est fermé côté serveur :
// inventaire, téléphone, Métiers (service, hôpital, banque), Actions
// (ATM, carte)…
//
// Tout est fermé PAR DÉFAUT : une nouvelle adresse du panel ou du
// téléphone est verrouillée automatiquement. Seules les adresses de la
// liste OPEN ci-dessous restent ouvertes hors session.
// Le verrou est posé dans panelAuth et auth (src/api/server.js).
// =========================================

const presence = require("../session/presence");

const OPEN = [
    // Panel : profil, pointage, création du personnage, Memoji, icônes, carte de Leonida, onglet Staff
    "/api/panel/me",
    "/api/panel/session",
    "/api/panel/character",
    "/api/panel/memoji",
    "/api/panel/icons",
    "/api/panel/map",
    "/api/panel/staff",
    // Téléphone : profil et temps réel (pour se déverrouiller tout seul au pointage)
    "/api/me",
    "/api/live"
];

const NOT_IN_SESSION = {
    error: "Tu n'es pas en jeu. Clique sur « Je suis en jeu » dans l'accueil du panel pour débloquer le RP.",
    code: "not_in_session"
};

const pathOf = (req) => String(req.originalUrl || req.url || "").split("?")[0]
    // Téléphone d'un autre joueur : /api/p/<n° d'appareil>/… (voir server.js)
    .replace(/^\/api\/p\/\d+\//, "/api/");
const isOpen = (path) => OPEN.some((p) => path === p || path.startsWith(`${p}/`));

// true si la requête peut passer ; sinon répond 423 et renvoie false
// Mode test du staff (src/illegal/illegal.js) : la tablette s'ouvre aussi hors session
const testOpen = (path, discordId) => (path === "/api/panel/illegal" || path.startsWith("/api/panel/illegal/"))
    && require("../illegal/illegal").isTest(discordId);

function allow(req, res, discordId) {
    const path = pathOf(req);
    if (isOpen(path) || presence.isActive(discordId) || testOpen(path, discordId)) return true;
    res.status(423).json(NOT_IN_SESSION);
    return false;
}

module.exports = { OPEN, NOT_IN_SESSION, isOpen, allow };
