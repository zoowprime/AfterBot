// =========================================
// FORMULES DE LA BANQUE (Buck Me, Premium, Impérial, Corporate, Pro)
// -----------------------------------------
// Les chiffres de départ viennent du guide de Lenzo. Le Directeur les
// modifie depuis le panel (catégorie Banque > Formules) : ils sont gardés
// dans bank_settings (clé « plans ») et fusionnés avec ces valeurs.
// Montants en DOLLARS ici (pas en centimes), pourcentages en %.
//   0 pour un plafond = pas de plafond.
// Ce fichier ne dépend que de la base : bank.js peut le lire sans boucle.
// =========================================

const { db } = require("../database/db");

// Formules des particuliers (ordre = du plus simple au plus haut)
const PERSONAL = ["buckme", "premium", "imperial"];
// Formules des entreprises
const BUSINESS = ["pro", "corporate"];
const ALL = [...PERSONAL, ...BUSINESS];

const DEFAULTS = {
    buckme: {
        label: "Buck Me",
        tagline: "La banque accessible à tous les joueurs.",
        minDeposit: 10_000,
        weeklyFee: 0,
        bigTransferFrom: 100_000,
        bigTransferFeePct: 2,
        currentCeiling: 500_000,
        savingsCeiling: 100_000,
        savingsRateMin: 0.5,
        savingsRateMax: 0.5,
        noticeHours: 48,
        banker: "Messagerie, réponse sous 48 h",
        card: { name: "ORIGIN", payLimit: 10_000, withdrawLimit: 2_000 }
    },
    premium: {
        label: "Buck Me Premium",
        tagline: "Les vrais services d'une banque privée, sans le ticket d'entrée des grandes fortunes.",
        minDeposit: 500_000,
        weeklyFee: 20_000,
        bigTransferFrom: 250_000,
        bigTransferFeePct: 1.5,
        currentCeiling: 2_000_000,
        savingsCeiling: 1_000_000,
        savingsRateMin: 0.75,
        savingsRateMax: 1,
        noticeHours: 48,
        banker: "Banquier partagé, réponse sous 24 h",
        card: { name: "ÉCLIPSE", payLimit: 50_000, withdrawLimit: 10_000 }
    },
    imperial: {
        label: "Buck Me Impérial",
        tagline: "La banque privée de la Banque Winchester : banquier dédié, priorité absolue.",
        minDeposit: 2_000_000,
        weeklyFee: 50_000,
        bigTransferFrom: 500_000,
        bigTransferFeePct: 1,
        currentCeiling: 0,
        savingsCeiling: 5_000_000,
        savingsRateMin: 1,
        savingsRateMax: 1.5,
        noticeHours: 48,
        banker: "Banquier dédié, priorité absolue",
        card: { name: "IMPERIAL NOIR", payLimit: 100_000, withdrawLimit: 20_000 }
    },
    pro: {
        label: "Buck Me Pro",
        tagline: "Le compte des petits commerçants : recettes et dépenses séparées.",
        minDeposit: 0,
        weeklyFee: 0,
        bigTransferFrom: 100_000,
        bigTransferFeePct: 2,
        currentCeiling: 1_500_000,
        savingsCeiling: 0,
        savingsRateMin: 0,
        savingsRateMax: 0,
        noticeHours: 0,
        banker: "Messagerie, réponse sous 48 h",
        card: { name: "ATELIER", payLimit: 50_000, withdrawLimit: 10_000 }
    },
    corporate: {
        label: "Corporate",
        tagline: "Les outils professionnels de la Banque Winchester pour les entreprises.",
        minDeposit: 1_000_000,
        weeklyFee: 40_000,
        bigTransferFrom: 500_000,
        bigTransferFeePct: 1,
        currentCeiling: 0,
        savingsCeiling: 0,
        savingsRateMin: 0,
        savingsRateMax: 0,
        noticeHours: 0,
        banker: "Banquier dédié",
        card: { name: "IMPERIAL SOVEREIGN", payLimit: 250_000, withdrawLimit: 25_000 }
    }
};

