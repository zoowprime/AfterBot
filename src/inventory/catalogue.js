// =========================================
// CATALOGUE DES OBJETS — la liste de tout ce qui peut exister dans un inventaire
// -----------------------------------------
// Pour ajouter un objet : copie une ligne et change les valeurs.
//   id         : nom court, en minuscules, sans accent ni espace (= nom de l'icône)
//   name       : nom affiché dans la case (court : ~12 caractères)
//   emoji      : affiché dans les menus Discord
//   weight     : poids en GRAMMES (1 kg = 1000)
//   stackable  : true = s'empile dans une seule case (xN) ; false = 1 case par objet
//   use        : ce que fait « Utiliser » (absent = ne s'utilise pas)
//                { kind: "consume", text: "manges" } : retire 1 unité, ex. « Tu manges : Pain »
//                { kind: "show" } : montrer le document à un joueur
//   document   : true = papiers créés par /personnage (ne se donnent pas, ne se jettent pas)
//
// L'icône de chaque objet : assets/inventory/icons/<id>.png (PNG 256×256, fond transparent).
// Sans icône, le bot dessine un rond avec les initiales.
// =========================================

const ITEMS = [
    // ---- Argent ----
    { id: "argent", name: "Argent", emoji: "💵", weight: 0, stackable: true, cash: true },

    // ---- Papiers (créés par /personnage) ----
    { id: "carte_identite", name: "Carte d'identité", emoji: "🪪", weight: 5, stackable: false, document: true, use: { kind: "show" } },
    { id: "permis", name: "Permis", emoji: "🚗", weight: 5, stackable: false, document: true, use: { kind: "show" } },

    // ---- Armes de poing ----
    { id: "klose_k17", name: "Klose K17", emoji: "🔫", weight: 900, stackable: false },
    { id: "hawk_little_morgan", name: "Hawk & Little Morgan", emoji: "🔫", weight: 1100, stackable: false },
    { id: "wortham_w10", name: "Wortham W-10", emoji: "🔫", weight: 1500, stackable: false },
    { id: "zhang_wu_type9", name: "Zhang Wu Type 9", emoji: "🔫", weight: 1000, stackable: false },
    { id: "schlamm_drx", name: "Schlamm DRX", emoji: "🔫", weight: 1000, stackable: false },
    { id: "hawk_little_38", name: "Hawk & Little .38", emoji: "🔫", weight: 950, stackable: false },
    { id: "duke_mustang_357", name: "Duke Mustang .357", emoji: "🔫", weight: 1300, stackable: false },
    { id: "deever_tech_dsg", name: "Deever Tech DSG", emoji: "🔫", weight: 2000, stackable: false },
    { id: "scorpio_nipper_38", name: "Scorpio Nipper .38", emoji: "🔫", weight: 600, stackable: false },
    { id: "duke_1922", name: "Duke 1922", emoji: "🔫", weight: 1200, stackable: false },

    // ---- Armes d'épaule ----
    { id: "hawk_little_mediator", name: "Hawk & Little Mediator", emoji: "🔫", weight: 3200, stackable: false },
    { id: "duke_556", name: "Duke 556", emoji: "🔫", weight: 3000, stackable: false },
    { id: "schlamm_dw9", name: "Schlamm DW-9", emoji: "🔫", weight: 2800, stackable: false },
    { id: "adb_fra", name: "ADB FRA", emoji: "🔫", weight: 3500, stackable: false },
    { id: "vom_feuer_vfg1", name: "Vom Feuer VF-G1", emoji: "🔫", weight: 3300, stackable: false },
    { id: "goodwin_comshot_12", name: "Goodwin Comshot 12", emoji: "🔫", weight: 3400, stackable: false },
    { id: "bzi_vatra", name: "BZI Vatra", emoji: "🔫", weight: 3600, stackable: false },
    { id: "vom_feuer_vf5", name: "Vom Feuer VF5", emoji: "🔫", weight: 3000, stackable: false },
    { id: "fortune_son_gorse_425", name: "Fortune & Son Gorse 425", emoji: "🔫", weight: 2200, stackable: false },
    { id: "shrewsbury_hobo", name: "Shrewsbury Hobo", emoji: "🔫", weight: 2300, stackable: false },
    { id: "mason_keen_longshot", name: "Mason & Keen Longshot", emoji: "🔫", weight: 3000, stackable: false },
    { id: "mason_keen_shortstraw", name: "Mason & Keen Shortstraw", emoji: "🔫", weight: 2000, stackable: false },
    { id: "girardi_az1200", name: "Girardi AZ1200", emoji: "🔫", weight: 3200, stackable: false },
    { id: "girardi_verro", name: "Girardi Verro", emoji: "🔫", weight: 2200, stackable: false },
    { id: "girardi_super400", name: "Girardi Super400", emoji: "🔫", weight: 4000, stackable: false },
    { id: "kozlov_hind", name: "Kozlov Hind", emoji: "🔫", weight: 2900, stackable: false },
    { id: "wortham_w14", name: "Wortham W-14", emoji: "🔫", weight: 3800, stackable: false },
    { id: "fortune_son_laird_350", name: "Fortune & Son Laird 350", emoji: "🔫", weight: 4500, stackable: false },

    // ---- Corps à corps ----
    { id: "couteau_edc", name: "Couteau EDC", emoji: "🔪", weight: 250, stackable: false },
    { id: "matraque_telescopique", name: "Matraque télescopique", emoji: "🦯", weight: 500, stackable: false },
    { id: "batte", name: "Batte", emoji: "🏏", weight: 1000, stackable: false },
    { id: "taser", name: "Taser", emoji: "⚡", weight: 400, stackable: false },

    // ---- Munitions ----
    { id: "chargeur", name: "Chargeur", emoji: "🧱", weight: 250, stackable: true },

    // ---- Équipement ----
    { id: "jumelles", name: "Jumelles", emoji: "🔭", weight: 700, stackable: false },
    { id: "lampe_torche", name: "Lampe de poche", emoji: "🔦", weight: 300, stackable: false },
    { id: "canne_peche", name: "Canne à pêche", emoji: "🎣", weight: 1200, stackable: false },
    { id: "gilet_pare_balles", name: "Protection pare-balles", emoji: "🦺", weight: 3500, stackable: false },

    // ---- Nourriture ----
    { id: "pain", name: "Pain", emoji: "🍞", weight: 250, stackable: true, use: { kind: "consume", text: "manges" } },
    { id: "burger", name: "Burger", emoji: "🍔", weight: 300, stackable: true, use: { kind: "consume", text: "manges" } },
    { id: "sandwich", name: "Sandwich", emoji: "🥪", weight: 250, stackable: true, use: { kind: "consume", text: "manges" } },
    { id: "chips", name: "Chips", emoji: "🥔", weight: 100, stackable: true, use: { kind: "consume", text: "manges" } },
    { id: "donut", name: "Donut", emoji: "🍩", weight: 80, stackable: true, use: { kind: "consume", text: "manges" } },

    // ---- Boissons ----
    { id: "eau", name: "Bouteille d'eau", emoji: "💧", weight: 500, stackable: true, use: { kind: "consume", text: "bois" } },
    { id: "soda", name: "Soda", emoji: "🥤", weight: 350, stackable: true, use: { kind: "consume", text: "bois" } },
    { id: "cafe", name: "Café", emoji: "☕", weight: 250, stackable: true, use: { kind: "consume", text: "bois" } },
    { id: "biere", name: "Bière", emoji: "🍺", weight: 350, stackable: true, use: { kind: "consume", text: "bois" } },

    // ---- Outils ----
    { id: "kit_reparation", name: "Kit de réparation", emoji: "🧰", weight: 1500, stackable: false },
    { id: "tournevis", name: "Tournevis", emoji: "🪛", weight: 200, stackable: false },
    { id: "crochet", name: "Crochet de serrure", emoji: "🗝️", weight: 50, stackable: true },

    // ---- Soins ----
    { id: "bandage", name: "Bandage", emoji: "🩹", weight: 50, stackable: true, use: { kind: "consume", text: "mets" } }
];

const BY_ID = new Map(ITEMS.map((item) => [item.id, item]));

function getItem(id) {
    return BY_ID.get(String(id)) || null;
}

module.exports = { ITEMS, getItem };
