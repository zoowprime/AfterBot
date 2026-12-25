// =========================================
// ILLÉGAL — les business et leurs recettes
// -----------------------------------------
// Le gérant illégal attribue UN business à une faction depuis sa tablette.
// Le marché est réparti entre plusieurs groupes (règle de Lenzo) :
//   Armes légères  pistolets, mitraillettes, corps à corps (+ chargeurs)
//   Armes lourdes  fusils, mitrailleuses, lanceurs, explosifs (+ chargeurs)
//   Weed           culture et conditionnement
//   Cocaïne        cocaïne pure (haut de gamme, peu de doses), synthétisée (coupée,
//                  plus de doses, gamme intermédiaire) ou crack : au choix à chaque fabrication
//   Synthèse       ecstasy et purple drank
// Chaque drogue reçoit un nom au lancement de sa fabrication (src/illegal/drugs.js).
// TOUTES les armes du catalogue sont fabricables (sans numéro de série).
// Les pièces viennent de src/weapons/parts.js (partagé avec l'armurerie).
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
    // Outils de braquage (src/heist/)
    list.push(weight === "heavy"
        ? { id: "boitier_piratage", group: "Outils de braquage", name: "Boîtier de piratage", inputs: [["cuivre_traite", 4], ["mecanisme_arme", 1]], outputs: [["boitier_piratage", 1]], place: PLACES.workshop, members: 1 }
        : { id: "crochet", group: "Outils de braquage", name: "Crochets de serrure", inputs: [["fer_traite", 1]], outputs: [["crochet", 3]], place: PLACES.workshop, members: 1 });
    return list;
}

const BUSINESSES = [
    {
        id: "weapons_light",
        name: "Armes légères",
        icon: "target",
        summary: "Fabriquer pistolets, mitraillettes et armes de corps à corps, sans numéro de série.",
        recipes: weaponRecipes("light")
    },
    {
        id: "weapons_heavy",
        name: "Armes lourdes",
        icon: "target",
        summary: "Fabriquer fusils, mitrailleuses, lanceurs et explosifs, sans numéro de série.",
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
        summary: "Extraire la cocaïne pure, puis choisir : la garder pure (haut de gamme), la synthétiser ou en faire du crack (plus de doses).",
        recipes: [
            { id: "coke_pure", group: "Extraction", name: "Cocaïne pure", inputs: [["feuilles_coca", 5], ["solvant", 1]], outputs: [["cocaine_pure", 5]], place: PLACES.lab, members: 2,
                note: "La meilleure qualité, mais peu de doses." },
            { id: "coke_cut", group: "Synthèse", name: "Cocaïne synthétisée", inputs: [["cocaine_pure", 2], ["produit_coupe", 1], ["sachets_vides", 1]], outputs: [["cocaine_coupee", 6]], place: PLACES.lab, members: 2,
                note: "Coupée : plus de doses, moins haut de gamme." },
            { id: "crack", group: "Crack", name: "Crack", inputs: [["cocaine_pure", 2], ["produit_coupe", 1], ["sachets_vides", 1]], outputs: [["crack", 10]], place: PLACES.lab, members: 1,
                note: "Beaucoup de doses pour peu de matière." }
        ]
    },
    {
        id: "synth",
        name: "Drogues de synthèse",
        icon: "drop",
        summary: "Presser des comprimés d'ecstasy et préparer le Purple Drank en bouteilles.",
        recipes: [
            { id: "ecstasy", group: "Comprimés", name: "Ecstasy", inputs: [["poudre_synthese", 2], ["produit_coupe", 1], ["sachets_vides", 1]], outputs: [["ecstasy", 10]], place: PLACES.lab, members: 1 },
            { id: "purple_drank", group: "Boisson", name: "Purple Drank", inputs: [["sirop_violet", 2], ["soda", 4]], outputs: [["purple_drank", 8]], place: PLACES.lab, members: 1 }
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
            // Drogue : le joueur lui donne un nom avant de lancer la fabrication
            named: r.outputs.some(([id]) => getItem(id)?.drug),
            inputs: r.inputs.map(itemLine), outputs: r.outputs.map(itemLine)
        }))
    };
}

const businessList = () => BUSINESSES.map((b) => ({ id: b.id, name: b.name, icon: b.icon, summary: b.summary }));

module.exports = { BUSINESSES, PLACES, getBusiness, businessOut, businessList };
