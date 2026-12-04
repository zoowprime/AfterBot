// =========================================
// CATALOGUE DES OBJETS — la liste de tout ce qui peut exister dans un inventaire
// -----------------------------------------
// Pour ajouter un objet : copie une ligne et change les valeurs.
//   id         : nom court, en minuscules, sans accent ni espace (= nom de l'icône)
//   name       : nom affiché dans la case (court : ~12 caractères)
//   emoji      : affiché dans les menus Discord
//   weight     : poids en GRAMMES (1 kg = 1000)
//   stackable  : true = s'empile dans une seule case (xN) ; false = 1 case par objet
//   use        : ce que fait « Utiliser » (absent = ne s'utilise pas)
//                { kind: "consume", text: "manges" } : retire 1 unité, ex. « Tu manges : Pain »
//                { kind: "show" } : montrer le document à un joueur
//   document   : true = papiers créés par /personnage (ne se donnent pas, ne se jettent pas)
//
// L'icône de chaque objet : assets/inventory/icons/<id>.png (PNG 256×256, fond transparent).
// Sans icône, le bot dessine un rond avec les initiales.
// =========================================

const ITEMS = [
    // ---- Argent ----
    { id: "argent", name: "Argent", emoji: "💵", weight: 0, stackable: true, cash: true },

    // ---- Papiers (créés par /personnage) ----
    { id: "carte_identite", name: "Carte d'identité", emoji: "🪪", weight: 5, stackable: false, document: true, use: { kind: "show" } },
    { id: "permis", name: "Permis", emoji: "🚗", weight: 5, stackable: false, document: true, use: { kind: "show" } },

    // ---- Exemples (à remplacer par ta liste) ----
    { id: "pain", name: "Pain", emoji: "🍞", weight: 250, stackable: true, use: { kind: "consume", text: "manges" } },
    { id: "burger", name: "Burger", emoji: "🍔", weight: 300, stackable: true, use: { kind: "consume", text: "manges" } },
    { id: "eau", name: "Bouteille d'eau", emoji: "💧", weight: 500, stackable: true, use: { kind: "consume", text: "bois" } },
    { id: "soda", name: "Soda", emoji: "🥤", weight: 350, stackable: true, use: { kind: "consume", text: "bois" } },
    { id: "pistolet", name: "Pistolet", emoji: "🔫", weight: 900, stackable: false },
    { id: "lampe_torche", name: "Lampe torche", emoji: "🔦", weight: 300, stackable: false },
    { id: "kit_reparation", name: "Kit réparation", emoji: "🧰", weight: 1500, stackable: false }
];

const BY_ID = new Map(ITEMS.map((item) => [item.id, item]));

function getItem(id) {
    return BY_ID.get(String(id)) || null;
}

module.exports = { ITEMS, getItem };
