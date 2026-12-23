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
//   description : phrase affichée sur la fiche de l'objet (facultatif)
//   wear       : se porte sur la silhouette de l'inventaire (voir src/inventory/equipment.js)
//                { slot: "sac" | "gilet" | "parachute" | "accessoire" }
//                bag : { slots, maxWeight } = sac qui s'ouvre (cases et poids à part, en plus des 8 kg)
//
// L'icône de chaque objet : assets/inventory/icons/<id>.png (PNG 256×256, fond transparent).
// Sans icône, le bot dessine un rond avec les initiales.
// =========================================

// Catégories du menu staff (/inventaire-staff donner). Ordre = ordre du menu.
const CATEGORIES = [
    { id: "argent", name: "Argent", emoji: "💵" },
    { id: "armes_poing", name: "Armes de poing", emoji: "🔫" },
    { id: "armes_epaule", name: "Armes d'épaule", emoji: "🎯" },
    { id: "corps_a_corps", name: "Corps à corps", emoji: "🔪" },
    { id: "munitions", name: "Munitions", emoji: "🧱" },
    { id: "equipement", name: "Équipement", emoji: "🦺" },
    { id: "vetements", name: "Vêtements et accessoires", emoji: "🧢" },
    { id: "nourriture", name: "Nourriture", emoji: "🍔" },
    { id: "boissons", name: "Boissons", emoji: "🥤" },
    { id: "outils", name: "Outils", emoji: "🧰" },
    { id: "soins", name: "Soins", emoji: "🩹" },
    { id: "medicaments", name: "Médicaments", emoji: "💊" },
    { id: "ingredients_med", name: "Ingrédients médicaux", emoji: "🌿" },
    { id: "papiers", name: "Papiers", emoji: "🪪" },
    { id: "pieces_armes", name: "Pièces d'armes", emoji: "🔩" },
    { id: "agricole", name: "Agricole", emoji: "🌾" },
    { id: "metallurgie", name: "Métallurgie", emoji: "🏭" },
    { id: "illegal", name: "Illégal", emoji: "🕶️" }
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
    // Facture papier d'une ferme (src/farm/invoices.js) : se lit et se paie dans le panel
    { id: "facture", category: "papiers", name: "Facture", emoji: "🧾", weight: 2, stackable: true },

    // ---- Armes de poing ----
    { id: "klose_k17", category: "armes_poing", name: "Klose K17", emoji: "🔫", weight: 900, stackable: false },
    { id: "hawk_little_morgan", category: "armes_poing", name: "Hawk & Little Morgan", emoji: "🔫", weight: 1100, stackable: false },
    { id: "wortham_w10", category: "armes_poing", name: "Wortham W-10", emoji: "🔫", weight: 1500, stackable: false },
    { id: "zhang_wu_type9", category: "armes_poing", name: "Zhang Wu Type 9", emoji: "🔫", weight: 1000, stackable: false },
    { id: "schlamm_drx", category: "armes_poing", name: "Schlamm DRX", emoji: "🔫", weight: 1000, stackable: false },
    { id: "hawk_little_38", category: "armes_poing", name: "Hawk & Little .38", emoji: "🔫", weight: 950, stackable: false },
    { id: "duke_mustang_357", category: "armes_poing", name: "Duke Mustang .357", emoji: "🔫", weight: 1300, stackable: false },
    { id: "deever_tech_dsg", category: "armes_poing", name: "Deever Tech DSG", emoji: "🔫", weight: 2000, stackable: false },
    { id: "scorpio_nipper_38", category: "armes_poing", name: "Scorpio Nipper .38", emoji: "🔫", weight: 600, stackable: false },
    { id: "duke_1922", category: "armes_poing", name: "Duke 1922", emoji: "🔫", weight: 1200, stackable: false },

    // ---- Armes d'épaule ----
    { id: "hawk_little_mediator", category: "armes_epaule", name: "Hawk & Little Mediator", emoji: "🔫", weight: 3200, stackable: false },
    { id: "duke_556", category: "armes_epaule", name: "Duke 556", emoji: "🔫", weight: 3000, stackable: false },
    { id: "schlamm_dw9", category: "armes_epaule", name: "Schlamm DW-9", emoji: "🔫", weight: 2800, stackable: false },
    { id: "adb_fra", category: "armes_epaule", name: "ADB FRA", emoji: "🔫", weight: 3500, stackable: false },
    { id: "vom_feuer_vfg1", category: "armes_epaule", name: "Vom Feuer VF-G1", emoji: "🔫", weight: 3300, stackable: false },
    { id: "goodwin_comshot_12", category: "armes_epaule", name: "Goodwin Comshot 12", emoji: "🔫", weight: 3400, stackable: false },
    { id: "bzi_vatra", category: "armes_epaule", name: "BZI Vatra", emoji: "🔫", weight: 3600, stackable: false },
    { id: "vom_feuer_vf5", category: "armes_epaule", name: "Vom Feuer VF5", emoji: "🔫", weight: 3000, stackable: false },
    { id: "fortune_son_gorse_425", category: "armes_epaule", name: "Fortune & Son Gorse 425", emoji: "🔫", weight: 2200, stackable: false },
    { id: "shrewsbury_hobo", category: "armes_epaule", name: "Shrewsbury Hobo", emoji: "🔫", weight: 2300, stackable: false },
    { id: "mason_keen_longshot", category: "armes_epaule", name: "Mason & Keen Longshot", emoji: "🔫", weight: 3000, stackable: false },
    { id: "mason_keen_shortstraw", category: "armes_epaule", name: "Mason & Keen Shortstraw", emoji: "🔫", weight: 2000, stackable: false },
    { id: "girardi_az1200", category: "armes_epaule", name: "Girardi AZ1200", emoji: "🔫", weight: 3200, stackable: false },
    { id: "girardi_verro", category: "armes_epaule", name: "Girardi Verro", emoji: "🔫", weight: 2200, stackable: false },
    { id: "girardi_super400", category: "armes_epaule", name: "Girardi Super400", emoji: "🔫", weight: 4000, stackable: false },
    { id: "kozlov_hind", category: "armes_epaule", name: "Kozlov Hind", emoji: "🔫", weight: 2900, stackable: false },
    { id: "wortham_w14", category: "armes_epaule", name: "Wortham W-14", emoji: "🔫", weight: 3800, stackable: false },
    { id: "fortune_son_laird_350", category: "armes_epaule", name: "Fortune & Son Laird 350", emoji: "🔫", weight: 4500, stackable: false },

    // ---- Corps à corps ----
    { id: "couteau_edc", category: "corps_a_corps", name: "Couteau EDC", emoji: "🔪", weight: 250, stackable: false },
    { id: "matraque_telescopique", category: "corps_a_corps", name: "Matraque télescopique", emoji: "🦯", weight: 500, stackable: false },
    { id: "batte", category: "corps_a_corps", name: "Batte", emoji: "🏏", weight: 1000, stackable: false },
    { id: "taser", category: "corps_a_corps", name: "Taser", emoji: "⚡", weight: 400, stackable: false },

    // ---- Munitions ----
    { id: "chargeur", category: "munitions", name: "Chargeur", emoji: "🧱", weight: 250, stackable: true },

    // ---- Équipement ----
    // Un appareil par joueur : l'objet réel s'appelle « afterphone:<n° d'appareil> » (src/phone/handsets.js)
    { id: "afterphone", category: "equipement", name: "AfterPhone", emoji: "📱", weight: 200, stackable: false, description: "Un AfterPhone. Celui qui l'a sur lui peut l'ouvrir et s'en servir." },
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

    // ---- Boissons ----
    { id: "eau", category: "boissons", name: "Bouteille d'eau", emoji: "💧", weight: 500, stackable: true, use: { kind: "consume", text: "bois", thirst: 40 } },
    { id: "soda", category: "boissons", name: "Soda", emoji: "🥤", weight: 350, stackable: true, use: { kind: "consume", text: "bois", thirst: 25, hunger: 3 } },
    { id: "cafe", category: "boissons", name: "Café", emoji: "☕", weight: 250, stackable: true, use: { kind: "consume", text: "bois", thirst: 15 } },
    { id: "biere", category: "boissons", name: "Bière", emoji: "🍺", weight: 350, stackable: true, use: { kind: "consume", text: "bois", thirst: 20 } },

    // ---- Outils ----
    { id: "kit_reparation", category: "outils", name: "Kit de réparation", emoji: "🧰", weight: 1500, stackable: false },
    { id: "tournevis", category: "outils", name: "Tournevis", emoji: "🪛", weight: 200, stackable: false },
    { id: "crochet", category: "outils", name: "Crochet de serrure", emoji: "🗝️", weight: 50, stackable: true },

    // ---- Métallurgie (src/metal/) : minerai, métal traité, outils de garage, caisses ----
    { id: "minerai_fer", category: "metallurgie", name: "Minerai de fer", emoji: "🪨", weight: 800, stackable: true },
    { id: "minerai_cuivre", category: "metallurgie", name: "Minerai de cuivre", emoji: "🪨", weight: 800, stackable: true },
    { id: "charbon", category: "metallurgie", name: "Charbon", emoji: "⚫", weight: 300, stackable: true },
    { id: "fer_traite", category: "metallurgie", name: "Fer traité", emoji: "⚙️", weight: 500, stackable: true },
    { id: "cuivre_traite", category: "metallurgie", name: "Cuivre traité", emoji: "🟠", weight: 500, stackable: true },
    { id: "jeu_cles", category: "outils", name: "Jeu de clés", emoji: "🔧", weight: 800, stackable: false, description: "Clés plates pour démonter et resserrer. Pour la réparation." },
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
    { id: "pochon_weed", category: "illegal", name: "Pochon de weed", emoji: "🌿", weight: 10, stackable: true },
    { id: "cocaine_pure", category: "illegal", name: "Cocaïne pure", emoji: "❄️", weight: 50, stackable: true },
    { id: "cocaine_coupee", category: "illegal", name: "Cocaïne synthétisée", emoji: "❄️", weight: 20, stackable: true }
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
const OTHER = { id: "autres", name: "Autres", emoji: "📦" };
function categoryOf(item) {
    return CATEGORIES.find((c) => c.id === item.category) || OTHER;
}

module.exports = { ITEMS, CATEGORIES, getItem, baseId, setVariant, categoryOf };
