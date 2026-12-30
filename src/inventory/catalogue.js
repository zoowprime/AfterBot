// =========================================
// CATALOGUE DES OBJETS — la liste de tout ce qui peut exister dans un inventaire
// -----------------------------------------
// Pour ajouter un objet : copie une ligne et change les valeurs.
//   id         : nom court, en minuscules, sans accent ni espace (= nom de l'icône)
//   category   : la catégorie (voir CATEGORIES juste en dessous) : sert au menu staff « donner »
//   name       : nom affiché dans la case (court : ~12 caractères)
//   emoji      : affiché dans les menus Discord
//   weight     : poids en GRAMMES (1 kg = 1000)
//   stackable  : true = s'empile dans une seule case (xN) ; false = 1 case par objet
//   use        : ce que fait « Utiliser » (absent = ne s'utilise pas)
//                { kind: "consume", text: "manges" } : retire 1 unité, ex. « Tu manges : Pain »
//                  hunger / thirst (optionnels) : points de faim / soif rendus (sur 100, voir src/session/presence.js)
//                { kind: "pack", content: [[id, quantité], …] } : caisse qui s'ouvre et rend son contenu
//                { kind: "show" } : montrer le document à un joueur
//   document   : true = papiers créés par /personnage (ne se donnent pas, ne se jettent pas)
//   serial     : true = n'existe qu'avec un numéro (« cle_vehicule:12 ») : le staff ne peut pas le donner
//   drug       : petit nom d'une drogue : elle porte le nom choisi par ses producteurs
//                (src/illegal/drugs.js) et se vend dans la rue (src/illegal/street.js)
//   description : phrase affichée sur la fiche de l'objet (facultatif)
//   wear       : se porte sur la silhouette de l'inventaire (voir src/inventory/equipment.js)
//                { slot: "sac" | "gilet" | "parachute" | "accessoire" }
//                bag : { slots, maxWeight } = sac qui s'ouvre (cases et poids à part, en plus des 8 kg)
//
// L'icône de chaque objet : assets/inventory/icons/<id>.png (PNG 256×256, fond transparent).
// Icônes officielles : scripts/icones/officielles/<id>.webp, puis node scripts/icones/officielles.js
// Sans icône, le bot dessine un rond avec les initiales.
// =========================================

// Familles de catégories : un menu par famille côté Discord (25 choix maximum par menu),
// un titre par famille dans le panel staff.
const GROUPS = [
    { id: "armes", name: "Armes", emoji: "🔫" },
    { id: "quotidien", name: "Vie quotidienne", emoji: "🎒" },
    { id: "metiers", name: "Métiers et illégal", emoji: "💼" }
];

// Catégories du menu staff « donner » (Discord et panel). Ordre = ordre du menu.
const CATEGORIES = [
    { group: "armes", id: "pistolets", name: "Pistolets", emoji: "🔫" },
    { group: "armes", id: "revolvers", name: "Revolvers", emoji: "🔫" },
    { group: "armes", id: "mitraillettes", name: "Mitraillettes", emoji: "🔫" },
    { group: "armes", id: "fusils_pompe", name: "Fusils à pompe", emoji: "🔫" },
    { group: "armes", id: "fusils_assaut", name: "Fusils d'assaut", emoji: "🔫" },
    { group: "armes", id: "fusils_tactiques", name: "Fusils tactiques", emoji: "🔫" },
    { group: "armes", id: "fusils_precision", name: "Fusils de précision", emoji: "🎯" },
    { group: "armes", id: "mitrailleuses", name: "Mitrailleuses", emoji: "🔫" },
    { group: "armes", id: "lanceurs", name: "Lanceurs", emoji: "🚀" },
    { group: "armes", id: "explosifs", name: "Explosifs", emoji: "💣" },
    { group: "armes", id: "corps_a_corps", name: "Corps à corps", emoji: "🔪" },
    { group: "armes", id: "munitions", name: "Munitions", emoji: "🧱" },
    { group: "armes", id: "pieces_armes", name: "Pièces d'armes", emoji: "🔩" },
    { group: "quotidien", id: "argent", name: "Argent", emoji: "💵" },
    { group: "quotidien", id: "nourriture", name: "Nourriture", emoji: "🍔" },
    { group: "quotidien", id: "boissons", name: "Boissons", emoji: "🥤" },
    { group: "quotidien", id: "equipement", name: "Équipement", emoji: "🦺" },
    { group: "quotidien", id: "vetements", name: "Vêtements et accessoires", emoji: "🧢" },
    { group: "quotidien", id: "outils", name: "Outils", emoji: "🧰" },
    { group: "quotidien", id: "papiers", name: "Papiers", emoji: "🪪" },
    { group: "metiers", id: "soins", name: "Soins", emoji: "🩹" },
    { group: "metiers", id: "medicaments", name: "Médicaments", emoji: "💊" },
    { group: "metiers", id: "ingredients_med", name: "Ingrédients médicaux", emoji: "🌿" },
    { group: "metiers", id: "agricole", name: "Agricole", emoji: "🌾" },
    { group: "metiers", id: "cuisine", name: "Cuisine de fast-food", emoji: "🍳" },
    { group: "metiers", id: "metallurgie", name: "Métallurgie", emoji: "🏭" },
    { group: "metiers", id: "illegal", name: "Illégal", emoji: "🕶️" }
];

