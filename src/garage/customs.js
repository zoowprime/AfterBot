// =========================================
// GARAGE : les customs de GTA 6, véhicule par véhicule
// -----------------------------------------
// customs.json, une ligne par modèle (mêmes identifiants que src/dealership/vehicles.json) :
//   specialist  spécialité du véhicule dans GTA 6 (tuner, muscle, luxe…), absente = aucune
//   liveries    nombre de livrées
//   parts       { catégorie: nombre de pièces proposées à l'atelier du jeu }
// Sources : données du jeu relevées par GTA VI Explorer (six.mics.dev/vehicle-mods) et
//   spécialités du GTA Wiki (CC BY-NC-SA 3.0). Le jeu ne nomme pas ses pièces : elles sont numérotées.
// Ce que toutes les voitures partagent (peinture, pneus, intérieur, kits) est décrit ici.
//
// Une catégorie :
//   group   onglet du menu (les six du jeu)
//   tool    outil qui s'use d'un cran à chaque pose (src/garage/tools.js)
//   price   prix conseillé en $, un seul pour toute la catégorie
//   options [{ id, name, price }] : choix nommés, chacun avec son prix
//   color   true : le client choisit aussi une couleur
//   bolts   true : demande un lot de boulons   ·   kit : objet consommé à la pose
// Prix conseillés : tirés des prix relevés dans le jeu. Chaque garage fixe les siens.
// =========================================

const DATA = require("./customs.json");
const { getModel } = require("../dealership/models");

const GROUPS = [
    { id: "kits", name: "Kits complets" },
    { id: "esthetique", name: "Esthétique" },
    { id: "carrosserie", name: "Carrosserie" },
    { id: "performance", name: "Performances" },
    { id: "roues", name: "Roues" },
    { id: "interieur", name: "Intérieur" }
];

const SPECIALISTS = {
    tuner: "Tuner", muscle: "Muscle", luxe: "Luxe", lowrider: "Lowrider", donk: "Donk", hot_rod: "Hot rod",
    tout_terrain: "Tout-terrain", chopper: "Chopper", cross: "Cross", moto_sport: "Moto sportive"
};
// Kits complets vus dans le jeu. Hot rod et chopper : atelier spécialisé, mais aucun kit confirmé
const KITS = { tuner: "Street racing", muscle: "Muscle", luxe: "Luxe", lowrider: "Lowrider", donk: "Donk", tout_terrain: "Tout-terrain", cross: "Tout-terrain", moto_sport: "Racing" };
// Nombre de jantes proposées par l'atelier du spécialiste (sans spécialité : l'atelier de base)
const RIMS = { tuner: 55, muscle: 55, luxe: 55, lowrider: 55, donk: 62, hot_rod: 50, tout_terrain: 29, chopper: 19, cross: 19, moto_sport: 19 };
const RIMS_BASE = 21;

const opt = (id, name, price) => ({ id, name, price });
const part = (id, name, price, tool = "jeu_cles", more = {}) => ({ id, group: "carrosserie", name, price, tool, bolts: true, part: true, ...more });

const PAINTS = [opt("brillante", "Brillante", 400), opt("metallisee", "Métallisée", 825), opt("nacree", "Nacrée", 3800), opt("chrome", "Chrome", 10000)];
const TYRES = [["standard", "Standard", 265], ["lowrider", "Lowrider", 450], ["muscle", "Muscle", 500], ["dragster", "Dragster", 900], ["drift", "Drift", 800], ["vintage", "Vintage", 400],
    ["sport", "Sport", 600], ["performance", "Performance", 750], ["circuit", "Circuit", 1115], ["rallye", "Rallye", 700], ["tout_terrain", "Tout-terrain", 650], ["extreme", "Extrême", 850],
    ["sable", "Sable", 800], ["palettes", "À palettes", 900]].map((t) => opt(...t));
// Châssis : le jeu ne propose pas tout à toutes les voitures. for : spécialités concernées ("" = sans spécialité)
const STANCES = [
    { ...opt("abaisse", "Abaissé", 750), for: ["", "tuner", "muscle", "luxe", "hot_rod"] },
    { ...opt("rabaisse", "Très abaissé", 1250), for: ["tuner", "luxe"] },
    { ...opt("carrosse", "Carrossage négatif", 3000), for: ["tuner"] },
    { ...opt("street", "Street racing", 3000), for: ["tuner", "luxe"] },
    { ...opt("drift", "Drift", 5500), for: ["tuner"] },
    { ...opt("circuit", "Circuit", 9000), for: ["tuner", "luxe"] },
    { ...opt("muscle", "Muscle classique", 4000), for: ["muscle"] },
    { ...opt("dragster", "Dragster", 4700), for: ["muscle", "hot_rod"] },
    { ...opt("lowrider", "Lowrider au sol", 2200), for: ["lowrider"] },
    { ...opt("donk", "Donk", 3700), for: ["donk"] },
    { ...opt("sureleve", "Surélevé", 600), for: ["", "tout_terrain"] },
    { ...opt("tout_terrain", "Tout-terrain", 2000), for: ["tout_terrain"] },
    { ...opt("extreme", "Tout-terrain extrême", 6000), for: ["tout_terrain"] },
    { ...opt("moto_terrain", "Moto tout-terrain", 2500), for: ["cross"] }
];
const LEVELS = [[1, 900], [2, 1800], [3, 3600], [4, 7200]].map(([n, p]) => opt(String(n), `Niveau ${n}`, p));
const GEARS = [[1, 600], [2, 1500], [3, 3700]].map(([n, p]) => opt(String(n), `Niveau ${n}`, p));

