// =========================================
// CATÉGORIE BANQUE DU PANEL — le bureau de la Banque Winchester
// -----------------------------------------
// Deux portes, jamais mélangées (choix de Lenzo) :
//   - Métiers (accessOf) : l'équipe de l'entreprise « banque », selon son poste RP.
//     Patron = Directeur, et gère son équipe ; employés = Conseiller < Banquier senior < Directeur.
//     L'équipe et la table imperial_bankers avancent ensemble : voir bankTeam.js.
//   - Staff (staffAccessOf) : selon le grade Discord, dès Modérateur, sans métier RP.
//     Modérateur = consultation (l'argent reste aux Resp. staff, comme PERMISSIONS.bank) ;
//     Resp. staff et Admin = tous les droits.
// Ce que chaque rang peut faire : voir ROLE_PERMS.
// Un banquier n'agit jamais sur son propre dossier (le staff, lui, peut tester sur lui).
// Chaque action est écrite dans bank_audit (qui, quand, quoi, combien, motif).
// Les règles d'argent restent dans bank.js / imperial*.js : ici on les appelle.
// =========================================

const { db, transaction } = require("../database/db");
const bank = require("./bank");
const plans = require("./bankPlans");
const imperial = require("./imperial");
const imperialBankers = require("./imperialBankers");
const imperialCompanies = require("./imperialCompanies");
const loans = require("./bankLoans");
const team = require("./bankTeam");
const vault = require("./bankVault");
const company = require("../company/company");

const { BankError, formatMoney, fullName } = bank;

const ROLES = ["conseiller", "senior", "directeur"];
const ROLE_LABELS = { conseiller: "Conseiller bancaire", senior: "Banquier senior", directeur: "Directeur" };
const rank = (role) => ROLES.indexOf(role);

// Rang minimum pour chaque outil
//   view     : tableau de bord, clients, fiches, journal, formules (lecture)
//   operate  : ouvrir / clôturer, formule, gel, dépôts / retraits, Pro, Impérial
//   plans    : modifier les formules
const ROLE_PERMS = { view: "conseiller", operate: "senior", plans: "directeur" };

const NOTE_MAX = 200;

const q = {
    audit: db.prepare(`
        INSERT INTO bank_audit (at, actor_id, actor_name, actor_role, action, target_id, target_name,
            account_number, amount, old_value, new_value, note)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`),
    auditList: db.prepare(`
        SELECT * FROM bank_audit
        WHERE (? = '' OR target_id = ?) AND (? = 0 OR id < ?)
        ORDER BY id DESC LIMIT ?`),
    players: db.prepare(`
        SELECT p.*, i.status AS imperial_status, i.balance AS imperial_balance, i.account_number AS imperial_account,
            c.id AS pro_id, c.name AS pro_name, c.balance AS pro_balance, c.frozen_at AS pro_frozen_at
        FROM players p
        LEFT JOIN imperial_clients i ON i.discord_id = p.discord_id
        LEFT JOIN companies c ON c.owner_id = p.discord_id
        ORDER BY p.first_name COLLATE NOCASE, p.last_name COLLATE NOCASE`),
    setPlan: db.prepare("UPDATE players SET bank_plan = ? WHERE discord_id = ?"),
    freezePlayer: db.prepare("UPDATE players SET frozen_at = ?, frozen_reason = ? WHERE discord_id = ?"),
    freezeCompany: db.prepare("UPDATE companies SET frozen_at = ?, frozen_reason = ? WHERE id = ?"),
    closeBuckme: db.prepare("UPDATE players SET buckme_unlocked = 0, savings_unlocked = 0 WHERE discord_id = ?"),
    bankers: db.prepare(`
        SELECT b.*, p.first_name, p.last_name, p.phone_number FROM imperial_bankers b
        JOIN players p ON p.discord_id = b.discord_id
        WHERE b.active = 1 ORDER BY b.added_at`),
    setRole: db.prepare("UPDATE imperial_bankers SET bank_role = ?, updated_at = ? WHERE discord_id = ?"),
    sums: db.prepare(`
        SELECT
            (SELECT COALESCE(SUM(current_balance), 0) FROM players) AS current,
            (SELECT COALESCE(SUM(savings_balance), 0) FROM players) AS savings,
            (SELECT COALESCE(SUM(balance), 0) FROM companies) AS pro,
            (SELECT COALESCE(SUM(balance), 0) FROM imperial_clients) AS imperial,
            (SELECT COALESCE(SUM(balance), 0) FROM imperial_companies) AS corporate,
            (SELECT COUNT(*) FROM imperial_companies WHERE status != 'revoked') AS corporate_count,
            (SELECT COUNT(*) FROM companies) AS pro_count`)
};

