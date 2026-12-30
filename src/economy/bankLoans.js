// =========================================
// CRÉDITS DE LA BANQUE WINCHESTER (toutes les formules)
// -----------------------------------------
// Produits (conditions de départ tirées du guide de Lenzo, toujours modifiables
// par le banquier au moment du contrat, puis avec « Modifier ») :
//   express   : Prêt Express (particuliers)
//   guarantee : Crédit sur garantie (un bien en gage, avance = % de sa valeur)
//   pay       : Buck Pay / Premium Pay / Impérial Pay (la banque paie le vendeur,
//               le client rembourse en 2 ou 3 fois)
//   bail      : Caution & Avocat (avance remboursée sous 48 h)
//   pro       : Mini-prêt Pro (Buck Me Pro) / Prêt Pro (Corporate)
//
// Calcul (une seule règle, facile à expliquer au client) :
//   total dû = somme prêtée + frais de dossier (%) + intérêts (% par semaine × semaines)
//   échéancier = total dû découpé en parts égales (la dernière absorbe l'arrondi).
//
// Retards (règles d'or) : 24 h de grâce après une échéance, puis 2 % par jour
// sur ce qui reste de l'échéance. Le bot CALCULE la pénalité ; c'est le banquier
// qui l'applique (avec la mise en demeure), la gèle ou lance la saisie.
// La saisie est possible 72 h après la mise en demeure (le Directeur peut forcer).
//
// Un paiement rembourse d'abord les pénalités appliquées, puis les échéances
// dans l'ordre. Montants en centimes.
// Ce fichier ne connaît pas les rangs : voir bankOfficeLoans.js.
// =========================================

const { db, transaction } = require("../database/db");
const bank = require("./bank");
const plans = require("./bankPlans");
const vault = require("./bankVault");
const imperial = require("./imperial");
const imperialCompanies = require("./imperialCompanies");

const { BankError, formatMoney, fullName } = bank;

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const WEEK = 7 * DAY;
const RULES = { graceHours: 24, penaltyPctPerDay: 2, seizureHours: 72 };
const MAX_PRINCIPAL = 100_000_000_00;

// Conditions par produit et par formule. rate = % par semaine, fee = % de frais,
// weeks = semaines d'intérêts, count = nombre d'échéances, every = jours entre deux échéances.
// min / max = montants conseillés en dollars (0 = pas de limite), advance = % de la valeur du gage.
const PRODUCTS = {
    express: {
        label: "Prêt Express",
        hint: "Petit prêt rapide : voiture, arme, commerce de départ.",
        terms: {
            buckme: { rate: 5, fee: 2, weeks: 1, count: 1, every: 7, min: 5_000, max: 50_000 },
            premium: { rate: 5, fee: 2, weeks: 1, count: 1, every: 7, min: 5_000, max: 150_000 },
            imperial: { rate: 4.5, fee: 2, weeks: 1, count: 1, every: 7, min: 5_000, max: 500_000 }
        }
    },
    guarantee: {
        label: "Crédit sur garantie",
        hint: "Un bien en gage (villa, véhicule) : du liquide sans vendre son patrimoine.",
        collateral: true,
        terms: {
            buckme: { rate: 5, fee: 2, weeks: 1, count: 1, every: 7, advance: 40 },
            premium: { rate: 5, fee: 3, weeks: 1, count: 1, every: 7, advance: 50 },
            imperial: { rate: 4.5, fee: 3, weeks: 2, count: 2, every: 7, advance: 60 }
        }
    },
    pay: {
        label: "Paiement en plusieurs fois",
        names: { buckme: "Buck Pay", premium: "Premium Pay", imperial: "Impérial Pay" },
        hint: "La banque paie le vendeur, le client rembourse chaque semaine.",
        payee: true,
        terms: {
            buckme: { rate: 0, fee: 6, weeks: 2, count: 2, every: 7 },
            premium: { rate: 0, fee: 5, weeks: 2, count: 2, every: 7 },
            imperial: { rate: 0, fee: 4, weeks: 3, count: 3, every: 7 }
        }
    },
    bail: {
        label: "Caution & Avocat",
        hint: "Avance de la caution ou de l'amende, remboursée sous 48 h.",
        terms: {
            buckme: { rate: 0, fee: 10, weeks: 0, count: 1, every: 2 },
            premium: { rate: 0, fee: 10, weeks: 0, count: 1, every: 2 },
            imperial: { rate: 0, fee: 10, weeks: 0, count: 1, every: 2 }
        }
    },
    pro: {
        label: "Prêt Pro",
        names: { pro: "Mini-prêt Pro", corporate: "Prêt Pro" },
        hint: "Stock, matériel ou local commercial.",
        collateralOptional: true,
        terms: {
            pro: { rate: 4.5, fee: 2, weeks: 2, count: 2, every: 7, min: 10_000, max: 100_000 },
            corporate: { rate: 4, fee: 3, weeks: 3, count: 3, every: 7, min: 50_000, max: 0 }
        }
    },
    // Leasing (Corporate) : la banque paie le concessionnaire, le véhicule reste à la banque
    // (gage) et l'entreprise paie un loyer chaque semaine ; option d'achat dans la clause.
    lease: {
        label: "Leasing de flotte",
        hint: "La banque achète les véhicules et les loue à la semaine, avec option d'achat à la fin.",
        collateral: true,
        payee: true,
        terms: {
            corporate: { rate: 0, fee: 12, weeks: 4, count: 4, every: 7 }
        }
    }
};

