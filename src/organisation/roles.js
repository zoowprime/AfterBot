// =========================================
// RÔLES DES PÔLES : le bot suit le panel
// -----------------------------------------
// Illégal     : chef et co-chefs de chaque faction
// VDPD        : Chief of Police (le patron) et Deputy Chief
// Entreprises : le patron, et le copatron qu'il nomme avec le bouton du pôle
// Un rôle donné par le bot est retiré quand le joueur perd sa place.
// Un rôle donné à la main par le staff n'est jamais retiré.
// =========================================

const { db } = require("../database/db");
const company = require("../company/company");
const police = require("../police/police");
require("../illegal/factions"); // crée ses tables
const store = require("./store");

const ABSENT_MS = 3600_000;   // joueur introuvable sur le Discord : on réessaie une heure après

const isBusiness = (c) => Boolean(c) && c.sector !== police.SECTOR;

function copatronOf(companyId) {
    return db.prepare(`SELECT p.discord_id FROM discord_copatrons p
        JOIN rp_company_members m ON m.discord_id = p.discord_id AND m.company_id = p.company_id
        WHERE p.company_id = ?`).get(Number(companyId))?.discord_id || null;
}

// L'entreprise dont ce joueur est le patron (hors police, qui a ses grades), ou null
function businessOf(bossId) {
    const m = company.membershipOf(bossId);
    return m?.role === "boss" && isBusiness(m.company) ? m.company : null;
}

// memberId vide : plus de copatron
function setCopatron(bossId, memberId) {
    const mine = businessOf(bossId);
    if (!mine) throw new company.CompanyError("Seul le patron d'une entreprise peut nommer un copatron.");
    if (!memberId) {
        db.prepare("DELETE FROM discord_copatrons WHERE company_id = ?").run(mine.id);
        return { company: mine, name: null };
    }
    if (!company.getEmployees(mine.id).some((e) => e.discord_id === String(memberId))) {
        throw new company.CompanyError("Ce joueur ne fait plus partie de ton entreprise.");
    }
    db.prepare("INSERT INTO discord_copatrons (company_id, discord_id) VALUES (?, ?) ON CONFLICT (company_id) DO UPDATE SET discord_id = excluded.discord_id")
        .run(mine.id, String(memberId));
    return { company: mine, name: company.nameOf(memberId) || "Ce joueur" };
}

// Ce que dit le panel : [{ id, role }]
function wanted() {
    const out = db.prepare("SELECT discord_id AS id, role FROM illegal_faction_members WHERE role IN ('lead', 'colead')").all()
        .map((m) => ({ id: m.id, role: m.role === "lead" ? "leadIllegal" : "coleadIllegal" }));
    for (const c of db.prepare("SELECT * FROM rp_companies").all()) {
        if (!isBusiness(c)) continue;
        if (c.boss_id) out.push({ id: c.boss_id, role: "owner" });
        const second = copatronOf(c.id);
        if (second) out.push({ id: second, role: "coOwner" });
    }
    if (police.theCompany()) {
        for (const agent of police.team()) {
            if (agent.rank === "chief") out.push({ id: agent.id, role: "leadPolice" });
            if (agent.rank === "deputy") out.push({ id: agent.id, role: "coleadPolice" });
        }
    }
    return out;
}

const absent = new Map();
async function memberOf(guild, id, now) {
    const cached = guild.members.cache.get(id);
    if (cached) return cached;
    if ((absent.get(id) || 0) > now) return null;
    try {
        return await guild.members.fetch(id);
    } catch (error) {
        if (error.code !== 10007 && error.code !== 10013) throw error; // panne : on ne conclut rien
        absent.set(id, now + ABSENT_MS);
        return null;
    }
}

async function syncRoles(guild, now = Date.now()) {
    const list = wanted();
    const keep = new Set(list.map((w) => `${w.id}:${w.role}`));
    const attempt = (work) => work().catch((error) => console.error("❌ Rôle de pôle :", error.message));

    for (const { id, role } of list) {
        const target = guild.roles.cache.get(store.get(`role:${role}`));
        if (!target) continue;
        await attempt(async () => {
            const member = await memberOf(guild, id, now);
            if (!member || member.roles.cache.has(target.id)) return;
            await member.roles.add(target, "Suit le panel");
            store.addGrant(id, role);
        });
    }
    for (const { id, role } of store.grants()) {
        if (keep.has(`${id}:${role}`)) continue;
        await attempt(async () => {
            const target = guild.roles.cache.get(store.get(`role:${role}`));
            const member = target && await memberOf(guild, id, now);
            if (member?.roles.cache.has(target.id)) await member.roles.remove(target, "Suit le panel");
            store.removeGrant(id, role);
        });
    }
}

module.exports = { wanted, syncRoles, businessOf, copatronOf, setCopatron };
