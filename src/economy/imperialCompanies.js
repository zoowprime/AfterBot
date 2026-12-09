// =========================================
// BUCK ME IMPERIAL — ESPACE ENTREPRISES
// -----------------------------------------
// Une entreprise est ouverte par un banquier Winchester. Elle a :
// - SON compte professionnel (numéro et solde à elle, jamais ceux de ses
//   dirigeants) ;
// - un administrateur principal, désigné par le banquier, qui a tous les droits ;
// - des collaborateurs ajoutés par l'administrateur, chacun avec ses
//   permissions (vérifiées ici, côté serveur, à chaque action) ;
// - un code d'accès à 6 chiffres pour ouvrir l'espace entreprise de l'app ;
// - ses contrats, sa messagerie et ses cartes IMPERIAL SOVEREIGN.
// Toute intervention est écrite dans le journal d'audit de la banque
// (discord_id = « company:<id> »).
// =========================================

const { db, transaction } = require("../database/db");
const bank = require("./bank");
const imperial = require("./imperial");
const { createContracts } = require("./imperialContracts");
const { createMessages } = require("./imperialMessages");

const { BankError } = bank;

// Permissions qu'un administrateur peut donner à un collaborateur
const PERMS = {
    balance: "Consulter le solde",
    history: "Consulter l'historique",
    transfers: "Faire des virements",
    payments: "Gérer les paiements (crédits, versements)",
    contracts: "Consulter les crédits et contrats",
    cards: "Gérer les cartes",
    statements: "Consulter les relevés"
};
const PERM_KEYS = Object.keys(PERMS);

const STATUS_LABELS = imperial.STATUS_LABELS;

