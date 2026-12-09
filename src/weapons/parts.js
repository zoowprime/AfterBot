// =========================================
// ARMES — classes et pièces détachées (partagé)
// -----------------------------------------
// Sert à la tablette illégale (business Armes légères / Armes lourdes) et servira
// plus tard à l'armurerie (même pièces, mais avec numéro de série et une liste
// d'armes autorisées à la vente). Les armes de l'illégal n'ont PAS de numéro de série.
//
// Pour changer la classe d'une arme : modifie WEAPON_CLASS ci-dessous.
// Pour changer ce qu'il faut pour assembler une classe : modifie CLASSES.parts.
// Toutes les armes à feu du catalogue (armes_poing, armes_epaule) doivent avoir une classe.
// =========================================

const { ITEMS, getItem } = require("../inventory/catalogue");

// light = armes légères (pistolets, mitraillettes à une main) ; heavy = armes lourdes
const CLASSES = {
    pistol: { name: "Pistolets", weight: "light", parts: [["carcasse_pistolet", 1], ["canon_court", 1], ["mecanisme_arme", 1]] },
    smg: { name: "Mitraillettes", weight: "light", parts: [["carcasse_smg", 1], ["canon_court", 1], ["mecanisme_arme", 2]] },
    shotgun: { name: "Fusils à pompe", weight: "heavy", parts: [["carcasse_pompe", 1], ["canon_lisse", 1], ["mecanisme_arme", 1]] },
    rifle: { name: "Fusils d'assaut", weight: "heavy", parts: [["carcasse_fusil", 1], ["canon_long", 1], ["mecanisme_arme", 2]] },
    sniper: { name: "Fusils de précision", weight: "heavy", parts: [["carcasse_fusil", 1], ["canon_long", 1], ["mecanisme_arme", 1], ["lunette", 1]] }
};

// Classe de chaque arme du catalogue. Les noms sont fictifs : classement à vérifier par le staff.
const WEAPON_CLASS = {
    // Armes de poing
    klose_k17: "pistol", hawk_little_morgan: "pistol", wortham_w10: "pistol", zhang_wu_type9: "pistol",
    schlamm_drx: "pistol", hawk_little_38: "pistol", duke_mustang_357: "pistol", deever_tech_dsg: "smg",
    scorpio_nipper_38: "pistol", duke_1922: "smg",
    // Armes d'épaule
    hawk_little_mediator: "rifle", duke_556: "rifle", schlamm_dw9: "smg", adb_fra: "rifle", vom_feuer_vfg1: "rifle",
    goodwin_comshot_12: "shotgun", bzi_vatra: "rifle", vom_feuer_vf5: "smg", fortune_son_gorse_425: "shotgun",
    shrewsbury_hobo: "shotgun", mason_keen_longshot: "sniper", mason_keen_shortstraw: "shotgun", girardi_az1200: "shotgun",
    girardi_verro: "shotgun", girardi_super400: "shotgun", kozlov_hind: "rifle", wortham_w14: "rifle", fortune_son_laird_350: "sniper"
};

// Munitions : un lot de douilles + de la poudre = 3 chargeurs
const AMMO = { inputs: [["douilles", 1], ["poudre", 1]], outputs: [["chargeur", 3]] };

const FIREARM_CATEGORIES = ["armes_poing", "armes_epaule"];
const firearms = () => ITEMS.filter((i) => FIREARM_CATEGORIES.includes(i.category));
const classOf = (weaponId) => WEAPON_CLASS[weaponId] || null;
const partsFor = (weaponId) => CLASSES[classOf(weaponId)]?.parts || null;

// Armes d'une catégorie de poids (« light » ou « heavy »), dans l'ordre du catalogue
function weaponsOf(weight) {
    return firearms().filter((w) => CLASSES[classOf(w.id)]?.weight === weight).map((w) => ({
        id: w.id, name: getItem(w.id).name, class: classOf(w.id), className: CLASSES[classOf(w.id)].name, parts: partsFor(w.id)
    }));
}

module.exports = { CLASSES, WEAPON_CLASS, AMMO, firearms, classOf, partsFor, weaponsOf };
