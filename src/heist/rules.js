// =========================================
// BRAQUAGES : ce qu'on peut ouvrir, avec quoi, et ce que ça rapporte
// -----------------------------------------
// TYPES    ce que contient chaque sorte de lieu, sa durée et ses cachettes de post-it
// KINDS    ce qu'on ouvre : butin et façons de faire
//   tools   objets possibles, le premier trouvé sur soi sert (vide : aucun objet demandé)
//   use     quantité retirée AU DÉPART (explosifs, boîtier : ils partent quoi qu'il arrive)
//   breaks  chance de casse à la fin, selon le score (perceuse, crochet)
//   keep    part du butin conservée (l'explosif brûle des billets)
//   min     durée minimale en ms avant la fin (le mini-jeu dure plus longtemps)
//   pass    score en dessous duquel ça rate (0 : réussit toujours)
//   noise   cambriolage : temps en ms que ce geste enlève avant l'appel des voisins
//   game    mini-jeu du panel (AfterPhone src/panel/heist/HeistGame.jsx)
// Cambriolage (home, villa) : pas d'alarme fixe. quiet = temps avant que les voisins appellent le VCPD ;
//   chaque geste bruyant le raccourcit. Tout est derrière la porte d'entrée.
//   Villa : l'alarme de la maison sonne SIREN_MS après l'entrée, sauf si on la coupe (« panel »).
// Montants en $, pour un lieu de richesse 1. Le staff les règle en % (heist_money).
// =========================================

const { ITEMS } = require("../inventory/catalogue");

const HANDGUNS = ITEMS.filter((i) => ["pistolets", "revolvers"].includes(i.category)).map((i) => i.id);
const SMASHERS = ["marteau", "batte", "cle_serre_tube", "club_golf", "machette", "matraque_telescopique", "poing_americain"];

const MIN = 60_000;
const TYPES = {
    vault: { name: "Banque avec salle des coffres", minutes: 15, content: { till: 3, safe: 2, door: 1, cart: 2, box: 2 } },
    bank: { name: "Petite agence bancaire", minutes: 10, content: { till: 3, safe: 2 } },
    jewelry: { name: "Bijouterie", minutes: 8, content: { till: 1, case: 6, safe: 1 } },
    shop: { name: "Épicerie", minutes: 6, content: { till: 2, safe: 1 } },
    home: { name: "Maison", minutes: 10, quiet: 5 * MIN, content: { entry: 1, living: 1, bedroom: 1, safe: 1 } },
    villa: { name: "Villa", minutes: 12, quiet: 5 * MIN, content: { entry: 1, panel: 1, living: 2, bedroom: 2, safe: 1 } }
};
// Cachettes du post-it
const SPOTS = {
    vault: [["bureau", "Bureau du directeur"], ["ecran", "Bord de l'écran"], ["tiroir", "Tiroir du guichet"], ["tableau", "Tableau de service"], ["corbeille", "Corbeille à papier"], ["vestiaire", "Vestiaire des employés"]],
    bank: [["bureau", "Bureau du conseiller"], ["ecran", "Bord de l'écran"], ["tiroir", "Tiroir du guichet"], ["tableau", "Tableau de service"], ["corbeille", "Corbeille à papier"]],
    jewelry: [["comptoir", "Sous le comptoir"], ["etabli", "Établi du bijoutier"], ["registre", "Registre des ventes"], ["bureau", "Bureau de l'arrière-boutique"], ["cadre", "Derrière le cadre"]],
    shop: [["comptoir", "Sous le comptoir"], ["cigarettes", "Présentoir à cigarettes"], ["calendrier", "Calendrier de la réserve"], ["frigo", "Porte du frigo"]],
    home: [["frigo", "Porte du frigo"], ["bureau", "Tiroir du bureau"], ["cadre", "Derrière un cadre"], ["livre", "Entre deux livres"]],
    villa: [["bureau", "Tiroir du bureau"], ["cadre", "Derrière un tableau"], ["livre", "Bibliothèque"], ["bar", "Sous le bar"], ["dressing", "Dressing"]]
};

