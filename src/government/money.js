// =========================================
// GOUVERNEMENT — l'argent public
// -----------------------------------------
// Le trésor est la caisse de l'entreprise « gouvernement » (farm_funds, src/farm/invoices.js).
//   Taxe      : un pourcentage de chaque facture PAYÉE à une entreprise, pris dans sa caisse. Le client ne
//               paie rien de plus. Police, hôpital, banque et gouvernement ne la paient pas.
//               Le Trésor règle le taux (une fois par 24 h), sous le maximum fixé par le staff.
//   Impôt     : un pourcentage du salaire des habitants (PNJ, src/npc/life.js), retenu chaque jour.
//   Budgets   : versés chaque semaine à la police et à l'hôpital, plus des versements à la main.
//   Salaires  : un montant par poste, versé chaque semaine à tous les membres le même jour.
// Trésor trop bas : le versement attend, puis part dès qu'il y a assez. Les semaines ratées ne se cumulent pas.
// Tout le monde voit le bilan des 30 derniers jours (accounts).
// Montants reçus en dollars, gardés en centimes dans le journal.
// =========================================

const { db, transaction } = require("../database/db");
const bank = require("../economy/bank");
const company = require("../company/company");
const invoices = require("../farm/invoices");
const hospitalFunds = require("../hospital/finance");
const gov = require("./government");
const news = require("./news");
const permits = require("./permits");
const npcFund = require("../npc/fund");
const npcFirms = require("../npc/firms");

const { CompanyError } = company;
const DAY = 24 * 3600_000;
const WEEK = 7 * DAY;
const TAX_DEFAULT = 5;          // %
const TAX_MAX_DEFAULT = 15;     // %, réglé par le staff
const TAX_LIMIT = 30;           // % : le staff ne peut pas mettre plus
const BUDGET_MAX = 5_000_000;   // $ par semaine ou par versement
const SALARY_MAX = 25_000;      // $ par semaine et par membre
const SWEEP_MS = 10 * 60_000;
const INCOME_DEFAULT = 5;       // % du salaire des habitants
const INCOME_MAX = 20;
const CITIZENS = "citizens";
const SERVICES = [{ sector: "police", label: "Police" }, { sector: "hospital", label: "Hôpital" }, { sector: "justice", label: "Justice" }, { sector: CITIZENS, label: "Aides aux habitants" }];

db.exec(`
    CREATE TABLE IF NOT EXISTS gov_settings (
        key   TEXT PRIMARY KEY,          -- tax | tax_at | tax_max | payday
        value INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS gov_budgets (
        sector  TEXT PRIMARY KEY,
        weekly  INTEGER NOT NULL DEFAULT 0,   -- $
        paid_at INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS gov_salaries (
        post   TEXT PRIMARY KEY,
        weekly INTEGER NOT NULL DEFAULT 0     -- $
    );
`);