/* ---------- Accès ---------- */

const canOf = (role, bankers) => ({
    ...Object.fromEntries(Object.entries(ROLE_PERMS).map(([perm, min]) => [perm, rank(role) >= rank(min)])),
    bankers
});

const bankName = () => team.bankCompany()?.name || "Banque Winchester";

// Poste RP du joueur à la banque : null ou { role, label, staff: false, can: { view, operate, plans, bankers } }
function accessOf(discordId) {
    if (team.memberOf(discordId)?.role === "boss") {
        return { role: "directeur", label: ROLE_LABELS.directeur, staff: false, bankName: bankName(), can: canOf("directeur", true) };
    }
    const banker = imperialBankers.getBanker(discordId);
    // Dans l'équipe mais sans téléphone : pas encore de ligne banquier
    if (!banker?.active && !team.memberOf(discordId)) return null;
    const role = !banker?.active ? "conseiller" : ROLES.includes(banker.bank_role) ? banker.bank_role : "senior";
    return { role, label: ROLE_LABELS[role], staff: false, bankName: bankName(), can: canOf(role, false) };
}

// Accès depuis l'onglet Staff. staff: true = peut agir sur son propre dossier (tests)
function staffAccessOf(grade) {
    if (grade === "respStaff" || grade === "admin") {
        return { role: "directeur", label: "Direction (staff)", staff: true, bankName: bankName(), can: canOf("directeur", true) };
    }
    if (grade === "moderateur") {
        return { role: "conseiller", label: "Consultation (modérateur)", staff: false, bankName: bankName(), can: canOf("conseiller", false) };
    }
    return null;
}

// actor = { id, name, access } : refuse un banquier sur son propre dossier
function checkNotSelf(actor, targetId) {
    if (!actor.access?.staff && String(actor.id) === String(targetId)) {
        throw new BankError("Tu ne peux pas intervenir sur ton propre dossier : demande à un autre banquier.");
    }
}

function cleanNote(note, { required = false, label = "le motif" } = {}) {
    const text = String(note || "").trim().slice(0, NOTE_MAX);
    if (required && text.length < 3) throw new BankError(`Indique ${label}.`);
    return text;
}

/* ---------- Journal ---------- */

function audit(actor, { action, target = null, targetName = "", account = "", amount = 0, oldValue = "", newValue = "", note = "" }) {
    q.audit.run(
        Date.now(), String(actor.id), String(actor.name || "").slice(0, 80), String(actor.access?.role || ""),
        action, target ? String(target) : "", String(targetName || "").slice(0, 80), String(account || ""),
        Math.round(amount) || 0, String(oldValue ?? ""), String(newValue ?? ""), String(note || "").slice(0, NOTE_MAX)
    );
}

function listAudit({ targetId = "", before = 0, limit = 60 } = {}) {
    const id = String(targetId || "");
    const cursor = Number(before) || 0;
    return q.auditList.all(id, id, cursor, cursor, Math.min(Number(limit) || 60, 200));
}

/* ---------- Clients ---------- */

// Formule réelle : Impérial dès que l'accès Buck Me Imperial est actif
function effectivePlan(row) {
    return row.imperial_status === "active" ? "imperial" : (plans.PERSONAL.includes(row.bank_plan) ? row.bank_plan : "buckme");
}

