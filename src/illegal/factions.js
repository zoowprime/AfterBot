// =========================================
// ILLÉGAL — les factions (étape 2)
// -----------------------------------------
// Règles de Lenzo :
// - Il faut une tablette sur soi pour créer sa faction ; on en devient le chef.
// - Chaque membre a SA tablette : on ne peut recruter qu'un joueur qui en a une,
//   et il faut la sienne pour ouvrir l'app Faction.
// - Le chef nomme des co-chefs : ils gèrent aussi le recrutement (puis les achats
//   et les ventes, étapes suivantes).
// - Les autres membres voient seulement : le marché, les commandes et ventes de
//   leur faction, et les recettes de leur business.
// - Le gérant illégal attribue (ou retire) un business à une faction depuis sa tablette.
// Une seule faction par joueur. Tout est noté au journal de l'illégal.
// =========================================

const { db, transaction } = require("../database/db");
const inv = require("../inventory/inventory");
const illegal = require("./illegal");
const { getBusiness, businessOut, businessList } = require("./businesses");

const { IllegalError, TABLET } = illegal;
const INVITE_MINUTES = 60;
const MAX_MEMBERS = 30;
const ROLES = { lead: "Chef", colead: "Co-chef", member: "Membre" };

db.exec(`
    CREATE TABLE IF NOT EXISTS illegal_factions (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        name        TEXT NOT NULL UNIQUE COLLATE NOCASE,
        business    TEXT NOT NULL DEFAULT '',
        business_by TEXT NOT NULL DEFAULT '',
        created_by  TEXT NOT NULL,
        created_at  INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS illegal_faction_members (
        discord_id  TEXT PRIMARY KEY,
        faction_id  INTEGER NOT NULL REFERENCES illegal_factions(id) ON DELETE CASCADE,
        role        TEXT NOT NULL DEFAULT 'member',   -- lead | colead | member
        joined_at   INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_illegal_fmembers ON illegal_faction_members(faction_id);
    CREATE TABLE IF NOT EXISTS illegal_invites (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        faction_id  INTEGER NOT NULL REFERENCES illegal_factions(id) ON DELETE CASCADE,
        discord_id  TEXT NOT NULL,
        by_id       TEXT NOT NULL,
        created_at  INTEGER NOT NULL,
        expires_at  INTEGER NOT NULL,
        status      TEXT NOT NULL DEFAULT 'pending'   -- pending | accepted | declined | cancelled | expired
    );
    CREATE INDEX IF NOT EXISTS idx_illegal_invites ON illegal_invites(discord_id, status);
`);

const { nameOf } = illegal;

/* ---------- Lecture ---------- */

function getFaction(id) {
    return db.prepare("SELECT * FROM illegal_factions WHERE id = ?").get(Number(id)) || null;
}

function membershipOf(discordId) {
    const row = db.prepare("SELECT * FROM illegal_faction_members WHERE discord_id = ?").get(String(discordId));
    if (!row) return null;
    return { faction: getFaction(row.faction_id), role: row.role, joinedAt: row.joined_at };
}

function members(factionId) {
    const order = { lead: 0, colead: 1, member: 2 };
    return db.prepare("SELECT * FROM illegal_faction_members WHERE faction_id = ?").all(Number(factionId))
        .sort((a, b) => order[a.role] - order[b.role] || a.joined_at - b.joined_at)
        .map((m) => ({ id: m.discord_id, name: nameOf(m.discord_id), role: m.role, roleLabel: ROLES[m.role], joinedAt: m.joined_at }));
}

const canManage = (role) => role === "lead" || role === "colead";

