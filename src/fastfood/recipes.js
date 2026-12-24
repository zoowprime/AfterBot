// =========================================
// FAST-FOOD — cuissons, préparations, burgers et menus
// -----------------------------------------
//   COOK    cuisson (plaque ou friteuse) : coût et quantité d'UNE fournée
//   PREP    préparations rapides au comptoir (sans geste) : coût et quantité d'une préparation
//   BURGERS assemblage : coût d'UN burger et ordre des couches du ticket
//   MENUS   sacs prêts à livrer : le contenu est dans le catalogue (use.content)
// Tout ce qui est brut vient des fermes : voir FARM_GOODS (pain, pommes de terre,
// viandes, légumes, œufs, lait).
// Les prix de vente et ce que le fast-food achète aux fermes : src/trade/market.js.
// =========================================

const { getItem } = require("../inventory/catalogue");

const COOK = [
    { id: "steak_grille", station: "grill", cost: [["viande_boeuf", 2]], out: 4 },
    { id: "bacon_grille", station: "grill", cost: [["viande_porc", 2]], out: 8 },
    { id: "poulet_croustillant", station: "fryer", cost: [["viande_volaille", 1]], out: 4 },
    { id: "frites", station: "fryer", cost: [["pomme_de_terre", 6]], out: 6 },
    { id: "nuggets", station: "fryer", cost: [["viande_volaille", 1], ["oeuf", 1]], out: 4 }
];

const PREP = [
    { id: "crudites", out: 6, cost: [["salade", 1], ["tomate", 2], ["oignon", 1]] },
    { id: "cheddar", out: 6, cost: [["lait", 1]] },
    { id: "sauce_burger", out: 6, cost: [["oeuf", 1], ["tomate", 1], ["oignon", 1]] },
    { id: "milkshake", out: 2, cost: [["lait", 1]] },
    { id: "sandwich", out: 2, cost: [["pain", 1], ["bacon_grille", 2], ["cheddar", 1], ["crudites", 1]] }
];

// Couches : pain (dessous déjà posé, « chapeau » pour finir), steak, poulet, bacon, cheddar, sauce, salade, tomate, oignon, oeuf
const BASE = [["pain", 1], ["crudites", 1], ["sauce_burger", 1]];
const BURGERS = [
    { id: "burger", cost: [...BASE, ["steak_grille", 1]], layers: ["sauce", "salade", "steak", "tomate", "oignon", "chapeau"] },
    { id: "cheeseburger", cost: [...BASE, ["steak_grille", 1], ["cheddar", 1]], layers: ["sauce", "steak", "cheddar", "oignon", "salade", "chapeau"] },
    { id: "burger_bacon", cost: [...BASE, ["steak_grille", 2], ["cheddar", 2], ["bacon_grille", 2]], layers: ["sauce", "steak", "cheddar", "bacon", "steak", "cheddar", "salade", "chapeau"] },
    { id: "burger_poulet", cost: [...BASE, ["poulet_croustillant", 1]], layers: ["salade", "poulet", "sauce", "tomate", "chapeau"] },
    { id: "burger_oeuf", cost: [...BASE, ["steak_grille", 1], ["bacon_grille", 1], ["oeuf", 1]], layers: ["sauce", "steak", "bacon", "oeuf", "tomate", "chapeau"] }
];
// Bacs en trop proposés à l'assemblage, dans l'ordre, jusqu'à MAX_TRAYS bacs
const DECOYS = ["cheddar", "tomate", "bacon", "oignon", "salade", "poulet"];
const MAX_TRAYS = 7;

const MENUS = ["menu_classique", "menu_cheese", "menu_bacon", "menu_poulet"].map((id) => ({ id, cost: getItem(id).use.content }));

// Produits des fermes utilisés en cuisine
const FARM_GOODS = ["pain", "viande_boeuf", "viande_volaille", "viande_porc", "pomme_de_terre", "salade", "tomate", "oignon", "lait", "oeuf"];
// Produits préparés sur place, dans l'ordre du stockage de la cuisine
const KITCHEN_GOODS = ["steak_grille", "bacon_grille", "poulet_croustillant", "crudites", "cheddar", "sauce_burger"];

module.exports = { COOK, PREP, BURGERS, DECOYS, MAX_TRAYS, MENUS, FARM_GOODS, KITCHEN_GOODS };