const STATUS_LABELS = { draft: "Préparé", active: "En cours", paid: "Remboursé", seized: "Saisi", cancelled: "Annulé" };
const OP_LABELS = {
    draft: "Préparé par le conseiller",
    start: "Contrat signé, somme versée",
    repay: "Remboursement",
    penalty: "Pénalité de retard appliquée",
    notice: "Mise en demeure envoyée",
    freeze: "Pénalités gelées",
    unfreeze: "Pénalités dégelées",
    edit: "Contrat modifié",
    seize: "Saisie du bien en garantie",
    cancel: "Annulé",
    remit: "Dette remise",
    paid: "Crédit soldé"
};

const q = {
    loan: db.prepare("SELECT * FROM bank_loans WHERE id = ?"),
    ofClient: db.prepare("SELECT * FROM bank_loans WHERE client_id = ? AND status != 'cancelled' OR (client_id = ? AND status = 'cancelled' AND closed_at > ?) ORDER BY id DESC"),
    byStatus: db.prepare("SELECT * FROM bank_loans WHERE status IN (SELECT value FROM json_each(?)) ORDER BY id DESC LIMIT 400"),
    active: db.prepare("SELECT * FROM bank_loans WHERE status = 'active'"),
    insert: db.prepare(`
        INSERT INTO bank_loans (client_id, account_key, account_number, product, title, principal, rate_pct, fee_pct, weeks,
            total_due, collateral, collateral_value, clause, payee_account, payee_name, signed, status, created_at, created_by)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`),
    inst: db.prepare("SELECT * FROM bank_loan_installments WHERE loan_id = ? ORDER BY n"),
    insertInst: db.prepare("INSERT INTO bank_loan_installments (loan_id, n, due_at, amount) VALUES (?, ?, ?, ?)"),
    clearInst: db.prepare("DELETE FROM bank_loan_installments WHERE loan_id = ?"),
    setInst: db.prepare("UPDATE bank_loan_installments SET due_at = ?, amount = ?, paid = ? WHERE id = ?"),
    op: db.prepare("INSERT INTO bank_loan_ops (loan_id, at, type, amount, by_name, note) VALUES (?, ?, ?, ?, ?, ?)"),
    ops: db.prepare("SELECT * FROM bank_loan_ops WHERE loan_id = ? ORDER BY id DESC LIMIT 60"),
    blacklisted: db.prepare("SELECT * FROM bank_blacklist WHERE discord_id = ?"),
    blacklist: db.prepare("SELECT * FROM bank_blacklist ORDER BY at DESC"),
    addBlack: db.prepare(`INSERT INTO bank_blacklist (discord_id, reason, at, by_name) VALUES (?, ?, ?, ?)
        ON CONFLICT(discord_id) DO UPDATE SET reason = excluded.reason, at = excluded.at, by_name = excluded.by_name`),
    removeBlack: db.prepare("DELETE FROM bank_blacklist WHERE discord_id = ?"),
    deposits: db.prepare(`
        SELECT (SELECT COALESCE(SUM(current_balance + savings_balance), 0) FROM players)
             + (SELECT COALESCE(SUM(balance), 0) FROM companies)
             + (SELECT COALESCE(SUM(balance), 0) FROM imperial_clients)
             + (SELECT COALESCE(SUM(balance), 0) FROM imperial_companies) AS total`)
};

/* ---------- Petits outils ---------- */

function cents(value, label, { allowZero = false } = {}) {
    if (value === undefined || value === null || value === "") {
        if (allowZero) return 0;
        throw new BankError(`${label} manquant.`);
    }
    const n = typeof value === "number" ? value : Number(String(value).replace(/\s/g, "").replace(",", "."));
    if (!Number.isFinite(n) || n < 0 || (!allowZero && n === 0)) throw new BankError(`${label} invalide.`);
    return Math.round(n * 100);
}

function pct(value, label, max = 100) {
    const n = Number(String(value ?? 0).replace(",", "."));
    if (!Number.isFinite(n) || n < 0 || n > max) throw new BankError(`${label} invalide (0 à ${max} %).`);
    return Math.round(n * 100) / 100;
}

