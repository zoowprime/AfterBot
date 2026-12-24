// =========================================
// ARMURERIE — ce qu'elle a le droit de vendre, et ce qu'il faut pour le fabriquer
// -----------------------------------------
// Choix de Lenzo : pistolets, revolvers, certains fusils de précision et à pompe, une ou
// deux mitraillettes, un fusil tactique, toutes les armes de corps à corps, gilets et
// parachutes. Certains fusils d'assaut, visibles par la police seulement.
// Le reste (autres fusils, mitrailleuses, lanceurs, explosifs) ne se fabrique qu'en illégal
// (src/illegal/businesses.js, où TOUTES les armes sont fabricables).
// Pour ajouter ou retirer une arme : une ligne dans PUBLIC ou POLICE (prix conseillé en $).
// Les pièces d'une arme viennent de src/weapons/parts.js, comme en illégal.
// =========================================

const { WEAPON_CLASS, AMMO, partsFor, gameOf } = require("../weapons/parts");

const PUBLIC = {
    // Pistolets
    scorpio_nipper_38: 1650, klose_k17: 1900, girardi_es9: 1950, schlamm_drx: 2050, duke_1922: 2200, girardi_es18: 2450, klose_k17_mcd: 2600, fairview_kalinga_50: 2900,
    // Revolvers
    wortham_wcr1: 1700, hawk_little_38: 1800, hawk_little_morgan: 2100, scorpio_akulus: 2400, duke_mustang_357: 2500,
    // Mitraillettes : deux au plus
    deever_tech_dsg: 3200, schlamm_dw9: 3500,
    // Fusils à pompe
    shrewsbury_drifter: 3300, goodwin_comshot_12: 3500, fortune_son_moreland_850: 3700, mason_keen_longshot: 3400,
    // Fusil tactique : un seul
    hawk_little_mediator: 5200,
    // Fusils de précision
    wortham_w22: 5000, fortune_son_laird_350: 6200,
    // Corps à corps
    poing_americain: 130, couteau_edc: 160, cran_arret: 180, machette: 210, batte: 150, club_golf: 170, queue_billard: 120, marteau: 110, cle_serre_tube: 150, matraque_telescopique: 190, taser: 750,
    // Protection, sauts, munitions
    gilet_pare_balles: 600, parachute: 520, chargeur: 70
};

const POLICE = { duke_556: 4900, vom_feuer_vfg1: 5200 };

// Ce qui n'est pas une arme de src/weapons/parts.js
const GEAR = {
    gilet_pare_balles: { quantity: 1, cost: [["fer_traite", 4], ["cuir", 2], ["laine", 2]], game: "gear" },
    parachute: { quantity: 1, cost: [["laine", 6], ["cuir", 1], ["boulonnerie", 1]], game: "gear" },
    chargeur: { quantity: AMMO.outputs[0][1], cost: AMMO.inputs, game: "ammo" }
};

const RECIPES = Object.fromEntries(Object.keys({ ...PUBLIC, ...POLICE }).map((id) => [id,
    GEAR[id] || { quantity: 1, cost: partsFor(id), game: gameOf(WEAPON_CLASS[id]) }]));

module.exports = { PUBLIC, POLICE, RECIPES };
