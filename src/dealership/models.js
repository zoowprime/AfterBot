// =========================================
// CONCESSIONNAIRE — les modèles de véhicules qui existent en ville
// -----------------------------------------
// La liste est dans vehicles.json (à côté de ce fichier). Pour ajouter un véhicule :
//   { "id": "bravado_banshee", "brand": "Bravado", "name": "Banshee",
//     "category": "sportive", "seats": 2, "price": 105000 }
//   id       : minuscules, chiffres et _ (= nom de l'image)
//   category : une des catégories ci-dessous (elle donne la taille du coffre)
//   price    : prix neuf conseillé en $ (le staff et le concessionnaire peuvent le changer)
//   trunk    : { "kg": 900, "slots": 12 } (facultatif : coffre différent de sa catégorie)
// Noms et marques : GTA Wiki (CC BY-NC-SA 3.0). Prix : estimations de départ.
// Image : public/vehicles/<id>.webp côté AfterPhone (1200 × 675).
// Un véhicule ajouté ici apparaît tout de suite dans le catalogue de chaque concessionnaire.
// =========================================

const MODELS = require("./vehicles.json");

// Coffres : charge utile (kg) et nombre de cases.
// Cases fixées par Lenzo : camions 24, camionnettes 12, voitures 8. Le reste suit la même échelle.
const CATEGORIES = [
    { id: "compacte", name: "Compactes", kg: 60, slots: 8 },
    { id: "berline", name: "Berlines", kg: 100, slots: 8 },
    { id: "coupe", name: "Coupés", kg: 60, slots: 8 },
    { id: "muscle", name: "Muscle cars", kg: 80, slots: 8 },
    { id: "sportive", name: "Sportives", kg: 40, slots: 8 },
    { id: "supercar", name: "Supercars", kg: 25, slots: 8 },
    { id: "classique", name: "Classiques", kg: 60, slots: 8 },
    { id: "suv", name: "SUV", kg: 160, slots: 8 },
    { id: "tout_terrain", name: "Tout-terrain", kg: 200, slots: 8 },
    { id: "pickup", name: "Pick-up", kg: 450, slots: 10 },
    { id: "van", name: "Vans et camionnettes", kg: 900, slots: 12 },
    { id: "camion", name: "Camions", kg: 3000, slots: 24 },
    { id: "moto", name: "Deux-roues", kg: 10, slots: 2 },
    { id: "bateau", name: "Bateaux", kg: 200, slots: 10 },
    { id: "aerien", name: "Aérien", kg: 150, slots: 10 },
    { id: "service", name: "Véhicules de service", kg: 120, slots: 8 }
];

const CATEGORY = new Map(CATEGORIES.map((c) => [c.id, c]));
const BY_ID = new Map(MODELS.map((m) => [m.id, m]));

const getModel = (id) => BY_ID.get(String(id || "")) || null;
const labelOf = (m) => [m.brand, m.name].filter(Boolean).join(" ");

// Coffre d'un modèle : { maxWeight (grammes), maxSlots }
function trunkOf(model) {
    const c = CATEGORY.get(model?.category) || CATEGORY.get("berline");
    return { maxWeight: (model?.trunk?.kg ?? c.kg) * 1000, maxSlots: model?.trunk?.slots ?? c.slots };
}

function modelOut(m) {
    const trunk = trunkOf(m);
    return {
        id: m.id, brand: m.brand || "", name: m.name, label: labelOf(m),
        category: m.category, categoryName: CATEGORY.get(m.category)?.name || "Autres",
        seats: m.seats || null, trunkWeight: trunk.maxWeight, trunkSlots: trunk.maxSlots
    };
}

module.exports = { MODELS, CATEGORIES, getModel, labelOf, trunkOf, modelOut };