const CATEGORIES = [
    { id: "kit", group: "kits", name: "Kit complet", tool: "cle_choc", kit: "kit_custom", options: [opt("standard", "Standard", 3840), opt("avance", "Avancé", 10000), opt("elite", "Élite", 22000)] },
    { id: "kit_moto", group: "kits", name: "Kit complet moto", tool: "cle_choc", kit: "kit_custom", options: [opt("standard", "Standard", 2055), opt("avance", "Avancé", 7445), opt("elite", "Élite", 13305)] },

    { id: "peinture", group: "esthetique", name: "Peinture", tool: "pistolet_peinture", color: true, options: PAINTS },
    { id: "livree", group: "esthetique", name: "Livrée", tool: "pistolet_peinture", price: 4000 },
    { id: "vitres", group: "esthetique", name: "Vitres teintées", tool: "tournevis", options: [opt("teintees", "Teintées", 300)] },
    { id: "neons", group: "esthetique", name: "Néons sous caisse", tool: "tournevis", color: true, options: [opt("neons", "Néons", 400)] },
    { id: "phares", group: "esthetique", name: "Phares", tool: "tournevis", price: 300, part: true },
    { id: "ambiance", group: "esthetique", name: "Éclairage d'ambiance", tool: "tournevis", price: 300, part: true },

    part("pare_chocs_avant", "Pare-chocs avant", 620),
    part("pare_chocs_arriere", "Pare-chocs arrière", 420),
    part("capot", "Capot", 900),
    part("aileron", "Aileron", 550),
    part("lame", "Lame avant", 450),
    part("canards", "Canards avant", 250),
    part("diffuseur", "Diffuseur", 450),
    part("bas_de_caisse", "Bas de caisse", 450),
    part("ailes", "Ailes", 500),
    part("coffre", "Coffre ou hayon", 500),
    part("calandre", "Calandre", 350),
    part("echappement", "Échappement", 490, "cle_choc"),
    part("prise_air_toit", "Prise d'air de toit", 300),
    part("toit", "Toit", 600),
    part("equipement_toit", "Équipement de toit", 450),
    part("rampe_lumineuse", "Rampe lumineuse", 350, "tournevis"),
    part("feux_additionnels", "Feux additionnels", 250, "tournevis"),
    part("feux_benne", "Feux de benne", 250, "tournevis"),
    part("arceau_benne", "Arceau de benne", 700),
    part("benne", "Benne", 900),
    part("accessoires_benne", "Accessoires de benne", 600),
    part("marchepieds", "Marchepieds", 400),
    part("pare_buffle", "Pare-buffle", 600),
    part("snorkel", "Snorkel", 350),
    part("sabot", "Sabot de protection", 400),
    part("protections", "Protections extérieures", 300),
    part("attelage", "Attelage", 400),
    part("crochet_avant", "Crochet de remorquage", 180),
    part("antennes", "Antennes", 80, "tournevis"),
    part("retroviseurs", "Rétroviseurs", 250, "tournevis"),
    part("moustaches", "Moustaches de trottoir", 90, "tournevis"),
    part("insignes", "Insignes", 80, "tournevis"),
    part("bavettes", "Bavettes", 150),

    { id: "moteur", group: "performance", name: "Moteur", tool: "jeu_cles", bolts: true, part: true, options: LEVELS },
    { id: "transmission", group: "performance", name: "Transmission", tool: "jeu_cles", bolts: true, part: true, options: GEARS },
    { id: "suralimentation", group: "performance", name: "Turbo ou compresseur", tool: "jeu_cles", bolts: true, part: true, price: 5100 },
    { id: "admission", group: "performance", name: "Admission d'air", tool: "jeu_cles", part: true, price: 1400 },
    { id: "nitro", group: "performance", name: "Nitro", tool: "jeu_cles", options: [opt("nitro", "Bouteille de nitro", 5000)] },

    { id: "jantes", group: "roues", name: "Jantes", tool: "cle_choc", color: true, colorFree: true, price: 1400 },
    { id: "pneus", group: "roues", name: "Pneus", tool: "cric", options: TYRES },
    { id: "chassis", group: "roues", name: "Châssis et suspension", tool: "cric", bolts: true, options: STANCES },
    { id: "etriers", group: "roues", name: "Étriers de frein", tool: "cle_choc", color: true, options: [opt("etriers", "Étriers peints", 400)] },

    { id: "volant", group: "interieur", name: "Volant", tool: "tournevis", options: [opt("deux_branches", "Années 60, deux branches", 250), opt("quatre_branches", "Course, quatre branches", 325)] },
    { id: "sieges", group: "interieur", name: "Sièges", tool: "jeu_cles", color: true, options: [opt("retro", "Rétro", 600), opt("muscle", "Muscle", 750), opt("baquets", "Baquets de course", 925)] },
    { id: "surpiqures", group: "interieur", name: "Surpiqûres", tool: "tournevis", color: true, options: [opt("surpiqures", "Surpiqûres", 120)] },
    { id: "garnitures", group: "interieur", name: "Garnitures", tool: "tournevis", options: [opt("noir_mat", "Noir mat", 400), opt("bois", "Bois classique", 700)] },
    { id: "arceau", group: "interieur", name: "Arceau intérieur", tool: "jeu_cles", bolts: true, part: true, price: 900 },
    { id: "selle", group: "interieur", name: "Selle", tool: "jeu_cles", part: true, price: 400 }
];
const BY_ID = new Map(CATEGORIES.map((c) => [c.id, c]));
const getCategory = (id) => BY_ID.get(String(id || "")) || null;

