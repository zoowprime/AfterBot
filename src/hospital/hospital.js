// =========================================
// HÔPITAL — postes de l'équipe et effectifs
// -----------------------------------------
// Une entreprise du secteur « hospital » (voir company/sectors.js) est l'hôpital.
// Chaque membre a UN poste, donné par le patron ou le directeur :
//   director  Directeur            payes, stocks, commandes, recrutement ; ne soigne pas (sauf s'il a une licence de médecin)
//   secretary Secrétaire/comptable accueil, dossiers patients, factures, registre des stupéfiants
//   doctor    Médecin              diagnostic, prescription, production, chirurgie (licence obligatoire)
//   nurse     Infirmier(e)         triage, soins courants, suivi (autorisation d'exercer)
//   paramedic Ambulancier          premiers secours, transport, bilan (formation interne)
// Sans poste choisi, le patron est Directeur et les employés sont « à affecter ».
// Sans directeur en poste, un médecin licencié reprend la paie et les stocks.
// =========================================

const { db } = require("../database/db");
const company = require("../company/company");
const licences = require("./licences");

const { CompanyError } = company;
const SECTOR = "hospital";

const ROLES = {
    director: {
        id: "director", label: "Directeur", emoji: "👔", licence: null,
        summary: "Payes, stocks et commandes, recrutement et sanctions. Représente l'hôpital auprès du gouvernement."
    },
    secretary: {
        id: "secretary", label: "Secrétaire / comptable", emoji: "🗂️", licence: null,
        summary: "Accueil et dossiers patients, factures et bilans, registre des stupéfiants, planning."
    },
    doctor: {
        id: "doctor", label: "Médecin", emoji: "🩺", licence: "doctor",
        summary: "Diagnostic, prescriptions, ordonnances et certificats, production de médicaments, chirurgie."
    },
    nurse: {
        id: "nurse", label: "Infirmier(e)", emoji: "💉", licence: "nurse",
        summary: "Triage, soins courants, perfusions et injections prescrites, suivi des constantes, chambres."
    },
    paramedic: {
        id: "paramedic", label: "Ambulancier", emoji: "🚑", licence: null,
        summary: "Premiers secours sur place, stabilisation, transport et bilan transmis au médecin."
    }
};
const ROLE_ORDER = ["director", "doctor", "nurse", "paramedic", "secretary"];

db.exec(`
    CREATE TABLE IF NOT EXISTS hospital_roles (
        discord_id   TEXT PRIMARY KEY,
        company_id   INTEGER NOT NULL,
        role         TEXT NOT NULL,
        set_by       TEXT NOT NULL DEFAULT '',
        set_at       INTEGER NOT NULL
    );
`);

function isHospital(c) {
    return Boolean(c && c.sector === SECTOR);
}

function requireHospital(companyId) {
    const c = company.getCompany(companyId);
    if (!c) throw new CompanyError("Cette entreprise n'existe plus.");
    if (!isHospital(c)) throw new CompanyError("Cette entreprise n'est pas un hôpital.");
    return c;
}

// Poste enregistré (null si aucun, ou s'il date d'une autre entreprise)
function storedRole(discordId, companyId) {
    const row = db.prepare("SELECT * FROM hospital_roles WHERE discord_id = ?").get(String(discordId));
    return row && row.company_id === Number(companyId) && ROLES[row.role] ? row.role : null;
}

// Le poste d'un membre : patron sans poste = directeur, employé sans poste = null (à affecter)
function roleIn(c, discordId, isBoss) {
    return storedRole(discordId, c.id) || (isBoss ? "director" : null);
}

// Équipe : [{ id, isBoss, role, licences: { doctor, nurse }, licensed, illegal }]
function team(companyId) {
    const c = requireHospital(companyId);
    const people = [
        { id: c.boss_id, isBoss: true },
        ...company.getEmployees(c.id).map((e) => ({ id: e.discord_id, isBoss: false, hiredAt: e.hired_at }))
    ];
    return people.map((p) => {
        const role = roleIn(c, p.id, p.isBoss);
        const own = licences.licencesOf(p.id);
        const needed = role ? ROLES[role].licence : null;
        const licensed = needed ? Boolean(own[needed]?.valid) : true;
        return { ...p, name: company.nameOf(p.id) || "Inconnu", role, licences: own, licensed, needsLicence: needed };
    });
}

