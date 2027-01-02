// =========================================
// COMMERCE — qui vend quoi, à qui (le circuit entre les entreprises)
// -----------------------------------------
// Une entrée par secteur (mêmes identifiants que src/company/sectors.js) :
//   sells    ce que le secteur vend, par groupes :
//              to       secteurs qui peuvent le commander (EVERYONE = toutes les entreprises)
//              clients  true = aussi au catalogue des joueurs, vendu depuis la tablette
//              only     secteur : seuls ses membres voient et achètent (ex. armes de la police)
//              items    { objet: prix conseillé en $ }, ou [objets] quand le prix conseillé
//                       est déjà ailleurs (ferme : src/farm/invoices.js, métallurgie : src/metal/recipes.js)
//   imports  { objet: prix en $ } acheté au grossiste : ce qu'aucune entreprise de la ville ne produit
//   makes    fabrication à l'atelier : { objet: { quantity, cost: [[objet, quantité]], game } }
//              (écran dans l'onglet Actions, voir workshop.js)
// Ce qu'un secteur ACHÈTE ne s'écrit pas : c'est ce que les autres vendent « to » lui.
// Tout sort du stockage du vendeur et arrive dans celui de l'acheteur (rp_company_stock).
//
// Le circuit :
//   ferme → fast-food, supérette, liquor (nourriture, blé), armurerie (cuir, laine)
//   métallurgie → armurerie (pièces, munitions, métal), garage (outils, kits)
//   métallurgie → agence immobilière (clés vierges, serrures), police (menottes)   ·   gouvernement → agence (les biens)
//   garage → ferme, police, hôpital, concessionnaire, Rydeme… (kits pour leurs véhicules)
//   armurerie → police, joueurs   ·   hôpital → supérette, police (médicaments courants)
//   fast-food, supérette, liquor → joueurs et repas de toutes les équipes
// Pour brancher un nouveau secteur : une entrée ici, rien d'autre.
// =========================================

const range = require("../gunshop/range");

const EVERYONE = "*";