const q = {
    company: db.prepare("SELECT * FROM imperial_companies WHERE id = ?"),
    all: db.prepare(`
        SELECT c.*, p.first_name, p.last_name,
            (SELECT COUNT(*) FROM imperial_company_members m WHERE m.company_id = c.id) AS member_count,
            (SELECT COUNT(*) FROM imperial_company_cards k WHERE k.company_id = c.id AND k.status != 'disabled') AS card_count,
            (SELECT COUNT(*) FROM imperial_company_requests r WHERE r.company_id = c.id AND r.status = 'pending') AS pending_count
        FROM imperial_companies c JOIN players p ON p.discord_id = c.admin_id
        ORDER BY c.activated_at DESC`),
    insert: db.prepare(`
        INSERT INTO imperial_companies
            (name, registration, legal_rep, sector, account_number, status, admin_id, advisor, access_code_hash,
             activated_at, activated_by_name, updated_at)
        VALUES (?, ?, ?, ?, ?, 'active', ?, ?, ?, ?, ?, ?)`),
    setStatus: db.prepare("UPDATE imperial_companies SET status = ?, updated_at = ? WHERE id = ?"),
    setCode: db.prepare("UPDATE imperial_companies SET access_code_hash = ?, updated_at = ? WHERE id = ?"),
    setAdmin: db.prepare("UPDATE imperial_companies SET admin_id = ?, updated_at = ? WHERE id = ?"),
    setInfo: db.prepare(`
        UPDATE imperial_companies SET name = ?, registration = ?, legal_rep = ?, sector = ?, advisor = ?, updated_at = ?
        WHERE id = ?`),
    lockSessions: db.prepare("UPDATE sessions SET company_unlocked = 0 WHERE company_unlocked = ?"),
    lockMember: db.prepare("UPDATE sessions SET company_unlocked = 0 WHERE company_unlocked = ? AND discord_id = ?"),
    adminOf: db.prepare("SELECT * FROM imperial_companies WHERE admin_id = ?"),
    memberOf: db.prepare(`
        SELECT c.*, m.role AS member_role, m.perms AS member_perms FROM imperial_companies c
        JOIN imperial_company_members m ON m.company_id = c.id
        WHERE m.discord_id = ?`),
    member: db.prepare("SELECT * FROM imperial_company_members WHERE company_id = ? AND discord_id = ?"),
    members: db.prepare(`
        SELECT m.*, p.first_name, p.last_name, p.phone_number FROM imperial_company_members m
        JOIN players p ON p.discord_id = m.discord_id
        WHERE m.company_id = ? ORDER BY m.added_at`),
    addMember: db.prepare(`
        INSERT INTO imperial_company_members (company_id, discord_id, role, perms, added_at, added_by)
        VALUES (?, ?, ?, ?, ?, ?)`),
    updateMember: db.prepare("UPDATE imperial_company_members SET role = ?, perms = ? WHERE company_id = ? AND discord_id = ?"),
    removeMember: db.prepare("DELETE FROM imperial_company_members WHERE company_id = ? AND discord_id = ?"),
    disableCardsOf: db.prepare("UPDATE imperial_company_cards SET status = 'disabled' WHERE company_id = ? AND holder_id = ? AND status != 'disabled'"),
    audit: db.prepare(`
        INSERT INTO imperial_audit (at, staff_id, staff_name, action, discord_id, client_name, old_value, new_value, note)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
};

// ---------- Outils ----------

const auditKey = (companyId) => `company:${companyId}`;

function writeAudit({ staff, action, company, oldValue = "", newValue = "", note = "" }) {
    q.audit.run(
        Date.now(), String(staff.id), String(staff.name || "").slice(0, 80), action, auditKey(company.id),
        company.name, String(oldValue), String(newValue), String(note || "").slice(0, 200)
    );
}

function getCompany(companyId) {
    return q.company.get(Number(companyId)) || null;
}

function requireCompany(companyId) {
    const company = getCompany(companyId);
    if (!company) throw new BankError("Entreprise introuvable.");
    return company;
}

function requirePlayer(discordId) {
    const player = bank.getPlayer(discordId);
    if (!player) throw new BankError("Ce joueur n'a pas encore de téléphone (il doit d'abord créer son personnage sur le panel).");
    return player;
}

function playerByPhone(phone) {
    const player = bank.getPlayerByPhone(String(phone || "").trim());
    if (!player) throw new BankError("Aucun joueur n'a ce numéro de téléphone.");
    return player;
}

function cleanPerms(list) {
    const wanted = Array.isArray(list) ? list : String(list || "").split(",");
    return PERM_KEYS.filter((key) => wanted.includes(key));
}

const permsOf = (row) => cleanPerms(row?.perms || "");

function cleanText(value, max, label, min = 0) {
    const text = String(value || "").trim().slice(0, max);
    if (text.length < min) throw new BankError(`${label} manquant.`);
    return text;
}

// ---------- Accès d'un joueur ----------

// Entreprises où ce joueur a un rôle : [{ company, admin, role, perms }]
function companiesFor(discordId) {
    const id = String(discordId);
    const out = q.adminOf.all(id).map((company) => ({ company, admin: true, role: "Administrateur principal", perms: [...PERM_KEYS] }));
    for (const row of q.memberOf.all(id)) {
        const { member_role: role, member_perms: perms, ...company } = row;
        out.push({ company, admin: false, role: role || "Collaborateur", perms: cleanPerms(perms) });
    }
    return out.filter((link) => link.company.status !== "revoked");
}

// Accès de ce joueur à cette entreprise (null s'il n'en fait pas partie)
function accessOf(companyId, discordId) {
    return companiesFor(discordId).find((link) => link.company.id === Number(companyId)) || null;
}

const can = (link, perm) => Boolean(link && (link.admin || link.perms.includes(perm)));

// Vérifie que l'entreprise est active et que le joueur a le droit demandé
function requireAccess(companyId, discordId, perm) {
    const link = accessOf(companyId, discordId);
    if (!link) throw new BankError("Vous n'avez pas accès à cette entreprise.");
    if (link.company.status !== "active") throw new BankError("L'accès Buck Me Imperial de cette entreprise n'est pas actif.");
    if (perm === "admin" ? !link.admin : perm && !can(link, perm)) {
        throw new BankError("Vous n'avez pas l'autorisation pour cette opération.");
    }
    return link;
}

// Tous les joueurs liés à l'entreprise (pour les mises à jour en direct
// et pour qu'un banquier n'intervienne jamais sur sa propre entreprise)
function peopleOf(companyId) {
    const company = getCompany(companyId);
    if (!company) return [];
    return [company.admin_id, ...q.members.all(company.id).map((m) => m.discord_id)];
}

function verifyCode(companyId, code) {
    const company = getCompany(companyId);
    if (!company || company.status !== "active" || !/^\d{6}$/.test(String(code))) return false;
    return imperial.checkCode(code, company.access_code_hash);
}

// ---------- Banquier ----------

// Ouvre l'entreprise et son compte professionnel. Renvoie le code EN CLAIR une fois.
function createCompany({ name, registration, legalRep, sector, adminId, advisor, staff, note }) {
    const cleanName = cleanText(name, 60, "Nom de l'entreprise", 2);
    return transaction(() => {
        const admin = requirePlayer(adminId);
        const code = imperial.randomCode();
        const now = Date.now();
        const info = q.insert.run(
            cleanName, cleanText(registration, 40), cleanText(legalRep, 60) || bank.fullName(admin), cleanText(sector, 60),
            bank.newAccountNumber(), admin.discord_id, cleanText(advisor, 60) || String(staff.name || ""),
            imperial.hashCode(code), now, String(staff.name || ""), now
        );
        const company = getCompany(info.lastInsertRowid);
        writeAudit({ staff, action: "company_create", company, oldValue: "none", newValue: `active · administrateur ${bank.fullName(admin)}`, note });
        return { company, admin, code };
    });
}

function updateInfo({ companyId, name, registration, legalRep, sector, advisor, staff, note }) {
    return transaction(() => {
        const company = requireCompany(companyId);
        const next = {
            name: name === undefined ? company.name : cleanText(name, 60, "Nom de l'entreprise", 2),
            registration: registration === undefined ? company.registration : cleanText(registration, 40),
            legalRep: legalRep === undefined ? company.legal_rep : cleanText(legalRep, 60),
            sector: sector === undefined ? company.sector : cleanText(sector, 60),
            advisor: advisor === undefined ? company.advisor : cleanText(advisor, 60)
        };
        q.setInfo.run(next.name, next.registration, next.legalRep, next.sector, next.advisor, Date.now(), company.id);
        const before = `${company.name} · ${company.registration} · ${company.legal_rep} · ${company.sector} · conseiller ${company.advisor}`;
        const after = `${next.name} · ${next.registration} · ${next.legalRep} · ${next.sector} · conseiller ${next.advisor}`;
        if (before !== after) writeAudit({ staff, action: "company_info", company: { ...company, name: next.name }, oldValue: before, newValue: after, note });
        return getCompany(company.id);
    });
}

const MOVES = {
    suspend: { from: ["active"], to: "suspended" },
    reactivate: { from: ["suspended"], to: "active" },
    revoke: { from: ["active", "suspended"], to: "revoked" }
};

function changeStatus({ companyId, action, staff, note }) {
    const move = MOVES[action];
    if (!move) throw new BankError("Action inconnue.");
    return transaction(() => {
        const company = requireCompany(companyId);
        if (!move.from.includes(company.status)) {
            throw new BankError(`Impossible : l'accès est actuellement « ${STATUS_LABELS[company.status]} ».`);
        }
        q.setStatus.run(move.to, Date.now(), company.id);
        if (move.to !== "active") q.lockSessions.run(company.id);
        writeAudit({ staff, action: `company_${action}`, company, oldValue: company.status, newValue: move.to, note });
        return getCompany(company.id);
    });
}

