// =========================================
// ACCÈS AU PANEL ET ANNUAIRE DISCORD
// -----------------------------------------
// Exceptions voulues par Lenzo, pour le panel uniquement :
// - rôle whitelist (ROLE_WHITELIST) obligatoire pour entrer ;
// - grades staff lus sur Discord : ROLE_MODERATEUR < ROLE_RESP_STAFF < ROLE_ADMIN.
// Le téléphone garde son propre accès (/telephone).
// Les infos d'un membre sont gardées 60 secondes pour ne pas interroger Discord à chaque clic.
// Ici on ne fait QUE lire Discord : rien n'est jamais modifié.
// =========================================

const CACHE_MS = 60_000;

// Grades staff, du plus petit au plus grand
const GRADES = ["moderateur", "respStaff", "admin"];
const GRADE_LABELS = { moderateur: "Modérateur", respStaff: "Resp. staff", admin: "Admin" };
const gradeRank = (grade) => GRADES.indexOf(grade);

// Ce que chaque grade peut faire dans l'onglet Staff (grade minimum)
//   players   : fiche joueur (personnage, téléphone, argent, inventaire), historique
//   inventory : inventaire staff (donner, retirer, vider, reset du personnage)
//   phone     : reset du téléphone
//   map       : icônes de la carte de Leonida
//   hall      : fiches du Hall of Fame (wiki)
//   bank      : banque (comptes Buckme, épargne, dépôts/retraits, Buckme Pro)
//   laws      : lois de Leonida (ajouter, modifier, annuler)
//   ban       : bannir / débannir du panel
const PERMISSIONS = {
    players: "moderateur",
    inventory: "moderateur",
    phone: "moderateur",
    map: "moderateur",
    laws: "moderateur",
    hall: "moderateur",
    bank: "respStaff",
    // Créer une entreprise RP (même règles que /entreprise creer)
    company: "respStaff",
    ban: "respStaff"
};

const can = (grade, permission) => Boolean(grade) && gradeRank(grade) >= gradeRank(PERMISSIONS[permission]);
const permissionsOf = (grade) => Object.fromEntries(Object.keys(PERMISSIONS).map((p) => [p, can(grade, p)]));

function createDirectory(client) {
    const cache = new Map();
    const config = () => client.config || {};

    async function guild() {
        const guildId = config().discord?.guildId;
        if (!guildId || !client.guilds) return null;
        return client.guilds.fetch(guildId);
    }

    // Ce que le panel a besoin de savoir d'un membre (null s'il n'est pas sur le serveur)
    function memberOut(member) {
        if (!member) return null;
        const user = member.user || {};
        return {
            id: user.id || member.id,
            username: user.username || "",
            displayName: member.nickname || user.globalName || user.username || "",
            avatar: typeof member.displayAvatarURL === "function" ? member.displayAvatarURL({ size: 128 }) : null,
            roles: new Set(member.roles?.cache?.keys?.() || [])
        };
    }

    async function member(discordId) {
        const id = String(discordId);
        const hit = cache.get(id);
        if (hit && hit.until > Date.now()) return hit.value;
        const g = await guild();
        if (!g) return null;
        // Pas membre du serveur : Discord répond « Unknown Member » (10007)
        const raw = await g.members.fetch({ user: id, force: true }).catch((error) => {
            if (error?.code === 10007 || error?.code === 10013) return null;
            throw error;
        });
        const value = memberOut(raw);
        cache.set(id, { value, until: Date.now() + CACHE_MS });
        return value;
    }

    // Rôle whitelist (sans configuration : personne n'entre, plutôt que tout le monde)
    async function isWhitelisted(discordId) {
        const roleId = config().roles?.whitelist;
        if (!roleId || !config().discord?.guildId) {
            console.warn("⚠️ Panel : ROLE_WHITELIST ou GUILD_ID manquant dans le .env, accès refusé.");
            return false;
        }
        const m = await member(discordId);
        return Boolean(m?.roles.has(roleId));
    }

    // Grade staff le plus haut du membre : "admin" | "respStaff" | "moderateur" | null
    async function staffGrade(discordId) {
        const roles = config().roles || {};
        const m = await member(discordId);
        if (!m) return null;
        for (const grade of [...GRADES].reverse()) {
            if (roles[grade] && m.roles.has(roles[grade])) return grade;
        }
        return null;
    }

    // Rôles changés par le bot : la prochaine lecture repart de Discord
    const forget = (discordId) => cache.delete(String(discordId));

    // Recherche par pseudo du serveur ou nom d'utilisateur Discord (25 max)
    async function search(query) {
        const g = await guild();
        const q = String(query || "").trim();
        if (!g || q.length < 2) return [];
        const found = await g.members.search({ query: q, limit: 25 }).catch(() => null);
        if (!found) return [];
        return [...found.values()].map((m) => {
            const out = memberOut(m);
            cache.set(out.id, { value: out, until: Date.now() + CACHE_MS });
            return out;
        });
    }

    return { member, isWhitelisted, staffGrade, search, forget };
}

// Compatibilité : vérification du rôle whitelist seule
function createWhitelistCheck(client) {
    return createDirectory(client).isWhitelisted;
}

module.exports = { createDirectory, createWhitelistCheck, GRADES, GRADE_LABELS, PERMISSIONS, gradeRank, can, permissionsOf, CACHE_MS };
