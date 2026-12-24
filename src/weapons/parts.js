// =========================================
// ARMES — classes et pièces détachées (partagé)
// -----------------------------------------
// Sert à la tablette illégale (business Armes légères / Armes lourdes, sans numéro de série :
// TOUTES les armes du catalogue) et à l'armurerie (src/gunshop/range.js : une partie seulement).
//
// La classe d'une arme suit sa catégorie dans le catalogue (src/inventory/catalogue.js).
// Pour changer ce qu'il faut pour une classe : CLASSES.parts ; pour une seule arme : PARTS.
// =========================================

const { ITEMS, getItem } = require("../inventory/catalogue");

// light = armes légères (poing, mitraillettes, corps à corps) ; heavy = armes lourdes et explosifs
// game = mini-jeu de l'établi (AfterPhone src/panel/illegal/Workbench.jsx)
const CLASSES = {
    pistol: { name: "Pistolets", weight: "light", game: "pistol", parts: [["carcasse_pistolet", 1], ["canon_court", 1], ["mecanisme_arme", 1]] },
    smg: { name: "Mitraillettes", weight: "light", game: "smg", parts: [["carcasse_smg", 1], ["canon_court", 1], ["mecanisme_arme", 2]] },
    shotgun: { name: "Fusils à pompe", weight: "heavy", game: "shotgun", parts: [["carcasse_pompe", 1], ["canon_lisse", 1], ["mecanisme_arme", 1]] },
    rifle: { name: "Fusils d'assaut", weight: "heavy", game: "rifle", parts: [["carcasse_fusil", 1], ["canon_long", 1], ["mecanisme_arme", 2]] },
    sniper: { name: "Fusils de précision", weight: "heavy", game: "sniper", parts: [["carcasse_fusil", 1], ["canon_long", 1], ["mecanisme_arme", 1], ["lunette", 1]] },
    lmg: { name: "Mitrailleuses", weight: "heavy", game: "rifle", parts: [["carcasse_fusil", 2], ["canon_long", 1], ["mecanisme_arme", 3]] },
    launcher: { name: "Lanceurs", weight: "heavy", game: "shotgun", parts: [["carcasse_pompe", 2], ["canon_lisse", 2], ["mecanisme_arme", 2]] },
    explosive: { name: "Explosifs", weight: "heavy", game: "gear", parts: [["douilles", 1], ["poudre", 2]] },
    melee: { name: "Corps à corps", weight: "light", game: "gear", parts: [["fer_traite", 2]] }
};

// Classe selon la catégorie du catalogue
const CATEGORY_CLASS = {
    pistolets: "pistol", revolvers: "pistol", mitraillettes: "smg", fusils_pompe: "shotgun", fusils_assaut: "rifle", fusils_tactiques: "rifle",
    fusils_precision: "sniper", mitrailleuses: "lmg", lanceurs: "launcher", explosifs: "explosive", corps_a_corps: "melee"
};
const WEAPON_CLASS = Object.fromEntries(ITEMS.filter((i) => CATEGORY_CLASS[i.category]).map((i) => [i.id, CATEGORY_CLASS[i.category]]));

// Armes qui ne suivent pas les pièces de leur classe
const PARTS = {
    molotov: [["biere", 1], ["solvant", 1]],
    grenade_flash: [["douilles", 1], ["poudre", 1]],
    bombe_collante: [["poudre", 3], ["mecanisme_arme", 1]],
    couteau_edc: [["fer_traite", 2], ["cuir", 1]],
    cran_arret: [["fer_traite", 2], ["boulonnerie", 1]],
    machette: [["fer_traite", 3], ["cuir", 1]],
    batte: [["fer_traite", 2], ["cuir", 1]],
    club_golf: [["fer_traite", 2], ["cuir", 1]],
    queue_billard: [["fer_traite", 1], ["cuir", 1]],
    cle_serre_tube: [["fer_traite", 3]],
    matraque_telescopique: [["fer_traite", 2], ["cuir", 1]],
    taser: [["cuivre_traite", 3], ["mecanisme_arme", 1]]
};

// Munitions : un lot de douilles + de la poudre = 3 chargeurs
const AMMO = { inputs: [["douilles", 1], ["poudre", 1]], outputs: [["chargeur", 3]] };

// Toutes les armes du catalogue
const firearms = () => ITEMS.filter((i) => WEAPON_CLASS[i.id]);
const classOf = (weaponId) => WEAPON_CLASS[weaponId] || null;
const partsFor = (weaponId) => PARTS[weaponId] || CLASSES[classOf(weaponId)]?.parts || null;
const gameOf = (classId) => CLASSES[classId]?.game || "gear";

// Armes d'une catégorie de poids (« light » ou « heavy »), dans l'ordre du catalogue
function weaponsOf(weight) {
    return firearms().filter((w) => CLASSES[classOf(w.id)]?.weight === weight).map((w) => ({
        id: w.id, name: getItem(w.id).name, class: classOf(w.id), className: CLASSES[classOf(w.id)].name, parts: partsFor(w.id)
    }));
}

module.exports = { CLASSES, WEAPON_CLASS, AMMO, firearms, classOf, partsFor, gameOf, weaponsOf };