function newCode({ companyId, staff, note }) {
    return transaction(() => {
        const company = requireCompany(companyId);
        if (company.status === "revoked") throw new BankError("Cette entreprise n'a plus d'accès Buck Me Imperial.");
        const code = imperial.randomCode();
        q.setCode.run(imperial.hashCode(code), Date.now(), company.id);
        q.lockSessions.run(company.id);
        writeAudit({ staff, action: "company_code", company, note });
        return { company, code };
    });
}

// Nouvel administrateur principal. L'ancien perd l'accès (l'administrateur peut
// ensuite le rajouter comme collaborateur). Si le nouveau était collaborateur,
// il quitte la liste : il a désormais tous les droits.
function setAdmin({ companyId, adminId, staff, note }) {
    return transaction(() => {
        const company = requireCompany(companyId);
        if (company.status === "revoked") throw new BankError("Cette entreprise n'a plus d'accès Buck Me Imperial.");
        const admin = requirePlayer(adminId);
        if (admin.discord_id === company.admin_id) throw new BankError("Ce joueur est déjà l'administrateur principal.");
        const old = bank.getPlayer(company.admin_id);
        q.removeMember.run(company.id, admin.discord_id);
        q.setAdmin.run(admin.discord_id, Date.now(), company.id);
        q.lockMember.run(company.id, company.admin_id);
        writeAudit({ staff, action: "company_admin", company, oldValue: old ? bank.fullName(old) : "", newValue: bank.fullName(admin), note });
        return getCompany(company.id);
    });
}