const ITEMS = [
    // ---- Argent ----
    { id: "argent", category: "argent", name: "Argent", emoji: "💵", weight: 0, stackable: true, cash: true },

    // ---- Papiers (créés par /personnage) ----
    { id: "carte_identite", category: "papiers", name: "Carte d'identité", emoji: "🪪", weight: 5, stackable: false, document: true, use: { kind: "show" } },
    { id: "permis", category: "papiers", name: "Permis", emoji: "🚗", weight: 5, stackable: false, document: true, use: { kind: "show" } },
    // Licences médicales : délivrées par le staff (au nom du gouvernement), voir src/hospital/licences.js
    { id: "licence_medecin", category: "papiers", name: "Licence médicale", emoji: "🩺", weight: 5, stackable: false, document: true, use: { kind: "show" } },
    { id: "autorisation_infirmier", category: "papiers", name: "Autorisation IDE", emoji: "💉", weight: 5, stackable: false, document: true, use: { kind: "show" } },
    // Véhicules (src/dealership/vehicles.js) : remis à la vente, un par véhicule
    { id: "carte_grise", category: "papiers", name: "Carte grise", emoji: "📄", weight: 5, stackable: false, document: true, serial: true, use: { kind: "show" } },
    { id: "cle_vehicule", category: "papiers", name: "Clé de véhicule", emoji: "🔑", weight: 40, stackable: true, serial: true },
    // Clé d'un bien (src/realestate/) : le numéro est celui de la serrure
    { id: "cle_propriete", category: "papiers", name: "Clé de logement", emoji: "🗝️", weight: 30, stackable: true, serial: true },
    // Facture papier d'une ferme (src/farm/invoices.js) : se lit et se paie dans le panel
    { id: "facture", category: "papiers", name: "Facture", emoji: "🧾", weight: 2, stackable: true },

    // ---- Pistolets ----
    { id: "klose_k17", category: "pistolets", name: "Klose K17", emoji: "🔫", weight: 900, stackable: false },
    { id: "klose_k17_mcd", category: "pistolets", name: "Klose K17 MCD", emoji: "🔫", weight: 1100, stackable: false },
    { id: "schlamm_drx", category: "pistolets", name: "Schlamm DRX", emoji: "🔫", weight: 1000, stackable: false },
    { id: "scorpio_nipper_38", category: "pistolets", name: "Scorpio Nipper .38", emoji: "🔫", weight: 600, stackable: false },
    { id: "duke_1922", category: "pistolets", name: "Duke 1922", emoji: "🔫", weight: 1200, stackable: false },
    { id: "fairview_kalinga_50", category: "pistolets", name: "Fairview Kalinga .50", emoji: "🔫", weight: 1900, stackable: false },
    { id: "girardi_es9", category: "pistolets", name: "Girardi ES9", emoji: "🔫", weight: 950, stackable: false },
    { id: "girardi_es18", category: "pistolets", name: "Girardi ES18", emoji: "🔫", weight: 1200, stackable: false },

    // ---- Revolvers ----
    { id: "hawk_little_morgan", category: "revolvers", name: "Hawk & Little Morgan", emoji: "🔫", weight: 1100, stackable: false },
    { id: "hawk_little_38", category: "revolvers", name: "Hawk & Little .38", emoji: "🔫", weight: 950, stackable: false },
    { id: "duke_mustang_357", category: "revolvers", name: "Duke Mustang .357", emoji: "🔫", weight: 1300, stackable: false },
    { id: "scorpio_akulus", category: "revolvers", name: "Scorpio Akulus", emoji: "🔫", weight: 1200, stackable: false },
    { id: "wortham_wcr1", category: "revolvers", name: "Wortham WCR1", emoji: "🔫", weight: 650, stackable: false },

    // ---- Mitraillettes ----
    { id: "wortham_w10", category: "mitraillettes", name: "Wortham W-10", emoji: "🔫", weight: 1500, stackable: false },
    { id: "zhang_wu_type9", category: "mitraillettes", name: "Zhang Wu Type 9", emoji: "🔫", weight: 1000, stackable: false },
    { id: "deever_tech_dsg", category: "mitraillettes", name: "Deever Tech DSG", emoji: "🔫", weight: 2000, stackable: false },
    { id: "schlamm_dw9", category: "mitraillettes", name: "Schlamm DW-9", emoji: "🔫", weight: 2800, stackable: false },
    { id: "bzi_vatra", category: "mitraillettes", name: "BZI Vatra", emoji: "🔫", weight: 3600, stackable: false },
    { id: "vom_feuer_vf5", category: "mitraillettes", name: "Vom Feuer VF5", emoji: "🔫", weight: 3000, stackable: false },
    { id: "vom_feuer_vf5c", category: "mitraillettes", name: "Vom Feuer VF5C", emoji: "🔫", weight: 2500, stackable: false },
    { id: "adb_pd90", category: "mitraillettes", name: "ADB PD-90", emoji: "🔫", weight: 2600, stackable: false },

    // ---- Fusils à pompe ----
    { id: "goodwin_comshot_12", category: "fusils_pompe", name: "Goodwin Comshot 12", emoji: "🔫", weight: 3400, stackable: false },
    { id: "fortune_son_gorse_425", category: "fusils_pompe", name: "Fortune & Son Gorse 425", emoji: "🔫", weight: 2200, stackable: false },
    { id: "fortune_son_moreland_850", category: "fusils_pompe", name: "Fortune & Son Moreland 850", emoji: "🔫", weight: 3300, stackable: false },
    { id: "shrewsbury_hobo", category: "fusils_pompe", name: "Shrewsbury Hobo", emoji: "🔫", weight: 2300, stackable: false },
    { id: "shrewsbury_drifter", category: "fusils_pompe", name: "Shrewsbury Drifter", emoji: "🔫", weight: 3000, stackable: false },
    { id: "mason_keen_longshot", category: "fusils_pompe", name: "Mason & Keen Longshot", emoji: "🔫", weight: 3000, stackable: false },
    { id: "mason_keen_shortstraw", category: "fusils_pompe", name: "Mason & Keen Shortstraw", emoji: "🔫", weight: 2000, stackable: false },
    { id: "girardi_az1200", category: "fusils_pompe", name: "Girardi AZ1200", emoji: "🔫", weight: 3200, stackable: false },
    { id: "girardi_verro", category: "fusils_pompe", name: "Girardi Verro", emoji: "🔫", weight: 2200, stackable: false },
    { id: "girardi_super400", category: "fusils_pompe", name: "Girardi Super400", emoji: "🔫", weight: 4000, stackable: false },
    { id: "kozlov_kvga12", category: "fusils_pompe", name: "Kozlov KVGA-12", emoji: "🔫", weight: 3600, stackable: false },

    // ---- Fusils d'assaut ----
    { id: "duke_556", category: "fusils_assaut", name: "Duke 556", emoji: "🔫", weight: 3000, stackable: false },
    { id: "adb_fra", category: "fusils_assaut", name: "ADB FRA", emoji: "🔫", weight: 3500, stackable: false },
    { id: "vom_feuer_vfg1", category: "fusils_assaut", name: "Vom Feuer VF-G1", emoji: "🔫", weight: 3300, stackable: false },
    { id: "kozlov_hind", category: "fusils_assaut", name: "Kozlov Hind", emoji: "🔫", weight: 2900, stackable: false },
    { id: "kozlov_kz59", category: "fusils_assaut", name: "Kozlov KZ-59", emoji: "🔫", weight: 3500, stackable: false },
    { id: "hillinger_heathen", category: "fusils_assaut", name: "Hillinger Heathen", emoji: "🔫", weight: 3600, stackable: false },

    // ---- Fusils tactiques ----
    { id: "hawk_little_mediator", category: "fusils_tactiques", name: "Hawk & Little Mediator", emoji: "🔫", weight: 3200, stackable: false },
    { id: "wortham_w14", category: "fusils_tactiques", name: "Wortham W-14", emoji: "🔫", weight: 3800, stackable: false },
    { id: "hillinger_m306", category: "fusils_tactiques", name: "Hillinger M306", emoji: "🔫", weight: 4100, stackable: false },
    { id: "hillinger_m306_tmr", category: "fusils_tactiques", name: "Hillinger M306 TMR", emoji: "🔫", weight: 4400, stackable: false },

    // ---- Fusils de précision ----
    { id: "fortune_son_laird_350", category: "fusils_precision", name: "Fortune & Son Laird 350", emoji: "🔫", weight: 4500, stackable: false },
    { id: "fairview_ff50", category: "fusils_precision", name: "Fairview FF-50", emoji: "🔫", weight: 6500, stackable: false },
    { id: "fairview_ffsr", category: "fusils_precision", name: "Fairview FF-SR", emoji: "🔫", weight: 5000, stackable: false },
    { id: "shrewsbury_sm69", category: "fusils_precision", name: "Shrewsbury SM-69", emoji: "🔫", weight: 4300, stackable: false },
    { id: "shrewsbury_sms01", category: "fusils_precision", name: "Shrewsbury SMS-01", emoji: "🔫", weight: 4800, stackable: false },
    { id: "wortham_w22", category: "fusils_precision", name: "Wortham W-22", emoji: "🔫", weight: 2300, stackable: false },

    // ---- Mitrailleuses ----
    { id: "adb_m350", category: "mitrailleuses", name: "ADB M350", emoji: "🔫", weight: 7000, stackable: false },
    { id: "goodwin_lmg6", category: "mitrailleuses", name: "Goodwin LMG-6", emoji: "🔫", weight: 7000, stackable: false },

    // ---- Lanceurs ----
    { id: "deever_tech_glr40", category: "lanceurs", name: "Deever Tech GLR40", emoji: "🚀", weight: 5500, stackable: false },
    { id: "hauners_h_at", category: "lanceurs", name: "Hauners H-AT", emoji: "🚀", weight: 4000, stackable: false },
    { id: "hillinger_boomer", category: "lanceurs", name: "Hillinger Boomer", emoji: "🚀", weight: 2900, stackable: false },

    // ---- Explosifs ----
    { id: "grenade_flash", category: "explosifs", name: "Grenade flash", emoji: "💣", weight: 300, stackable: true },
    { id: "grenade_frag", category: "explosifs", name: "Grenade à fragmentation", emoji: "💣", weight: 400, stackable: true },
    { id: "molotov", category: "explosifs", name: "Cocktail Molotov", emoji: "💣", weight: 700, stackable: true },
    { id: "bombe_collante", category: "explosifs", name: "Bombe collante", emoji: "💣", weight: 800, stackable: true },

    // ---- Corps à corps ----
    { id: "couteau_edc", category: "corps_a_corps", name: "Couteau EDC", emoji: "🔪", weight: 250, stackable: false },
    { id: "cran_arret", category: "corps_a_corps", name: "Couteau à cran d'arrêt", emoji: "🔪", weight: 150, stackable: false },
    { id: "machette", category: "corps_a_corps", name: "Machette", emoji: "🔪", weight: 700, stackable: false },
    { id: "batte", category: "corps_a_corps", name: "Batte", emoji: "🏏", weight: 1000, stackable: false },
    { id: "club_golf", category: "corps_a_corps", name: "Club de golf", emoji: "🔪", weight: 450, stackable: false },
    { id: "queue_billard", category: "corps_a_corps", name: "Queue de billard", emoji: "🔪", weight: 550, stackable: false },
    { id: "marteau", category: "corps_a_corps", name: "Marteau", emoji: "🔪", weight: 700, stackable: false },
    { id: "cle_serre_tube", category: "corps_a_corps", name: "Clé serre-tube", emoji: "🔪", weight: 1500, stackable: false },
    { id: "poing_americain", category: "corps_a_corps", name: "Poing américain", emoji: "🔪", weight: 200, stackable: false },
    { id: "matraque_telescopique", category: "corps_a_corps", name: "Matraque télescopique", emoji: "🦯", weight: 500, stackable: false },
    { id: "taser", category: "corps_a_corps", name: "Taser", emoji: "⚡", weight: 400, stackable: false },

    // ---- Munitions ----
    { id: "chargeur", category: "munitions", name: "Chargeur", emoji: "🧱", weight: 250, stackable: true },

    // ---- Équipement ----
    // Un appareil par joueur : l'objet réel s'appelle « afterphone:<n° d'appareil> » (src/phone/handsets.js)
    { id: "afterphone", category: "equipement", name: "AfterPhone", emoji: "📱", weight: 200, stackable: false, description: "Un AfterPhone. Celui qui l'a sur lui peut l'ouvrir et s'en servir." },
    // Une tablette par joueur : l'objet réel s'appelle « afterpad:<n° de tablette> » (src/phone/tablets.js)
    { id: "afterpad", category: "equipement", name: "AfterPad", emoji: "📲", weight: 450, stackable: false, description: "La tablette reliée à l'AfterPhone de son propriétaire. Celui qui l'a sur lui peut l'ouvrir et s'en servir." },
    { id: "jumelles", category: "equipement", name: "Jumelles", emoji: "🔭", weight: 700, stackable: false },
    { id: "lampe_torche", category: "equipement", name: "Lampe de poche", emoji: "🔦", weight: 300, stackable: false },
    { id: "canne_peche", category: "equipement", name: "Canne à pêche", emoji: "🎣", weight: 1200, stackable: false },
    { id: "gilet_pare_balles", category: "equipement", name: "Protection pare-balles", emoji: "🦺", weight: 3500, stackable: false, wear: { slot: "gilet" } },
    { id: "sac_sport", category: "equipement", name: "Sac de sport", emoji: "🎒", weight: 800, stackable: false, wear: { slot: "sac", bag: { slots: 6, maxWeight: 20000 } } },
    { id: "parachute", category: "equipement", name: "Parachute", emoji: "🪂", weight: 5000, stackable: false, wear: { slot: "parachute" } },

    // ---- Vêtements et accessoires (esthétique : se portent sur la silhouette) ----
    { id: "casquette", category: "vetements", name: "Casquette", emoji: "🧢", weight: 100, stackable: false, wear: { slot: "accessoire" } },
    { id: "lunettes_soleil", category: "vetements", name: "Lunettes de soleil", emoji: "🕶️", weight: 50, stackable: false, wear: { slot: "accessoire" } },

    // ---- Nourriture ----
    { id: "pain", category: "nourriture", name: "Pain", emoji: "🍞", weight: 250, stackable: true, use: { kind: "consume", text: "manges", hunger: 25 } },
    { id: "burger", category: "nourriture", name: "Burger", emoji: "🍔", weight: 300, stackable: true, use: { kind: "consume", text: "manges", hunger: 45 } },
    { id: "sandwich", category: "nourriture", name: "Sandwich", emoji: "🥪", weight: 250, stackable: true, use: { kind: "consume", text: "manges", hunger: 35 } },
    { id: "chips", category: "nourriture", name: "Chips", emoji: "🥔", weight: 100, stackable: true, use: { kind: "consume", text: "manges", hunger: 10 } },
    { id: "donut", category: "nourriture", name: "Donut", emoji: "🍩", weight: 80, stackable: true, use: { kind: "consume", text: "manges", hunger: 15 } },
    // Fast-foods (src/fastfood/) : burgers, accompagnements, et menus qui s'ouvrent comme une caisse
    { id: "cheeseburger", category: "nourriture", name: "Cheeseburger", emoji: "🍔", weight: 320, stackable: true, use: { kind: "consume", text: "manges", hunger: 50 } },
    { id: "burger_bacon", category: "nourriture", name: "Double bacon", emoji: "🥓", weight: 480, stackable: true, description: "Deux steaks, double cheddar et bacon grillé.", use: { kind: "consume", text: "manges", hunger: 75 } },
    { id: "burger_poulet", category: "nourriture", name: "Burger poulet", emoji: "🍗", weight: 320, stackable: true, description: "Poulet croustillant, salade et tomate.", use: { kind: "consume", text: "manges", hunger: 50 } },
    { id: "burger_oeuf", category: "nourriture", name: "Burger œuf bacon", emoji: "🍳", weight: 380, stackable: true, description: "Steak, bacon grillé et œuf au plat.", use: { kind: "consume", text: "manges", hunger: 60 } },
    { id: "frites", category: "nourriture", name: "Frites", emoji: "🍟", weight: 150, stackable: true, use: { kind: "consume", text: "manges", hunger: 25 } },
    { id: "nuggets", category: "nourriture", name: "Nuggets", emoji: "🍗", weight: 180, stackable: true, use: { kind: "consume", text: "manges", hunger: 35 } },
    { id: "menu_classique", category: "nourriture", name: "Menu classique", emoji: "🛍️", weight: 800, stackable: false, description: "Un burger, des frites et un milkshake.", use: { kind: "pack", content: [["burger", 1], ["frites", 1], ["milkshake", 1]] } },
    { id: "menu_cheese", category: "nourriture", name: "Menu cheese", emoji: "🛍️", weight: 820, stackable: false, description: "Un cheeseburger, des frites et un milkshake.", use: { kind: "pack", content: [["cheeseburger", 1], ["frites", 1], ["milkshake", 1]] } },
    { id: "menu_bacon", category: "nourriture", name: "Menu double bacon", emoji: "🛍️", weight: 980, stackable: false, description: "Un double bacon, des frites et un milkshake.", use: { kind: "pack", content: [["burger_bacon", 1], ["frites", 1], ["milkshake", 1]] } },
    { id: "menu_poulet", category: "nourriture", name: "Menu poulet", emoji: "🛍️", weight: 850, stackable: false, description: "Un burger poulet, des nuggets et un milkshake.", use: { kind: "pack", content: [["burger_poulet", 1], ["nuggets", 1], ["milkshake", 1]] } },

    // ---- Boissons ----
    { id: "eau", category: "boissons", name: "Bouteille d'eau", emoji: "💧", weight: 500, stackable: true, use: { kind: "consume", text: "bois", thirst: 40 } },
    { id: "soda", category: "boissons", name: "Soda", emoji: "🥤", weight: 350, stackable: true, use: { kind: "consume", text: "bois", thirst: 25, hunger: 3 } },
    { id: "cafe", category: "boissons", name: "Café", emoji: "☕", weight: 250, stackable: true, use: { kind: "consume", text: "bois", thirst: 15 } },
    { id: "biere", category: "boissons", name: "Bière", emoji: "🍺", weight: 350, stackable: true, use: { kind: "consume", text: "bois", thirst: 20 } },
    { id: "milkshake", category: "boissons", name: "Milkshake", emoji: "🥤", weight: 350, stackable: true, use: { kind: "consume", text: "bois", thirst: 30, hunger: 10 } },

    // ---- Outils ----
    { id: "kit_reparation", category: "outils", name: "Kit de réparation", emoji: "🧰", weight: 1500, stackable: false, description: "Pour remettre ton véhicule en état toi-même, une seule fois. En vente chez les garages.", use: { kind: "consume", text: "répares ton véhicule avec" } },
    { id: "tournevis", category: "outils", name: "Tournevis", emoji: "🪛", weight: 200, stackable: false },
    { id: "crochet", category: "outils", name: "Crochet de serrure", emoji: "🗝️", weight: 50, stackable: true },

    // Braquages (src/heist/)
    { id: "perceuse", category: "outils", name: "Perceuse", emoji: "🛠️", weight: 2500, stackable: false, description: "Perce les serrures les plus solides. La mèche finit par casser." },
    { id: "pied_de_biche", category: "outils", name: "Pied-de-biche", emoji: "🪝", weight: 1500, stackable: false, description: "Ouvre une porte en quelques secondes. Tout le quartier l'entend." },

    // ---- Cuisine des fast-foods (src/fastfood/) : ce qui est cuit ou préparé avant l'assemblage ----
    { id: "steak_grille", category: "cuisine", name: "Steak grillé", emoji: "🥩", weight: 150, stackable: true },
    { id: "bacon_grille", category: "cuisine", name: "Bacon grillé", emoji: "🥓", weight: 40, stackable: true },
    { id: "poulet_croustillant", category: "cuisine", name: "Poulet croustillant", emoji: "🍗", weight: 180, stackable: true },
    { id: "crudites", category: "cuisine", name: "Crudités", emoji: "🥗", weight: 80, stackable: true, description: "Salade, tomate et oignon tranchés." },
    { id: "cheddar", category: "cuisine", name: "Cheddar", emoji: "🧀", weight: 25, stackable: true },
    { id: "sauce_burger", category: "cuisine", name: "Sauce burger", emoji: "🥫", weight: 30, stackable: true },

    // ---- Métallurgie (src/metal/) : minerai, métal traité, outils de garage, caisses ----
    { id: "minerai_fer", category: "metallurgie", name: "Minerai de fer", emoji: "🪨", weight: 800, stackable: true },
    { id: "minerai_cuivre", category: "metallurgie", name: "Minerai de cuivre", emoji: "🪨", weight: 800, stackable: true },
    { id: "charbon", category: "metallurgie", name: "Charbon", emoji: "⚫", weight: 300, stackable: true },
    { id: "fer_traite", category: "metallurgie", name: "Fer traité", emoji: "⚙️", weight: 500, stackable: true },
    { id: "cuivre_traite", category: "metallurgie", name: "Cuivre traité", emoji: "🟠", weight: 500, stackable: true },
    { id: "jeu_cles", category: "outils", name: "Jeu de clés", emoji: "🔧", weight: 800, stackable: false, description: "Clés plates pour démonter et resserrer. Pour la réparation." },
    { id: "cle_vierge", category: "outils", name: "Clé vierge", emoji: "🗝️", weight: 30, stackable: true, description: "À tailler par une agence immobilière pour faire un double." },
    { id: "serrure", category: "outils", name: "Serrure", emoji: "🔒", weight: 900, stackable: true, description: "Serrure neuve et son barillet, posée par une agence immobilière." },
    { id: "menottes", category: "equipement", name: "Menottes", emoji: "🔗", weight: 350, stackable: true, description: "Une paire de menottes en acier, pour les agents du VDPD. Elles se passent depuis la tablette de police." },
    { id: "boulonnerie", category: "outils", name: "Lot de boulons", emoji: "🔩", weight: 500, stackable: true, description: "Boulons et écrous de toutes tailles." },
    { id: "cric", category: "outils", name: "Cric hydraulique", emoji: "🛞", weight: 3000, stackable: false, description: "Pour lever un véhicule au garage." },
    { id: "cle_choc", category: "outils", name: "Clé à choc", emoji: "🔧", weight: 1200, stackable: false, description: "Pour démonter des roues en quelques secondes. Pour la custom." },
    { id: "pistolet_peinture", category: "outils", name: "Pistolet à peinture", emoji: "🎨", weight: 500, stackable: false, description: "Pour repeindre une carrosserie. Pour la custom." },
    { id: "kit_custom", category: "outils", name: "Kit de custom", emoji: "🧰", weight: 2200, stackable: false, description: "Clé à choc, pistolet à peinture et boulons : tout pour une custom, dans une seule case." },
    // Caisses : « Utiliser » les ouvre et rend le contenu (poids = celui du contenu)
    { id: "caisse_garage", category: "metallurgie", name: "Caisse garage", emoji: "📦", weight: 6700, stackable: false, description: "Un kit de réparation, un kit de custom et un cric.", use: { kind: "pack", content: [["kit_reparation", 1], ["kit_custom", 1], ["cric", 1]] } },
    { id: "caisse_pistolet", category: "metallurgie", name: "Caisse pistolets", emoji: "📦", weight: 2550, stackable: false, description: "Les pièces de 3 pistolets.", use: { kind: "pack", content: [["carcasse_pistolet", 3], ["canon_court", 3], ["mecanisme_arme", 3]] } },
    { id: "caisse_smg", category: "metallurgie", name: "Caisse mitraillettes", emoji: "📦", weight: 3100, stackable: false, description: "Les pièces de 2 mitraillettes.", use: { kind: "pack", content: [["carcasse_smg", 2], ["canon_court", 2], ["mecanisme_arme", 4]] } },
    { id: "caisse_pompe", category: "metallurgie", name: "Caisse fusils à pompe", emoji: "📦", weight: 4600, stackable: false, description: "Les pièces de 2 fusils à pompe.", use: { kind: "pack", content: [["carcasse_pompe", 2], ["canon_lisse", 2], ["mecanisme_arme", 2]] } },
    { id: "caisse_fusil", category: "metallurgie", name: "Caisse fusils d'assaut", emoji: "📦", weight: 5400, stackable: false, description: "Les pièces de 2 fusils d'assaut.", use: { kind: "pack", content: [["carcasse_fusil", 2], ["canon_long", 2], ["mecanisme_arme", 4]] } },
    { id: "caisse_precision", category: "metallurgie", name: "Caisse précision", emoji: "📦", weight: 2900, stackable: false, description: "Les pièces d'un fusil de précision, lunette comprise.", use: { kind: "pack", content: [["carcasse_fusil", 1], ["canon_long", 1], ["mecanisme_arme", 1], ["lunette", 1]] } },
    { id: "caisse_munitions", category: "metallurgie", name: "Caisse munitions", emoji: "📦", weight: 1500, stackable: false, description: "Douilles et poudre pour 3 fabrications de chargeurs.", use: { kind: "pack", content: [["douilles", 3], ["poudre", 3]] } },

    // ---- Soins ----
    { id: "bandage", category: "soins", name: "Bandage", emoji: "🩹", weight: 50, stackable: true, use: { kind: "consume", text: "mets" } },

    // ---- Médicaments et ingrédients (pharmacie de l'hôpital, voir src/hospital/pharmacy.js) ----
    { id: "antalgique", category: "medicaments", name: "Antalgique léger", emoji: "💊", weight: 60, stackable: true },
    { id: "sirop_febrifuge", category: "medicaments", name: "Sirop fébrifuge", emoji: "💊", weight: 60, stackable: true },
    { id: "serum", category: "medicaments", name: "Sérum physio.", emoji: "💊", weight: 60, stackable: true },
    { id: "antibiotique", category: "medicaments", name: "Antibiotique", emoji: "💊", weight: 60, stackable: true },
    { id: "hemostatique", category: "medicaments", name: "Hémostatique", emoji: "💊", weight: 60, stackable: true },
    { id: "morphine", category: "medicaments", name: "Morphine", emoji: "💊", weight: 60, stackable: true },
    { id: "anesthesiant", category: "medicaments", name: "Anesthésiant", emoji: "💊", weight: 60, stackable: true },
    { id: "substitut", category: "medicaments", name: "Substitut sevrage", emoji: "💊", weight: 60, stackable: true },
    { id: "adrenaline", category: "medicaments", name: "Adrénaline", emoji: "💊", weight: 60, stackable: true },
    { id: "ecorce_saule", category: "ingredients_med", name: "Écorce de saule", emoji: "🌿", weight: 100, stackable: true },
    { id: "menthe", category: "ingredients_med", name: "Menthe", emoji: "🌿", weight: 100, stackable: true },
    { id: "eau_sterile", category: "ingredients_med", name: "Eau stérile", emoji: "🌿", weight: 100, stackable: true },
    { id: "echinacee", category: "ingredients_med", name: "Échinacée", emoji: "🌿", weight: 100, stackable: true },
    { id: "miel", category: "ingredients_med", name: "Miel", emoji: "🌿", weight: 100, stackable: true },
    { id: "sel", category: "ingredients_med", name: "Sel", emoji: "🌿", weight: 100, stackable: true },
    { id: "penicilline", category: "ingredients_med", name: "Pénicilline", emoji: "🌿", weight: 100, stackable: true },
    { id: "ail_sauvage", category: "ingredients_med", name: "Ail sauvage", emoji: "🌿", weight: 100, stackable: true },
    { id: "ortie", category: "ingredients_med", name: "Ortie", emoji: "🌿", weight: 100, stackable: true },
    { id: "aloe_vera", category: "ingredients_med", name: "Aloe vera", emoji: "🌿", weight: 100, stackable: true },
    { id: "pavot", category: "ingredients_med", name: "Pavot", emoji: "🌿", weight: 100, stackable: true },
    { id: "alcool_medical", category: "ingredients_med", name: "Alcool médical", emoji: "🌿", weight: 100, stackable: true },
    { id: "valeriane", category: "ingredients_med", name: "Valériane", emoji: "🌿", weight: 100, stackable: true },
    { id: "ephedra", category: "ingredients_med", name: "Éphédra", emoji: "🌿", weight: 100, stackable: true },
    { id: "digitale", category: "ingredients_med", name: "Digitale", emoji: "🌿", weight: 100, stackable: true },

    // ---- Illégal (voir src/illegal/illegal.js) ----
    // L'avoir sur soi ouvre la tablette dans le panel (Métiers → Illégal)
    { id: "tablette_illegale", category: "illegal", name: "Tablette", emoji: "📱", weight: 700, stackable: false },
    // Pièces d'armes : partagées avec la future armurerie (voir src/weapons/parts.js)
    { id: "carcasse_pistolet", category: "pieces_armes", name: "Carcasse pistolet", emoji: "🔩", weight: 400, stackable: true },
    { id: "carcasse_smg", category: "pieces_armes", name: "Carcasse mitraillette", emoji: "🔩", weight: 900, stackable: true },
    { id: "carcasse_pompe", category: "pieces_armes", name: "Carcasse fusil à pompe", emoji: "🔩", weight: 1400, stackable: true },
    { id: "carcasse_fusil", category: "pieces_armes", name: "Carcasse fusil", emoji: "🔩", weight: 1500, stackable: true },
    { id: "canon_court", category: "pieces_armes", name: "Canon court", emoji: "🔩", weight: 250, stackable: true },
    { id: "canon_lisse", category: "pieces_armes", name: "Canon lisse", emoji: "🔩", weight: 700, stackable: true },
    { id: "canon_long", category: "pieces_armes", name: "Canon long", emoji: "🔩", weight: 800, stackable: true },
    { id: "mecanisme_arme", category: "pieces_armes", name: "Mécanisme", emoji: "⚙️", weight: 200, stackable: true },
    { id: "lunette", category: "pieces_armes", name: "Lunette de visée", emoji: "🔭", weight: 400, stackable: true },
    { id: "douilles", category: "pieces_armes", name: "Lot de douilles", emoji: "🧱", weight: 300, stackable: true },
    { id: "poudre", category: "pieces_armes", name: "Poudre", emoji: "🧂", weight: 200, stackable: true },
    // Matières et produits (business Drogue)
    // Graines de chanvre et engrais : légaux, produits par les fermes (src/farm/)
    { id: "graines_cannabis", category: "agricole", name: "Graines de chanvre", emoji: "🌱", weight: 10, stackable: true },
    { id: "engrais", category: "agricole", name: "Sac d'engrais", emoji: "🌾", weight: 500, stackable: true },
    // Récoltes des fermes : ingrédients des fast-foods (le pain est dans Nourriture)
    { id: "tomate", category: "agricole", name: "Tomate", emoji: "🍅", weight: 150, stackable: true },
    { id: "salade", category: "agricole", name: "Salade", emoji: "🥬", weight: 300, stackable: true },
    { id: "oignon", category: "agricole", name: "Oignon", emoji: "🧅", weight: 120, stackable: true },
    { id: "pomme_de_terre", category: "agricole", name: "Pomme de terre", emoji: "🥔", weight: 200, stackable: true },
    { id: "ble", category: "agricole", name: "Botte de blé", emoji: "🌾", weight: 2000, stackable: true },
    // Élevage (src/farm/livestock.js) : produits bruts, à transformer par les fast-foods et restaurants
    { id: "oeuf", category: "agricole", name: "Œuf", emoji: "🥚", weight: 60, stackable: true },
    { id: "lait", category: "agricole", name: "Bouteille de lait", emoji: "🥛", weight: 1000, stackable: true },
    { id: "laine", category: "agricole", name: "Toison de laine", emoji: "🧶", weight: 800, stackable: true },
    { id: "cuir", category: "agricole", name: "Peau de cuir", emoji: "🟫", weight: 3000, stackable: true },
    { id: "fumier", category: "agricole", name: "Sac de fumier", emoji: "💩", weight: 2000, stackable: true },
    { id: "viande_volaille", category: "agricole", name: "Volaille", emoji: "🍗", weight: 1200, stackable: true },
    { id: "viande_porc", category: "agricole", name: "Viande de porc", emoji: "🥓", weight: 500, stackable: true },
    { id: "viande_boeuf", category: "agricole", name: "Viande de bœuf", emoji: "🥩", weight: 500, stackable: true },
    { id: "viande_mouton", category: "agricole", name: "Viande d'agneau", emoji: "🍖", weight: 500, stackable: true },
    { id: "sachets_vides", category: "illegal", name: "Sachets vides", emoji: "🛍️", weight: 20, stackable: true },
    { id: "feuilles_coca", category: "illegal", name: "Feuilles de coca", emoji: "🍃", weight: 100, stackable: true },
    { id: "solvant", category: "illegal", name: "Solvant", emoji: "🧪", weight: 500, stackable: true },
    { id: "produit_coupe", category: "illegal", name: "Produit de coupe", emoji: "🧂", weight: 100, stackable: true },
    { id: "pochon_weed", category: "illegal", name: "Pochon de weed", emoji: "🌿", weight: 10, stackable: true, drug: "weed" },
    { id: "cocaine_pure", category: "illegal", name: "Cocaïne pure", emoji: "❄️", weight: 50, stackable: true, drug: "cocaïne pure" },
    { id: "cocaine_coupee", category: "illegal", name: "Cocaïne synthétisée", emoji: "❄️", weight: 20, stackable: true, drug: "cocaïne synth." },
    { id: "crack", category: "illegal", name: "Crack", emoji: "🪨", weight: 15, stackable: true, drug: "crack" },
    { id: "ecstasy", category: "illegal", name: "Ecstasy", emoji: "💊", weight: 5, stackable: true, drug: "ecstasy" },
    { id: "purple_drank", category: "illegal", name: "Purple Drank", emoji: "🍇", weight: 350, stackable: true, drug: "purple drank" },
    { id: "poudre_synthese", category: "illegal", name: "Poudre de synthèse", emoji: "🧪", weight: 100, stackable: true },
    { id: "sirop_violet", category: "illegal", name: "Sirop violet", emoji: "🍇", weight: 250, stackable: true },
    // Braquages (src/heist/)
    { id: "boitier_piratage", category: "illegal", name: "Boîtier de piratage", emoji: "📟", weight: 400, stackable: true, description: "Trompe une serrure électronique. Il grille après usage." },
    // Contacts (src/heist/contacts.js) : les avoir sur soi permet de leur écrire dans le panel
    { id: "contact_cambriolage", category: "illegal", name: "Numéro de Tito", emoji: "📇", weight: 10, stackable: true, description: "Tito connaît les maisons vides de Vice City. Écris-lui depuis Actions, Contacts." },
    { id: "contact_vehicules", category: "illegal", name: "Numéro de Marla", emoji: "📇", weight: 10, stackable: true, description: "Marla achète des véhicules sans poser de questions. Écris-lui depuis Actions, Contacts." },
    { id: "electronique_volee", category: "illegal", name: "Électronique volée", emoji: "🎮", weight: 400, stackable: true, description: "Consoles, tablettes, enceintes. Se revend chez un prêteur sur gages, depuis Actions, Braquage." },
    { id: "bijoux", category: "illegal", name: "Bijoux volés", emoji: "💎", weight: 60, stackable: true, description: "Se revendent chez un prêteur sur gages, depuis Actions, Braquage." }
];

const BY_ID = new Map(ITEMS.map((item) => [item.id, item]));

// Objets qui ont une identité : « afterphone:12 » = l'objet « afterphone » n° 12.
// Tout l'inventaire garde cet id complet ; baseId donne l'objet du catalogue (icône).
const VARIANTS = new Map();
const setVariant = (base, describe) => VARIANTS.set(base, describe);
const baseId = (id) => String(id).split(":")[0];

function getItem(id) {
    const [base, number] = String(id).split(":");
    const item = BY_ID.get(base) || null;
    if (number === undefined) return item;
    const variant = VARIANTS.get(base);
    return item && variant && /^\d+$/.test(number) ? { ...item, ...variant(number), id: String(id) } : null;
}

// Catégorie d'un objet (« Autres » si elle n'est pas dans CATEGORIES)
const OTHER = { group: "quotidien", id: "autres", name: "Autres", emoji: "📦" };
function categoryOf(item) {
    return CATEGORIES.find((c) => c.id === item.category) || OTHER;
}

module.exports = { ITEMS, CATEGORIES, GROUPS, getItem, baseId, setVariant, categoryOf };
