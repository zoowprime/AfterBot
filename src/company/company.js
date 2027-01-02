// =========================================
// ENTREPRISES — toutes les règles (patron, employés, stockage)
// -----------------------------------------
// - Une entreprise est créée par le staff (/entreprise creer) pour un joueur : il devient le patron.
// - Un joueur fait partie d'UNE seule entreprise (comme patron ou comme employé).
// - Le patron recrute et vire ses employés.
// - Stockage : 4 tonnes maximum. Chaque objet prend une case (quantité xN).
// - Patron et employés déposent depuis leur inventaire et retirent vers leur inventaire.
// - Seul le patron gère le stock : il peut bloquer les retraits des employés
//   et détruire des objets du stock.
// - Chaque action est écrite dans le journal de l'entreprise (company_logs).
// (Pas de lien avec les comptes bancaires Buckme Pro / Imperial : ce sont d'autres tables.)
// =========================================

const { db, transaction } = require("../database/db");
const inv = require("../inventory/inventory");
const { getItem } = require("../inventory/catalogue");
const { getSector } = require("./sectors");

const MAX_WEIGHT = 4_000_000;   // grammes (4 tonnes)
const MAX_EMPLOYEES = 50;
const NAME_MAX = 40;

// Erreur « normale » : le message est montré au joueur
class CompanyError extends Error {}

db.exec(`
    CREATE TABLE IF NOT EXISTS rp_companies (
        id                INTEGER PRIMARY KEY AUTOINCREMENT,
        name              TEXT NOT NULL UNIQUE COLLATE NOCASE,
        boss_id           TEXT NOT NULL,
        withdraw_open     INTEGER NOT NULL DEFAULT 1,   -- 1 = les employés peuvent retirer
        created_at        INTEGER NOT NULL,
        created_by        TEXT NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS rp_company_members (
        discord_id   TEXT PRIMARY KEY,                -- un joueur = une seule entreprise
        company_id   INTEGER NOT NULL REFERENCES rp_companies(id) ON DELETE CASCADE,
        hired_at     INTEGER NOT NULL,
        hired_by     TEXT NOT NULL DEFAULT ''
    );
    CREATE INDEX IF NOT EXISTS idx_rp_members_company ON rp_company_members(company_id);

    -- Une ligne = une case du stockage
    CREATE TABLE IF NOT EXISTS rp_company_stock (
        id           INTEGER PRIMARY KEY AUTOINCREMENT,
        company_id   INTEGER NOT NULL REFERENCES rp_companies(id) ON DELETE CASCADE,
        item_id      TEXT NOT NULL,
        quantity     INTEGER NOT NULL CHECK (quantity > 0),
        UNIQUE (company_id, item_id)
    );

    -- Journal : pas de lien vers rp_companies, la trace reste même si l'entreprise est supprimée
    CREATE TABLE IF NOT EXISTS rp_company_logs (
        id           INTEGER PRIMARY KEY AUTOINCREMENT,
        company_id   INTEGER NOT NULL,
        action       TEXT NOT NULL,   -- create | hire | fire | quit | deposit | withdraw | destroy | lock | unlock | rename | boss | delete
        actor_id     TEXT,
        target_id    TEXT,
        item_id      TEXT NOT NULL DEFAULT '',
        quantity     INTEGER NOT NULL DEFAULT 0,
        note         TEXT NOT NULL DEFAULT '',
        at           INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_rp_logs_company ON rp_company_logs(company_id, id DESC);
`);

// Secteur d'activité choisi à la création ("" = classique, "hospital" = Hôpital : voir sectors.js).
// L'activité affichée dans l'onglet Métiers (aussi ajoutée par jobs.js) est pré-remplie selon le secteur.
for (const sql of [
    "ALTER TABLE rp_companies ADD COLUMN sector TEXT NOT NULL DEFAULT ''",
    "ALTER TABLE rp_companies ADD COLUMN activity TEXT NOT NULL DEFAULT ''"
]) {
    try {
        db.exec(sql);
    } catch {
        // colonne déjà là
    }
}