// ---------- Collaborateurs (administrateur, ou banquier) ----------
// by = { id, name, banker } : qui fait le changement (tracé dans le journal)

function addMember({ companyId, phone, role, perms, by, note }) {
    return transaction(() => {
        const company = requireCompany(companyId);
        if (company.status !== "active") throw new BankError("L'accès Buck Me Imperial de cette entreprise n'est pas actif.");
        const player = playerByPhone(phone);
        if (player.discord_id === company.admin_id) throw new BankError("C'est l'administrateur principal : il a déjà tous les droits.");
        if (q.member.get(company.id, player.discord_id)) throw new BankError("Ce joueur fait déjà partie de l'entreprise.");
        const list = cleanPerms(perms);
        const cleanRole = cleanText(role, 40) || "Collaborateur";
        q.addMember.run(company.id, player.discord_id, cleanRole, list.join(","), Date.now(), String(by.name || ""));
        writeAudit({
            staff: by, action: "company_member_add", company,
            newValue: `${bank.fullName(player)} · ${cleanRole} · ${list.map((k) => PERMS[k]).join(", ") || "aucune permission"}`,
            note: note || (by.banker ? "" : "Par l'entreprise")
        });
        return { company, player };
    });
}

function updateMember({ companyId, memberId, role, perms, by, note }) {
    return transaction(() => {
        const company = requireCompany(companyId);
        const row = q.member.get(company.id, String(memberId));
        if (!row) throw new BankError("Ce collaborateur ne fait pas partie de l'entreprise.");
        const list = perms === undefined ? permsOf(row) : cleanPerms(perms);
        const cleanRole = role === undefined ? row.role : cleanText(role, 40) || "Collaborateur";
        q.updateMember.run(cleanRole, list.join(","), company.id, row.discord_id);
        const player = bank.getPlayer(row.discord_id);
        writeAudit({
            staff: by, action: "company_member_update", company,
            oldValue: `${bank.fullName(player)} · ${row.role} · ${permsOf(row).join(", ")}`,
            newValue: `${bank.fullName(player)} · ${cleanRole} · ${list.join(", ")}`,
            note: note || (by.banker ? "" : "Par l'entreprise")
        });
        return { company, player };
    });
}

// Retirer un collaborateur : ses cartes SOVEREIGN sont désactivées tout de suite
function removeMember({ companyId, memberId, by, note }) {
    return transaction(() => {
        const company = requireCompany(companyId);
        const row = q.member.get(company.id, String(memberId));
        if (!row) throw new BankError("Ce collaborateur ne fait pas partie de l'entreprise.");
        q.removeMember.run(company.id, row.discord_id);
        q.disableCardsOf.run(company.id, row.discord_id);
        q.lockMember.run(company.id, row.discord_id);
        const player = bank.getPlayer(row.discord_id);
        writeAudit({
            staff: by, action: "company_member_remove", company, oldValue: `${bank.fullName(player)} · ${row.role}`,
            note: note || (by.banker ? "" : "Par l'entreprise")
        });
        return { company, player };
    });
}

