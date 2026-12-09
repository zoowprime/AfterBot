// =========================================
// BUCK ME IMPERIAL — accès des clients de la Banque Winchester
// -----------------------------------------
// Le banquier (commande /imperial) active, suspend, réactive ou révoque
// l'accès d'un joueur. Chaque intervention est écrite dans imperial_audit
// (qui, quand, quoi, ancienne et nouvelle valeur).
// À l'activation, le client reçoit un code à 6 chiffres : il le tape une
// fois sur son téléphone pour ouvrir l'app (comme le patron Buckme Pro).
// =========================================

const crypto = require("crypto");
const { db, transaction } = require("../database/db");
const bank = require("./bank");

const { BankError } = bank;
const CODE_LENGTH = 6;

const STATUS_LABELS = {
    none: "Aucun accès",
    active: "Actif",
    suspended: "Suspendu",
    revoked: "Révoqué"
};

const ACTION_LABELS = {
    activate: "Activation",
    suspend: "Suspension",
    reactivate: "Réactivation",
    revoke: "Révocation",
    new_code: "Nouveau code",
    staff_credit: "Dépôt par le banquier",
    staff_debit: "Retrait par le banquier",
    card_create: "Carte principale créée",
    card_secondary: "Carte secondaire créée",
    card_limits: "Plafonds de carte modifiés",
    card_suspend: "Carte suspendue",
    card_reactivate: "Carte réactivée",
    card_disable: "Carte désactivée",
    request_refused: "Demande refusée",
    banker_add: "Banquier nommé",
    banker_remove: "Banquier retiré",
    banker_code: "Nouveau code banquier",
    contract_open: "Contrat ouvert",
    contract_deposit: "Versement sur un contrat",
    contract_withdraw: "Retrait d'épargne",
    contract_interest: "Intérêts versés",
    contract_repay: "Remboursement de crédit",
    contract_adjust_up: "Crédit ajusté (hausse)",
    contract_adjust_down: "Crédit ajusté (baisse)",
    contract_value_up: "Placement revalorisé (hausse)",
    contract_value_down: "Placement revalorisé (baisse)",
    contract_close: "Contrat clôturé",
    company_create: "Entreprise ouverte",
    company_info: "Fiche entreprise modifiée",
    company_suspend: "Entreprise suspendue",
    company_reactivate: "Entreprise réactivée",
    company_revoke: "Entreprise révoquée",
    company_code: "Nouveau code entreprise",
    company_admin: "Administrateur principal changé",
    company_member_add: "Collaborateur ajouté",
    company_member_update: "Permissions modifiées",
    company_member_remove: "Collaborateur retiré",
    company_request_refused: "Demande entreprise refusée",
    sovereign_create: "Carte SOVEREIGN créée",
    sovereign_limits: "Plafonds SOVEREIGN modifiés",
    sovereign_company_limits: "Plafonds SOVEREIGN (entreprise)",
    sovereign_suspend: "Carte SOVEREIGN suspendue",
    sovereign_reactivate: "Carte SOVEREIGN réactivée",
    sovereign_disable: "Carte SOVEREIGN désactivée",
    sovereign_company_block: "Carte SOVEREIGN bloquée (entreprise)",
    sovereign_company_unblock: "Carte SOVEREIGN débloquée (entreprise)",
    sovereign_company_disable: "Carte SOVEREIGN révoquée (entreprise)"
};

const q = {
    client: db.prepare("SELECT * FROM imperial_clients WHERE discord_id = ?"),
    insertClient: db.prepare(`
        INSERT INTO imperial_clients
            (discord_id, status, access_code_hash, activated_at, activated_by_id, activated_by_name, updated_at, account_number)
        VALUES (?, 'active', ?, ?, ?, ?, ?, ?)`),
    withoutAccount: db.prepare("SELECT discord_id FROM imperial_clients WHERE account_number IS NULL"),
    setAccount: db.prepare("UPDATE imperial_clients SET account_number = ? WHERE discord_id = ?"),
    setStatus: db.prepare("UPDATE imperial_clients SET status = ?, updated_at = ? WHERE discord_id = ?"),
    setCode: db.prepare("UPDATE imperial_clients SET access_code_hash = ?, updated_at = ? WHERE discord_id = ?"),
    lockSessions: db.prepare("UPDATE sessions SET imperial_unlocked = 0 WHERE discord_id = ?"),
    audit: db.prepare(`
        INSERT INTO imperial_audit (at, staff_id, staff_name, action, discord_id, client_name, old_value, new_value, note)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`),
    history: db.prepare("SELECT * FROM imperial_audit WHERE discord_id = ? ORDER BY at DESC, id DESC LIMIT ?")
};

function randomCode() {
    let out = "";
    for (let i = 0; i < CODE_LENGTH; i++) out += crypto.randomInt(10);
    return out;
}

