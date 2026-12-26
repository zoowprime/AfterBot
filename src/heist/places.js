// =========================================
// BRAQUAGES : les lieux de Vice City
// -----------------------------------------
// Lieux réels de GTA VI, recoupés sur plusieurs sites le 24/12/2026 (openleonida.com, gta6map.io,
// brjubz.com, gtadojo.com, leonidabay.com, leonidaverse.com). Vice City seulement : les agences de
// Key Lento, Watson Bay, Capri, Ambrosia et Belville n'y sont pas.
//   type   vault (banque avec salle des coffres) | bank | jewelry | shop
//   rich   richesse du lieu : multiplie le butin
//   x, y   place sur la carte de Leonida, pour l'alerte du VDPD (relevés dans places.json d'AfterPhone ; quand
//          une enseigne a plusieurs agences dans le quartier, on ne sait pas laquelle est « la grande »)
// Pour ajouter un lieu : une ligne ici, avec un id jamais utilisé.
// =========================================

const PLACES = [
    // Banques avec salle des coffres
    { id: "lombank_downtown", type: "vault", name: "Lombank Downtown", area: "Downtown", rich: 1.3, x: 493.9, y: 521.8 },
    { id: "lombank_ocean_1", type: "vault", name: "Lombank Ocean Beach, grande agence", area: "Ocean Beach", rich: 1.3, x: 567, y: 470.8 },
    { id: "lombank_ocean_2", type: "vault", name: "Lombank Ocean Beach, deuxième agence", area: "Ocean Beach", rich: 0.95, x: 563.9, y: 511 },
    { id: "fleeca_downtown", type: "vault", name: "Fleeca Downtown", area: "Downtown", rich: 1.05, x: 489.6, y: 517.5 },
    { id: "fleeca_vcia", type: "vault", name: "Fleeca VCIA", area: "Aéroport", rich: 1.05, x: 458.2, y: 527.3 },
    { id: "fleeca_ocean_1", type: "vault", name: "Fleeca Ocean Beach, grande agence", area: "Ocean Beach", rich: 0.95, x: 565, y: 510.4 },
    { id: "fleeca_tequesta", type: "vault", name: "Fleeca Tequesta", area: "Tequesta", rich: 0.8, x: 482.7, y: 546.4 },
    { id: "shorefront_ocean_1", type: "vault", name: "Shorefront Ocean Beach, grande agence", area: "Ocean Beach", rich: 1, x: 562.8, y: 504.7 },
    // Petites agences : caisses et coffres
    { id: "lombank_bayside", type: "bank", name: "Lombank Bayside", area: "Bayside", rich: 1.3, x: 501.2, y: 461.5 },
    { id: "lombank_ocean_3", type: "bank", name: "Lombank Ocean Beach, petite agence", area: "Ocean Beach", rich: 1.3, x: 556.3, y: 500.9 },
    { id: "fleeca_washington", type: "bank", name: "Fleeca Washington Beach", area: "Washington Beach", rich: 1.1, x: 559.2, y: 455.3 },
    { id: "lombank_peacock", type: "bank", name: "Lombank Peacock Bay", area: "Peacock Bay", rich: 0.9, x: 471, y: 568.3 },
    { id: "fleeca_peacock", type: "bank", name: "Fleeca Peacock Bay", area: "Peacock Bay", rich: 0.9, x: 472.6, y: 565.1 },
    { id: "shorefront_rockridge", type: "bank", name: "Shorefront Rockridge", area: "Rockridge", rich: 0.9, x: 469.8, y: 486.9 },
    { id: "shorefront_downtown", type: "bank", name: "Shorefront Downtown", area: "Downtown", rich: 0.8, x: 488.4, y: 519.1 },
    { id: "fleeca_ocean_2", type: "bank", name: "Fleeca Ocean Beach, petite agence", area: "Ocean Beach", rich: 0.8, x: 568.5, y: 496.1 },
    { id: "shorefront_ocean_2", type: "bank", name: "Shorefront Ocean Beach, petite agence", area: "Ocean Beach", rich: 0.8, x: 567.5, y: 476.2 },
    // Bijouteries
    { id: "blanc_giroux", type: "jewelry", name: "Blanc & Giroux", area: "Decor District", rich: 1.3, x: 503.2, y: 442.2 },
    { id: "roval", type: "jewelry", name: "Roval Jewelry", area: "Decor District", rich: 1.3, x: 501.8, y: 441.5 },
    { id: "covgari", type: "jewelry", name: "Covgari", area: "Decor District", rich: 1.3, x: 502.6, y: 439.8 },
    { id: "akoya", type: "jewelry", name: "Akoya Jewelers", area: "Ocean Beach", rich: 1.3, x: 564.2, y: 470 },
    { id: "rococo_rich", type: "jewelry", name: "Rococo Rich", area: "Ocean Beach", rich: 1.3, x: 567.6, y: 491.4 },
    { id: "legendary_custom", type: "jewelry", name: "Legendary Custom Jewelry", area: "Ocean Beach", rich: 1.3, x: 561.3, y: 504.8 },
    { id: "icegem", type: "jewelry", name: "Icegem Diamonds & Watches", area: "Downtown", rich: 1.3, x: 492.8, y: 517.6 },
    { id: "donovan_banks", type: "jewelry", name: "Donovan Banks & Co.", area: "Peacock Bay", rich: 1.3, x: 474.2, y: 565.7 },
    { id: "marshals", type: "jewelry", name: "Marshal's", area: "Ocean Beach", rich: 1, x: 573.5, y: 470.1 },
    { id: "all_that_glitters", type: "jewelry", name: "All That Glitters", area: "Downtown", rich: 1, x: 502.7, y: 509.1 },
    { id: "peacock", type: "jewelry", name: "Peacock", area: "Downtown", rich: 1, x: 502.7, y: 506.6 },
    { id: "plush", type: "jewelry", name: "Plush", area: "Tequesta", rich: 1, x: 483.5, y: 544.5 },
    { id: "richardson", type: "jewelry", name: "Richardson Jewelry & Diamonds", area: "Downtown", rich: 0.75, x: 490.9, y: 515.1 },
    { id: "jewelry_place", type: "jewelry", name: "The Jewelry Place", area: "Balsero", rich: 0.55, x: 425, y: 488.3 },
    { id: "crown_jewels", type: "jewelry", name: "Crown Jewels", area: "Balsero", rich: 0.55, x: 424, y: 489.5 },
    // Épiceries : une sélection, une par quartier
    { id: "quick_picks", type: "shop", name: "Quick Picks Mini Mart", area: "Downtown", rich: 1.1, x: 487.3, y: 520.4 },
    { id: "shop_247_ocean", type: "shop", name: "247 Ocean Beach", area: "Ocean Beach", rich: 1.2, x: 568.8, y: 502.2 },
    { id: "ron_washington", type: "shop", name: "Ron Stop'N'Snack Washington Beach", area: "Washington Beach", rich: 1.1, x: 563.7, y: 457.8 },
    { id: "shop_247_bayside", type: "shop", name: "247 Bayside", area: "Bayside", rich: 1.1, x: 498.8, y: 461 },
    { id: "wells_rosa", type: "shop", name: "Wells Rosa", area: "Peacock Bay", rich: 1.1, x: 472.5, y: 567.2 },
    { id: "xero_tequesta", type: "shop", name: "Xero Food Mart Tequesta", area: "Tequesta", rich: 1, x: 477.6, y: 539.8 },
    { id: "hugos", type: "shop", name: "Hugo's Quick-Mart", area: "Crosstown", rich: 1, x: 484.6, y: 484.1 },
    { id: "vetiver", type: "shop", name: "Vetiver Minimarket", area: "La Perle", rich: 0.9, x: 480.5, y: 464 },
    { id: "ron_little_cuba", type: "shop", name: "Ron Stop'N'Snack Little Cuba", area: "Little Cuba", rich: 0.9, x: 479.2, y: 505.4 },
    { id: "xero_southside", type: "shop", name: "Xero Food Mart Southside", area: "Southside", rich: 0.9, x: 459.9, y: 580.5 },
    { id: "ricos", type: "shop", name: "Rico's Convenience Store", area: "Rockridge", rich: 0.9, x: 472, y: 486.7 },
    { id: "ramons", type: "shop", name: "Ramon's Groceries", area: "Hamlet", rich: 0.8, x: 431.4, y: 614.9 }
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