// Remettre d'origine une seule catégorie
const STOCK_ID = "origine";
const STOCK_PRICE = 185;

const NO_WHEELS = new Set(["bateau", "aerien"]);

// Ce que ce modèle accepte : [{ id, name, group, tool, color, options: [{ id, name, priceKey, advised }] }]
function customsOf(modelId) {
    const model = getModel(modelId);
    if (!model) return null;
    const data = DATA[model.id] || {};
    const parts = data.parts || {};
    const bike = model.category === "moto";
    const wheels = !NO_WHEELS.has(model.category);
    const cabin = wheels && !bike;
    const numbered = (c, n, label) => Array.from({ length: n }, (_, i) => ({ id: String(i + 1), name: `${label} ${i + 1}`, priceKey: c.id, advised: c.price }));
    const named = (c, list = c.options) => list.map((o) => ({ id: o.id, name: o.name, priceKey: `${c.id}:${o.id}`, advised: o.price }));
    const optionsOf = (c) => {
        if (c.id === "kit" || c.id === "kit_moto") {
            const kind = KITS[data.specialist];
            if (!kind || bike !== (c.id === "kit_moto")) return [];
            return named(c).map((o) => ({ ...o, name: `${kind}, ${o.name.toLowerCase()}` }));
        }
        if (c.part) return c.options ? named(c, c.options.slice(0, parts[c.id] || 0)) : numbered(c, parts[c.id] || 0, "Modèle");
        if (c.id === "peinture") return named(c);
        if (c.id === "livree") return numbered(c, data.liveries || 0, "Livrée");
        if (c.id === "jantes") return wheels ? numbered(c, RIMS[data.specialist] || RIMS_BASE, "Jante") : [];
        if (c.id === "pneus") return wheels ? named(c) : [];
        if (c.id === "chassis") return wheels ? named(c, c.options.filter((s) => s.for.includes(data.specialist || ""))).filter(() => !bike || data.specialist) : [];
        return cabin ? named(c) : [];
    };
    return CATEGORIES.map((c) => ({ id: c.id, name: c.name, group: c.group, tool: c.tool, color: Boolean(c.color), colorFree: Boolean(c.colorFree), options: optionsOf(c) })).filter((c) => c.options.length);
}

// Toutes les lignes de prix d'un garage : une par catégorie, ou une par choix nommé
const PRICES = CATEGORIES.flatMap((c) => (c.options
    ? c.options.map((o) => ({ key: `${c.id}:${o.id}`, group: c.group, name: c.options.length > 1 ? `${c.name}, ${o.name.toLowerCase()}` : c.name, advised: o.price }))
    : [{ key: c.id, group: c.group, name: `${c.name}, au choix`, advised: c.price }]))
    .concat({ key: STOCK_ID, group: "esthetique", name: "Remise d'origine d'une pièce", advised: STOCK_PRICE });

const specialistOf = (modelId) => SPECIALISTS[DATA[modelId]?.specialist] || "";
const hasData = (modelId) => Object.hasOwn(DATA, modelId) && Object.keys(DATA[modelId]).length > 0;

module.exports = { DATA, GROUPS, CATEGORIES, PRICES, STOCK_ID, getCategory, customsOf, specialistOf, hasData };