// Tout ce que le client a déposé à la banque (pour le dépôt minimum de la formule)
function depositsOf(row) {
    return (row.current_balance || 0) + (row.savings_balance || 0) + (row.imperial_balance || 0);
}

function clientRow(row, allPlans = plans.getPlans()) {
    const plan = effectivePlan(row);
    const deposits = depositsOf(row);
    return {
        id: row.discord_id,
        name: fullName(row),
        phone: row.phone_number,
        account: row.account_number,
        plan,
        planLabel: allPlans[plan].label,
        // Formule du compte Buck Me lui-même (Buck Me ou Premium), même pour un client Impérial
        basePlan: row.bank_plan === "premium" ? "premium" : "buckme",
        opened: Boolean(row.buckme_unlocked),
        savingsOpen: Boolean(row.savings_unlocked),
        current: row.current_balance,
        savings: row.savings_balance,
        frozen: Boolean(row.frozen_at),
        blacklisted: Boolean(loans.blacklistOf(row.discord_id)),
        imperial: row.imperial_status || "none",
        imperialBalance: row.imperial_balance || 0,
        pro: row.pro_id ? { id: row.pro_id, name: row.pro_name, balance: row.pro_balance, frozen: Boolean(row.pro_frozen_at) } : null,
        deposits,
        // Calculé par le bot : le client a-t-il le dépôt minimum de sa formule ?
        belowMinimum: row.buckme_unlocked ? deposits < allPlans[plan].minDeposit * 100 : false
    };
}

// filter : all | opened | closed | buckme | premium | imperial | frozen | below
function listClients({ query = "", filter = "all" } = {}) {
    const allPlans = plans.getPlans();
    const words = String(query || "").toLowerCase().replace(/[-\s]/g, "");
    return q.players.all()
        .map((row) => clientRow(row, allPlans))
        .filter((c) => {
            if (words) {
                const hay = `${c.name}${c.phone}${c.account}${c.id}`.toLowerCase().replace(/[-\s]/g, "");
                if (!hay.includes(words)) return false;
            }
            switch (filter) {
                case "opened": return c.opened;
                case "closed": return !c.opened;
                case "frozen": return c.frozen || Boolean(c.pro?.frozen);
                case "below": return c.belowMinimum;
                case "blacklist": return c.blacklisted;
                case "buckme": case "premium": case "imperial": return c.opened && c.plan === filter;
                default: return true;
            }
        });
}

function requirePlayer(discordId) {
    const player = bank.getPlayer(discordId);
    if (!player) throw new BankError("Ce joueur n'a pas encore de téléphone : il doit d'abord créer son personnage sur le panel.");
    return player;
}

function rowOf(discordId) {
    const row = q.players.all().find((r) => r.discord_id === String(discordId));
    if (!row) throw new BankError("Ce joueur n'a pas encore de téléphone : il doit d'abord créer son personnage sur le panel.");
    return row;
}

// La fiche complète d'un client (tous ses comptes)
function clientFile(discordId) {
    const row = rowOf(discordId);
    const base = clientRow(row);
    const link = bank.getCompanyFor(discordId);
    const imp = imperial.getClient(discordId);
    return {
        ...base,
        frozenReason: row.frozen_reason || "",
        frozenAt: row.frozen_at || 0,
        createdAt: row.created_at,
        transactions: {
            current: bank.getTransactions(row.account_number, "current", 30),
            savings: bank.getTransactions(row.account_number, "savings", 15)
        },
        proLink: link
            ? {
                id: link.company.id,
                name: link.company.name,
                role: link.role,
                account: link.company.account_number,
                balance: link.company.balance,
                frozen: Boolean(link.company.frozen_at),
                frozenReason: link.company.frozen_reason || "",
                members: bank.getMembers(link.company.id).map((m) => ({ id: m.discord_id, name: fullName(m) })),
                transactions: bank.getTransactions(link.company.account_number, "company", 15)
            }
            : null,
        imperialFile: imp
            ? {
                status: imp.status,
                account: imp.account_number,
                balance: imp.balance,
                activatedAt: imp.activated_at,
                transactions: imp.account_number ? bank.getTransactions(imp.account_number, "imperial", 15) : []
            }
            : null,
        corporate: imperialCompanies.companiesFor(discordId).map((link) => ({
            id: link.company.id, name: link.company.name, status: link.company.status,
            account: link.company.account_number, balance: link.company.balance, role: link.role
        })),
        audit: listAudit({ targetId: discordId, limit: 30 }),
        loans: loans.loansOf(discordId),
        loanAccounts: loans.borrowerAccounts(discordId),
        blacklist: loans.blacklistOf(discordId)
    };
}