function int(value, label, min, max) {
    const n = Number(value);
    if (!Number.isInteger(n) || n < min || n > max) throw new BankError(`${label} invalide (${min} à ${max}).`);
    return n;
}

const text = (value, max) => String(value || "").trim().slice(0, max);
const playerName = (id) => {
    const p = bank.getPlayer(id);
    return p ? fullName(p) : "Joueur inconnu";
};

/* ---------- Liste noire ---------- */

function blacklistOf(discordId) {
    return q.blacklisted.get(String(discordId)) || null;
}

function checkNotBlacklisted(discordId, what = "ce service") {
    const row = blacklistOf(discordId);
    if (row) throw new BankError(`Client sur la liste noire de la banque (${row.reason || "mauvais payeur"}) : ${what} lui est refusé.`);
}

function setBlacklisted(discordId, on, { reason = "", byName = "" } = {}) {
    if (on) q.addBlack.run(String(discordId), text(reason, 200), Date.now(), text(byName, 80));
    else q.removeBlack.run(String(discordId));
}

function listBlacklist() {
    return q.blacklist.all().map((r) => ({ id: r.discord_id, name: playerName(r.discord_id), reason: r.reason, at: r.at, by: r.by_name }));
}

/* ---------- Comptes qui peuvent emprunter ---------- */

// Les comptes du client qui peuvent porter un crédit, avec la formule qui fixe les conditions.
// key : 'player' | 'noir' | 'company:<id>' | 'sovereign:<id>'
function borrowerAccounts(discordId) {
    const id = String(discordId);
    const out = [];
    const p = bank.getPlayer(id);
    if (p?.buckme_unlocked) {
        const plan = p.bank_plan === "premium" ? "premium" : "buckme";
        out.push({ key: "player", label: `Compte ${plans.getPlan(plan).label}`, number: p.account_number, plan, business: false });
    }
    const imp = imperial.getClient(id);
    if (imp?.status === "active") out.push({ key: "noir", label: "Compte Impérial", number: imp.account_number, plan: "imperial", business: false });
    const link = bank.getCompanyFor(id);
    if (link?.role === "boss") {
        out.push({ key: `company:${link.company.id}`, label: `Pro · ${link.company.name}`, number: link.company.account_number, plan: "pro", business: true });
    }
    for (const l of imperialCompanies.companiesFor(id)) {
        if (!l.admin || l.company.status !== "active") continue;
        out.push({ key: `sovereign:${l.company.id}`, label: `Corporate · ${l.company.name}`, number: l.company.account_number, plan: "corporate", business: true });
    }
    return out.map((a) => ({ ...a, products: productsFor(a.plan) }));
}

function productName(product, plan) {
    const p = PRODUCTS[product];
    return p?.names?.[plan] || p?.label || product;
}

// Produits ouverts à une formule, avec leurs conditions de départ
function productsFor(plan) {
    return Object.entries(PRODUCTS)
        .filter(([, p]) => p.terms[plan])
        .map(([key, p]) => ({
            key, label: productName(key, plan), hint: p.hint, collateral: Boolean(p.collateral),
            collateralOptional: Boolean(p.collateralOptional), payee: Boolean(p.payee), terms: p.terms[plan]
        }));
}

/* ---------- Simulation (aussi utilisée pour créer le contrat) ---------- */

// input : { principal, rate, fee, weeks, count, every } (dollars et %) ; start = date de versement
function simulate(input, start = Date.now()) {
    const principal = cents(input.principal, "Montant");
    if (principal > MAX_PRINCIPAL) throw new BankError(`Montant trop élevé (maximum ${formatMoney(MAX_PRINCIPAL)}).`);
    const rate = pct(input.rate, "Taux");
    const fee = pct(input.fee, "Frais de dossier");
    const weeks = int(Number(input.weeks ?? 0), "Durée en semaines", 0, 52);
    const count = int(Number(input.count ?? 1), "Nombre d'échéances", 1, 24);
    const every = int(Number(input.every ?? 7), "Jours entre deux échéances", 1, 60);
    const feeCents = Math.round(principal * fee / 100);
    const interest = Math.round(principal * rate / 100 * weeks);
    const total = principal + feeCents + interest;
    const share = Math.floor(total / count);
    const installments = Array.from({ length: count }, (_, i) => ({
        n: i + 1,
        dueAt: start + (i + 1) * every * DAY,
        amount: i === count - 1 ? total - share * (count - 1) : share
    }));
    return { principal, rate, fee, weeks, count, every, feeCents, interest, total, gain: feeCents + interest, installments };
}