function cleanName(raw) {
    const name = String(raw || "").replace(/\s+/g, " ").trim();
    if (name.length < 3 || name.length > 32) throw new IllegalError("Nom de faction : entre 3 et 32 caractères.");
    if (!/^[\p{L}\p{N} '’&.\-]+$/u.test(name)) throw new IllegalError("Nom de faction : lettres, chiffres, espaces et ' & . - seulement.");
    return name;
}

function requireTablet(discordId, who = "Tu") {
    if (inv.countOf(discordId, TABLET) < 1) {
        throw new IllegalError(who === "Tu" ? "Il te faut ta tablette sur toi." : `${who} n'a pas de tablette sur lui.`);
    }
}

// Membre de sa faction, avec sa tablette. manage = chef ou co-chef obligatoire
function requireMember(discordId, { manage = false } = {}) {
    requireTablet(discordId);
    const m = membershipOf(discordId);
    if (!m) throw new IllegalError("Tu n'es dans aucune faction.");
    if (manage && !canManage(m.role)) throw new IllegalError("Réservé au chef et aux co-chefs de la faction.");
    return m;
}

function expireInvites() {
    db.prepare("UPDATE illegal_invites SET status = 'expired' WHERE status = 'pending' AND expires_at <= ?").run(Date.now());
}

function inviteOut(row) {
    const f = getFaction(row.faction_id);
    return { id: row.id, factionId: row.faction_id, faction: f?.name || "", playerId: row.discord_id, player: nameOf(row.discord_id),
        by: nameOf(row.by_id), createdAt: row.created_at, expiresAt: row.expires_at, status: row.status };
}

/* ---------- Créer, inviter, rejoindre ---------- */

function create({ discordId, name }) {
    requireTablet(discordId);
    const clean = cleanName(name);
    return transaction(() => {
        if (membershipOf(discordId)) throw new IllegalError("Tu es déjà dans une faction.");
        if (db.prepare("SELECT 1 FROM illegal_factions WHERE name = ?").get(clean)) throw new IllegalError("Ce nom de faction est déjà pris.");
        const now = Date.now();
        const id = Number(db.prepare("INSERT INTO illegal_factions (name, created_by, created_at) VALUES (?, ?, ?)").run(clean, String(discordId), now).lastInsertRowid);
        db.prepare("INSERT INTO illegal_faction_members (discord_id, faction_id, role, joined_at) VALUES (?, ?, 'lead', ?)").run(String(discordId), id, now);
        illegal.log("faction_create", { actorId: discordId, note: clean });
        return getFaction(id);
    });
}

function invite({ actorId, targetId }) {
    const m = requireMember(actorId, { manage: true });
    const target = String(targetId || "");
    if (target === String(actorId)) throw new IllegalError("Tu es déjà dans ta faction.");
    const character = inv.getCharacter(target);
    if (!character) throw new IllegalError("Ce joueur n'a pas de personnage.");
    const who = inv.fullName(character);
    requireTablet(target, who);
    expireInvites();
    return transaction(() => {
        if (membershipOf(target)) throw new IllegalError(`${who} est déjà dans une faction.`);
        if (members(m.faction.id).length >= MAX_MEMBERS) throw new IllegalError(`${MAX_MEMBERS} membres maximum par faction.`);
        if (db.prepare("SELECT 1 FROM illegal_invites WHERE faction_id = ? AND discord_id = ? AND status = 'pending'").get(m.faction.id, target)) {
            throw new IllegalError(`${who} a déjà une invitation en attente.`);
        }
        const now = Date.now();
        const id = Number(db.prepare("INSERT INTO illegal_invites (faction_id, discord_id, by_id, created_at, expires_at) VALUES (?, ?, ?, ?, ?)")
            .run(m.faction.id, target, String(actorId), now, now + INVITE_MINUTES * 60_000).lastInsertRowid);
        illegal.log("faction_invite", { actorId, targetId: target, note: m.faction.name });
        return inviteOut(db.prepare("SELECT * FROM illegal_invites WHERE id = ?").get(id));
    });
}

function pendingInvite(inviteId, discordId) {
    expireInvites();
    const row = db.prepare("SELECT * FROM illegal_invites WHERE id = ?").get(Number(inviteId));
    if (!row || row.discord_id !== String(discordId)) throw new IllegalError("Invitation introuvable.");
    if (row.status !== "pending") throw new IllegalError(row.status === "expired" ? "Cette invitation a expiré." : "Cette invitation n'est plus valable.");
    return row;
}

function answerInvite({ discordId, inviteId, accept }) {
    return transaction(() => {
        const row = pendingInvite(inviteId, discordId);
        const faction = getFaction(row.faction_id);
        if (!accept) {
            db.prepare("UPDATE illegal_invites SET status = 'declined' WHERE id = ?").run(row.id);
            illegal.log("faction_decline", { actorId: discordId, note: faction.name });
            return { faction, accepted: false, byId: row.by_id };
        }
        requireTablet(discordId);
        if (membershipOf(discordId)) throw new IllegalError("Tu es déjà dans une faction.");
        if (members(faction.id).length >= MAX_MEMBERS) throw new IllegalError("La faction est complète.");
        db.prepare("INSERT INTO illegal_faction_members (discord_id, faction_id, role, joined_at) VALUES (?, ?, 'member', ?)").run(String(discordId), faction.id, Date.now());
        db.prepare("UPDATE illegal_invites SET status = 'accepted' WHERE id = ?").run(row.id);
        // Ses autres invitations n'ont plus de sens
        db.prepare("UPDATE illegal_invites SET status = 'cancelled' WHERE discord_id = ? AND status = 'pending'").run(String(discordId));
        illegal.log("faction_join", { actorId: discordId, targetId: row.by_id, note: faction.name });
        return { faction, accepted: true, byId: row.by_id };
    });
}

function cancelInvite({ actorId, inviteId }) {
    const m = requireMember(actorId, { manage: true });
    expireInvites();
    const row = db.prepare("SELECT * FROM illegal_invites WHERE id = ? AND faction_id = ? AND status = 'pending'").get(Number(inviteId), m.faction.id);
    if (!row) throw new IllegalError("Invitation introuvable.");
    db.prepare("UPDATE illegal_invites SET status = 'cancelled' WHERE id = ?").run(row.id);
}

function invitesReceived(discordId) {
    expireInvites();
    return db.prepare("SELECT * FROM illegal_invites WHERE discord_id = ? AND status = 'pending' ORDER BY id DESC").all(String(discordId)).map(inviteOut);
}

/* ---------- Rôles, départs ---------- */

function memberRow(factionId, discordId) {
    const row = db.prepare("SELECT * FROM illegal_faction_members WHERE faction_id = ? AND discord_id = ?").get(Number(factionId), String(discordId));
    if (!row) throw new IllegalError("Ce joueur n'est pas dans ta faction.");
    return row;
}

// Le chef nomme / retire un co-chef
function setRole({ actorId, targetId, role }) {
    const m = requireMember(actorId);
    if (m.role !== "lead") throw new IllegalError("Seul le chef nomme les co-chefs.");
    if (!["colead", "member"].includes(role)) throw new IllegalError("Rôle invalide.");
    return transaction(() => {
        const row = memberRow(m.faction.id, targetId);
        if (row.role === "lead") throw new IllegalError("Tu es le chef.");
        db.prepare("UPDATE illegal_faction_members SET role = ? WHERE discord_id = ?").run(role, row.discord_id);
        illegal.log("faction_role", { actorId, targetId: row.discord_id, note: `${m.faction.name} : ${ROLES[role]}` });
        return { faction: m.faction, role };
    });
}

// Le chef passe la main : il devient co-chef
function transferLead({ actorId, targetId }) {
    const m = requireMember(actorId);
    if (m.role !== "lead") throw new IllegalError("Seul le chef peut passer la main.");
    return transaction(() => {
        const row = memberRow(m.faction.id, targetId);
        if (row.discord_id === String(actorId)) throw new IllegalError("Tu es déjà le chef.");
        db.prepare("UPDATE illegal_faction_members SET role = 'colead' WHERE discord_id = ?").run(String(actorId));
        db.prepare("UPDATE illegal_faction_members SET role = 'lead' WHERE discord_id = ?").run(row.discord_id);
        illegal.log("faction_lead", { actorId, targetId: row.discord_id, note: m.faction.name });
        return { faction: m.faction };
    });
}

// Chef : exclut n'importe qui. Co-chef : seulement les membres simples.
function kick({ actorId, targetId }) {
    const m = requireMember(actorId, { manage: true });
    return transaction(() => {
        const row = memberRow(m.faction.id, targetId);
        if (row.discord_id === String(actorId)) throw new IllegalError("Pour partir, utilise « Quitter la faction ».");
        if (row.role === "lead" || (m.role === "colead" && row.role === "colead")) throw new IllegalError("Tu ne peux pas exclure ce membre.");
        db.prepare("DELETE FROM illegal_faction_members WHERE discord_id = ?").run(row.discord_id);
        illegal.log("faction_kick", { actorId, targetId: row.discord_id, note: m.faction.name });
        return { faction: m.faction, targetId: row.discord_id };
    });
}

function leave({ discordId }) {
    const m = membershipOf(discordId);
    if (!m) throw new IllegalError("Tu n'es dans aucune faction.");
    if (m.role === "lead") throw new IllegalError("Le chef ne peut pas partir : passe la main à un membre ou dissous la faction.");
    db.prepare("DELETE FROM illegal_faction_members WHERE discord_id = ?").run(String(discordId));
    illegal.log("faction_leave", { actorId: discordId, note: m.faction.name });
    return { faction: m.faction };
}

function dissolveRaw(faction, actorId, note = "") {
    const list = members(faction.id);
    db.prepare("DELETE FROM illegal_factions WHERE id = ?").run(faction.id);
    db.prepare("DELETE FROM illegal_faction_members WHERE faction_id = ?").run(faction.id);
    db.prepare("UPDATE illegal_invites SET status = 'cancelled' WHERE faction_id = ? AND status = 'pending'").run(faction.id);
    illegal.log("faction_dissolve", { actorId, note: `${faction.name}${note ? ` · ${note}` : ""}` });
    return { faction, members: list };
}

function dissolve({ actorId, confirmName }) {
    const m = membershipOf(actorId);
    if (!m) throw new IllegalError("Tu n'es dans aucune faction.");
    if (m.role !== "lead") throw new IllegalError("Seul le chef peut dissoudre la faction.");
    if (String(confirmName || "").trim().toLowerCase() !== m.faction.name.toLowerCase()) throw new IllegalError("Retape le nom exact de la faction pour confirmer.");
    return transaction(() => dissolveRaw(m.faction, actorId));
}

// Staff : dissoudre n'importe quelle faction
function staffDissolve({ factionId, staffId, reason }) {
    const faction = getFaction(factionId);
    if (!faction) throw new IllegalError("Faction introuvable.");
    return transaction(() => dissolveRaw(faction, staffId, `staff : ${reason}`));
}

// Reset du personnage (appelé par company.resetCharacter, déjà dans une transaction) :
// il quitte sa faction ; un chef passe la main au plus ancien co-chef, sinon au plus ancien membre,
// et la faction disparaît s'il était seul.
function removeCharacterRaw(discordId, staffId) {
    const m = membershipOf(discordId);
    if (!m) return null;
    db.prepare("DELETE FROM illegal_faction_members WHERE discord_id = ?").run(String(discordId));
    illegal.log("faction_leave", { actorId: discordId, targetId: staffId, note: `${m.faction.name} · personnage réinitialisé` });
    if (m.role !== "lead") return { faction: m.faction };
    const next = members(m.faction.id)[0];
    if (!next) return dissolveRaw(m.faction, staffId, "plus aucun membre");
    db.prepare("UPDATE illegal_faction_members SET role = 'lead' WHERE discord_id = ?").run(next.id);
    illegal.log("faction_lead", { actorId: staffId, targetId: next.id, note: m.faction.name });
    return { faction: m.faction };
}

/* ---------- Business (gérant illégal) ---------- */

function setBusiness({ managerId, factionId, business }) {
    if (!illegal.isManager(managerId)) throw new IllegalError("Réservé au gérant illégal.");
    const faction = getFaction(factionId);
    if (!faction) throw new IllegalError("Faction introuvable.");
    const b = business ? getBusiness(business) : null;
    if (business && !b) throw new IllegalError("Business inconnu.");
    db.prepare("UPDATE illegal_factions SET business = ?, business_by = ? WHERE id = ?").run(b ? b.id : "", String(managerId), faction.id);
    illegal.log("faction_business", { actorId: managerId, note: `${faction.name} : ${b ? b.name : "aucun"}` });
    return { faction: getFaction(faction.id), business: b };
}

function factionSummary(f) {
    const list = members(f.id);
    return {
        id: f.id, name: f.name, createdAt: f.created_at,
        business: f.business, businessName: getBusiness(f.business)?.name || "",
        lead: list.find((x) => x.role === "lead")?.name || "", members: list.length
    };
}

function listFactions() {
    return db.prepare("SELECT * FROM illegal_factions ORDER BY name").all().map(factionSummary);
}

/* ---------- Ce que voit un joueur ---------- */

// Faction du joueur (si membre), invitations reçues, et pour le gérant la liste des factions
function view(discordId) {
    const out = { invites: invitesReceived(discordId), faction: null };
    const m = membershipOf(discordId);
    if (m) {
        const manage = canManage(m.role);
        expireInvites();
        out.faction = {
            ...factionSummary(m.faction),
            myRole: m.role,
            myRoleLabel: ROLES[m.role],
            can: { manage, lead: m.role === "lead" },
            members: members(m.faction.id),
            business: businessOut(getBusiness(m.faction.business)),
            invites: manage
                ? db.prepare("SELECT * FROM illegal_invites WHERE faction_id = ? AND status = 'pending' ORDER BY id DESC").all(m.faction.id).map(inviteOut)
                : [],
            // Commandes : ajoutées par la route (src/illegal/supply.js). Ventes : étape Marché
            orders: [],
            sales: []
        };
    }
    if (illegal.isManager(discordId)) {
        out.factions = listFactions();
        out.businesses = businessList();
    }
    return out;
}

module.exports = {
    ROLES,
    requireMember,
    INVITE_MINUTES,
    MAX_MEMBERS,
    getFaction,
    membershipOf,
    members,
    create,
    invite,
    answerInvite,
    cancelInvite,
    invitesReceived,
    setRole,
    transferLead,
    kick,
    leave,
    dissolve,
    staffDissolve,
    removeCharacterRaw,
    setBusiness,
    listFactions,
    view
};
