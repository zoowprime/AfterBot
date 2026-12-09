// =========================================
// SECTEURS D'ACTIVITÉ — choisis par le staff à la création d'une entreprise
// -----------------------------------------
// Un secteur débloque des outils de travail en plus de l'équipe et du stock.
//   ""         : entreprise classique (équipe, stock, candidatures)
//   "hospital" : Hôpital (postes médicaux, licences, et plus tard patients,
//                pharmacie, bloc opératoire) : voir src/hospital/
// Pour ajouter un secteur : une ligne ici, puis son module.
// =========================================

const SECTORS = [
    {
        id: "hospital",
        name: "Hôpital",
        emoji: "🏥",
        // Institution d'État : un seul hôpital à la fois en ville
        unique: true,
        description: "Institution de santé : postes médicaux, licences d'exercer, patients, pharmacie et bloc opératoire.",
        activity: "Urgences, consultations, hospitalisation et chirurgie."
    }
];

const BY_ID = new Map(SECTORS.map((s) => [s.id, s]));

function getSector(id) {
    return BY_ID.get(String(id || "")) || null;
}

function sectorLabel(id) {
    return getSector(id)?.name || "Entreprise classique";
}

module.exports = { SECTORS, getSector, sectorLabel };