// Champs modifiables et leurs limites (dollars ou %)
const NUMBER_FIELDS = {
    minDeposit: { max: 1_000_000_000 },
    weeklyFee: { max: 100_000_000 },
    bigTransferFrom: { max: 1_000_000_000 },
    bigTransferFeePct: { max: 100, pct: true },
    currentCeiling: { max: 1_000_000_000 },
    savingsCeiling: { max: 1_000_000_000 },
    savingsRateMin: { max: 100, pct: true },
    savingsRateMax: { max: 100, pct: true },
    noticeHours: { max: 720 }
};
const CARD_FIELDS = { payLimit: { max: 100_000_000 }, withdrawLimit: { max: 100_000_000 } };

class PlanError extends Error {}

const q = {
    get: db.prepare("SELECT value FROM bank_settings WHERE key = 'plans'"),
    set: db.prepare(`
        INSERT INTO bank_settings (key, value, updated_at, updated_by) VALUES ('plans', ?, ?, ?)
        ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at, updated_by = excluded.updated_by`)
};

// Réglages enregistrés par le Directeur (seulement ce qui a changé)
function stored() {
    try {
        return JSON.parse(q.get.get()?.value || "{}") || {};
    } catch {
        return {};
    }
}

// Toutes les formules, réglages du Directeur appliqués
function getPlans() {
    const saved = stored();
    const out = {};
    for (const key of ALL) {
        const base = DEFAULTS[key];
        const mine = saved[key] || {};
        out[key] = {
            ...base,
            ...mine,
            key,
            business: BUSINESS.includes(key),
            card: { ...base.card, ...(mine.card || {}) }
        };
    }
    return out;
}

function getPlan(key) {
    return getPlans()[key] || getPlans().buckme;
}

// Plafond du compte courant en CENTIMES (Infinity = pas de plafond)
function ceilingCents(key) {
    const value = getPlan(key).currentCeiling;
    return value > 0 ? value * 100 : Infinity;
}

function savingsCeilingCents(key) {
    const value = getPlan(key).savingsCeiling;
    return value > 0 ? value * 100 : Infinity;
}

function cleanNumber(value, rule, label) {
    const n = Number(String(value ?? "").replace(",", ".").replace(/\s/g, ""));
    if (!Number.isFinite(n) || n < 0) throw new PlanError(`${label} : nombre invalide.`);
    if (n > rule.max) throw new PlanError(`${label} : ${rule.max.toLocaleString("fr-FR")} maximum.`);
    return rule.pct ? Math.round(n * 100) / 100 : Math.round(n);
}

// Le Directeur modifie une formule. changes = { weeklyFee: 25000, card: { payLimit: … } }
function updatePlan(key, changes, by = "") {
    if (!ALL.includes(key)) throw new PlanError("Formule inconnue.");
    const saved = stored();
    const mine = { ...(saved[key] || {}) };
    for (const [field, rule] of Object.entries(NUMBER_FIELDS)) {
        if (changes?.[field] !== undefined) mine[field] = cleanNumber(changes[field], rule, field);
    }
    for (const field of ["tagline", "banker"]) {
        if (changes?.[field] !== undefined) mine[field] = String(changes[field]).trim().slice(0, 200);
    }
    if (changes?.card) {
        const card = { ...(mine.card || {}) };
        for (const [field, rule] of Object.entries(CARD_FIELDS)) {
            if (changes.card[field] !== undefined) card[field] = cleanNumber(changes.card[field], rule, field);
        }
        if (changes.card.name !== undefined) {
            const name = String(changes.card.name).trim().toUpperCase().slice(0, 30);
            if (name.length < 2) throw new PlanError("Nom de carte trop court.");
            card.name = name;
        }
        mine.card = card;
    }
    const merged = { ...DEFAULTS[key], ...mine };
    if (merged.savingsRateMin > merged.savingsRateMax) {
        throw new PlanError("Le taux minimum du livret ne peut pas dépasser le taux maximum.");
    }
    saved[key] = mine;
    q.set.run(JSON.stringify(saved), Date.now(), String(by).slice(0, 80));
    return getPlan(key);
}

// Revient aux chiffres de départ pour une formule
function resetPlan(key, by = "") {
    if (!ALL.includes(key)) throw new PlanError("Formule inconnue.");
    const saved = stored();
    delete saved[key];
    q.set.run(JSON.stringify(saved), Date.now(), String(by).slice(0, 80));
    return getPlan(key);
}

module.exports = {
    PlanError,
    PERSONAL,
    BUSINESS,
    ALL,
    DEFAULTS,
    getPlans,
    getPlan,
    ceilingCents,
    savingsCeilingCents,
    updatePlan,
    resetPlan
};