// Règles de sécurité (60 % des dépôts, 20 % par client) : simples avertissements
function riskOf(clientId, principalCents) {
    const loans = q.active.all();
    const outstanding = loans.reduce((s, l) => s + remainingOf(l), 0);
    const clientOut = loans.filter((l) => l.client_id === String(clientId)).reduce((s, l) => s + remainingOf(l), 0);
    const deposits = q.deposits.get().total || 0;
    const after = outstanding + principalCents;
    const ratio = deposits > 0 ? after / deposits : Infinity;
    const share = after > 0 ? (clientOut + principalCents) / after : 0;
    const warnings = [];
    if (ratio > 0.6) warnings.push(`Après ce crédit, la banque aurait prêté ${deposits ? Math.round(ratio * 100) : "∞"} % des dépôts (règle : 60 % au plus).`);
    if (loans.length >= 3 && share > 0.2) warnings.push(`Ce client représenterait ${Math.round(share * 100)} % des prêts en cours (règle : 20 % au plus).`);
    const black = blacklistOf(clientId);
    if (black) warnings.push(`Client sur la liste noire : ${black.reason || "mauvais payeur"}.`);
    return { deposits, outstanding, ratio: Number.isFinite(ratio) ? ratio : null, share, warnings };
}

/* ---------- État calculé d'un crédit ---------- */

function remainingOf(loan) {
    return Math.max(0, loan.total_due + loan.penalties - loan.paid);
}

function stateOf(loan, now = Date.now()) {
    const inst = q.inst.all(loan.id);
    const instPaid = inst.reduce((s, i) => s + i.paid, 0);
    const penaltiesDue = Math.max(0, loan.penalties - (loan.paid - instPaid));
    const unpaid = inst.filter((i) => i.paid < i.amount);
    const grace = RULES.graceHours * HOUR;
    const overdue = loan.status === "active" ? unpaid.filter((i) => now > i.due_at) : [];
    const late = overdue.filter((i) => now > i.due_at + grace);
    let computedPenalty = 0;
    if (!loan.penalties_frozen) {
        for (const i of late) {
            // Jours de retard commencés depuis la fin de la grâce, moins ceux déjà comptés
            // (pénalité appliquée ou jours gelés : penalty_until)
            const start = i.due_at + grace;
            const total = Math.ceil((now - start) / DAY);
            const counted = loan.penalty_until > start ? Math.ceil((loan.penalty_until - start) / DAY) : 0;
            const days = total - counted;
            if (days <= 0) continue;
            computedPenalty += Math.round((i.amount - i.paid) * RULES.penaltyPctPerDay / 100 * days);
        }
    }
    const lateDays = late.length ? Math.floor((now - late[0].due_at - grace) / DAY) + 1 : 0;
    const seizableAt = loan.reminder_at ? loan.reminder_at + RULES.seizureHours * HOUR : null;
    let health = loan.status === "active" ? "ok" : loan.status;
    if (loan.status === "active" && overdue.length) health = late.length ? "late" : "grace";
    const dueNow = overdue.reduce((s, i) => s + i.amount - i.paid, 0) + penaltiesDue;
    return {
        remaining: remainingOf(loan),
        installments: inst.map((i) => ({
            id: i.id, n: i.n, dueAt: i.due_at, amount: i.amount, paid: i.paid,
            state: i.paid >= i.amount ? "paid" : now > i.due_at + grace ? "late" : now > i.due_at ? "grace" : "waiting"
        })),
        next: unpaid[0] ? { n: unpaid[0].n, dueAt: unpaid[0].due_at, left: unpaid[0].amount - unpaid[0].paid } : null,
        penaltiesDue,
        computedPenalty,
        dueNow,
        lateDays,
        health,
        seizableAt,
        canSeize: loan.status === "active" && Boolean(loan.collateral) && seizableAt !== null && now >= seizableAt
    };
}

function view(loan, now = Date.now()) {
    if (!loan) return null;
    const account = loan.account_key.split(":")[0];
    const plan = { player: null, noir: "imperial", company: "pro", sovereign: "corporate" }[account];
    const st = stateOf(loan, now);
    return {
        id: loan.id,
        clientId: loan.client_id,
        clientName: playerName(loan.client_id),
        accountKey: loan.account_key,
        accountNumber: loan.account_number,
        product: loan.product,
        productLabel: productName(loan.product, plan || planOfNumber(loan.account_number)),
        title: loan.title,
        principal: loan.principal,
        rate: loan.rate_pct,
        fee: loan.fee_pct,
        weeks: loan.weeks,
        totalDue: loan.total_due,
        interest: loan.total_due - loan.principal - Math.round(loan.principal * loan.fee_pct / 100),
        feeCents: Math.round(loan.principal * loan.fee_pct / 100),
        paid: loan.paid,
        penalties: loan.penalties,
        penaltiesFrozen: Boolean(loan.penalties_frozen),
        collateral: loan.collateral,
        collateralValue: loan.collateral_value,
        clause: loan.clause,
        payeeAccount: loan.payee_account,
        payeeName: loan.payee_name,
        signed: Boolean(loan.signed),
        status: loan.status,
        statusLabel: STATUS_LABELS[loan.status] || loan.status,
        createdAt: loan.created_at,
        createdBy: loan.created_by,
        startedAt: loan.started_at,
        startedBy: loan.started_by,
        reminderAt: loan.reminder_at,
        closedAt: loan.closed_at,
        closedNote: loan.closed_note,
        ...st
    };
}

