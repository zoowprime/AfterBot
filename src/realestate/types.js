// =========================================
// IMMOBILIER — les sortes de biens et leur stockage
// -----------------------------------------
// slots : cases ; kg : poids maximum. Un bien peut avoir les siens (fiche du staff).
// La liste de départ des biens est dans properties.json, une ligne par bien :
//   id         nom court, en minuscules (= nom de son image dans AfterPhone, public/properties/<id>.webp)
//   name, area nom affiché et quartier
//   type       une clé de TYPES
//   price      valeur en $ (le reste en découle : achat par l'agence, prix et loyer conseillés)
//   confirmed  true = plusieurs sources disent qu'on y entre à pied dans le mode histoire.
//              false = « à vérifier en jeu » : le staff le valide avant qu'une agence puisse l'acheter
//   places     garage : nombre de véhicules (information)
//   note       d'où vient l'information, pour le staff seulement
//   description  phrase montrée aux joueurs
// Ajouter un bien : une ligne ici, ou Staff > Immobilier dans le panel (rien à redéployer).
// =========================================

const TYPES = {
    villa: { name: "Villa", plural: "Villas", slots: 80, kg: 800 },
    maison: { name: "Maison", plural: "Maisons", slots: 48, kg: 400 },
    appartement: { name: "Appartement", plural: "Appartements", slots: 30, kg: 250 },
    studio: { name: "Chambre", plural: "Chambres et motels", slots: 15, kg: 100 },
    chalet: { name: "Chalet", plural: "Chalets", slots: 24, kg: 200 },
    caravane: { name: "Caravane", plural: "Caravanes", slots: 18, kg: 120 },
    garage: { name: "Garage", plural: "Garages", slots: 24, kg: 600 },
    entrepot: { name: "Entrepôt", plural: "Entrepôts", slots: 120, kg: 3000 },
    box: { name: "Box de stockage", plural: "Box de stockage", slots: 30, kg: 500 },
    bureau: { name: "Bureau", plural: "Bureaux", slots: 40, kg: 500 }
};

module.exports = { TYPES, SEED: require("./properties.json") };