/* ---------- Opérations (Banquier senior et +) ---------- */

// Ouvre le compte Buck Me (avec sa formule) — l'épargne reste fermée tant qu'on ne l'ouvre pas
function openAccount(actor, { discordId, plan = "buckme", note }) {
    checkNotSelf(actor, discordId);
    if (!["buckme", "premium"].includes(plan)) throw new BankError("Formule inconnue (Buck Me ou Premium).");
    return transaction(() => {
        const p = requirePlayer(discordId);
        if (p.buckme_unlocked) throw new BankError("Ce compte est déjà ouvert.");
        loans.checkNotBlacklisted(p.discord_id, "l'ouverture d'un compte");
        db.prepare("UPDATE players SET buckme_unlocked = 1, bank_plan = ? WHERE discord_id = ?").run(plan, p.discord_id);
        audit(actor, { action: "account_open", target: p.discord_id, targetName: fullName(p), account: p.account_number, newValue: plan, note: cleanNote(note) });
        return bank.getPlayer(discordId);
    });
}

// Clôture : seulement si les soldes sont à 0 $ (vérifié par le bot)
function closeAccount(actor, { discordId, note }) {
    checkNotSelf(actor, discordId);
    const reason = cleanNote(note, { required: true });
    return transaction(() => {
        const p = requirePlayer(discordId);
        if (!p.buckme_unlocked) throw new BankError("Ce compte est déjà fermé.");
        if (p.current_balance > 0 || p.savings_balance > 0) {
            throw new BankError(`Clôture impossible : il reste ${formatMoney(p.current_balance)} sur le compte et ${formatMoney(p.savings_balance)} sur le livret. Vide-les d'abord.`);
        }
        const link = bank.getCompanyFor(discordId);
        if (link?.role === "boss" && link.company.balance > 0) {
            throw new BankError(`Clôture impossible : son entreprise « ${link.company.name} » a encore ${formatMoney(link.company.balance)}.`);
        }
        q.closeBuckme.run(p.discord_id);
        audit(actor, { action: "account_close", target: p.discord_id, targetName: fullName(p), account: p.account_number, oldValue: "ouvert", newValue: "clôturé", note: reason });
        return bank.getPlayer(discordId);
    });
}

function setSavings(actor, { discordId, open, note }) {
    checkNotSelf(actor, discordId);
    return transaction(() => {
        const p = bank.setSavingsUnlocked(discordId, open);
        audit(actor, { action: open ? "savings_open" : "savings_close", target: p.discord_id, targetName: fullName(p), account: p.account_number, note: cleanNote(note) });
        return p;
    });
}