function planOfNumber(number) {
    const p = db.prepare("SELECT bank_plan FROM players WHERE account_number = ?").get(String(number));
    return p?.bank_plan === "premium" ? "premium" : "buckme";
}

function requireLoan(loanId) {
    const loan = q.loan.get(Number(loanId));
    if (!loan) throw new BankError("Crédit introuvable.");
    return loan;
}

function writeOp(loanId, type, amount, byName, note) {
    q.op.run(loanId, Date.now(), type, Math.round(amount) || 0, text(byName, 80), text(note, 200));
}

function opsOf(loanId) {
    return q.ops.all(Number(loanId)).map((o) => ({ id: o.id, at: o.at, type: o.type, label: OP_LABELS[o.type] || o.type, amount: o.amount, by: o.by_name, note: o.note }));
}

/* ---------- Création ---------- */

// draft = true : préparé par un conseiller, rien n'est versé (un banquier senior valide ensuite).
// Sinon le contrat doit être signé en RP (signed) et la somme part tout de suite.
function create({ clientId, accountKey, product, title, principal, rate, fee, weeks, count, every,
    collateral, collateralValue, clause, payeeAccount, signed, draft, byName }) {
    const id = String(clientId);
    checkNotBlacklisted(id, "un nouveau crédit");
    const account = borrowerAccounts(id).find((a) => a.key === String(accountKey));
    if (!account) throw new BankError("Ce compte ne peut pas emprunter (compte fermé ou introuvable).");
    const prod = PRODUCTS[product];
    if (!prod?.terms[account.plan]) throw new BankError("Ce produit n'existe pas pour ce compte.");
    const sim = simulate({ principal, rate, fee, weeks, count, every });
    const gage = text(collateral, 120);
    const gageValue = cents(collateralValue, "Valeur du bien", { allowZero: true });
    if (prod.collateral) {
        if (gage.length < 3) throw new BankError("Décris le bien mis en gage.");
        if (!gageValue) throw new BankError("Indique la valeur estimée du bien mis en gage.");
    }
    let payee = null;
    if (prod.payee && payeeAccount) {
        payee = bank.findAccount(payeeAccount);
        if (!payee) throw new BankError("Compte du vendeur introuvable.");
        if (payee.row.account_number === account.number) throw new BankError("Le vendeur ne peut pas être le client lui-même.");
    }
    if (!draft && !signed) throw new BankError("Le contrat doit être signé en RP par les deux parties avant de verser l'argent.");
    return transaction(() => {
        const info = q.insert.run(
            id, account.key, account.number, product, text(title, 60) || productName(product, account.plan),
            sim.principal, sim.rate, sim.fee, sim.weeks, sim.total, gage, gageValue, text(clause, 600),
            payee ? payee.row.account_number : "", payee ? payee.name : "", signed ? 1 : 0, "draft", Date.now(), text(byName, 80)
        );
        const loanId = Number(info.lastInsertRowid);
        sim.installments.forEach((i) => q.insertInst.run(loanId, i.n, i.dueAt, i.amount));
        // On garde le rythme choisi pour recalculer les dates au versement
        writeOp(loanId, "draft", sim.principal, byName, `${sim.count} échéance(s) tous les ${sim.every} j`);
        if (!draft) startLoan(loanId, { byName, every: sim.every });
        return q.loan.get(loanId);
    });
}

