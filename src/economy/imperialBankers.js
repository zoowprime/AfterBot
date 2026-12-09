// =========================================
// BUCK ME IMPERIAL — BANQUIERS WINCHESTER
// -----------------------------------------
// Un banquier est nommé avec /imperial banquier-ajouter (qui peut lancer
// /imperial est réglé dans Discord, pas ici). Il reçoit un code à 6 chiffres
// pour ouvrir l'espace banquier de l'app. Nomination, retrait et nouveau
// code sont écrits dans le journal d'audit, comme toutes ses actions.
// Un banquier ne peut jamais agir sur son propre dossier client.
// =========================================

const { db, transaction } = require("../database/db");
const bank = require("./bank");
const imperial = require("./imperial");
const cards = require("./imperialCards");

const { BankError } = bank;

const q = {
    banker: db.prepare("SELECT * FROM imperial_bankers WHERE discord_id = ?"),
    insert: db.prepare(`
        INSERT INTO imperial_bankers (discord_id, active, access_code_hash, added_at, added_by_name, updated_at)
        VALUES (?, 1, ?, ?, ?, ?)
        ON CONFLICT(discord_id) DO UPDATE SET active = 1, access_code_hash = excluded.access_code_hash,
            added_at = excluded.added_at, added_by_name = excluded.added_by_name, updated_at = excluded.updated_at`),
    setActive: db.prepare("UPDATE imperial_bankers SET active = ?, updated_at = ? WHERE discord_id = ?"),
    setCode: db.prepare("UPDATE imperial_bankers SET access_code_hash = ?, updated_at = ? WHERE discord_id = ?"),
    lockSessions: db.prepare("UPDATE sessions SET banker_unlocked = 0 WHERE discord_id = ?"),
    activeBankers: db.prepare("SELECT discord_id FROM imperial_bankers WHERE active = 1"),
    clients: db.prepare(`
        SELECT c.*, p.first_name, p.last_name, p.phone_number,
            (SELECT COUNT(*) FROM imperial_cards k WHERE k.owner_id = c.discord_id AND k.status NOT IN ('lost', 'disabled')) AS card_count,
            (SELECT COUNT(*) FROM imperial_requests r WHERE r.client_id = c.discord_id AND r.status = 'pending') AS pending_count
        FROM imperial_clients c JOIN players p ON p.discord_id = c.discord_id
        ORDER BY c.activated_at DESC`),
    audit: db.prepare(`
        SELECT * FROM imperial_audit
        WHERE (? = '' OR discord_id = ?) AND (? = 0 OR id < ?)
        ORDER BY id DESC LIMIT ?`)
};

function getBanker(discordId) {
    return q.banker.get(String(discordId)) || null;
}

function isBanker(discordId) {
    return Boolean(getBanker(discordId)?.active);
}

function activeBankerIds() {
    return q.activeBankers.all().map((r) => r.discord_id);
}

function requirePlayer(discordId) {
    const player = bank.getPlayer(discordId);
    if (!player) throw new BankError("Ce joueur n'a pas encore de téléphone (il doit d'abord créer son personnage sur le panel).");
    return player;
}

// Nomme un banquier (ou le renomme s'il avait été retiré). Renvoie le code en clair une fois.
function addBanker({ discordId, staff, note }) {
    return transaction(() => {
        const player = requirePlayer(discordId);
        if (isBanker(discordId)) throw new BankError("Ce joueur est déjà banquier Winchester.");
        const code = imperial.randomCode();
        const now = Date.now();
        q.insert.run(player.discord_id, imperial.hashCode(code), now, String(staff.name || ""), now);
        imperial.writeAudit({ staff, action: "banker_add", player, newValue: "banquier", note });
        return { player, code };
    });
}

function removeBanker({ discordId, staff, note }) {
    return transaction(() => {
        const player = requirePlayer(discordId);
        if (!isBanker(discordId)) throw new BankError("Ce joueur n'est pas banquier Winchester.");
        q.setActive.run(0, Date.now(), player.discord_id);
        q.lockSessions.run(player.discord_id);
        imperial.writeAudit({ staff, action: "banker_remove", player, oldValue: "banquier", note });
        return { player };
    });
}

function newBankerCode({ discordId, staff, note }) {
    return transaction(() => {
        const player = requirePlayer(discordId);
        if (!isBanker(discordId)) throw new BankError("Ce joueur n'est pas banquier Winchester.");
        const code = imperial.randomCode();
        q.setCode.run(imperial.hashCode(code), Date.now(), player.discord_id);
        q.lockSessions.run(player.discord_id);
        imperial.writeAudit({ staff, action: "banker_code", player, note });
        return { player, code };
    });
}

function verifyBankerCode(discordId, code) {
    const banker = getBanker(discordId);
    if (!banker?.active || !/^\d{6}$/.test(String(code))) return false;
    return imperial.checkCode(code, banker.access_code_hash);
}

// Le banquier ne touche jamais à son propre dossier (ni comme client, ni comme titulaire de carte)
function checkNotSelf(bankerId, ...ids) {
    if (ids.some((id) => id && String(id) === String(bankerId))) {
        throw new BankError("Vous ne pouvez pas intervenir sur votre propre dossier : demandez à un autre banquier.");
    }
}

// ---------- Lecture (espace banquier) ----------

function listClients() {
    return q.clients.all();
}

function getAudit({ clientId = "", before = 0, limit = 60 } = {}) {
    const id = String(clientId || "");
    const cursor = Number(before) || 0;
    return q.audit.all(id, id, cursor, cursor, Math.min(Number(limit) || 60, 200));
}

function overview() {
    const clients = listClients();
    const count = (status) => clients.filter((c) => c.status === status).length;
    return {
        clients: clients.length,
        active: count("active"),
        suspended: count("suspended"),
        revoked: count("revoked"),
        deposits: clients.reduce((sum, c) => sum + (c.balance || 0), 0),
        pending: cards.pendingRequests().length
    };
}

module.exports = {
    getBanker,
    isBanker,
    activeBankerIds,
    addBanker,
    removeBanker,
    newBankerCode,
    verifyBankerCode,
    checkNotSelf,
    listClients,
    getAudit,
    overview
};
