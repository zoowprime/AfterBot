// =========================================
// THÈMES DES MESSAGES DU BOT
// -----------------------------------------
// Un thème = une couleur, un nom et un fond du panel. Le bandeau est posé
// en haut des messages privés envoyés aux joueurs.
// scene : numéro du fond (assets/fonds, voir scene.js)
// panel : false = pas de bouton « Ouvrir le panel »
// =========================================

const THEMES = {
    after:     { label: "After Story", kicker: "TON ACTUALITÉ", color: 0xA45CFF, scene: 2 },
    session:   { label: "Ta session", kicker: "EN VILLE", color: 0xF5A524, scene: 4 },
    banque:    { label: "Banque Winchester", kicker: "TES FINANCES", color: 0xC9A45C, scene: 2 },
    hopital:   { label: "Hôpital", kicker: "SANTÉ", color: 0x35C9C0, scene: 1 },
    metiers:   { label: "Métiers", kicker: "TON TRAVAIL", color: 0x4C8DFF, scene: 5 },
    commerce:  { label: "Commerce", kicker: "TES ACHATS", color: 0x4CC9F0, scene: 5 },
    logement:  { label: "Immobilier", kicker: "TON LOGEMENT", color: 0xF2A65A, scene: 4 },
    reseau:    { label: "Ton réseau", kicker: "CONFIDENTIEL", color: 0xFF4D8D, scene: 6 },
    whitelist: { label: "Whitelist", kicker: "BIENVENUE", color: 0x3DDC97, scene: 3 },
    spoiler:   { label: "Spoiler", kicker: "EN AVANT-PREMIÈRE", color: 0xFF5FA2, scene: 6 },
    tickets:   { label: "Assistance", kicker: "TICKET", color: 0xA45CFF, scene: 4 },
    sanction:  { label: "Modération", kicker: "SANCTION", color: 0xE5484D, scene: 3, panel: false }
};

module.exports = { THEMES };
