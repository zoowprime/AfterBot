// =========================================
// VDPD (Vice Dale Police Department) : grades, droits et équipe
// -----------------------------------------
// Une entreprise du secteur « police » (voir company/sectors.js) est le VDPD.
// Chaque membre a UN grade, de Cadet à Chief of Police. Le patron est toujours Chief of Police ;
// un nouvel agent commence Cadet. Un droit appartient à son grade et à tous ceux du dessus (RIGHTS).
// Un agent est « en service » quand il est pointé en jeu (src/session/presence.js).
//
// Le reste du système :
//   dispatch.js  alertes précises sur la carte   custody.js   menottes et cellule
//   files.js     identités, casiers judiciaires, amendes, personnes recherchées
//   evidence.js  dépôt des saisies, casiers des agents
//   trace.js     localisation d'un téléphone    account.js   compte bancaire du VDPD
// =========================================

const { db } = require("../database/db");
const company = require("../company/company");
const presence = require("../session/presence");

const { CompanyError } = company;
const SECTOR = "police";

// Du plus bas au plus haut
const RANKS = [
    { id: "cadet", label: "Cadet" },
    { id: "officer", label: "Officer" },
    { id: "detective", label: "Detective" },
    { id: "sergeant", label: "Sergeant" },
    { id: "lieutenant", label: "Lieutenant" },
    { id: "captain", label: "Captain" },
    { id: "deputy", label: "Deputy Chief" },
    { id: "chief", label: "Chief of Police" }
];
const LEVEL = new Map(RANKS.map((r, i) => [r.id, i]));

// Droit → premier grade qui l'a
const RIGHTS = {
    alerts: "cadet",        // carte des alertes, les valider
    cuff: "cadet",          // menotter, démenotter, fouiller une personne menottée
    lookup: "cadet",        // identités, casiers judiciaires, plaques
    evidence: "cadet",      // déposer une saisie, son casier d'agent
    record: "officer",      // écrire au casier judiciaire, amendes
    jail: "officer",        // mettre en cellule, libérer
    wanted: "detective",    // avis de recherche
    trace: "detective",     // tracer un téléphone
    evidence_out: "sergeant",   // rendre ou sortir une saisie
    evidence_destroy: "lieutenant", // détruire une saisie, verser l'argent saisi au VDPD
    erase: "lieutenant",    // effacer une ligne du casier judiciaire
    manage: "captain",      // commandes, stock, caisse
    ranks: "captain",       // donner les grades en dessous du sien
    account: "deputy"       // virements depuis le compte du VDPD
};

db.exec(`
    CREATE TABLE IF NOT EXISTS police_ranks (
        discord_id TEXT PRIMARY KEY,
        company_id INTEGER NOT NULL,
        rank       TEXT NOT NULL,
        set_by     TEXT NOT NULL DEFAULT '',
        set_at     INTEGER NOT NULL
    );
`);

// Le VDPD s'est d'abord appelé VCPD : le nom et l'activité déjà enregistrés sont corrigés au démarrage
function renameOld() {
    for (const c of db.prepare("SELECT id, name, activity FROM rp_companies WHERE sector = ?").all(SECTOR)) {
        const name = c.name.replace(/vcpd/gi, "VDPD").replace(/vice city police department/gi, "Vice Dale Police Department");
        if (name !== c.name && !db.prepare("SELECT 1 FROM rp_companies WHERE name = ? AND id != ?").get(name, c.id)) {
            db.prepare("UPDATE rp_companies SET name = ? WHERE id = ?").run(name, c.id);
        }
        if (c.activity === "Police municipale de Vice City.") {
            db.prepare("UPDATE rp_companies SET activity = 'Police de Vice Dale.' WHERE id = ?").run(c.id);
        }
    }
}
renameOld();

const theCompany = () => db.prepare("SELECT * FROM rp_companies WHERE sector = ? ORDER BY id LIMIT 1").get(SECTOR) || null;

// Un grade gardé d'une embauche précédente ne compte plus
function rankIn(c, discordId) {
    if (c.boss_id === String(discordId)) return "chief";
    const row = db.prepare(`SELECT r.rank FROM police_ranks r
        JOIN rp_company_members m ON m.discord_id = r.discord_id AND m.company_id = r.company_id AND m.hired_at <= r.set_at
        WHERE r.discord_id = ? AND r.company_id = ?`).get(String(discordId), c.id);
    return LEVEL.has(row?.rank) ? row.rank : "cadet";
}

// L'agent : { company, isBoss, rank, level, label, can } ou null s'il n'est pas de la police
function agentOf(discordId) {
    const m = company.membershipOf(discordId);
    if (!m || m.company.sector !== SECTOR) return null;
    const rank = rankIn(m.company, discordId);
    const level = LEVEL.get(rank);
    const can = Object.fromEntries(Object.entries(RIGHTS).map(([right, from]) => [right, level >= LEVEL.get(from)]));
    return { id: String(discordId), company: m.company, isBoss: m.role === "boss", rank, level, label: RANKS[level].label, can };
}
const isPolice = (discordId) => Boolean(agentOf(discordId));

// right (facultatif) : le droit nécessaire
function requireAgent(discordId, right = "") {
    const a = agentOf(discordId);
    if (!a) throw new CompanyError("Réservé aux agents du VDPD.");
    if (right && !a.can[right]) throw new CompanyError(`Il faut être au moins ${RANKS[LEVEL.get(RIGHTS[right])].label} pour faire ça.`);
    return a;
}

function agents() {
    const c = theCompany();
    return c ? [c.boss_id, ...company.getEmployees(c.id).map((e) => e.discord_id)].filter(Boolean) : [];
}
const onDuty = () => agents().filter((id) => presence.isActive(id));

function team() {
    const c = theCompany();
    return agents().map((id) => {
        const rank = rankIn(c, id);
        return { id, name: company.nameOf(id) || "Inconnu", rank, label: RANKS[LEVEL.get(rank)].label, level: LEVEL.get(rank), onDuty: presence.isActive(id) };
    }).sort((a, b) => b.level - a.level || a.name.localeCompare(b.name, "fr"));
}

function setRank({ actorId, memberId, rank }) {
    const a = requireAgent(actorId, "ranks");
    const level = LEVEL.get(String(rank));
    const id = String(memberId || "");
    if (level === undefined) throw new CompanyError("Ce grade n'existe pas.");
    if (!company.getEmployees(a.company.id).some((e) => e.discord_id === id)) throw new CompanyError("Choisis un agent de l'équipe.");
    if (rank === "chief") throw new CompanyError("Le Chief of Police est le patron du VDPD : ce grade ne se donne pas ici.");
    const old = LEVEL.get(rankIn(a.company, id));
    if (id === String(actorId) || old >= a.level || level >= a.level) throw new CompanyError("Tu ne peux donner que des grades en dessous du tien.");
    db.prepare(`INSERT INTO police_ranks (discord_id, company_id, rank, set_by, set_at) VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(discord_id) DO UPDATE SET company_id = excluded.company_id, rank = excluded.rank, set_by = excluded.set_by, set_at = excluded.set_at`)
        .run(id, a.company.id, rank, String(actorId), Date.now());
    company.log(a.company.id, "role", { actorId, targetId: id, note: `${RANKS[old].label} → ${RANKS[level].label}` });
    return { id, name: company.nameOf(id) || "", label: RANKS[level].label, up: level > old };
}

module.exports = { SECTOR, RANKS, RIGHTS, theCompany, renameOld, agentOf, isPolice, requireAgent, agents, onDuty, team, setRank };
