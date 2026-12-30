// =========================================
// L'ÉQUIPE DE LA BANQUE = l'équipe de l'entreprise de secteur « bank »
// -----------------------------------------
// Une seule banque en ville : l'entreprise créée par le staff (secteur unique « bank »).
//   - son patron est Directeur ; ses employés sont banquiers, avec un rang ;
//   - entrer dans l'équipe donne l'accès banquier (table imperial_bankers), en sortir le retire.
// company.js appelle syncRaw à chaque mouvement d'équipe ; server.js appelle sync au démarrage.
//
// Anciennes données, reprises toutes seules dès que l'entreprise existe :
//   - banquier nommé avant l'entreprise : embauché s'il est libre ; s'il travaille ailleurs,
//     il garde son accès (company_id reste NULL) ;
//   - candidatures, icône de la carte et « ouvert / fermé » de l'ancienne banque : rattachés à elle.
// Aucun compte ni solde n'est touché ici.
// =========================================

const { db, transaction } = require("../database/db");
const company = require("../company/company");
const inv = require("../inventory/inventory");
const imperial = require("./imperial");

const SECTOR = "bank";

// company_id : banquier parce qu'il est dans l'équipe de cette entreprise (NULL = nommé avant)
try {
    db.exec("ALTER TABLE imperial_bankers ADD COLUMN company_id INTEGER");
} catch {
    // colonne déjà là
}

function bankCompany() {
    return db.prepare("SELECT * FROM rp_companies WHERE sector = ? ORDER BY id LIMIT 1").get(SECTOR) || null;
}

// { company, role: "boss" | "employee" } si le joueur est dans l'équipe de la banque, sinon null
function memberOf(discordId) {
    const m = company.membershipOf(discordId);
    return m?.company?.sector === SECTOR ? m : null;
}

function dismissRaw(discordId) {
    db.prepare("UPDATE imperial_bankers SET active = 0, company_id = NULL, updated_at = ? WHERE discord_id = ?").run(Date.now(), discordId);
    db.prepare("UPDATE sessions SET banker_unlocked = 0 WHERE discord_id = ?").run(discordId);
}

// Le code tiré ici n'est connu de personne : le banquier reçoit le sien avec « Mon code » ou en MP
function appointRaw(discordId, role, c) {
    const now = Date.now();
    const old = db.prepare("SELECT * FROM imperial_bankers WHERE discord_id = ?").get(discordId);
    if (old?.active) {
        db.prepare("UPDATE imperial_bankers SET company_id = ? WHERE discord_id = ?").run(c.id, discordId);
        return;
    }
    // Pas encore de téléphone : l'accès banquier attend
    if (!db.prepare("SELECT 1 FROM players WHERE discord_id = ?").get(discordId)) return;
    db.prepare(`
        INSERT INTO imperial_bankers (discord_id, active, access_code_hash, added_at, added_by_name, updated_at, bank_role, company_id)
        VALUES (?, 1, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(discord_id) DO UPDATE SET active = 1, access_code_hash = excluded.access_code_hash, added_at = excluded.added_at,
            added_by_name = excluded.added_by_name, updated_at = excluded.updated_at, bank_role = excluded.bank_role, company_id = excluded.company_id`)
        .run(discordId, imperial.hashCode(imperial.randomCode()), now, c.name, now, role, c.id);
}

// Ce qui restait de l'ancienne banque automatique
function adoptOldBankRaw(c) {
    const link = `company:${c.id}`;
    db.prepare("UPDATE rp_job_applications SET target = ?, target_name = ? WHERE target = 'bank'").run(link, c.name);
    const taken = db.prepare("SELECT 1 FROM map_points WHERE link = ?").get(link);
    // Deux icônes : l'ancienne devient un lieu libre, que le staff peut retirer
    if (taken) db.prepare("UPDATE map_points SET link = NULL, name = 'Banque Winchester' WHERE link = 'bank'").run();
    else db.prepare("UPDATE map_points SET link = ? WHERE link = 'bank'").run(link);
    const row = db.prepare("SELECT value FROM bank_settings WHERE key = 'bank_open'").get();
    if (!row) return;
    let old = null;
    try {
        old = JSON.parse(row.value);
    } catch {
        // valeur illisible : la banque reste comme elle est
    }
    if (old?.open) db.prepare("UPDATE rp_companies SET is_open = 1, open_changed_at = ? WHERE id = ? AND is_open = 0").run(old.at || Date.now(), c.id);
    db.prepare("DELETE FROM bank_settings WHERE key = 'bank_open'").run();
}

// À appeler dans une transaction. Refaire l'appel ne change rien.
function syncRaw() {
    const c = bankCompany();
    const team = new Set(c ? [c.boss_id, ...company.getEmployees(c.id).map((e) => e.discord_id)] : []);
    for (const b of db.prepare("SELECT * FROM imperial_bankers WHERE active = 1").all()) {
        if (team.has(b.discord_id)) continue;
        if (b.company_id !== null) {
            dismissRaw(b.discord_id);
        } else if (c && team.size <= company.MAX_EMPLOYEES && inv.getCharacter(b.discord_id) && !company.membershipOf(b.discord_id)) {
            db.prepare("INSERT INTO rp_company_members (discord_id, company_id, hired_at, hired_by) VALUES (?, ?, ?, '')").run(b.discord_id, c.id, b.added_at);
            company.log(c.id, "hire", { targetId: b.discord_id, note: "déjà banquier" });
            team.add(b.discord_id);
        }
    }
    if (!c) return;
    for (const id of team) appointRaw(id, id === c.boss_id ? "directeur" : "conseiller", c);
    // Modules chargés ici (boucle de require) : ils créent les tables candidatures et carte
    require("../company/jobs");
    require("../citymap/citymap");
    adoptOldBankRaw(c);
}

const sync = () => transaction(syncRaw);

module.exports = { SECTOR, bankCompany, memberOf, syncRaw, sync };