// Buck Me <-> Premium. (Impérial = activer l'accès Buck Me Imperial.)
function setPlan(actor, { discordId, plan, note }) {
    checkNotSelf(actor, discordId);
    if (!["buckme", "premium"].includes(plan)) throw new BankError("Formule inconnue (Buck Me ou Premium).");
    return transaction(() => {
        const p = requirePlayer(discordId);
        if (p.bank_plan === plan) throw new BankError(`Ce client est déjà en ${plans.getPlan(plan).label}.`);
        q.setPlan.run(plan, p.discord_id);
        audit(actor, { action: "plan_change", target: p.discord_id, targetName: fullName(p), account: p.account_number, oldValue: p.bank_plan, newValue: plan, note: cleanNote(note) });
        const after = bank.getPlayer(discordId);
        // Prévenir si le solde dépasse déjà le nouveau plafond (il ne pourra plus rien recevoir)
        const ceiling = plans.ceilingCents(plan);
        const warning = after.current_balance > ceiling
            ? `Attention : le solde (${formatMoney(after.current_balance)}) dépasse le plafond ${plans.getPlan(plan).label} (${formatMoney(ceiling)}). Le compte ne recevra plus rien tant qu'il ne redescend pas.`
            : null;
        return { player: after, warning };
    });
}

// Gel / dégel d'un compte Buck Me (kind 'player') ou Buck Me Pro (kind 'company')
function setFrozen(actor, { discordId, kind = "player", frozen, note }) {
    checkNotSelf(actor, discordId);
    const reason = cleanNote(note, { required: frozen, label: "le motif du gel (mandat, impayé…)" });
    return transaction(() => {
        const p = requirePlayer(discordId);
        if (kind === "company") {
            const link = bank.getCompanyFor(discordId);
            if (!link) throw new BankError("Ce joueur n'a pas de compte Buck Me Pro.");
            if (Boolean(link.company.frozen_at) === Boolean(frozen)) throw new BankError(frozen ? "Ce compte est déjà gelé." : "Ce compte n'est pas gelé.");
            q.freezeCompany.run(frozen ? Date.now() : 0, frozen ? reason : "", link.company.id);
            audit(actor, { action: frozen ? "freeze" : "unfreeze", target: p.discord_id, targetName: link.company.name, account: link.company.account_number, note: reason });
            return { name: link.company.name };
        }
        if (Boolean(p.frozen_at) === Boolean(frozen)) throw new BankError(frozen ? "Ce compte est déjà gelé." : "Ce compte n'est pas gelé.");
        q.freezePlayer.run(frozen ? Date.now() : 0, frozen ? reason : "", p.discord_id);
        audit(actor, { action: frozen ? "freeze" : "unfreeze", target: p.discord_id, targetName: fullName(p), account: p.account_number, note: reason });
        return { name: fullName(p) };
    });
}

// Crédit / débit manuel d'un compte (dépôt en jeu, commission, versement…), motif obligatoire.
// account : 'current' | 'pro' | 'imperial'
function moveMoney(actor, { discordId, account = "current", credit, amountCents, note }) {
    checkNotSelf(actor, discordId);
    const reason = cleanNote(note, { required: true });
    const p = requirePlayer(discordId);
    let accountNumber;
    if (account === "pro") {
        const link = bank.getCompanyFor(discordId);
        if (!link) throw new BankError("Ce joueur n'a pas de compte Buck Me Pro.");
        accountNumber = link.company.account_number;
    } else if (account === "imperial") {
        const imp = imperial.getClient(discordId);
        if (!imp?.account_number || imp.status === "revoked") throw new BankError("Ce joueur n'a pas de compte Buck Me Impérial valable.");
        accountNumber = imp.account_number;
    } else {
        if (!p.buckme_unlocked) throw new BankError("Le compte Buck Me de ce joueur n'est pas ouvert.");
        accountNumber = p.account_number;
    }
    const target = bank.staffMove({
        accountNumber, amountCents, reason, staffId: actor.id, staffName: actor.name, credit, fromVault: !actor.access?.staff
    });
    audit(actor, {
        action: credit ? "credit" : "debit", target: p.discord_id, targetName: target.name,
        account: accountNumber, amount: credit ? amountCents : -amountCents,
        newValue: String(bank.balanceOf(target)), note: reason
    });
    return target;
}

/* ---------- Buck Me Pro ---------- */