const MARKET = {
    farm: {
        sells: [
            { to: ["fastfood", "store247"], clients: true, items: ["tomate", "salade", "oignon", "pomme_de_terre", "pain", "oeuf", "lait", "viande_volaille", "viande_porc", "viande_boeuf", "viande_mouton"] },
            { to: ["fastfood", "liquor", "farm"], clients: true, items: ["ble"] },
            { to: ["gunshop"], clients: true, items: ["cuir", "laine"] },
            { to: ["farm"], clients: true, items: ["engrais", "fumier", "graines_cannabis"] }
        ]
    },
    metallurgy: {
        sells: [
            {
                to: ["gunshop"], items: [
                    "caisse_pistolet", "caisse_smg", "caisse_pompe", "caisse_fusil", "caisse_precision", "caisse_munitions",
                    "carcasse_pistolet", "carcasse_smg", "carcasse_pompe", "carcasse_fusil", "canon_court", "canon_lisse", "canon_long",
                    "mecanisme_arme", "lunette", "douilles", "poudre"
                ]
            },
            { to: ["gunshop", "metallurgy"], items: ["fer_traite", "cuivre_traite", "minerai_fer", "minerai_cuivre", "charbon"] },
            { to: ["gunshop", "garage"], clients: true, items: ["boulonnerie"] },
            { to: ["realestate"], items: ["cle_vierge", "serrure"] },
            { to: ["police"], items: ["menottes"] },
            { to: ["garage"], clients: true, items: ["kit_reparation", "kit_custom", "caisse_garage", "jeu_cles", "tournevis", "cric", "cle_choc", "pistolet_peinture", "perceuse"] }
        ]
    },
    gunshop: {
        sells: [
            { to: ["police"], clients: true, items: range.PUBLIC },
            { to: ["police"], clients: true, only: "police", items: range.POLICE }
        ],
        makes: range.RECIPES
    },
    garage: {
        sells: [
            { to: EVERYONE, clients: true, items: { kit_reparation: 390 } },
            { to: ["dealership", "police", "government", "taxi"], clients: true, items: { kit_custom: 820, cric: 340 } },
            { to: [], clients: true, items: { jeu_cles: 200, tournevis: 85, boulonnerie: 70 } }
        ]
    },
    fastfood: {
        // Cuisiné sur place avec les produits des fermes : src/fastfood/recipes.js
        sells: [{
            to: EVERYONE, clients: true, items: {
                menu_classique: 34, menu_cheese: 37, menu_bacon: 48, menu_poulet: 38,
                burger: 20, cheeseburger: 23, burger_bacon: 35, burger_poulet: 22, burger_oeuf: 27, sandwich: 18,
                frites: 8, nuggets: 12, milkshake: 9, donut: 6, soda: 6, cafe: 5
            }
        }],
        imports: { soda: 2, cafe: 2, donut: 3 }
    },
    store247: {
        sells: [
            { to: EVERYONE, clients: true, items: { eau: 5, soda: 6, cafe: 5, chips: 5, donut: 6, bandage: 25 } },
            { to: [], clients: true, items: { pain: 8, oeuf: 2, lait: 5, tomate: 5, salade: 6, oignon: 3, antalgique: 190, sirop_febrifuge: 230, lampe_torche: 45, jumelles: 160, canne_peche: 120, sac_sport: 180, casquette: 35, lunettes_soleil: 50 } }
        ],
        imports: { eau: 2, soda: 2, cafe: 2, chips: 2, donut: 3, bandage: 12, lampe_torche: 22, jumelles: 85, canne_peche: 60, sac_sport: 95, casquette: 15, lunettes_soleil: 22 }
    },
    liquor: {
        sells: [{ to: ["fastfood", "store247", "realestate", "government", "bank"], clients: true, items: { biere: 9 } }, { to: [], clients: true, items: { soda: 6, eau: 5, chips: 5 } }],
        imports: { soda: 2, eau: 2, chips: 2 },
        makes: { biere: { quantity: 12, cost: [["ble", 1], ["eau", 4]], game: "brew" } }
    },
    hospital: {
        sells: [{ to: ["store247", "police", "government"], items: { antalgique: 140, sirop_febrifuge: 170, serum: 120 } }]
    },
    // Ces secteurs achètent (véhicules et repas de l'équipe), leurs services ne sont pas des objets
    dealership: {},
    police: {},
    government: {},
    bank: {},
    justice: {},
    lawfirm: {},
    realestate: {},
    taxi: {},                           // vend des courses : src/taxi/
    "": {}
};

const entryOf = (sector) => MARKET[String(sector || "")] || {};

// Ce qu'un secteur vend, une ligne par objet : { itemId, price (null = prix conseillé ailleurs), to, clients, only }
function offersOf(sector) {
    const out = new Map();
    for (const g of entryOf(sector).sells || []) {
        const items = Array.isArray(g.items) ? g.items.map((id) => [id, null]) : Object.entries(g.items);
        for (const [itemId, price] of items) out.set(itemId, { itemId, price, to: g.to, clients: Boolean(g.clients), only: g.only || null });
    }
    return [...out.values()];
}

const sellsTo = (offer, sector) => offer.to === EVERYONE || offer.to.includes(String(sector || ""));
// Offres d'un secteur vendeur pour un secteur acheteur
const offersFor = (seller, buyer) => offersOf(seller).filter((o) => sellsTo(o, buyer));
const suppliersOf = (buyer) => Object.keys(MARKET).filter((s) => offersFor(s, buyer).length);
const importsOf = (sector) => entryOf(sector).imports || {};
const recipesOf = (sector) => entryOf(sector).makes || {};

module.exports = { EVERYONE, MARKET, offersOf, offersFor, suppliersOf, importsOf, recipesOf };