// Versement : le contrat devient actif, l'échéancier part d'aujourd'hui.
// À appeler dans une transaction.
function startLoan(loanId, { byName, every }) {
    const loan = requireLoan(loanId);
    if (loan.status !== "draft") throw new BankError("Ce crédit a déjà été versé.");
    checkNotBlacklisted(loan.client_id, "un nouveau crédit");
    const target = bank.findAccount(loan.payee_account || loan.account_number);
    if (!target) throw new BankError("Compte introuvable : le versement est impossible.");
    if (bank.closedError(target)) throw new BankError(bank.closedError(target));
    const problem = bank.ceilingError(target, loan.principal);
    if (problem) throw new BankError(problem);
    const now = Date.now();
    const inst = q.inst.all(loan.id);
    const gap = every || (inst.length > 1 ? Math.round((inst[1].due_at - inst[0].due_at) / DAY) : Math.max(1, Math.round((inst[0].due_at - loan.created_at) / DAY)));
    inst.forEach((i) => q.setInst.run(now + i.n * gap * DAY, i.amount, 0, i.id));
    bank.applyMovement(target, loan.principal, {
        type: "loan_out",
        label: loan.payee_account ? `${loan.title} · payé par la banque` : loan.title,
        counterpartName: "Banque Winchester",
        byName
    });
    vault.moveRaw(-loan.principal, `Crédit n°${loan.id} versé · ${playerName(loan.client_id)}`, byName);
    db.prepare("UPDATE bank_loans SET status = 'active', started_at = ?, started_by = ?, signed = 1 WHERE id = ?").run(now, text(byName, 80), loan.id);
    writeOp(loan.id, "start", loan.principal, byName, loan.payee_account ? `Versé au vendeur ${loan.payee_name}` : "Versé sur le compte du client");
    return q.loan.get(loan.id);
}

function validate(loanId, { signed, byName }) {
    if (!signed) throw new BankError("Le contrat doit être signé en RP par les deux parties avant de verser l'argent.");
    return transaction(() => startLoan(loanId, { byName }));
}

/* ---------- Remboursement ---------- */

// amountCents vide = ce qui est dû maintenant (échéances passées + pénalités), sinon la prochaine échéance
function repay(loanId, { amountCents, byName, note = "" }) {
    return transaction(() => {
        const loan = requireLoan(loanId);
        if (loan.status !== "active") throw new BankError("Ce crédit n'est pas en cours.");
        const st = stateOf(loan);
        let amount = amountCents ? Number(amountCents) : st.dueNow || st.next?.left || st.remaining;
        if (!Number.isSafeInteger(amount) || amount <= 0) throw new BankError("Montant invalide.");
        amount = Math.min(amount, st.remaining);
        const target = bank.findAccount(loan.account_number);
        if (!target) throw new BankError("Compte de l'emprunteur introuvable.");
        const balance = bank.balanceOf(target);
        if (balance < amount) {
            throw new BankError(`Solde insuffisant sur ${target.name} (${formatMoney(balance)}) pour prélever ${formatMoney(amount)}.`);
        }
        // Le remboursement passe même si le compte est gelé : la dette est prioritaire
        bank.applyMovement(target, -amount, { type: "loan_repay", label: `Remboursement · ${loan.title}`.slice(0, 80), counterpartName: "Banque Winchester", byName });
        vault.moveRaw(amount, `Crédit n°${loan.id} remboursé · ${playerName(loan.client_id)}`, byName);
        // D'abord les pénalités appliquées, puis les échéances dans l'ordre
        let left = Math.max(0, amount - st.penaltiesDue);
        for (const i of q.inst.all(loan.id)) {
            if (!left) break;
            const take = Math.min(left, i.amount - i.paid);
            if (take > 0) {
                q.setInst.run(i.due_at, i.amount, i.paid + take, i.id);
                left -= take;
            }
        }
        const paid = loan.paid + amount;
        db.prepare("UPDATE bank_loans SET paid = ? WHERE id = ?").run(paid, loan.id);
        writeOp(loan.id, "repay", amount, byName, note);
        const after = q.loan.get(loan.id);
        if (remainingOf(after) === 0) {
            db.prepare("UPDATE bank_loans SET status = 'paid', closed_at = ? WHERE id = ?").run(Date.now(), loan.id);
            writeOp(loan.id, "paid", 0, byName, "");
        }
        return { loan: q.loan.get(loan.id), amount };
    });
}

/* ---------- Retards ---------- */

// Applique la pénalité (celle calculée par le bot, ou un autre montant) et marque la mise en demeure.
// amountCents = 0 : mise en demeure seule.
function applyPenalty(loanId, { amountCents, byName, note = "" }) {
    return transaction(() => {
        const loan = requireLoan(loanId);
        if (loan.status !== "active") throw new BankError("Ce crédit n'est pas en cours.");
        const st = stateOf(loan);
        const amount = amountCents === undefined || amountCents === null ? st.computedPenalty : Number(amountCents);
        if (!Number.isSafeInteger(amount) || amount < 0) throw new BankError("Montant de pénalité invalide.");
        const now = Date.now();
        db.prepare("UPDATE bank_loans SET penalties = penalties + ?, penalty_until = ?, reminder_at = ? WHERE id = ?").run(amount, now, now, loan.id);
        if (amount) writeOp(loan.id, "penalty", amount, byName, note);
        writeOp(loan.id, "notice", 0, byName, `Saisie possible à partir du ${new Date(now + RULES.seizureHours * HOUR).toLocaleString("fr-FR", { timeZone: "Europe/Paris" })}`);
        return { loan: q.loan.get(loan.id), amount };
    });
}

