// =========================================
// SECTEURS D'ACTIVITÉ — choisis par le staff à la création d'une entreprise
// -----------------------------------------
// Un secteur débloque des outils de travail en plus de l'équipe et du stock.
//   ""         : entreprise classique (équipe, stock, candidatures)
//   "hospital" : Hôpital (postes médicaux, licences, patients, pharmacie,
//                bloc opératoire) : voir src/hospital/
//   "farm"     : Ferme (compostage → engrais, cultures, élevage) : voir src/farm/
//   "metallurgy" : Métallurgie (récolte, traitement, fonte, caisses) : voir src/metal/
//   "fastfood" : Fast Food (cuissons, comptoir, burgers, menus) : voir src/fastfood/
//   "taxi"     : Rydeme (courses à la distance, chauffeurs, classement) : voir src/taxi/
//   les autres : pour l'instant comme une entreprise classique (nom du
//                secteur affiché partout) ; leurs outils viendront plus tard.
// unique : une seule entreprise de ce secteur en ville (institutions, Rydeme).
// icon   : nom de l'icône du panel (src/panel/icons.jsx côté AfterPhone).
// Pour ajouter un secteur : une ligne ici, puis son module.
// =========================================

const SECTORS = [
    {
        id: "hospital",
        name: "Hôpital",
        emoji: "🏥",
        icon: "medical",
        unique: true,
        description: "Institution de santé : postes médicaux, licences d'exercer, patients, pharmacie et bloc opératoire.",
        activity: "Urgences, consultations, hospitalisation et chirurgie."
    },
    {
        id: "government",
        name: "Gouvernement de Leonida",
        emoji: "🏛️",
        icon: "gavel",
        unique: true,
        description: "Institution d'État : lois, licences d'entreprise, certificats médicaux et trésor public. Outils dans la tablette.",
        activity: "Administration de l'État de Leonida."
    },
    {
        id: "police",
        name: "Vice Dale Police Department",
        emoji: "🚓",
        icon: "shield",
        unique: true,
        description: "Forces de l'ordre de Vice Dale : patrouilles, enquêtes, cellule et maintien de l'ordre. Outils dans la tablette du VDPD.",
        activity: "Police de Vice Dale."
    },
    {
        id: "justice",
        name: "Cour de justice de Leonida",
        emoji: "⚖️",
        icon: "gavel",
        unique: true,
        description: "Le tribunal : juges, procureurs et greffiers. Plaintes, audiences, jugements, mandats et barreau. Outils dans la tablette.",
        activity: "Tribunal de Leonida : plaintes, audiences et jugements."
    },
    {
        id: "bank",
        name: "Banque Winchester",
        emoji: "🏦",
        icon: "bank",
        unique: true,
        description: "La banque de la ville : clients, crédits, formules et banquiers. Outils dans l'onglet « Banque » de l'entreprise.",
        activity: "Comptes, cartes, crédits et services aux entreprises."
    },
    {
        id: "farm",
        name: "Ferme",
        emoji: "🚜",
        icon: "leaf",
        description: "Fournisseur agricole : engrais, graines, fumier, cultures pour les fast-foods, élevage. Outils dans l'onglet « Ferme ».",
        activity: "Production agricole : engrais, graines, fruits et légumes."
    },
    {
        id: "metallurgy",
        name: "Métallurgie",
        emoji: "🏭",
        icon: "anvil",
        description: "Récolte de minerai, traitement et fonte : pièces d'armes et outils de garage, vendus à l'unité ou en caisses. Outils dans l'onglet « Atelier ».",
        activity: "Fonderie : pièces métalliques et outillage."
    },
    {
        id: "liquor",
        name: "Liquor",
        emoji: "🍾",
        icon: "bottle",
        description: "Magasin d'alcools et de boissons.",
        activity: "Vente d'alcools et de boissons."
    },
    {
        id: "store247",
        name: "Alimentation 24/7",
        emoji: "🛒",
        icon: "bag",
        description: "Supérette ouverte jour et nuit : nourriture, boissons, produits du quotidien.",
        activity: "Supérette ouverte 24 h/24."
    },
    {
        id: "fastfood",
        name: "Fast Food",
        emoji: "🍔",
        icon: "food",
        description: "Restauration rapide : cuissons, burgers et menus, avec les produits des fermes. Outils dans l'onglet « Cuisine ».",
        activity: "Burgers, frites et menus à emporter."
    },
    {
        id: "gunshop",
        name: "Armurerie",
        emoji: "🔫",
        icon: "target",
        description: "Vente d'armes et de munitions autorisées.",
        activity: "Vente d'armes et de munitions."
    },
    {
        id: "garage",
        name: "Garage",
        emoji: "🔧",
        icon: "wrench",
        description: "Réparation, entretien et dépannage de véhicules.",
        activity: "Réparation et entretien de véhicules."
    },
    {
        id: "dealership",
        name: "Concessionnaire",
        emoji: "🚗",
        icon: "car",
        description: "Vente de véhicules : catalogue public, parc, commandes et cartes grises. Outils dans l'onglet « Concession ».",
        activity: "Vente de véhicules."
    },
    {
        id: "realestate",
        name: "Agence Immobilière",
        emoji: "🏠",
        icon: "key",
        description: "Vente et location de biens, clés et serrures. Les biens s'achètent au gouvernement. Outils dans l'onglet « Agence ».",
        activity: "Vente et location de biens immobiliers."
    },
    {
        id: "lawfirm",
        name: "Cabinet d'avocats",
        emoji: "💼",
        icon: "briefcase",
        description: "Avocats inscrits au barreau : défense des accusés, plaintes, gardes à vue et conseils. Outils dans la tablette.",
        activity: "Défense, conseil et plaintes."
    },
    {
        id: "taxi",
        name: "Rydeme",
        emoji: "🚕",
        icon: "taxi",
        unique: true,
        description: "La compagnie de taxi de Leonida : courses commandées sur l'app Rydeme, prix selon les kilomètres, classement des chauffeurs. Outils dans la tablette.",
        activity: "Courses en voiture dans tout Leonida, à commander sur l'app Rydeme."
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