// Ce que le membre peut faire dans l'hôpital
function accessOf(discordId) {
    const m = company.membershipOf(discordId);
    if (!m || !isHospital(m.company)) return null;
    const c = m.company;
    const isBoss = m.role === "boss";
    const role = roleIn(c, discordId, isBoss);
    const doctorLicensed = licences.isLicensed(discordId, "doctor");
    const nurseLicensed = licences.isLicensed(discordId, "nurse");
    const members = team(c.id);
    const directorOnDuty = members.some((p) => p.role === "director");
    return {
        company: c,
        isBoss,
        role,
        doctorLicensed,
        nurseLicensed,
        directorOnDuty,
        can: {
            // Postes, recrutement : patron ou directeur
            staff: isBoss || role === "director",
            // Paie et stocks : directeur, ou un médecin licencié s'il n'y a pas de directeur
            manage: isBoss || role === "director" || (!directorOnDuty && role === "doctor" && doctorLicensed),
            // Soins médicaux : licence obligatoire (le directeur aussi, s'il est médecin)
            medical: doctorLicensed && (role === "doctor" || role === "director"),
            nursing: (nurseLicensed && role === "nurse") || (doctorLicensed && (role === "doctor" || role === "director")),
            firstAid: role === "paramedic" || role === "nurse" || role === "doctor",
            desk: role === "secretary" || role === "director"
        }
    };
}

function requireAccess(discordId, companyId) {
    const a = accessOf(discordId);
    if (!a || a.company.id !== Number(companyId)) throw new CompanyError("Tu ne travailles pas dans cet hôpital.");
    return a;
}

// Effectif : minimum viable (1 médecin, 1 infirmier, 1 ambulancier) → performant (+ secrétaire) → optimal
function staffing(members) {
    const count = (role, needsLicence = false) => members.filter((p) => p.role === role && (!needsLicence || p.licensed)).length;
    const n = {
        director: count("director"),
        secretary: count("secretary"),
        doctor: count("doctor", true),
        nurse: count("nurse", true),
        paramedic: count("paramedic")
    };
    const missing = [];
    if (!n.doctor) missing.push("un médecin licencié");
    if (!n.nurse) missing.push("un(e) infirmier(e) autorisé(e)");
    if (!n.paramedic) missing.push("un ambulancier");
    let level = "incomplete";
    if (!missing.length) {
        level = "minimum";
        if (n.secretary) level = "performing";
        if (n.secretary && n.director && n.doctor >= 2 && n.nurse >= 2 && n.paramedic >= 2) level = "optimal";
    }
    const LABELS = {
        incomplete: { label: "Effectif insuffisant", text: `Il manque ${missing.join(", ")} pour ouvrir dans de bonnes conditions.` },
        minimum: { label: "Minimum viable", text: "L'hôpital fonctionne en mode dégradé : les soignants gèrent aussi l'administratif. Une secrétaire les soulagerait." },
        performing: { label: "Performant", text: "Le secrétariat décharge les soignants. Pour l'effectif idéal : un directeur et au moins deux médecins, infirmiers et ambulanciers." },
        optimal: { label: "Optimal", text: "Effectif idéal : chacun peut se concentrer sur son poste." }
    };
    return { level, counts: n, missing, ...LABELS[level] };
}

function setRole({ actorId, companyId, memberId, role }) {
    const a = requireAccess(actorId, companyId);
    if (!a.can.staff) throw new CompanyError("Seuls le patron et le directeur attribuent les postes.");
    if (!ROLES[role]) throw new CompanyError("Ce poste n'existe pas.");
    const c = a.company;
    const isBoss = String(memberId) === c.boss_id;
    const isMember = isBoss || company.getEmployees(c.id).some((e) => e.discord_id === String(memberId));
    if (!isMember) throw new CompanyError("Cette personne ne travaille pas à l'hôpital.");
    // Le directeur (non patron) ne peut pas changer le poste du patron
    if (isBoss && !a.isBoss) throw new CompanyError("Seul le patron choisit son propre poste.");
    db.prepare(`
        INSERT INTO hospital_roles (discord_id, company_id, role, set_by, set_at) VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(discord_id) DO UPDATE SET company_id = excluded.company_id, role = excluded.role, set_by = excluded.set_by, set_at = excluded.set_at`)
        .run(String(memberId), c.id, role, String(actorId), Date.now());
    db.prepare("INSERT INTO rp_company_logs (company_id, action, actor_id, target_id, note, at) VALUES (?, 'role', ?, ?, ?, ?)")
        .run(c.id, String(actorId), String(memberId), ROLES[role].label, Date.now());
    const needed = ROLES[role].licence;
    const warning = needed && !licences.isLicensed(memberId, needed)
        ? ` Attention : sans ${licences.KINDS[needed].short.toLowerCase()} valide, ${company.nameOf(memberId) || "cette personne"} ne peut pas soigner (exercice illégal).`
        : "";
    return { company: c, role, warning };
}

module.exports = { SECTOR, ROLES, ROLE_ORDER, isHospital, requireHospital, team, accessOf, requireAccess, staffing, setRole };
