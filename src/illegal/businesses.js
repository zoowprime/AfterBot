// =========================================
// ILLÉGAL — les business et leurs recettes
// -----------------------------------------
// Le gérant illégal attribue UN business à une faction depuis sa tablette.
// Le marché est réparti entre plusieurs groupes (règle de Lenzo) :
//   Armes légères  pistolets, mitraillettes à une main (+ chargeurs)
//   Armes lourdes  fusils à pompe, fusils d'assaut, de précision (+ chargeurs)
//   Weed           culture et conditionnement
//   Cocaïne        cocaïne pure (meilleure qualité, moins chère) OU synthétisée
//                  (coupée, plus de doses, plus chère) : la faction choisit à chaque fabrication
// TOUTES les armes à feu du catalogue sont fabricables (sans numéro de série).
// Les pièces viennent de src/weapons/parts.js (réutilisé plus tard par l'armurerie).
// Chaque recette : ce qu'il faut, ce que ça donne, le lieu à posséder, les membres en jeu.
// Les quantités sont des valeurs de départ, à ajuster avec le staff (économie en cours).
// =========================================

const { getItem } = require("../inventory/catalogue");
const parts = require("../weapons/parts");

const PLACES = { workshop: "Atelier clandestin", greenhouse: "Serre", lab: "Laboratoire" };

// Une recette par arme de la catégorie, regroupées par classe, puis les chargeurs
function weaponRecipes(weight) {
    const list = parts.weaponsOf(weight).map((w) => ({
        id: w.id, group: w.className, name: w.name, inputs: w.parts, outputs: [[w.id, 1]],
        place: PLACES.workshop, members: weight === "heavy" ? 2 : 1
    }));
    list.push({ id: "ammo", group: "Munitions", name: "Chargeurs", inputs: parts.AMMO.inputs, outputs: parts.AMMO.outputs, place: PLACES.workshop, members: 1 });
    return list;
}

const BUSINESSES = [
    {
        id: "weapons_light",
        name: "Armes légères",
        icon: "target",
        summary: "Assembler des pistolets et des mitraillettes à une main, sans numéro de série.",
        recipes: weaponRecipes("light")
    },
    {
        id: "weapons_heavy",
        name: "Armes lourdes",
        icon: "target",
        summary: "Assembler des fusils à pompe, d'assaut et de précision, sans numéro de série.",
        recipes: weaponRecipes("heavy")
    },
    {
        id: "weed",
        name: "Weed",
        icon: "drop",
        summary: "Cultiver le cannabis et le conditionner en pochons.",
        recipes: [
            { id: "weed", group: "Culture", name: "Pochons de weed", inputs: [["graines_cannabis", 3], ["engrais", 1], ["sachets_vides", 1]], outputs: [["pochon_weed", 10]], place: PLACES.greenhouse, members: 1 }
        ]
    },
    {
        id: "cocaine",
        name: "Cocaïne",
        icon: "drop",
        summary: "Extraire la cocaïne pure, puis choisir : la garder pure (meilleure qualité, se vend moins cher) ou la synthétiser (coupée, se vend plus cher).",
        recipes: [
            { id: "coke_pure", group: "Extraction", name: "Cocaïne pure", inputs: [["feuilles_coca", 5], ["solvant", 1]], outputs: [["cocaine_pure", 5]], place: PLACES.lab, members: 2,
                note: "Meilleure qualité, se vend moins cher." },
            { id: "coke_cut", group: "Synthèse", name: "Cocaïne synthétisée", inputs: [["cocaine_pure", 2], ["produit_coupe", 1], ["sachets_vides", 1]], outputs: [["cocaine_coupee", 6]], place: PLACES.lab, members: 2,
                note: "Coupée : plus de doses, se vend plus cher." }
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
            id: r.id, group: r.group, name: r.name, place: r.place, members: r.members, note: r.note || "",
            inputs: r.inputs.map(itemLine), outputs: r.outputs.map(itemLine)
        }))
    };
}

const businessList = () => BUSINESSES.map((b) => ({ id: b.id, name: b.name, icon: b.icon, summary: b.summary }));

module.exports = { BUSINESSES, PLACES, getBusiness, businessOut, businessList };