const drill = { id: "drill", name: "Percer", tools: ["perceuse"], game: "drill", min: 10_000, pass: 30, keep: 1, noise: 90_000, breaks: (s) => 0.1 + (100 - s) / 250 };
const rummage = [{ id: "rummage", name: "Fouiller les tiroirs", tools: [], game: "rummage", min: 5_000, pass: 0, keep: 1 }];
const SIREN_MS = 60_000;

const KINDS = {
    till: {
        name: "Caisse",
        loot: { shop: [80, 260], jewelry: [200, 600], bank: [400, 900], vault: [500, 1100] },
        methods: [
            { id: "threat", name: "Menacer le caissier", tools: HANDGUNS, game: "threat", min: 5_000, pass: 0, keep: 1 },
            { id: "pick", name: "Crocheter le tiroir", tools: ["crochet"], game: "pry", min: 3_500, pass: 30, keep: 1, breaks: (s) => (s < 50 ? 1 : 0.25) },
            { id: "pry", name: "Forcer au tournevis", tools: ["tournevis"], game: "pry", min: 3_500, pass: 30, keep: 0.9 }
        ]
    },
    safe: {
        name: "Coffre-fort",
        loot: { shop: [500, 1600], jewelry: [1500, 3500], bank: [2000, 4500], vault: [2500, 5500], home: [500, 1500], villa: [1800, 4200] },
        methods: [
            { id: "code", name: "Taper le code", tools: [], game: "code", min: 1_000, pass: 0, keep: 1 },
            drill,
            { id: "blast", name: "Bombe collante", tools: ["bombe_collante"], use: 1, game: "blast", min: 6_000, pass: 0, keep: 0.7, noise: 10 * MIN }
        ]
    },
    case: {
        name: "Vitrine",
        jewels: [1, 4],
        methods: [
            { id: "smash", name: "Briser la vitre", tools: SMASHERS, game: "smash", min: 3_000, pass: 0, keep: 1 },
            { id: "butt", name: "À coups de crosse", tools: HANDGUNS, game: "smash", min: 3_000, pass: 0, keep: 0.7 }
        ]
    },
    door: {
        name: "Porte blindée",
        methods: [
            { id: "hack", name: "Pirater la serrure", tools: ["boitier_piratage"], use: 1, game: "hack", min: 7_000, pass: 40, keep: 1 },
            { id: "blast", name: "Faire sauter le blindage", tools: ["bombe_collante"], use: 2, game: "blast", min: 6_000, pass: 0, keep: 1 }
        ]
    },
    cart: {
        name: "Chariot de billets",
        behindDoor: true,
        loot: { vault: [8000, 15000] },
        methods: [{ id: "grab", name: "Remplir le sac", tools: [], game: "grab", min: 5_000, pass: 0, keep: 1 }]
    },
    box: {
        name: "Casiers",
        behindDoor: true,
        loot: { vault: [1500, 4000] },
        jewels: [1, 4],
        methods: [drill, { id: "blast", name: "Grenade", tools: ["grenade_frag"], use: 1, game: "blast", min: 6_000, pass: 0, keep: 0.75 }]
    },
    // Cambriolage
    entry: {
        name: "Porte d'entrée",
        methods: [
            { id: "pick", name: "Crocheter la serrure", tools: ["crochet"], game: "lock", min: 5_000, pass: 40, keep: 1, breaks: (s) => (s < 50 ? 1 : 0.3) },
            { id: "crowbar", name: "Pied-de-biche", tools: ["pied_de_biche"], game: "crowbar", min: 3_500, pass: 30, keep: 1, noise: 2 * MIN }
        ]
    },
    panel: {
        name: "Boîtier d'alarme",
        methods: [{ id: "hack", name: "Couper l'alarme", tools: ["boitier_piratage"], use: 1, game: "hack", min: 7_000, pass: 40, keep: 1 }]
    },
    living: { name: "Salon", loot: { home: [40, 180], villa: [120, 420] }, goods: { home: [1, 2], villa: [1, 3] }, methods: rummage },
    bedroom: { name: "Chambre", loot: { home: [60, 260], villa: [150, 600] }, jewels: [1, 4], methods: rummage }
};
// Ce qui ouvre la voie : le reste est inaccessible tant que c'est fermé
const WAY_IN = new Set(["door", "entry"]);

module.exports = { MIN, TYPES, SPOTS, KINDS, HANDGUNS, SMASHERS, WAY_IN, SIREN_MS };
