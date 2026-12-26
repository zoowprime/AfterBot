// =========================================
// OUTILS COMMUNS DES APPS DU TÉLÉPHONE
// =========================================

const bank = require("../economy/bank");

// Erreur « normale » : le message est montré au joueur
class PhoneError extends Error {
    constructor(message, status = 400) {
        super(message);
        this.status = status;
    }
}

// « 1234 », « 5551234 », « 555-1234 » => « 555-1234 » ; numéro de service (3 chiffres) => tel quel ; sinon null
function normalizeNumber(input) {
    const digits = String(input || "").replace(/\D/g, "");
    if (digits.length === 3 && require("./services").byNumber(digits)) return digits;
    if (digits.length === 4) return `555-${digits}`;
    if (digits.length === 7 && digits.startsWith("555")) return `555-${digits.slice(3)}`;
    return null;
}

// Joueur qui possède ce numéro, ou erreur lisible
function playerByNumber(input) {
    const number = normalizeNumber(input);
    if (!number) throw new PhoneError("Numéro invalide.");
    const player = bank.getPlayerByPhone(number);
    if (!player) throw new PhoneError(`Le ${number} n'est attribué à aucun joueur.`);
    return player;
}

const cleanText = (text, max) => String(text || "").replace(/\r/g, "").trim().slice(0, max);

module.exports = { PhoneError, normalizeNumber, playerByNumber, cleanText };
