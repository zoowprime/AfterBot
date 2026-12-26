// =========================================
// MÉTALLURGIE — filons, traitement, recettes de fonte et caisses
// -----------------------------------------
//   VEINS    ce qu'on récolte (récolte)
//   REFINE   minerai → métal traité (traitement)
//   RECIPES  métal traité → objet au choix (fonte), coût pour UNE pièce
//   PACKS    objets du stockage → un kit ou une caisse (assemblage)
// Le contenu des caisses qui s'ouvrent est dans le catalogue (use.content) :
// l'assemblage demande exactement ce que l'ouverture rend.
// Les prix sont des prix conseillés de départ (factures), modifiables par le staff.
// =========================================

const { getItem } = require("../inventory/catalogue");

const COAL = "charbon";

const VEINS = [
    { id: "fer", name: "Filon de fer", item: "minerai_fer", coal: true },
    { id: "cuivre", name: "Filon de cuivre", item: "minerai_cuivre", coal: true },
    { id: "charbon", name: "Veine de charbon", item: COAL, coal: false }
];

const REFINE = [
    { id: "fer", name: "Fer", from: "minerai_fer", to: "fer_traite" },
    { id: "cuivre", name: "Cuivre", from: "minerai_cuivre", to: "cuivre_traite" }
];

const fe = (n) => ["fer_traite", n];
const cu = (n) => ["cuivre_traite", n];
const coal = (n) => [COAL, n];

const RECIPES = [
    { id: "carcasse_pistolet", group: "Pièces d'armes", cost: [fe(3), coal(1)] },
    { id: "carcasse_smg", group: "Pièces d'armes", cost: [fe(4), coal(1)] },
    { id: "carcasse_pompe", group: "Pièces d'armes", cost: [fe(5), coal(1)] },
    { id: "carcasse_fusil", group: "Pièces d'armes", cost: [fe(6), coal(1)] },
    { id: "canon_court", group: "Pièces d'armes", cost: [fe(2), coal(1)] },
    { id: "canon_lisse", group: "Pièces d'armes", cost: [fe(3), coal(1)] },
    { id: "canon_long", group: "Pièces d'armes", cost: [fe(4), coal(1)] },
    { id: "mecanisme_arme", group: "Pièces d'armes", cost: [fe(2), cu(1), coal(1)] },
    { id: "lunette", group: "Pièces d'armes", cost: [fe(1), cu(3), coal(1)] },
    { id: "douilles", group: "Pièces d'armes", cost: [cu(2), coal(1)] },
    { id: "jeu_cles", group: "Outils de garage", cost: [fe(3), coal(1)] },
    { id: "tournevis", group: "Outils de garage", cost: [fe(1), coal(1)] },
    { id: "boulonnerie", group: "Outils de garage", cost: [fe(1), coal(1)] },
    { id: "cric", group: "Outils de garage", cost: [fe(5), coal(1)] },
    { id: "cle_choc", group: "Outils de garage", cost: [fe(3), cu(2), coal(1)] },
    { id: "pistolet_peinture", group: "Outils de garage", cost: [fe(2), cu(1), coal(1)] },
    { id: "perceuse", group: "Outils de garage", cost: [fe(4), cu(2), coal(1)] },
    { id: "cle_vierge", group: "Serrurerie", cost: [cu(1), coal(1)] },
    { id: "serrure", group: "Serrurerie", cost: [fe(2), cu(1), coal(1)] },
    { id: "menottes", group: "Serrurerie", cost: [fe(2), coal(1)] }
];

const contentOf = (id) => getItem(id).use.content;
const PACKS = [
    { id: "kit_reparation", group: "Garage", cost: [["jeu_cles", 1], ["tournevis", 1], ["boulonnerie", 1]] },
    { id: "kit_custom", group: "Garage", cost: [["cle_choc", 1], ["pistolet_peinture", 1], ["boulonnerie", 1]] },
    { id: "caisse_garage", group: "Garage", cost: contentOf("caisse_garage") },
    { id: "poudre", group: "Armurerie", cost: [coal(3)] },
    { id: "caisse_pistolet", group: "Armurerie", cost: contentOf("caisse_pistolet") },
    { id: "caisse_smg", group: "Armurerie", cost: contentOf("caisse_smg") },
    { id: "caisse_pompe", group: "Armurerie", cost: contentOf("caisse_pompe") },
    { id: "caisse_fusil", group: "Armurerie", cost: contentOf("caisse_fusil") },
    { id: "caisse_precision", group: "Armurerie", cost: contentOf("caisse_precision") },
    { id: "caisse_munitions", group: "Armurerie", cost: contentOf("caisse_munitions") }
];

// Ce que l'entreprise peut facturer, avec le prix conseillé de départ ($ l'unité).
// Cet ordre est celui de la liste des factures : les lots d'abord.
const PRICES = {
    kit_reparation: 280, kit_custom: 600, caisse_garage: 1100,
    caisse_pistolet: 3500, caisse_smg: 4100, caisse_pompe: 4500, caisse_fusil: 6500, caisse_precision: 3700, caisse_munitions: 380, poudre: 55,
    jeu_cles: 150, tournevis: 60, boulonnerie: 50, cric: 250, cle_choc: 300, pistolet_peinture: 220, perceuse: 450,
    cle_vierge: 60, serrure: 150, menottes: 120,
    carcasse_pistolet: 550, carcasse_smg: 1100, carcasse_pompe: 1400, carcasse_fusil: 1850,
    canon_court: 280, canon_lisse: 550, canon_long: 750, mecanisme_arme: 370, lunette: 850, douilles: 75,
    minerai_fer: 10, minerai_cuivre: 12, charbon: 8, fer_traite: 30, cuivre_traite: 35
};

// Ordre d'affichage du stockage de l'atelier
const MATERIALS = ["minerai_fer", "minerai_cuivre", COAL, "fer_traite", "cuivre_traite"];

module.exports = { COAL, VEINS, REFINE, RECIPES, PACKS, PRICES, MATERIALS };