function createPro(actor, { discordId, name }) {
    checkNotSelf(actor, discordId);
    const clean = String(name || "").trim();
    if (clean.length < 2) throw new BankError("Indique le nom de l'entreprise.");
    const result = bank.createCompany({ name: clean, ownerId: discordId });
    audit(actor, { action: "pro_create", target: discordId, targetName: result.company.name, account: result.company.account_number });
    return result;
}

function newProCode(actor, { discordId }) {
    checkNotSelf(actor, discordId);
    const link = bank.getCompanyFor(discordId);
    if (!link || link.role !== "boss") throw new BankError("Ce joueur n'est patron d'aucun compte Buck Me Pro.");
    const result = bank.regenerateCode(link.company.account_number);
    audit(actor, { action: "pro_code", target: discordId, targetName: link.company.name, account: link.company.account_number });
    return result;
}

/* ---------- Buck Me Impérial (formule Impérial) ---------- */

// action : activate | suspend | reactivate | revoke | new_code
function imperialAction(actor, { discordId, action, note }) {
    checkNotSelf(actor, discordId);
    const staff = { id: actor.id, name: actor.name };
    const reason = cleanNote(note, { required: action === "revoke" || action === "suspend" });
    let result;
    if (action === "activate") result = imperial.activate({ discordId, staff, note: reason });
    else if (action === "new_code") result = imperial.newCode({ discordId, staff, note: reason });
    else result = imperial.changeStatus({ discordId, action, staff, note: reason });
    audit(actor, {
        action: `imperial_${action}`, target: discordId, targetName: fullName(result.player),
        account: result.client?.account_number || "", newValue: result.client?.status || "", note: reason
    });
    return result;
}

/* ---------- Banquiers (staff seulement) ---------- */

function listBankers() {
    const bossId = team.bankCompany()?.boss_id;
    return q.bankers.all().map((b) => ({
        id: b.discord_id,
        name: fullName(b),
        phone: b.phone_number,
        boss: b.discord_id === bossId,
        role: b.discord_id === bossId ? "directeur" : ROLES.includes(b.bank_role) ? b.bank_role : "senior",
        roleLabel: b.discord_id === bossId ? "Patron · Directeur" : ROLE_LABELS[b.bank_role] || ROLE_LABELS.senior,
        addedAt: b.added_at,
        addedBy: b.added_by_name
    }));
}

function checkRole(role) {
    if (!ROLES.includes(role)) throw new BankError("Rang inconnu.");
}

// Renvoie le code de l'espace banquier du téléphone (en clair, une fois)
function addBanker(actor, { discordId, role = "conseiller", note }) {
    checkRole(role);
    // (chaque appel a sa propre transaction : pas de transaction autour)
    const c = team.bankCompany();
    let result;
    if (c && !imperialBankers.isBanker(discordId)) {
        // Embauché dans l'entreprise : elle lui donne l'accès, il reste à lui créer son code
        requirePlayer(discordId);
        company.staffHire({ companyId: c.id, employeeId: discordId, staffId: actor.id });
        result = imperialBankers.newBankerCode({ discordId, staff: { id: actor.id, name: actor.name }, note });
    } else {
        result = imperialBankers.addBanker({ discordId, staff: { id: actor.id, name: actor.name }, note });
    }
    q.setRole.run(role, Date.now(), String(discordId));
    audit(actor, { action: "banker_add", target: discordId, targetName: fullName(result.player), newValue: role, note: cleanNote(note) });
    return result;
}

function checkNotBoss(discordId) {
    if (team.memberOf(discordId)?.role === "boss") {
        throw new BankError("C'est le patron de la banque : il est Directeur d'office. Pour le remplacer, le staff change le patron de l'entreprise.");
    }
}

function setBankerRole(actor, { discordId, role }) {
    checkRole(role);
    const banker = imperialBankers.getBanker(discordId);
    if (!banker?.active) throw new BankError("Ce joueur n'est pas banquier.");
    checkNotBoss(discordId);
    checkNotSelf(actor, discordId);
    if (banker.bank_role === role) throw new BankError(`Il est déjà ${ROLE_LABELS[role]}.`);
    q.setRole.run(role, Date.now(), String(discordId));
    const p = requirePlayer(discordId);
    audit(actor, { action: "banker_role", target: discordId, targetName: fullName(p), oldValue: banker.bank_role, newValue: role });
    return p;
}