const get = (key, fallback) => db.prepare("SELECT value FROM gov_settings WHERE key = ?").get(key)?.value ?? fallback;
const set = (key, value) => db.prepare("INSERT INTO gov_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, value);
const usd = (dollars) => bank.formatMoney(dollars * 100);

function whole(value, max, what) {
    const n = value === "" || value === null || value === undefined ? NaN : Number(value);
    if (!Number.isInteger(n) || n < 0 || n > max) throw new CompanyError(`${what} : nombre entier entre 0 et ${max.toLocaleString("fr-FR")}.`);
    return n;
}

/* ---------- Taxe ---------- */

const taxMax = () => get("tax_max", TAX_MAX_DEFAULT);
const taxRate = () => Math.min(get("tax", TAX_DEFAULT), taxMax());
// Taux que paie cette entreprise (0 : pas de gouvernement, ou service public)
const rateFor = (c) => (permits.concerns(c) && gov.theCompany() ? taxRate() : 0);

// Appelée par invoices.pay, dans sa transaction, une fois l'argent en caisse. move : la caisse de l'entreprise
function collectRaw(c, invoiceId, total, move) {
    const rate = rateFor(c);
    const tax = Math.floor((total * rate) / 100);
    if (tax <= 0) return 0;
    move(c.id, -tax, "tax", `Taxe de l'État (${rate} %), facture n° ${invoiceId}`, "");
    invoices.moveFunds(gov.theCompany().id, tax, "tax", `Taxe · ${c.name}`, "");
    return tax;
}

// La même taxe sur les achats des PNJ (src/npc/life.js) : une ligne par soirée dans les deux journaux
function collectDailyRaw(c, total, now) {
    const rate = rateFor(c);
    const tax = Math.floor((total * rate) / 100);
    if (tax <= 0) return 0;
    invoices.moveDaily(c.id, -tax, "tax", `Taxe de l'État (${rate} %), achats des habitants`, now);
    invoices.moveDaily(gov.theCompany().id, tax, "tax", `Taxe · ${c.name}, achats des habitants`, now);
    return tax;
}

function setTax({ actorId, rate, now = Date.now() }) {
    const a = gov.requireMember(actorId, "manage");
    const n = whole(rate, taxMax(), "Taxe (%)");
    const old = taxRate();
    if (n === old) throw new CompanyError(`La taxe est déjà à ${n} %.`);
    const wait = get("tax_at", 0) + DAY - now;
    if (wait > 0) throw new CompanyError(`La taxe ne change qu'une fois par 24 heures : encore ${Math.ceil(wait / 3600_000)} h.`);
    transaction(() => {
        set("tax", n);
        set("tax_at", now);
        company.log(a.company.id, "tax", { actorId, note: `Taxe : ${old} % → ${n} %` });
        news.addRaw({ kind: "tax", title: `Taxe des entreprises : ${n} %`, body: `Elle passe de ${old} % à ${n} % de chaque facture payée. Les prix pour les clients ne changent pas.`, authorId: actorId });
    });
    return { old, rate: n };
}

function setTaxMax({ max }) {
    const n = whole(max, TAX_LIMIT, "Taxe maximum (%)");
    const old = taxMax();
    set("tax_max", n);
    if (get("tax", TAX_DEFAULT) > n) set("tax", n);     // sinon elle remonterait avec le maximum
    return { old, max: n };
}

/* ---------- Impôt sur le revenu des habitants (PNJ) ---------- */

const incomeRate = () => (gov.theCompany() ? get("income", INCOME_DEFAULT) : 0);
const incomeTaxOf = (cents) => Math.floor((cents * incomeRate()) / 100);
const collectIncomeRaw = (cents, now) => invoices.moveDaily(gov.theCompany().id, cents, "tax", "Impôt sur le revenu des habitants", now);

function setIncome({ actorId, rate, now = Date.now() }) {
    const a = gov.requireMember(actorId, "manage");
    const n = whole(rate, INCOME_MAX, "Impôt des habitants (%)");
    const old = get("income", INCOME_DEFAULT);
    if (n === old) throw new CompanyError(`L'impôt est déjà à ${n} %.`);
    const wait = get("income_at", 0) + DAY - now;
    if (wait > 0) throw new CompanyError(`L'impôt ne change qu'une fois par 24 heures : encore ${Math.ceil(wait / 3600_000)} h.`);
    transaction(() => {
        set("income", n);
        set("income_at", now);
        company.log(a.company.id, "tax", { actorId, note: `Impôt des habitants : ${old} % → ${n} %` });
    });
    return { old, rate: n };
}

/* ---------- Budgets ---------- */

const serviceOf = (sector) => SERVICES.find((s) => s.sector === sector);
// Les habitants ne sont pas une entreprise : leur aide va directement aux PNJ
const targetOf = (sector) => sector === CITIZENS ? { id: 0, name: "Habitants de Leonida", sector: CITIZENS, boss_id: null } : db.prepare("SELECT * FROM rp_companies WHERE sector = ? ORDER BY id LIMIT 1").get(sector) || null;

function requireService(sector) {
    const s = serviceOf(String(sector));
    if (!s) throw new CompanyError("Choisis la police, l'hôpital, la justice ou les habitants.");
    const c = targetOf(s.sector);
    if (!c) throw new CompanyError(`${s.label} : ce service n'existe pas encore en ville.`);
    return c;
}

function giveRaw(state, c, cents, kind, label, actorId) {
    invoices.moveFunds(state.id, -cents, kind, `${label} · ${c.name}`, actorId);
    if (c.sector === CITIZENS) return npcFund.reliefRaw(cents);
    const move = c.sector === "hospital" ? hospitalFunds.moveRaw : invoices.moveFunds;
    move(c.id, cents, "state", `${label} du gouvernement`, actorId);
}

function setBudget({ actorId, sector, weekly }) {
    const a = gov.requireMember(actorId, "manage");
    const c = requireService(sector);
    const n = whole(weekly, BUDGET_MAX, "Budget ($ par semaine)");
    db.prepare("INSERT INTO gov_budgets (sector, weekly) VALUES (?, ?) ON CONFLICT(sector) DO UPDATE SET weekly = excluded.weekly").run(c.sector, n);
    company.log(a.company.id, "budget", { actorId, note: `${c.name} : ${usd(n)} par semaine` });
    sweep();
    return { name: c.name, weekly: n };
}

function grant({ actorId, sector, amount, reason }) {
    const a = gov.requireMember(actorId, "manage");
    const c = requireService(sector);
    const n = whole(amount, BUDGET_MAX, "Montant ($)");
    if (!n) throw new CompanyError("Indique un montant.");
    const text = String(reason ?? "").replace(/\s+/g, " ").trim().slice(0, 80);
    if (text.length < 3) throw new CompanyError("Indique le motif.");
    transaction(() => {
        giveRaw(a.company, c, n * 100, "subsidy", `Versement (${text})`, actorId);
        company.log(a.company.id, "budget", { actorId, note: `${usd(n)} à ${c.name} : ${text}` });
    });
    return { id: c.id, bossId: c.boss_id, name: c.name, amount: n, reason: text };
}

// Aide à une entreprise de PNJ en difficulté (src/npc/firms.js)
function helpFirm({ actorId, id, amount }) {
    const a = gov.requireMember(actorId, "manage");
    return transaction(() => {
        const out = npcFirms.helpRaw({ id, dollars: amount, Refusal: CompanyError, takeRaw: (cents, name) => invoices.moveFunds(a.company.id, -cents, "subsidy", `Aide à ${name}`, actorId) });
        company.log(a.company.id, "budget", { actorId, note: `${out.amount} à ${out.name}, en difficulté` });
        return out;
    });
}

/* ---------- Salaires ---------- */

const salaryOf = (post) => db.prepare("SELECT weekly FROM gov_salaries WHERE post = ?").get(post)?.weekly || 0;

function setSalary({ actorId, post, weekly }) {
    const a = gov.requireMember(actorId, "manage");
    const p = gov.POSTS.find((x) => x.id === String(post));
    if (!p) throw new CompanyError("Ce poste n'existe pas.");
    const n = whole(weekly, SALARY_MAX, "Salaire ($ par semaine)");
    db.prepare("INSERT INTO gov_salaries (post, weekly) VALUES (?, ?) ON CONFLICT(post) DO UPDATE SET weekly = excluded.weekly").run(p.id, n);
    if (n && !get("payday", 0)) set("payday", Date.now() + WEEK);    // la première paie, dans une semaine
    company.log(a.company.id, "salary", { actorId, note: `${p.label} : ${usd(n)} par semaine` });
    return { label: p.label, weekly: n };
}

// Un membre sans compte Buckme ouvert, ou au plafond, n'est pas payé : l'argent reste au trésor
function payees() {
    return gov.team().map((m) => ({ ...m, cents: salaryOf(m.post) * 100 })).filter((m) => m.cents > 0).map((m) => {
        const row = bank.getPlayer(m.id);
        const target = row?.buckme_unlocked ? { kind: "player", row } : null;
        return target && !bank.frozenError(target) && !bank.ceilingError(target, m.cents) ? { ...m, target } : null;
    }).filter(Boolean);
}

/* ---------- Versements de la semaine ---------- */

function sweep(now = Date.now()) {
    const state = gov.theCompany();
    if (!state) return;
    for (const b of db.prepare("SELECT * FROM gov_budgets WHERE weekly > 0 AND paid_at <= ?").all(now - WEEK)) {
        const c = targetOf(b.sector);
        if (!c || invoices.balanceOf(state.id) < b.weekly * 100) continue;
        transaction(() => {
            giveRaw(state, c, b.weekly * 100, "budget", "Budget de la semaine", "");
            db.prepare("UPDATE gov_budgets SET paid_at = ? WHERE sector = ?").run(now, b.sector);
        });
    }
    const payday = get("payday", 0);
    if (!payday || payday > now) return;
    const list = payees();
    const total = list.reduce((s, m) => s + m.cents, 0);
    if (invoices.balanceOf(state.id) < total) return;
    transaction(() => {
        for (const m of list) {
            invoices.moveFunds(state.id, -m.cents, "salary", `Salaire · ${m.name} (${m.label})`, "");
            bank.applyMovement(m.target, m.cents, { type: "payroll_in", label: `Salaire · ${state.name}`, counterpartName: state.name, note: m.label });
        }
        set("payday", now + WEEK);
    });
}

function startSweep() {
    const timer = setInterval(() => {
        try {
            sweep();
        } catch (error) {
            console.error("❌ Gouvernement : versements impossibles :", error);
        }
    }, SWEEP_MS);
    timer.unref?.();
    return timer;
}

/* ---------- Ce qu'on affiche ---------- */

const LINES = [
    { id: "tax", label: "Taxes et impôts" }, { id: "other_in", label: "Autres recettes" },
    { id: "budget", label: "Police, hôpital, justice et aides aux habitants" }, { id: "salary", label: "Salaires du gouvernement" }, { id: "other_out", label: "Commandes et autres dépenses" }
];
const lineOf = (r) => (r.kind === "tax" ? "tax" : r.kind === "budget" || r.kind === "subsidy" ? "budget" : r.kind === "salary" ? "salary" : r.sign > 0 ? "other_in" : "other_out");

// Bilan public. Le capital de départ (« grant ») n'est pas une recette
function accounts(now = Date.now()) {
    const state = gov.theCompany();
    if (!state) return null;
    const sums = Object.fromEntries(LINES.map((l) => [l.id, 0]));
    for (const r of db.prepare(`SELECT kind, amount > 0 AS sign, SUM(amount) AS total FROM farm_ledger
        WHERE company_id = ? AND at > ? AND kind != 'grant' GROUP BY kind, amount > 0`).all(state.id, now - 30 * DAY)) sums[lineOf(r)] += r.total;
    const lines = LINES.map((l) => ({ ...l, amount: sums[l.id] })).filter((l) => l.amount);
    const sum = (test) => lines.filter(test).reduce((s, l) => s + l.amount, 0);
    return { tax: taxRate(), income_tax: incomeRate(), balance: invoices.balanceOf(state.id), days: 30, income: sum((l) => l.amount > 0), spent: -sum((l) => l.amount < 0), lines };
}

// Trésor de la tablette (droit « manage »)
function treasury(actorId, now = Date.now()) {
    const base = gov.treasury(actorId);
    const budgets = new Map(db.prepare("SELECT * FROM gov_budgets").all().map((b) => [b.sector, b]));
    const next = (at) => (at > now ? at : null);     // null : dû, en attente d'argent
    return {
        ...base, accounts: accounts(now),
        tax: { rate: taxRate(), max: taxMax(), changeAt: next(get("tax_at", 0) + DAY) },
        incomeTax: { rate: incomeRate(), max: INCOME_MAX, changeAt: next(get("income_at", 0) + DAY) },
        budgets: SERVICES.map((s) => {
            const b = budgets.get(s.sector);
            return { sector: s.sector, label: s.label, company: targetOf(s.sector)?.name || null, weekly: b?.weekly || 0, nextAt: b?.weekly ? next(b.paid_at + WEEK) : null };
        }),
        firm: npcFirms.publicView(), budgetMax: BUDGET_MAX, salaryMax: SALARY_MAX, payday: next(get("payday", 0)),
        salaries: gov.POSTS.map((p) => ({ post: p.id, label: p.label, weekly: salaryOf(p.id) }))
    };
}

const staffSettings = () => [{ id: "taxMax", label: "Taxe maximum (%)", value: taxMax(), min: 0, max: TAX_LIMIT, default: TAX_MAX_DEFAULT }];

module.exports = { WEEK, taxRate, rateFor, collectRaw, collectDailyRaw, incomeRate, incomeTaxOf, collectIncomeRaw, setIncome, setTax, setTaxMax, setBudget, grant, helpFirm, setSalary, sweep, startSweep, accounts, treasury, staffSettings };
