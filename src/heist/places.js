// =========================================
// BRAQUAGES : les lieux de Vice City
// -----------------------------------------
// Lieux réels de GTA VI, recoupés sur plusieurs sites le 24/12/2026 (openleonida.com, gta6map.io,
// brjubz.com, gtadojo.com, leonidabay.com, leonidaverse.com). Vice City seulement : les agences de
// Key Lento, Watson Bay, Capri, Ambrosia et Belville n'y sont pas.
//   type   vault (banque avec salle des coffres) | bank | jewelry | shop
//   rich   richesse du lieu : multiplie le butin
// Pour ajouter un lieu : une ligne ici, avec un id jamais utilisé.
// =========================================

const PLACES = [
    // Banques avec salle des coffres
    { id: "lombank_downtown", type: "vault", name: "Lombank Downtown", area: "Downtown", rich: 1.3 },
    { id: "lombank_ocean_1", type: "vault", name: "Lombank Ocean Beach, grande agence", area: "Ocean Beach", rich: 1.3 },
    { id: "lombank_ocean_2", type: "vault", name: "Lombank Ocean Beach, deuxième agence", area: "Ocean Beach", rich: 0.95 },
    { id: "fleeca_downtown", type: "vault", name: "Fleeca Downtown", area: "Downtown", rich: 1.05 },
    { id: "fleeca_vcia", type: "vault", name: "Fleeca VCIA", area: "Aéroport", rich: 1.05 },
    { id: "fleeca_ocean_1", type: "vault", name: "Fleeca Ocean Beach, grande agence", area: "Ocean Beach", rich: 0.95 },
    { id: "fleeca_tequesta", type: "vault", name: "Fleeca Tequesta", area: "Tequesta", rich: 0.8 },
    { id: "shorefront_ocean_1", type: "vault", name: "Shorefront Ocean Beach, grande agence", area: "Ocean Beach", rich: 1 },
    // Petites agences : caisses et coffres
    { id: "lombank_bayside", type: "bank", name: "Lombank Bayside", area: "Bayside", rich: 1.3 },
    { id: "lombank_ocean_3", type: "bank", name: "Lombank Ocean Beach, petite agence", area: "Ocean Beach", rich: 1.3 },
    { id: "fleeca_washington", type: "bank", name: "Fleeca Washington Beach", area: "Washington Beach", rich: 1.1 },
    { id: "lombank_peacock", type: "bank", name: "Lombank Peacock Bay", area: "Peacock Bay", rich: 0.9 },
    { id: "fleeca_peacock", type: "bank", name: "Fleeca Peacock Bay", area: "Peacock Bay", rich: 0.9 },
    { id: "shorefront_rockridge", type: "bank", name: "Shorefront Rockridge", area: "Rockridge", rich: 0.9 },
    { id: "shorefront_downtown", type: "bank", name: "Shorefront Downtown", area: "Downtown", rich: 0.8 },
    { id: "fleeca_ocean_2", type: "bank", name: "Fleeca Ocean Beach, petite agence", area: "Ocean Beach", rich: 0.8 },
    { id: "shorefront_ocean_2", type: "bank", name: "Shorefront Ocean Beach, petite agence", area: "Ocean Beach", rich: 0.8 },
    // Bijouteries
    { id: "blanc_giroux", type: "jewelry", name: "Blanc & Giroux", area: "Decor District", rich: 1.3 },
    { id: "roval", type: "jewelry", name: "Roval Jewelry", area: "Decor District", rich: 1.3 },
    { id: "covgari", type: "jewelry", name: "Covgari", area: "Decor District", rich: 1.3 },
    { id: "akoya", type: "jewelry", name: "Akoya Jewelers", area: "Ocean Beach", rich: 1.3 },
    { id: "rococo_rich", type: "jewelry", name: "Rococo Rich", area: "Ocean Beach", rich: 1.3 },
    { id: "legendary_custom", type: "jewelry", name: "Legendary Custom Jewelry", area: "Ocean Beach", rich: 1.3 },
    { id: "icegem", type: "jewelry", name: "Icegem Diamonds & Watches", area: "Downtown", rich: 1.3 },
    { id: "donovan_banks", type: "jewelry", name: "Donovan Banks & Co.", area: "Peacock Bay", rich: 1.3 },
    { id: "marshals", type: "jewelry", name: "Marshal's", area: "Ocean Beach", rich: 1 },
    { id: "all_that_glitters", type: "jewelry", name: "All That Glitters", area: "Downtown", rich: 1 },
    { id: "peacock", type: "jewelry", name: "Peacock", area: "Downtown", rich: 1 },
    { id: "plush", type: "jewelry", name: "Plush", area: "Tequesta", rich: 1 },
    { id: "richardson", type: "jewelry", name: "Richardson Jewelry & Diamonds", area: "Downtown", rich: 0.75 },
    { id: "jewelry_place", type: "jewelry", name: "The Jewelry Place", area: "Balsero", rich: 0.55 },
    { id: "crown_jewels", type: "jewelry", name: "Crown Jewels", area: "Balsero", rich: 0.55 },
    // Épiceries : une sélection, une par quartier
    { id: "quick_picks", type: "shop", name: "Quick Picks Mini Mart", area: "Downtown", rich: 1.1 },
    { id: "shop_247_ocean", type: "shop", name: "247 Ocean Beach", area: "Ocean Beach", rich: 1.2 },
    { id: "ron_washington", type: "shop", name: "Ron Stop'N'Snack Washington Beach", area: "Washington Beach", rich: 1.1 },
    { id: "shop_247_bayside", type: "shop", name: "247 Bayside", area: "Bayside", rich: 1.1 },
    { id: "wells_rosa", type: "shop", name: "Wells Rosa", area: "Peacock Bay", rich: 1.1 },
    { id: "xero_tequesta", type: "shop", name: "Xero Food Mart Tequesta", area: "Tequesta", rich: 1 },
    { id: "hugos", type: "shop", name: "Hugo's Quick-Mart", area: "Crosstown", rich: 1 },
    { id: "vetiver", type: "shop", name: "Vetiver Minimarket", area: "La Perle", rich: 0.9 },
    { id: "ron_little_cuba", type: "shop", name: "Ron Stop'N'Snack Little Cuba", area: "Little Cuba", rich: 0.9 },
    { id: "xero_southside", type: "shop", name: "Xero Food Mart Southside", area: "Southside", rich: 0.9 },
    { id: "ricos", type: "shop", name: "Rico's Convenience Store", area: "Rockridge", rich: 0.9 },
    { id: "ramons", type: "shop", name: "Ramon's Groceries", area: "Hamlet", rich: 0.8 }
];