function removeBanker(actor, { discordId, note }) {
    checkNotBoss(discordId);
    const m = team.memberOf(discordId);
    let result;
    if (m) {
        const player = requirePlayer(discordId);
        company.staffFire({ companyId: m.company.id, employeeId: discordId, staffId: actor.id, reason: cleanNote(note) });
        result = { player };
    } else {
        result = imperialBankers.removeBanker({ discordId, staff: { id: actor.id, name: actor.name }, note });
    }
    audit(actor, { action: "banker_remove", target: discordId, targetName: fullName(result.player), note: cleanNote(note) });
    return result;
}

function newBankerCode(actor, { discordId }) {
    const result = imperialBankers.newBankerCode({ discordId, staff: { id: actor.id, name: actor.name } });
    audit(actor, { action: "banker_code", target: discordId, targetName: fullName(result.player) });
    return result;
}

/* ---------- Formules (Directeur) ---------- */

function updatePlan(actor, { plan, changes }) {
    const before = plans.getPlan(plan);
    let after;
    try {
        after = plans.updatePlan(plan, changes, actor.name);
    } catch (error) {
        if (error instanceof plans.PlanError) throw new BankError(error.message);
        throw error;
    }
    // Journal : seulement ce qui a changé
    const diff = [];
    for (const [key, value] of Object.entries(after)) {
        if (key === "card") continue;
        if (typeof value !== "object" && before[key] !== value) diff.push(`${key} : ${before[key]} → ${value}`);
    }
    for (const [key, value] of Object.entries(after.card)) {
        if (before.card[key] !== value) diff.push(`carte.${key} : ${before.card[key]} → ${value}`);
    }
    if (diff.length) audit(actor, { action: "plan_update", targetName: after.label, note: diff.join(" · ") });
    return after;
}

function resetPlan(actor, { plan }) {
    let after;
    try {
        after = plans.resetPlan(plan, actor.name);
    } catch (error) {
        if (error instanceof plans.PlanError) throw new BankError(error.message);
        throw error;
    }
    audit(actor, { action: "plan_reset", targetName: after.label });
    return after;
}

/* ---------- Tableau de bord ---------- */

function overview() {
    const clients = listClients();
    const opened = clients.filter((c) => c.opened || c.imperial === "active");
    const sums = q.sums.get();
    const byPlan = Object.fromEntries(plans.PERSONAL.map((p) => [p, opened.filter((c) => c.plan === p).length]));
    return {
        clients: opened.length,
        waiting: clients.filter((c) => !c.opened && c.imperial !== "active").length,
        byPlan,
        pro: sums.pro_count,
        corporate: sums.corporate_count,
        frozen: clients.filter((c) => c.frozen || c.pro?.frozen).length,
        below: clients.filter((c) => c.belowMinimum).length,
        deposits: {
            current: sums.current,
            savings: sums.savings,
            pro: sums.pro,
            imperial: sums.imperial,
            corporate: sums.corporate,
            total: sums.current + sums.savings + sums.pro + sums.imperial + sums.corporate
        },
        vault: vault.balance(),
        bankers: listBankers().length,
        loans: loans.summary()
    };
}

module.exports = {
    ROLES,
    ROLE_LABELS,
    ROLE_PERMS,
    accessOf,
    audit,
    listAudit,
    listClients,
    clientFile,
    openAccount,
    closeAccount,
    setSavings,
    setPlan,
    setFrozen,
    moveMoney,
    createPro,
    newProCode,
    imperialAction,
    listBankers,
    staffAccessOf,
    addBanker,
    setBankerRole,
    removeBanker,
    newBankerCode,
    updatePlan,
    resetPlan,
    overview
};
