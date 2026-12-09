// =========================================
// ILLÉGAL — les business et leurs recettes
// -----------------------------------------
// Le gérant illégal attribue UN business à une faction depuis sa tablette.
// Chaque business a ses recettes : ce qu'il faut (pièces / matières commandées
// au gérant), ce que ça donne, et les conditions (lieu à posséder, membres en jeu).
// Tous les membres de la faction voient les recettes de LEUR business.
// Les quantités sont des valeurs de départ, à ajuster avec le staff (économie en cours).
// La fabrication elle-même (lieux, mini-jeux) arrive dans une étape suivante.
//
// Pour ajouter un business : copie un bloc. Pour une recette : copie une ligne de recipes.
//   inputs / outputs : [itemId, quantité] (objets de src/inventory/catalogue.js)
//   place            : lieu à posséder (système des lieux : étape fabrication)
//   members          : membres de la faction en jeu au minimum
// =========================================

const { getItem } = require("../inventory/catalogue");

const BUSINESSES = [
    {
        id: "weapons",
        name: "Armes",
        icon: "target",
        summary: "Assembler des armes et des munitions à partir de pièces détachées.",
        recipes: [
            { id: "pistol", name: "Pistolet Klose K17", inputs: [["carcasse_pistolet", 1], ["canon_court", 1], ["mecanisme_arme", 1]], outputs: [["klose_k17", 1]], place: "Atelier clandestin", members: 2 },
            { id: "rifle", name: "Fusil Duke 556", inputs: [["carcasse_fusil", 1], ["canon_long", 1], ["mecanisme_arme", 2]], outputs: [["duke_556", 1]], place: "Atelier clandestin", members: 2 },
            { id: "ammo", name: "Chargeurs", inputs: [["douilles", 1], ["poudre", 1]], outputs: [["chargeur", 3]], place: "Atelier clandestin", members: 1 }
        ]
    },
    {
        id: "drugs",
        name: "Drogue",
        icon: "drop",
        summary: "Cultiver, extraire et conditionner des stupéfiants.",
        recipes: [
            { id: "weed", name: "Weed", inputs: [["graines_cannabis", 3], ["engrais", 1], ["sachets_vides", 1]], outputs: [["pochon_weed", 10]], place: "Serre", members: 1 },
            { id: "coke_pure", name: "Cocaïne pure", inputs: [["feuilles_coca", 5], ["solvant", 1]], outputs: [["cocaine_pure", 5]], place: "Laboratoire", members: 2 },
            { id: "coke_cut", name: "Cocaïne synthétisée", inputs: [["cocaine_pure", 2], ["produit_coupe", 1], ["sachets_vides", 1]], outputs: [["cocaine_coupee", 6]], place: "Laboratoire", members: 2 }
        ]
    }
];

const BY_ID = new Map(BUSINESSES.map((b) => [b.id, b]));
const getBusiness = (id) => BY_ID.get(String(id || "")) || null;

const itemLine = ([id, quantity]) => ({ itemId: id, name: getItem(id)?.name || id, quantity });

// Ce que la tablette affiche (noms des objets au lieu des identifiants)
function businessOut(business) {
    if (!business) return null;
    return {
        id: business.id,
        name: business.name,
        icon: business.icon,
        summary: business.summary,
        recipes: business.recipes.map((r) => ({
            id: r.id, name: r.name, place: r.place, members: r.members,
            inputs: r.inputs.map(itemLine), outputs: r.outputs.map(itemLine)
        }))
    };
}

const businessList = () => BUSINESSES.map((b) => ({ id: b.id, name: b.name, icon: b.icon, summary: b.summary }));

module.exports = { BUSINESSES, getBusiness, businessOut, businessList };