// ---------- Outils ----------

function log(companyId, action, { actorId = null, targetId = null, itemId = "", quantity = 0, note = "" } = {}) {
    db.prepare(`
        INSERT INTO rp_company_logs (company_id, action, actor_id, target_id, item_id, quantity, note, at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(Number(companyId), action, actorId ? String(actorId) : null,
        targetId ? String(targetId) : null, itemId || "", quantity || 0, note || "", Date.now());
}

function cleanName(name) {
    const clean = String(name || "").replace(/\s+/g, " ").trim();
    if (clean.length < 2) throw new CompanyError("Le nom de l'entreprise est trop court (2 caractères minimum).");
    if (clean.length > NAME_MAX) throw new CompanyError(`Le nom de l'entreprise est trop long (${NAME_MAX} caractères maximum).`);
    return clean;
}

const nameOf = (discordId) => {
    const c = inv.getCharacter(discordId);
    return c ? inv.fullName(c) : null;
};

// Banque : son équipe a l'accès banquier (src/economy/bankTeam.js, chargé ici pour éviter une boucle de require)
function teamChangedRaw(...sectors) {
    if (sectors.includes("bank")) require("../economy/bankTeam").syncRaw();
}

// ---------- Lecture ----------

function getCompany(companyId) {
    return db.prepare("SELECT * FROM rp_companies WHERE id = ?").get(Number(companyId)) || null;
}

function listCompanies() {
    return db.prepare(`
        SELECT c.*, (SELECT COUNT(*) FROM rp_company_members m WHERE m.company_id = c.id) AS employees
        FROM rp_companies c ORDER BY c.name`).all();
}

// L'entreprise du joueur et son rôle : { company, role: "boss" | "employee", member } ou null
function membershipOf(discordId) {
    const id = String(discordId);
    const boss = db.prepare("SELECT * FROM rp_companies WHERE boss_id = ?").get(id);
    if (boss) return { company: boss, role: "boss", member: null };
    const member = db.prepare("SELECT * FROM rp_company_members WHERE discord_id = ?").get(id);
    if (!member) return null;
    return { company: getCompany(member.company_id), role: "employee", member };
}

function requireMembership(discordId) {
    const m = membershipOf(discordId);
    if (!m) throw new CompanyError("Tu ne fais partie d'aucune entreprise.");
    return m;
}

function requireBoss(discordId) {
    const m = requireMembership(discordId);
    if (m.role !== "boss") throw new CompanyError(`Seul le patron de **${m.company.name}** peut faire ça.`);
    return m;
}

function getEmployees(companyId) {
    return db.prepare("SELECT * FROM rp_company_members WHERE company_id = ? ORDER BY hired_at").all(Number(companyId));
}

// Cases du stockage : [{ id, item_id, quantity, item }]
function getStock(companyId) {
    return db.prepare("SELECT * FROM rp_company_stock WHERE company_id = ? ORDER BY id").all(Number(companyId))
        .map((row) => ({ ...row, item: getItem(row.item_id) }))
        .filter((row) => row.item);
}

function stockWeight(stock) {
    return stock.reduce((sum, s) => sum + inv.rowWeight(s.item_id, s.quantity), 0);
}

function stockSummary(companyId) {
    const slots = getStock(companyId);
    return { slots, weight: stockWeight(slots), maxWeight: MAX_WEIGHT };
}

function getLogs(companyId, limit = 15) {
    return db.prepare("SELECT * FROM rp_company_logs WHERE company_id = ? ORDER BY id DESC LIMIT ?")
        .all(Number(companyId), limit);
}

// ---------- Staff ----------

// Secteur unique (Hôpital, Gouvernement, Police, Banque) déjà pris en ville
function uniqueMessage(info, otherName) {
    return `Le secteur « ${info.name} » est unique en ville : **${otherName}** l'occupe déjà.`;
}

function createCompany({ bossId, name, staffId, sector = "" }) {
    const clean = cleanName(name);
    const sectorId = String(sector || "");
    const info = sectorId ? getSector(sectorId) : null;
    if (sectorId && !info) throw new CompanyError("Ce secteur d'activité n'existe pas.");
    return transaction(() => {
        if (info?.unique) {
            const other = db.prepare("SELECT name FROM rp_companies WHERE sector = ?").get(info.id);
            if (other) throw new CompanyError(uniqueMessage(info, other.name));
        }
        if (!inv.getCharacter(bossId)) throw new CompanyError("Ce joueur n'a pas encore de personnage (à créer sur le panel).");
        const current = membershipOf(bossId);
        if (current) {
            throw new CompanyError(`Ce joueur fait déjà partie de **${current.company.name}** (${current.role === "boss" ? "patron" : "employé"}).`);
        }
        if (db.prepare("SELECT 1 FROM rp_companies WHERE name = ?").get(clean)) {
            throw new CompanyError(`Une entreprise s'appelle déjà **${clean}**.`);
        }
        const { lastInsertRowid } = db.prepare(`
            INSERT INTO rp_companies (name, boss_id, created_at, created_by, sector, activity) VALUES (?, ?, ?, ?, ?, ?)`)
            .run(clean, String(bossId), Date.now(), String(staffId || ""), info?.id || "", info?.activity || "");
        log(lastInsertRowid, "create", { actorId: staffId, targetId: bossId, note: info ? `${clean} · ${info.name}` : clean });
        teamChangedRaw(info?.id);
        return getCompany(lastInsertRowid);
    });
}

// Supprime l'entreprise : le stock est perdu (il est noté dans le journal)
function deleteCompanyRaw({ companyId, staffId, reason }) {
    const company = getCompany(companyId);
    if (!company) throw new CompanyError("Cette entreprise n'existe pas.");
    const stock = getStock(company.id);
    const employees = getEmployees(company.id);
    if (company.sector === "realestate") require("../realestate/realestate").agencyClosedRaw(company.id);
    log(company.id, "delete", { actorId: staffId, note: reason || "" });
    db.prepare("DELETE FROM rp_companies WHERE id = ?").run(company.id);
    // (les employés et le stock partent avec ON DELETE CASCADE ; on le fait aussi à la main au cas où)
    db.prepare("DELETE FROM rp_company_members WHERE company_id = ?").run(company.id);
    db.prepare("DELETE FROM rp_company_stock WHERE company_id = ?").run(company.id);
    teamChangedRaw(company.sector);
    return { company, stock, employees };
}

function deleteCompany({ companyId, staffId, reason }) {
    return transaction(() => deleteCompanyRaw({ companyId, staffId, reason }));
}

// Reset du personnage (staff, Discord et panel) : le personnage part avec son entreprise.
// Patron : l'entreprise est fermée (stock perdu, employés libérés).
// Employé : il est retiré de l'entreprise.
// Retour : { character, company: { company, role, stock?, employees? } | null }
function resetCharacter({ discordId, staffId, reason = "" }) {
    return transaction(() => {
        const character = inv.resetCharacterRaw({ discordId, staffId });
        // Il quitte aussi sa faction illégale (chargé ici pour éviter une boucle de require)
        require("../illegal/factions").removeCharacterRaw(discordId, staffId);
        // Ses biens vont au gouvernement, ses locations s'arrêtent
        require("../realestate/realestate").removeCharacterRaw(discordId);
        // Son dossier de police, ses menottes et sa cellule
        require("../police/custody").forgetRaw(discordId);
        require("../police/files").forgetRaw(discordId);
        require("../hospital/coma").forgetRaw(discordId);
        // Sa demande de licence d'entreprise
        require("../government/permits").forgetRaw(discordId);
        // Sa candidature au poste de gouverneur
        require("../government/elections").forgetRaw(discordId);
        // Ses affaires en cours, sa place au barreau, ses mandats, ses cautions et ce que la cour lui doit
        for (const part of ["cases", "judgments", "bar", "warrants", "custody", "payouts", "erasures"]) require(`../justice/${part}`).forgetRaw(discordId);
        const m = membershipOf(discordId);
        if (!m) return { character, company: null };
        const note = `Personnage réinitialisé${reason ? ` : ${reason}` : ""}`;
        if (m.role === "boss") {
            const closed = deleteCompanyRaw({ companyId: m.company.id, staffId, reason: note });
            return { character, company: { role: "boss", ...closed } };
        }
        db.prepare("DELETE FROM rp_company_members WHERE discord_id = ?").run(String(discordId));
        log(m.company.id, "fire", { actorId: staffId, targetId: discordId, note });
        teamChangedRaw(m.company.sector);
        return { character, company: { role: "employee", company: m.company } };
    });
}

function renameCompany({ companyId, name, staffId }) {
    const clean = cleanName(name);
    return transaction(() => {
        const company = getCompany(companyId);
        if (!company) throw new CompanyError("Cette entreprise n'existe pas.");
        const other = db.prepare("SELECT id FROM rp_companies WHERE name = ?").get(clean);
        if (other && other.id !== company.id) throw new CompanyError(`Une entreprise s'appelle déjà **${clean}**.`);
        db.prepare("UPDATE rp_companies SET name = ? WHERE id = ?").run(clean, company.id);
        log(company.id, "rename", { actorId: staffId, note: `${company.name} → ${clean}` });
        return { old: company.name, company: getCompany(company.id) };
    });
}

// Change le secteur d'activité d'une entreprise existante ("" = classique).
// Les données propres à un secteur (ex. postes de l'hôpital) restent en base mais ne s'affichent plus.
function setSector({ companyId, sector = "", staffId }) {
    const sectorId = String(sector || "");
    const info = sectorId ? getSector(sectorId) : null;
    if (sectorId && !info) throw new CompanyError("Ce secteur d'activité n'existe pas.");
    return transaction(() => {
        const company = getCompany(companyId);
        if (!company) throw new CompanyError("Cette entreprise n'existe pas.");
        if ((company.sector || "") === sectorId) throw new CompanyError("L'entreprise est déjà dans ce secteur.");
        if (info?.unique) {
            const other = db.prepare("SELECT name FROM rp_companies WHERE sector = ? AND id != ?").get(info.id, company.id);
            if (other) throw new CompanyError(uniqueMessage(info, other.name));
        }
        // Une agence qui change de métier rend ses biens au gouvernement
        if (company.sector === "realestate") require("../realestate/realestate").agencyClosedRaw(company.id);
        db.prepare("UPDATE rp_companies SET sector = ?, activity = ? WHERE id = ?").run(sectorId, info?.activity || "", company.id);
        log(company.id, "sector", { actorId: staffId, note: `${getSector(company.sector)?.name || "Classique"} → ${info?.name || "Classique"}` });
        teamChangedRaw(company.sector, sectorId);
        return { old: company.sector || "", company: getCompany(company.id) };
    });
}

// Change le patron. Si le nouveau patron était employé de cette entreprise, il quitte la liste des employés.
// L'ancien patron devient employé (keepOldBoss) ou quitte l'entreprise.
function changeBoss({ companyId, newBossId, staffId, keepOldBoss = true }) {
    return transaction(() => {
        const company = getCompany(companyId);
        if (!company) throw new CompanyError("Cette entreprise n'existe pas.");
        if (company.boss_id === String(newBossId)) throw new CompanyError("Ce joueur est déjà le patron.");
        if (!inv.getCharacter(newBossId)) throw new CompanyError("Ce joueur n'a pas encore de personnage (à créer sur le panel).");
        const current = membershipOf(newBossId);
        if (current && current.company.id !== company.id) {
            throw new CompanyError(`Ce joueur fait déjà partie de **${current.company.name}**.`);
        }
        db.prepare("DELETE FROM rp_company_members WHERE discord_id = ?").run(String(newBossId));
        db.prepare("UPDATE rp_companies SET boss_id = ? WHERE id = ?").run(String(newBossId), company.id);
        if (keepOldBoss) {
            db.prepare("INSERT INTO rp_company_members (discord_id, company_id, hired_at, hired_by) VALUES (?, ?, ?, ?)")
                .run(company.boss_id, company.id, Date.now(), String(staffId || ""));
        }
        log(company.id, "boss", { actorId: staffId, targetId: newBossId, note: `ancien : ${company.boss_id}` });
        teamChangedRaw(company.sector);
        return { oldBossId: company.boss_id, company: getCompany(company.id) };
    });
}

// Staff : embaucher / licencier dans une entreprise (mêmes règles que le patron)
function staffHire({ companyId, employeeId, staffId }) {
    return transaction(() => {
        const company = getCompany(companyId);
        if (!company) throw new CompanyError("Cette entreprise n'existe pas.");
        if (String(employeeId) === company.boss_id) throw new CompanyError("Ce joueur est déjà le patron de cette entreprise.");
        if (!inv.getCharacter(employeeId)) throw new CompanyError("Ce joueur n'a pas encore de personnage (à créer sur le panel).");
        const current = membershipOf(employeeId);
        if (current) {
            throw new CompanyError(current.company.id === company.id
                ? "Ce joueur travaille déjà dans cette entreprise."
                : `Ce joueur fait déjà partie de **${current.company.name}**.`);
        }
        if (getEmployees(company.id).length >= MAX_EMPLOYEES) {
            throw new CompanyError(`Cette entreprise a déjà ${MAX_EMPLOYEES} employés (maximum).`);
        }
        db.prepare("INSERT INTO rp_company_members (discord_id, company_id, hired_at, hired_by) VALUES (?, ?, ?, ?)")
            .run(String(employeeId), company.id, Date.now(), String(staffId || ""));
        log(company.id, "hire", { actorId: staffId, targetId: employeeId, note: "par le staff" });
        teamChangedRaw(company.sector);
        return { company };
    });
}

function staffFire({ companyId, employeeId, staffId, reason }) {
    return transaction(() => {
        const company = getCompany(companyId);
        if (!company) throw new CompanyError("Cette entreprise n'existe pas.");
        const member = db.prepare("SELECT * FROM rp_company_members WHERE discord_id = ? AND company_id = ?")
            .get(String(employeeId), company.id);
        if (!member) throw new CompanyError("Ce joueur ne travaille pas dans cette entreprise.");
        db.prepare("DELETE FROM rp_company_members WHERE discord_id = ?").run(String(employeeId));
        log(company.id, "fire", { actorId: staffId, targetId: employeeId, note: reason || "" });
        teamChangedRaw(company.sector);
        return { company, member };
    });
}

// ---------- Patron ----------

function hire({ bossId, employeeId }) {
    return transaction(() => {
        const { company } = requireBoss(bossId);
        if (String(employeeId) === String(bossId)) throw new CompanyError("Tu es déjà le patron de ton entreprise.");
        if (!inv.getCharacter(employeeId)) throw new CompanyError("Ce joueur n'a pas encore de personnage (à créer sur le panel).");
        const current = membershipOf(employeeId);
        if (current) {
            throw new CompanyError(current.company.id === company.id
                ? "Ce joueur travaille déjà chez toi."
                : `Ce joueur travaille déjà pour **${current.company.name}**. Il doit d'abord la quitter.`);
        }
        if (getEmployees(company.id).length >= MAX_EMPLOYEES) {
            throw new CompanyError(`Ton entreprise a déjà ${MAX_EMPLOYEES} employés (maximum).`);
        }
        db.prepare("INSERT INTO rp_company_members (discord_id, company_id, hired_at, hired_by) VALUES (?, ?, ?, ?)")
            .run(String(employeeId), company.id, Date.now(), String(bossId));
        log(company.id, "hire", { actorId: bossId, targetId: employeeId });
        teamChangedRaw(company.sector);
        return { company };
    });
}

function fire({ bossId, employeeId, reason }) {
    return transaction(() => {
        const { company } = requireBoss(bossId);
        const member = db.prepare("SELECT * FROM rp_company_members WHERE discord_id = ? AND company_id = ?")
            .get(String(employeeId), company.id);
        if (!member) throw new CompanyError("Ce joueur ne travaille pas dans ton entreprise.");
        db.prepare("DELETE FROM rp_company_members WHERE discord_id = ?").run(String(employeeId));
        log(company.id, "fire", { actorId: bossId, targetId: employeeId, note: reason || "" });
        teamChangedRaw(company.sector);
        return { company, member };
    });
}

// Un employé quitte son entreprise (le patron ne peut pas : c'est le staff qui change de patron)
function quit({ discordId }) {
    return transaction(() => {
        const m = requireMembership(discordId);
        if (m.role === "boss") {
            throw new CompanyError("Le patron ne peut pas quitter son entreprise. Demande au staff de la confier à quelqu'un d'autre ou de la fermer.");
        }
        db.prepare("DELETE FROM rp_company_members WHERE discord_id = ?").run(String(discordId));
        log(m.company.id, "quit", { actorId: discordId });
        teamChangedRaw(m.company.sector);
        return { company: m.company };
    });
}

function setWithdrawOpen({ bossId, open }) {
    return transaction(() => {
        const { company } = requireBoss(bossId);
        db.prepare("UPDATE rp_companies SET withdraw_open = ? WHERE id = ?").run(open ? 1 : 0, company.id);
        log(company.id, open ? "unlock" : "lock", { actorId: bossId });
        return { company: getCompany(company.id) };
    });
}

// ---------- Stockage ----------

// Ajoute dans le stock en vérifiant les 4 tonnes (à appeler dans une transaction)
function addToStock(companyId, itemId, quantity) {
    const stock = getStock(companyId);
    const row = stock.find((s) => s.item_id === itemId);
    const before = stockWeight(stock);
    const after = row
        ? before - inv.rowWeight(itemId, row.quantity) + inv.rowWeight(itemId, row.quantity + quantity)
        : before + inv.rowWeight(itemId, quantity);
    if (after > MAX_WEIGHT) {
        throw new CompanyError(`Le stockage est trop plein : il ferait ${inv.formatWeight(after)} sur ${inv.formatWeight(MAX_WEIGHT)} maximum.`);
    }
    if (row) db.prepare("UPDATE rp_company_stock SET quantity = quantity + ? WHERE id = ?").run(quantity, row.id);
    else db.prepare("INSERT INTO rp_company_stock (company_id, item_id, quantity) VALUES (?, ?, ?)").run(Number(companyId), itemId, quantity);
}

// Remet dans le stock ce qui en venait (réservé, sur l'établi), sans vérifier les 4 tonnes.
// rows : [[objet, quantité]] ; à appeler dans une transaction ; rien si l'entreprise a fermé
function putBack(companyId, rows) {
    if (!getCompany(companyId)) return;
    for (const [itemId, quantity] of rows) {
        db.prepare("INSERT INTO rp_company_stock (company_id, item_id, quantity) VALUES (?, ?, ?) ON CONFLICT(company_id, item_id) DO UPDATE SET quantity = quantity + excluded.quantity")
            .run(Number(companyId), itemId, quantity);
    }
}

function getStockRow(companyId, stockId) {
    const row = db.prepare("SELECT * FROM rp_company_stock WHERE id = ? AND company_id = ?").get(Number(stockId), Number(companyId));
    if (!row || !getItem(row.item_id)) throw new CompanyError("Cet objet n'est plus dans le stockage.");
    return { ...row, item: getItem(row.item_id) };
}

function takeFromStock(row, quantity) {
    if (!Number.isSafeInteger(quantity) || quantity <= 0) throw new CompanyError("Quantité invalide.");
    if (quantity > row.quantity) throw new CompanyError(`Il n'y a que ${inv.formatCount(row.quantity)} × ${row.item.name} dans le stockage.`);
    if (quantity === row.quantity) db.prepare("DELETE FROM rp_company_stock WHERE id = ?").run(row.id);
    else db.prepare("UPDATE rp_company_stock SET quantity = quantity - ? WHERE id = ?").run(quantity, row.id);
}

// Patron ou employé : de son inventaire vers le stock
function deposit({ discordId, slotId, quantity }) {
    return transaction(() => {
        const { company } = requireMembership(discordId);
        const slot = inv.getSlot(discordId, slotId);
        if (slot.item.document) throw new CompanyError("Tes papiers restent sur toi.");
        const qty = slot.item.stackable ? quantity : 1;
        inv.removeFromSlot(slot, qty);
        addToStock(company.id, slot.item_id, qty);
        inv.logHistory(discordId, "company_deposit", slot.item_id, qty, String(company.id));
        log(company.id, "deposit", { actorId: discordId, itemId: slot.item_id, quantity: qty });
        return { company, item: slot.item, quantity: qty };
    });
}

// Plusieurs objets d'un coup vers le stock (ex. vider son sac de sport : src/inventory/equipment.js).
// Sans transaction : à appeler dans une transaction. rows : [{ item_id, quantity, item }]
function depositMany({ discordId, rows, source = "bag" }) {
    const link = membershipOf(discordId);
    if (!link) throw new inv.InventoryError("Tu n'as pas d'entreprise : pas de stockage où déposer.");
    if (!rows.length) throw new inv.InventoryError("Il n'y a rien à déposer.");
    for (const r of rows) {
        try {
            addToStock(link.company.id, r.item_id, r.quantity);
        } catch (error) {
            if (error instanceof CompanyError) throw new inv.InventoryError(error.message);
            throw error;
        }
        inv.logHistory(discordId, `company_deposit_${source}`, r.item_id, r.quantity, String(link.company.id));
        log(link.company.id, "deposit", { actorId: discordId, itemId: r.item_id, quantity: r.quantity });
    }
    return { company: link.company, items: rows };
}

// Patron ou employé : du stock vers son inventaire (employé : si le patron n'a pas bloqué les retraits)
function withdraw({ discordId, stockId, quantity }) {
    return transaction(() => {
        const { company, role } = requireMembership(discordId);
        if (role === "employee" && !company.withdraw_open) {
            throw new CompanyError("Le patron a bloqué les retraits du stockage pour les employés.");
        }
        const row = getStockRow(company.id, stockId);
        takeFromStock(row, quantity);
        inv.addRaw(discordId, row.item_id, quantity);
        inv.logHistory(discordId, "company_withdraw", row.item_id, quantity, String(company.id));
        log(company.id, "withdraw", { actorId: discordId, itemId: row.item_id, quantity });
        return { company, item: row.item, quantity };
    });
}

// Patron : détruire des objets du stock (périmés, cassés…)
function destroy({ bossId, stockId, quantity }) {
    return transaction(() => {
        const { company } = requireBoss(bossId);
        const row = getStockRow(company.id, stockId);
        takeFromStock(row, quantity);
        log(company.id, "destroy", { actorId: bossId, itemId: row.item_id, quantity });
        return { company, item: row.item, quantity };
    });
}

module.exports = {
    staffHire,
    staffFire,
    resetCharacter,
    CompanyError,
    MAX_WEIGHT,
    MAX_EMPLOYEES,
    NAME_MAX,
    nameOf,
    getCompany,
    listCompanies,
    membershipOf,
    requireMembership,
    requireBoss,
    getEmployees,
    getStock,
    getStockRow,
    addToStock,
    putBack,
    stockSummary,
    getLogs,
    log,
    createCompany,
    deleteCompany,
    renameCompany,
    setSector,
    changeBoss,
    hire,
    fire,
    quit,
    setWithdrawOpen,
    deposit,
    depositMany,
    takeFromStock,
    withdraw,
    destroy
};