function setPenaltiesFrozen(loanId, frozen, { byName, note = "" }) {
    const loan = requireLoan(loanId);
    if (loan.status !== "active") throw new BankError("Ce crédit n'est pas en cours.");
    // Au dégel, les jours gelés ne sont pas rattrapés
    db.prepare("UPDATE bank_loans SET penalties_frozen = ?, penalty_until = ? WHERE id = ?").run(frozen ? 1 : 0, Date.now(), loan.id);
    writeOp(loan.id, frozen ? "freeze" : "unfreeze", 0, byName, note);
    return q.loan.get(loan.id);
}

/* ---------- Modification du contrat ---------- */

// shiftDays : décale les échéances non payées ; remaining : nouveau reste à payer (dollars),
// réparti sur les échéances non payées ; collateral / collateralValue / clause : remplacés si donnés.
function edit(loanId, { shiftDays, remaining, collateral, collateralValue, clause, byName, note = "" }) {
    return transaction(() => {
        const loan = requireLoan(loanId);
        if (!["active", "draft"].includes(loan.status)) throw new BankError("Ce crédit est terminé : il ne se modifie plus.");
        const changes = [];
        const inst = q.inst.all(loan.id);
        const shift = shiftDays ? int(Number(shiftDays), "Décalage", -60, 60) : 0;
        if (shift) {
            for (const i of inst) if (i.paid < i.amount) q.setInst.run(i.due_at + shift * DAY, i.amount, i.paid, i.id);
            changes.push(`échéances décalées de ${shift} j`);
        }
        if (remaining !== undefined && remaining !== null && remaining !== "") {
            const target = cents(remaining, "Reste à payer");
            const st = stateOf(loan);
            const current = st.remaining - st.penaltiesDue; // les pénalités ne bougent pas ici
            const delta = target - current;
            if (delta) {
                const open = q.inst.all(loan.id).filter((i) => i.paid < i.amount);
                if (!open.length) throw new BankError("Plus aucune échéance à modifier.");
                const per = Math.trunc(delta / open.length);
                open.forEach((i, idx) => {
                    const add = idx === open.length - 1 ? delta - per * (open.length - 1) : per;
                    const amount = i.amount + add;
                    if (amount < i.paid) throw new BankError("Ce montant est plus bas que ce qui a déjà été payé.");
                    q.setInst.run(i.due_at, amount, i.paid, i.id);
                });
                db.prepare("UPDATE bank_loans SET total_due = total_due + ? WHERE id = ?").run(delta, loan.id);
                changes.push(`reste à payer ${formatMoney(current)} → ${formatMoney(target)}`);
            }
        }
        if (collateral !== undefined && text(collateral, 120) !== loan.collateral) {
            db.prepare("UPDATE bank_loans SET collateral = ? WHERE id = ?").run(text(collateral, 120), loan.id);
            changes.push(`garantie : ${text(collateral, 120) || "aucune"}`);
        }
        if (collateralValue !== undefined && collateralValue !== null && collateralValue !== "") {
            const v = cents(collateralValue, "Valeur du bien", { allowZero: true });
            if (v !== loan.collateral_value) {
                db.prepare("UPDATE bank_loans SET collateral_value = ? WHERE id = ?").run(v, loan.id);
                changes.push(`valeur du bien ${formatMoney(v)}`);
            }
        }
        if (clause !== undefined && text(clause, 600) !== loan.clause) {
            db.prepare("UPDATE bank_loans SET clause = ? WHERE id = ?").run(text(clause, 600), loan.id);
            changes.push("clause modifiée");
        }
        if (!changes.length) throw new BankError("Rien n'a changé.");
        writeOp(loan.id, "edit", 0, byName, [changes.join(" · "), note].filter(Boolean).join(" — "));
        const after = q.loan.get(loan.id);
        if (after.status === "active" && remainingOf(after) === 0) {
            db.prepare("UPDATE bank_loans SET status = 'paid', closed_at = ? WHERE id = ?").run(Date.now(), loan.id);
            writeOp(loan.id, "paid", 0, byName, "");
        }
        return { loan: q.loan.get(loan.id), changes };
    });
}

/* ---------- Fin d'un crédit ---------- */

// Brouillon : supprimé de la liste. En cours : dette remise (accord RP), motif obligatoire.
function cancel(loanId, { byName, note = "" }) {
    const loan = requireLoan(loanId);
    if (!["draft", "active"].includes(loan.status)) throw new BankError("Ce crédit est déjà terminé.");
    const remaining = remainingOf(loan);
    db.prepare("UPDATE bank_loans SET status = 'cancelled', closed_at = ?, closed_note = ? WHERE id = ?").run(Date.now(), text(note, 200), loan.id);
    writeOp(loan.id, loan.status === "draft" ? "cancel" : "remit", loan.status === "draft" ? 0 : remaining, byName, note);
    return { loan: q.loan.get(loan.id), remaining: loan.status === "draft" ? 0 : remaining };
}

