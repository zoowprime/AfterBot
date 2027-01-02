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
// Menottes et cellule (src/police/custody.js) ferment le RP de la même façon :
//   en cellule  tout, sauf JAIL_OPEN, jusqu'à la fin du temps choisi par l'agent (code in_jail)
//   menotté     le téléphone et toutes les actions, sauf CUFF_OPEN ; le panel reste lisible (code cuffed)
//   dans le coma  comme menotté, sauf COMA_OPEN : répondre à une fouille ou à une opération (code coma)
// Le verrou est posé dans panelAuth et auth (src/api/server.js).
// =========================================

const presence = require("../session/presence");
const custody = require("../police/custody");
const coma = require("../hospital/coma");

const OPEN = [
    // Panel : profil, pointage, création du personnage et ses papiers, Memoji, icônes, carte de Leonida, onglet Staff
    "/api/panel/me",
    "/api/panel/session",
    "/api/panel/character",
    "/api/panel/memoji",
    "/api/panel/icons",
    // Page « Mes papiers » de l'accueil. Pas tout /documents : cartes grises et licences sont dans l'inventaire
    "/api/panel/documents/carte_identite",
    "/api/panel/documents/permis",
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

const JAIL_OPEN = ["/api/panel/me", "/api/panel/session", "/api/panel/icons", "/api/panel/staff", "/api/me", "/api/live", "/api/panel/justice/custody"];
const CUFF_OPEN = ["/api/panel/rp/messages", "/api/panel/invoices", "/api/panel/police/trace", "/api/panel/received"];
const COMA_OPEN = [...CUFF_OPEN, "/api/panel/theatre"];
const FRISK_ANSWER = /^\/api\/panel\/frisk\/\d+\/(accept|decline|close)$/;

const pathOf = (req) => String(req.originalUrl || req.url || "").split("?")[0]
    // Téléphone d'un autre joueur : /api/p/<n° d'appareil>/… ; AfterPad : /api/t/<n°>/… (voir server.js)
    .replace(/^\/api\/[pt]\/\d+\//, "/api/");
const within = (list, path) => list.some((p) => path === p || path.startsWith(`${p}/`));
const isOpen = (path) => within(OPEN, path);

// Réponse à donner si le joueur est en cellule ou menotté, sinon null
function heldBack(req, path, discordId) {
    const jail = custody.jailOf(discordId);
    if (jail) return within(JAIL_OPEN, path) ? null : { error: "Tu es en cellule : ton panel est bloqué jusqu'à ta libération.", code: "in_jail", endsAt: jail.ends_at };
    if (isOpen(path) || (path.startsWith("/api/panel/") && req.method === "GET")) return null;
    if (custody.cuffsOf(discordId) && !within(CUFF_OPEN, path)) return { error: "Tu es menotté : tu ne peux rien faire pour l'instant.", code: "cuffed" };
    if (coma.activeOf(discordId) && !within(COMA_OPEN, path) && !FRISK_ANSWER.test(path)) {
        return { error: "Tu es dans le coma : attends les médecins.", code: "coma" };
    }
    return null;
}

// true si la requête peut passer ; sinon répond 423 et renvoie false
// Mode test du staff (src/illegal/illegal.js) : la tablette s'ouvre aussi hors session
const testOpen = (path, discordId) => (path === "/api/panel/illegal" || path.startsWith("/api/panel/illegal/"))
    && require("../illegal/illegal").isTest(discordId);

function allow(req, res, discordId) {
    const path = pathOf(req);
    const held = heldBack(req, path, discordId);
    if (held) {
        res.status(423).json(held);
        return false;
    }
    if (isOpen(path) || presence.isActive(discordId) || testOpen(path, discordId)) return true;
    res.status(423).json(NOT_IN_SESSION);
    return false;
}

module.exports = { OPEN, NOT_IN_SESSION, isOpen, allow };
