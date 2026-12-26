// =========================================
// NUMÉROS DE SERVICE (police, médecins)
// -----------------------------------------
// Un numéro court, commun à toute une équipe, rangé dans la catégorie « Services » du téléphone.
//   Appels    : il sonne chez tous les membres en jeu, le premier qui décroche a l'appel (calls.js)
//   Messages  : une discussion par habitant, partagée par toute l'équipe (messages.js) ;
//               l'habitant voit le service, jamais le numéro de l'agent qui répond
//   Positions : un point GPS envoyé à la police devient aussi une alerte sur la carte des agents
// Pour ajouter un service : une ligne ici, son numéro n'a que 3 chiffres.
// =========================================

const { db } = require("../database/db");
const company = require("../company/company");
const presence = require("../session/presence");

const SERVICES = [
    { id: "police", number: "911", sector: "police", label: "Police", text: "Urgence, signalement, plainte" },
    { id: "hospital", number: "912", sector: "hospital", label: "Médecins", text: "Blessure, malaise, ambulance" }
];

const byNumber = (input) => SERVICES.find((s) => s.number === String(input || "").replace(/\D/g, "")) || null;
const byId = (id) => SERVICES.find((s) => s.id === id) || null;

const companyOf = (service) => db.prepare("SELECT * FROM rp_companies WHERE sector = ? ORDER BY id LIMIT 1").get(service.sector) || null;
const nameOf = (service) => companyOf(service)?.name || service.label;

// Toute l'équipe, puis seulement ceux qui sont en jeu
function workers(service) {
    const c = companyOf(service);
    return c ? [c.boss_id, ...company.getEmployees(c.id).map((e) => e.discord_id)].filter(Boolean) : [];
}
const onDuty = (service) => workers(service).filter((id) => presence.isActive(id));
const works = (service, discordId) => workers(service).includes(String(discordId));

const list = () => SERVICES.filter(companyOf).map((s) => ({ id: s.id, number: s.number, label: s.label, text: s.text, name: nameOf(s), available: onDuty(s).length > 0 }));

module.exports = { SERVICES, byNumber, byId, nameOf, workers, onDuty, works, list, exists: (s) => Boolean(companyOf(s)) };