// Saisie : le bien en gage passe à la Banque Winchester, la dette restante est soldée par le bien,
// le client part sur la liste noire. Renvoie l'avis officiel prêt à publier.
function seize(loanId, { byName, note = "", force = false }) {
    return transaction(() => {
        const loan = requireLoan(loanId);
        if (loan.status !== "active") throw new BankError("Ce crédit n'est pas en cours.");
        if (!loan.collateral) throw new BankError("Ce crédit n'a pas de bien en garantie : utilise « Remettre la dette » puis la liste noire.");
        const st = stateOf(loan);
        if (!st.canSeize && !force) {
            throw new BankError(st.seizableAt
                ? `La saisie est possible à partir du ${new Date(st.seizableAt).toLocaleString("fr-FR", { timeZone: "Europe/Paris" })} (72 h après la mise en demeure).`
                : "Il faut d'abord envoyer la mise en demeure (72 h avant la saisie).");
        }
        const now = Date.now();
        db.prepare("UPDATE bank_loans SET status = 'seized', closed_at = ?, closed_note = ? WHERE id = ?").run(now, text(note, 200), loan.id);
        writeOp(loan.id, "seize", st.remaining, byName, note);
        setBlacklisted(loan.client_id, true, { reason: `Saisie du crédit n°${loan.id}`, byName });
        const date = new Date(now).toLocaleDateString("fr-FR", { timeZone: "Europe/Paris", day: "numeric", month: "long", year: "numeric" });
        const notice = [
            "AVIS OFFICIEL DE SAISIE — BANQUE WINCHESTER",
            "",
            `Par le présent avis, la Banque Winchester informe que ${playerName(loan.client_id)} n'a pas honoré le contrat de crédit n°${loan.id} (« ${loan.title} »), malgré la mise en demeure du ${new Date(loan.reminder_at || now).toLocaleDateString("fr-FR", { timeZone: "Europe/Paris" })}.`,
            "",
            `Le bien donné en garantie, « ${loan.collateral} » (valeur estimée ${formatMoney(loan.collateral_value)}), devient la propriété de la Banque Winchester à compter du ${date}.`,
            `Dette restante soldée par cette saisie : ${formatMoney(st.remaining)}.`,
            `${playerName(loan.client_id)} est inscrit(e) sur la liste noire de la banque.`,
            "",
            `Fait le ${date}, pour la Banque Winchester, ${byName}.`
        ].join("\n");
        return { loan: q.loan.get(loan.id), notice, remaining: st.remaining };
    });
}

/* ---------- Lecture ---------- */

function loansOf(clientId) {
    const id = String(clientId);
    // Les annulés récents (30 j) restent visibles pour comprendre l'historique
    return q.ofClient.all(id, id, Date.now() - 30 * DAY).map((l) => view(l));
}

// filter : current (préparés + en cours) | late | draft | closed | all
function listLoans(filter = "current") {
    const statuses = {
        current: ["draft", "active"], late: ["active"], draft: ["draft"],
        closed: ["paid", "seized", "cancelled"], all: ["draft", "active", "paid", "seized", "cancelled"]
    }[filter] || ["draft", "active"];
    let rows = q.byStatus.all(JSON.stringify(statuses)).map((l) => view(l));
    if (filter === "late") rows = rows.filter((l) => l.health === "late" || l.health === "grace");
    return rows;
}

function detail(loanId) {
    const loan = view(requireLoan(loanId));
    return { ...loan, ops: opsOf(loan.id) };
}

// Chiffres pour le tableau de bord
function summary() {
    const active = q.active.all().map((l) => view(l));
    return {
        active: active.length,
        late: active.filter((l) => l.health === "late").length,
        grace: active.filter((l) => l.health === "grace").length,
        seizable: active.filter((l) => l.canSeize).length,
        outstanding: active.reduce((s, l) => s + l.remaining, 0),
        drafts: db.prepare("SELECT COUNT(*) AS n FROM bank_loans WHERE status = 'draft'").get().n,
        blacklist: db.prepare("SELECT COUNT(*) AS n FROM bank_blacklist").get().n,
        deposits: q.deposits.get().total || 0
    };
}

module.exports = {
    RULES,
    PRODUCTS,
    STATUS_LABELS,
    borrowerAccounts,
    productsFor,
    productName,
    simulate,
    riskOf,
    create,
    validate,
    repay,
    applyPenalty,
    setPenaltiesFrozen,
    edit,
    cancel,
    seize,
    loansOf,
    listLoans,
    detail,
    summary,
    view,
    requireLoan,
    blacklistOf,
    checkNotBlacklisted,
    setBlacklisted,
    listBlacklist
};