// Prêteurs sur gages : ils rachètent les bijoux volés
const PAWNS = [
    { id: "vice_city_pawn", name: "Vice City Pawn", area: "Crosstown" },
    { id: "down_town_pawn", name: "Down Town Pawn", area: "Crosstown" },
    { id: "casa_empeno", name: "Casa de Empeño", area: "Ocean Beach" },
    { id: "pawn_stash", name: "Pawn Stash", area: "La Perle" },
    { id: "fast_cash", name: "Fast Cash", area: "Little Cuba" },
    { id: "joyeria_empenos", name: "Joyería Empeños", area: "Southside" },
    { id: "ernestos", name: "Ernesto's Pawn", area: "Southside" },
    { id: "dorado", name: "Dorado Pawn Shop", area: "Rockridge" },
    { id: "white_sands", name: "White Sands Jewelry Pawn", area: "Rockridge" },
    { id: "pawn_city", name: "Pawn City", area: "Salton" }
];

const PLACE = new Map(PLACES.map((p) => [p.id, p]));
const PAWN = new Map(PAWNS.map((p) => [p.id, p]));

// Logements à cambrioler, donnés par un contact (contacts.js). Ils ne sont pas dans PLACES :
// personne ne les choisit. Repérés un par un sur la vue aérienne de la carte (targets.json, coordonnées de la carte).
const RICH = { home: 1, villa: 1.1 };
const HOMES = require("./targets.json").homes.map((h) => ({ ...h, key: h.id, id: `home:${h.id}`, rich: RICH[h.type], home: true }));
for (const h of HOMES) PLACE.set(h.id, h);

module.exports = { PLACES, PAWNS, HOMES, placeOf: (id) => PLACE.get(String(id || "")) || null, pawnOf: (id) => PAWN.get(String(id || "")) || null };
