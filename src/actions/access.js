// =========================================
// ONGLET ACTIONS — ce que chaque joueur a le droit de voir
// -----------------------------------------
// Le panel n'affiche que les cartes renvoyées ici (et chaque action revérifie
// les droits de son côté : cacher une carte n'est pas une protection).
//   work    : production de MON entreprise, selon le secteur (et le poste)
//   illegal : fabrication de MA faction, seulement avec une tablette sur soi
// Pour ajouter une production : une ligne dans SECTOR_ACTIONS (id → test du droit),
// puis le composant du même id côté AfterPhone (src/panel/actions/workActions.jsx).
// =========================================

const company = require("../company/company");
const hospital = require("../hospital/hospital");
const factions = require("../illegal/factions");
const illegal = require("../illegal/illegal");
const { getBusiness } = require("../illegal/businesses");
const inv = require("../inventory/inventory");

const always = () => true;

const SECTOR_ACTIONS = {
    hospital: {
        surgery: (id) => Boolean(hospital.accessOf(id)?.can.medical),
        lab: (id) => Boolean(hospital.accessOf(id)?.can.nursing)
    },
    farm: { fields: always, livestock: always, compost: always },
    metallurgy: { metal: always },
    fastfood: { kitchen: always },
    // Fabrications de src/trade/market.js (makes), jouées dans src/trade/workshop.js
    gunshop: { workshop: always },
    liquor: { workshop: always }
};

function workOf(discordId) {
    const m = company.membershipOf(discordId);
    if (!m) return null;
    const actions = Object.entries(SECTOR_ACTIONS[m.company.sector] || {})
        .filter(([, allowed]) => allowed(String(discordId)))
        .map(([id]) => id);
    if (!actions.length) return null;
    return { id: m.company.id, name: m.company.name, sector: m.company.sector, role: m.role, actions };
}

function illegalOf(discordId) {
    if (inv.countOf(discordId, illegal.TABLET) < 1) return null;
    const m = factions.membershipOf(discordId);
    const business = m?.faction ? getBusiness(m.faction.business) : null;
    return business ? { faction: m.faction.name, business: business.name } : null;
}

const actionsOf = (discordId) => ({ work: workOf(discordId), illegal: illegalOf(discordId) });

module.exports = { SECTOR_ACTIONS, actionsOf };