function membersOf(companyId) {
    return q.members.all(Number(companyId)).map((m) => ({ ...m, permList: permsOf(m) }));
}

// ---------- Opérations de l'entreprise ----------

// Virement gratuit depuis le compte professionnel. Vers le compte personnel de
// celui qui le fait (Buckme ou Imperial) : opération distincte « vers personnel ».
function transfer({ companyId, discordId, toAccount, amountCents, note }) {
    bank.checkAmount(amountCents);
    const to = bank.cleanAccount(toAccount);
    if (!/^\d{10}$/.test(to)) throw new BankError("Le numéro de compte doit contenir 10 chiffres.");
    return transaction(() => {
        const link = requireAccess(companyId, discordId, "transfers");
        const me = requirePlayer(discordId);
        const source = bank.findAccount(link.company.account_number);
        if (to === source.row.account_number) throw new BankError("C'est le compte de l'entreprise.");
        const target = bank.findAccount(to);
        if (!target) throw new BankError("Ce numéro de compte n'existe pas.");
        if (target.kind === "player" && !target.row.buckme_unlocked) throw new BankError("Ce compte n'est pas encore actif.");
        const closed = bank.closedError(target);
        if (closed) throw new BankError(closed);
        if (amountCents > source.row.balance) throw new BankError("Solde de l'entreprise insuffisant.");
        const problem = bank.ceilingError(target, amountCents);
        if (problem) throw new BankError(problem);

        const toPersonal = (target.kind === "player" || target.kind === "imperial") && target.row.discord_id === me.discord_id;
        const cleaned = bank.cleanNote(note);
        const by = { byId: me.discord_id, byName: bank.fullName(me), byRole: link.admin ? "admin" : link.role };
        bank.applyMovement(source, -amountCents, {
            type: toPersonal ? "company_to_personal" : "transfer_out",
            label: target.name, counterpartName: target.name, counterpartAccount: target.row.account_number, note: cleaned, ...by
        });
        bank.applyMovement(target, amountCents, {
            type: toPersonal ? "company_to_personal" : "transfer_in",
            label: source.name, counterpartName: source.name, counterpartAccount: source.row.account_number, note: cleaned, ...by
        });
        return { source, target, toPersonal };
    });
}

function transactionsOf(companyId, limit = 300) {
    const company = getCompany(companyId);
    return company ? bank.getTransactions(company.account_number, "imperial_company", limit) : [];
}

// ---------- Lecture (banquier) ----------

function listCompanies() {
    return q.all.all();
}

// ---------- Contrats et messagerie de l'entreprise ----------

const contracts = createContracts({
    table: "imperial_company_contracts",
    opsTable: "imperial_company_contract_ops",
    owner: getCompany,
    key: (id) => Number(id),
    auditOf: (id) => ({ id: auditKey(id), name: getCompany(id)?.name || "" }),
    noOwner: "Entreprise introuvable."
});

const messages = createMessages({
    table: "imperial_company_messages",
    owner: getCompany,
    key: (id) => Number(id),
    noOwner: "Entreprise introuvable.",
    conversations: `
        SELECT m.client_id, m.body, m.at, m.from_bank, m.author_name, c.name, c.status,
            (SELECT COUNT(*) FROM imperial_company_messages u WHERE u.client_id = m.client_id AND u.from_bank = 0 AND u.read_bank = 0) AS unread
        FROM imperial_company_messages m
        JOIN imperial_companies c ON c.id = m.client_id
        WHERE m.id = (SELECT MAX(id) FROM imperial_company_messages x WHERE x.client_id = m.client_id)
        ORDER BY m.id DESC`
});

module.exports = {
    PERMS,
    PERM_KEYS,
    STATUS_LABELS,
    auditKey,
    writeAudit,
    getCompany,
    requireCompany,
    companiesFor,
    accessOf,
    can,
    requireAccess,
    peopleOf,
    verifyCode,
    createCompany,
    updateInfo,
    changeStatus,
    newCode,
    setAdmin,
    addMember,
    updateMember,
    removeMember,
    membersOf,
    transfer,
    transactionsOf,
    listCompanies,
    contracts,
    messages
};