function hashCode(code) {
    const salt = crypto.randomBytes(16).toString("hex");
    return `${salt}:${crypto.scryptSync(String(code), salt, 32).toString("hex")}`;
}

function checkCode(code, stored) {
    const [salt, hash] = String(stored).split(":");
    const test = crypto.scryptSync(String(code), salt, 32);
    return crypto.timingSafeEqual(test, Buffer.from(hash, "hex"));
}

// Clients activés avant l'arrivée des comptes Imperial : on leur en donne un
for (const row of q.withoutAccount.all()) q.setAccount.run(bank.newAccountNumber(), row.discord_id);

function getClient(discordId) {
    return q.client.get(String(discordId)) || null;
}

// 'none' | 'active' | 'suspended' | 'revoked'
function getStatus(discordId) {
    return getClient(discordId)?.status || "none";
}

function writeAudit({ staff, action, player, oldValue = "", newValue = "", note = "" }) {
    q.audit.run(
        Date.now(), String(staff.id), String(staff.name || "").slice(0, 80), action,
        player.discord_id, bank.fullName(player), oldValue, newValue, String(note || "").slice(0, 200)
    );
}

function requirePlayer(discordId) {
    const player = bank.getPlayer(discordId);
    if (!player) throw new BankError("Ce joueur n'a pas encore de téléphone (il doit d'abord créer son personnage sur le panel).");
    return player;
}

// Active l'accès. Renvoie le code EN CLAIR une seule fois (à envoyer au client).
function activate({ discordId, staff, note }) {
    return transaction(() => {
        const player = requirePlayer(discordId);
        const existing = getClient(discordId);
        if (existing?.status === "active") throw new BankError("Ce client a déjà un accès Buck Me Imperial actif.");
        if (existing?.status === "suspended") throw new BankError("L'accès de ce client est suspendu : utilise `réactiver`.");
        if (existing?.status === "revoked") throw new BankError("L'accès de ce client a été révoqué définitivement.");
        const code = randomCode();
        const now = Date.now();
        // Nouveau compte Imperial, séparé du compte Buckme (son propre numéro, solde à 0)
        q.insertClient.run(player.discord_id, hashCode(code), now, String(staff.id), String(staff.name || ""), now, bank.newAccountNumber());
        writeAudit({ staff, action: "activate", player, oldValue: "none", newValue: "active", note });
        return { player, client: getClient(discordId), code };
    });
}

// suspend : active -> suspended ; reactivate : suspended -> active ; revoke : -> revoked
const MOVES = {
    suspend: { from: ["active"], to: "suspended" },
    reactivate: { from: ["suspended"], to: "active" },
    revoke: { from: ["active", "suspended"], to: "revoked" }
};

function changeStatus({ discordId, action, staff, note }) {
    const move = MOVES[action];
    if (!move) throw new BankError("Action inconnue.");
    return transaction(() => {
        const player = requirePlayer(discordId);
        const client = getClient(discordId);
        if (!client) throw new BankError("Ce joueur n'est pas client Buck Me Imperial.");
        if (!move.from.includes(client.status)) {
            throw new BankError(`Impossible : l'accès est actuellement « ${STATUS_LABELS[client.status]} ».`);
        }
        q.setStatus.run(move.to, Date.now(), player.discord_id);
        // Hors service : le téléphone se referme tout de suite
        if (move.to !== "active") q.lockSessions.run(player.discord_id);
        writeAudit({ staff, action, player, oldValue: client.status, newValue: move.to, note });
        return { player, client: getClient(discordId) };
    });
}

// Nouveau code (perdu, divulgué…) : l'ancien ne marche plus
function newCode({ discordId, staff, note }) {
    return transaction(() => {
        const player = requirePlayer(discordId);
        const client = getClient(discordId);
        if (!client || client.status === "revoked") throw new BankError("Ce joueur n'a pas d'accès Buck Me Imperial valable.");
        const code = randomCode();
        q.setCode.run(hashCode(code), Date.now(), player.discord_id);
        q.lockSessions.run(player.discord_id);
        writeAudit({ staff, action: "new_code", player, note });
        return { player, client: getClient(discordId), code };
    });
}

function verifyCode(discordId, code) {
    const client = getClient(discordId);
    if (!client || client.status !== "active" || !/^\d{6}$/.test(String(code))) return false;
    return checkCode(code, client.access_code_hash);
}

// Historique du compte Imperial (le plus récent d'abord)
function getAccountTransactions(discordId, limit = 300) {
    const client = getClient(discordId);
    return client?.account_number ? bank.getTransactions(client.account_number, "imperial", limit) : [];
}

function getHistory(discordId, limit = 15) {
    return q.history.all(String(discordId), limit);
}

module.exports = {
    randomCode,
    hashCode,
    checkCode,
    writeAudit,
    STATUS_LABELS,
    ACTION_LABELS,
    getClient,
    getStatus,
    activate,
    changeStatus,
    newCode,
    verifyCode,
    getHistory,
    getAccountTransactions
};
