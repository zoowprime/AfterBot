// =========================================
// CATÉGORIE BANQUE — PILOTAGE
// -----------------------------------------
// Ce que le bot calcule pour aider la direction, sans jamais décider à sa place :
//   - Score Buck (0 à 1000) de chaque client, modifiable avec un motif ;
//   - capacité d'emprunt conseillée ;
//   - diagnostic de la banque (règles 60 % des dépôts / 20 % par client, retards, revenus) ;
//   - alertes de mouvements suspects (à examiner, ou à classer) ;
//   - mode crise (plus de nouveaux crédits ni de tirages sans un Directeur) ;
//   - taux conseillés selon la santé de la banque et le score du client.
// La banque n'a pas de coffre à elle : un crédit crée de l'argent, les frais et
// remboursements en retirent. Le diagnostic compare donc les prêts aux dépôts.
// =========================================

const { db } = require("../database/db");
const bank = require("./bank");
const loans = require("./bankLoans");

const { BankError, formatMoney, fullName } = bank;

const DAY = 86_400_000;
const HOUR = 3_600_000;

// Poids du Score Buck (total 100)
const WEIGHTS = { punctuality: 40, balance: 25, seniority: 15, volume: 10, incidents: 10 };

const DEFAULTS = {
    bigMovement: 250_000_00, // un seul mouvement à partir de ce montant
    fanInCount: 5, // reçu de N personnes différentes en 24 h
    passThrough: 50_000_00, // argent reçu puis reparti en moins de 2 h
    atmCount: 3, // dépôts ATM en 24 h…
    atmTotal: 100_000_00 // … pour au moins ce total
};

// Opérations de la banque elle-même : jamais « suspectes »
const INTERNAL = new Set([
    "loan_out", "loan_repay", "bank_fee", "savings_interest", "savings_deposit", "savings_withdrawal",
    "escrow_hold", "escrow_release", "escrow_refund", "credit_line", "credit_line_repay", "payroll_in", "payroll_out"
]);

const q = {
    getSetting: db.prepare("SELECT value FROM bank_settings WHERE key = ?"),
    setSetting: db.prepare(`
        INSERT INTO bank_settings (key, value, updated_at, updated_by) VALUES (?, ?, ?, ?)
        ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at, updated_by = excluded.updated_by`),
    delSetting: db.prepare("DELETE FROM bank_settings WHERE key = ?"),
    loansOfClient: db.prepare("SELECT * FROM bank_loans WHERE client_id = ? AND status IN ('active', 'paid', 'seized')"),
    numbersOf: db.prepare(`
        SELECT p.account_number AS player, i.account_number AS noir FROM players p
        LEFT JOIN imperial_clients i ON i.discord_id = p.discord_id WHERE p.discord_id = ?`),
    txSince: db.prepare(`
        SELECT COUNT(*) AS n, AVG(balance_after) AS avg_balance FROM transactions
        WHERE account_number IN (?, ?) AND wallet != 'savings' AND at > ?`),
    incomeSince: db.prepare(`
        SELECT COALESCE(SUM(amount), 0) AS total FROM transactions
        WHERE account_number IN (?, ?) AND amount > 0 AND type NOT IN ('loan_out', 'savings_deposit', 'credit_line') AND at > ?`),
    recentTx: db.prepare("SELECT * FROM transactions WHERE at > ? ORDER BY at"),
    fees: db.prepare("SELECT COALESCE(-SUM(amount), 0) AS total FROM transactions WHERE type = 'bank_fee' AND at > ?"),
    closedLoans: db.prepare("SELECT * FROM bank_loans WHERE status = 'paid' AND closed_at > ?"),
    escrowFees: db.prepare("SELECT COALESCE(SUM(amount * fee_pct / 100), 0) AS total FROM bank_escrows WHERE status = 'released' AND closed_at > ?"),
    players: db.prepare("SELECT discord_id FROM players WHERE buckme_unlocked = 1 UNION SELECT discord_id FROM imperial_clients WHERE status = 'active'")
};

/* ---------- Réglages ---------- */

function setting(key, fallback) {
    try {
        return JSON.parse(q.getSetting.get(key)?.value || "null") ?? fallback;
    } catch {
        return fallback;
    }
}

function saveSetting(key, value, by = "") {
    q.setSetting.run(key, JSON.stringify(value), Date.now(), String(by));
}

function thresholds() {
    return { ...DEFAULTS, ...setting("pilot_thresholds", {}) };
}

const clamp = (n) => Math.max(0, Math.min(1, n));

/* ---------- Score Buck ---------- */

function scoreParts(discordId, now = Date.now()) {
    const id = String(discordId);
    const p = bank.getPlayer(id);
    if (!p) throw new BankError("Client introuvable.");
    const nums = q.numbersOf.get(id) || {};
    const accounts = [nums.player || "", nums.noir || ""];

    // Ponctualité : chaque crédit compte (soldé à l'heure 1, retard passé 0,6, en retard 0,3, saisi 0)
    const history = q.loansOfClient.all(id).map((l) => loans.view(l, now));
    const punctualityValues = history.map((l) => {
        if (l.status === "seized") return 0;
        if (l.health === "late") return 0.3;
        if (l.penalties > 0 || l.health === "grace") return 0.6;
        return 1;
    });
    const punctuality = punctualityValues.length ? punctualityValues.reduce((s, v) => s + v, 0) / punctualityValues.length : 0.6;

    // Solde moyen sur 30 jours (ou solde actuel sans opérations) : 1 M$ et plus = plein
    const tx = q.txSince.get(accounts[0], accounts[1], now - 30 * DAY);
    const imperialBalance = db.prepare("SELECT balance FROM imperial_clients WHERE discord_id = ?").get(id)?.balance || 0;
    const avg = tx.n ? Math.max(tx.avg_balance || 0, 0) : p.current_balance + imperialBalance;
    const avgWithSavings = avg + p.savings_balance;
    const balance = clamp(Math.log10(avgWithSavings / 100 + 1) / 6);

    // Ancienneté : 90 jours = plein
    const days = Math.max(0, (now - p.created_at) / DAY);
    const seniority = clamp(days / 90);

    // Volume : 60 opérations en 30 jours = plein
    const volume = clamp(tx.n / 60);

    // Incidents : liste noire 0, compte gelé 0,4
    const black = loans.blacklistOf(id);
    const incidents = black ? 0 : p.frozen_at ? 0.4 : 1;

    const parts = { punctuality, balance, seniority, volume, incidents };
    const computed = Math.round(Object.entries(WEIGHTS).reduce((s, [k, w]) => s + parts[k] * w * 10, 0));
    return {
        parts,
        details: {
            loans: history.length,
            averageBalance: avgWithSavings,
            days: Math.floor(days),
            operations: tx.n,
            blacklisted: Boolean(black),
            frozen: Boolean(p.frozen_at)
        },
        computed
    };
}

function grade(score) {
    if (score >= 850) return { letter: "A+", label: "Excellent", tone: "is-good" };
    if (score >= 700) return { letter: "A", label: "Très bon", tone: "is-good" };
    if (score >= 550) return { letter: "B", label: "Correct", tone: "" };
    if (score >= 400) return { letter: "C", label: "Fragile", tone: "is-warn" };
    return { letter: "D", label: "À risque", tone: "is-danger" };
}

function scoreOf(discordId, now = Date.now()) {
    const s = scoreParts(discordId, now);
    const override = setting(`score:${discordId}`, null);
    const value = override ? override.value : s.computed;
    return { ...s, weights: WEIGHTS, override, value, grade: grade(value) };
}

function setScoreOverride(discordId, { value, note, byName }) {
    const id = String(discordId);
    if (!bank.getPlayer(id)) throw new BankError("Client introuvable.");
    if (value === null || value === undefined || value === "") {
        q.delSetting.run(`score:${id}`);
        return scoreOf(id);
    }
    const n = Math.round(Number(value));
    if (!Number.isFinite(n) || n < 0 || n > 1000) throw new BankError("Le score va de 0 à 1000.");
    const motif = String(note || "").trim().slice(0, 200);
    if (motif.length < 3) throw new BankError("Indique pourquoi tu modifies le score.");
    saveSetting(`score:${id}`, { value: n, note: motif, by: byName, at: Date.now() }, byName);
    return scoreOf(id);
}

/* ---------- Capacité d'emprunt ---------- */

function capacityOf(discordId, now = Date.now()) {
    const id = String(discordId);
    const score = scoreOf(id, now);
    const nums = q.numbersOf.get(id) || {};
    const income4w = q.incomeSince.get(nums.player || "", nums.noir || "", now - 28 * DAY).total;
    const weeklyIncome = Math.round(income4w / 4);
    const outstanding = loans.loansOf(id).filter((l) => l.status === "active").reduce((s, l) => s + l.remaining, 0);
    const factor = score.value >= 800 ? 1 : score.value >= 600 ? 0.75 : score.value >= 400 ? 0.5 : 0.25;
    const reasons = [];
    // Revenus : 4 semaines de rentrées × facteur du score
    let capacity = Math.round(weeklyIncome * 4 * factor) - outstanding;
    reasons.push(`Rentrées moyennes ${formatMoney(weeklyIncome)} par semaine × 4 × ${String(factor).replace(".", ",")} (score ${score.value}).`);
    if (outstanding) reasons.push(`Moins ${formatMoney(outstanding)} encore dus sur ses crédits.`);
    // Règles de la banque : 60 % des dépôts au total, 20 % par client
    const sum = loans.summary();
    const bankRoom = Math.max(0, Math.round(sum.deposits * 0.6) - sum.outstanding);
    const clientRoom = Math.max(0, Math.round((sum.outstanding + bankRoom) * 0.2) - outstanding);
    if (capacity > bankRoom) {
        capacity = bankRoom;
        reasons.push(`Limitée par la règle des 60 % : la banque peut encore prêter ${formatMoney(bankRoom)}.`);
    }
    if (sum.active >= 3 && capacity > clientRoom) {
        capacity = clientRoom;
        reasons.push(`Limitée par la règle des 20 % par client (${formatMoney(clientRoom)}).`);
    }
    if (score.details.blacklisted) {
        capacity = 0;
        reasons.push("Client sur la liste noire : aucun nouveau crédit.");
    }
    return { capacity: Math.max(0, capacity), weeklyIncome, outstanding, factor, reasons };
}

/* ---------- Mode crise ---------- */

function crisis() {
    return setting("crisis", { on: false });
}

function setCrisis(on, { note, byName }) {
    const motif = String(note || "").trim().slice(0, 200);
    if (motif.length < 3) throw new BankError("Indique pourquoi tu changes le mode crise.");
    const value = { on: Boolean(on), at: Date.now(), by: byName, note: motif };
    saveSetting("crisis", value, byName);
    return value;
}

// Appelé avant de verser un crédit ou un tirage de trésorerie
function checkCrisis(actor, what) {
    if (!crisis().on) return;
    if (actor.access?.can?.plans) return; // Directeur et staff
    throw new BankError(`Mode crise actif : ${what} demande l'accord d'un Directeur.`);
}

/* ---------- Diagnostic ---------- */

function diagnostic(now = Date.now()) {
    const sum = loans.summary();
    const active = loans.listLoans("current").filter((l) => l.status === "active");
    const deposits = sum.deposits;
    const ratio = deposits > 0 ? sum.outstanding / deposits : sum.outstanding > 0 ? Infinity : 0;
    const lateAmount = active.filter((l) => l.health === "late").reduce((s, l) => s + l.remaining, 0);
    const lateShare = sum.outstanding > 0 ? lateAmount / sum.outstanding : 0;

    // Concentration : part de chaque client dans les prêts en cours
    const byClient = new Map();
    for (const l of active) {
        const c = byClient.get(l.clientId) || { clientId: l.clientId, clientName: l.clientName, amount: 0 };
        c.amount += l.remaining;
        byClient.set(l.clientId, c);
    }
    const top = [...byClient.values()]
        .map((c) => ({ ...c, share: sum.outstanding ? c.amount / sum.outstanding : 0 }))
        .sort((a, b) => b.amount - a.amount)
        .slice(0, 5);

    // Revenus sur 30 jours : abonnements + intérêts et frais des crédits soldés + commissions de séquestre
    const since = now - 30 * DAY;
    const fees = q.fees.get(since).total;
    const loanIncome = q.closedLoans.all(since).reduce((s, l) => s + Math.max(0, l.paid - l.principal), 0);
    const escrowFees = Math.round(q.escrowFees.get(since).total);

    const checks = [];
    const add = (ok, warn, label, detail) => checks.push({ tone: ok ? "is-good" : warn ? "is-warn" : "is-danger", label, detail });
    add(ratio <= 0.45, ratio <= 0.6, "Prêts / dépôts (règle 60 %)",
        `${Number.isFinite(ratio) ? Math.round(ratio * 100) : "∞"} % des dépôts sont prêtés. Réserve : ${Number.isFinite(ratio) ? Math.max(0, 100 - Math.round(ratio * 100)) : 0} %.`);
    const worst = top[0];
    add(!worst || sum.active < 3 || worst.share <= 0.15, !worst || sum.active < 3 || worst.share <= 0.2, "Concentration (règle 20 % par client)",
        worst ? `${worst.clientName} pèse ${Math.round(worst.share * 100)} % des prêts en cours.` : "Aucun prêt en cours.");
    add(lateShare <= 0.05, lateShare <= 0.15, "Retards",
        `${sum.late} crédit(s) en retard, ${formatMoney(lateAmount)} (${Math.round(lateShare * 100)} % des prêts).`);
    add(sum.seizable === 0, sum.seizable <= 2, "Saisies possibles", `${sum.seizable} dossier(s) saisissable(s).`);

    // Pas d'alarme pour un seul dossier : il faut au moins 3 crédits en retard
    const crisisSuggested = ratio > 0.8 || (lateShare > 0.25 && sum.late >= 3);
    return {
        deposits,
        outstanding: sum.outstanding,
        ratio: Number.isFinite(ratio) ? ratio : null,
        reserve: Number.isFinite(ratio) ? Math.max(0, 1 - ratio) : 0,
        room: Math.max(0, Math.round(deposits * 0.6) - sum.outstanding),
        lateAmount,
        lateShare,
        top,
        revenue: { fees, loans: loanIncome, escrow: escrowFees, total: fees + loanIncome + escrowFees },
        checks,
        crisis: crisis(),
        crisisSuggested,
        rates: rateTable({ ratio, lateShare })
    };
}

/* ---------- Taux conseillés ---------- */

function bankAdjust({ ratio, lateShare }) {
    const reasons = [];
    let adj = 0;
    if (ratio > 0.6) {
        adj += 1;
        reasons.push("+1 : la banque a prêté plus de 60 % des dépôts");
    } else if (ratio > 0.45) {
        adj += 0.5;
        reasons.push("+0,5 : les prêts approchent la limite des 60 %");
    } else if (ratio < 0.3) {
        adj -= 0.5;
        reasons.push("−0,5 : beaucoup de réserve, la banque peut attirer des emprunteurs");
    }
    if (lateShare > 0.15) {
        adj += 0.5;
        reasons.push("+0,5 : trop de retards en cours");
    }
    if (crisis().on) {
        adj += 1;
        reasons.push("+1 : mode crise");
    }
    return { adj, reasons };
}

function rateTable(state) {
    const { adj, reasons } = bankAdjust(state);
    const rows = [];
    for (const [product, def] of Object.entries(loans.PRODUCTS)) {
        for (const [plan, t] of Object.entries(def.terms)) {
            if (!t.rate) continue;
            rows.push({ product, plan, label: loans.productName(product, plan), base: t.rate, suggested: Math.max(0.5, t.rate + adj) });
        }
    }
    return { adj, reasons, rows };
}

function suggestRate(clientId, product, plan) {
    const def = loans.PRODUCTS[product]?.terms?.[plan];
    if (!def) return null;
    if (!def.rate) return { rate: 0, base: 0, reasons: ["Sans intérêts : seuls les frais comptent."] };
    const sum = loans.summary();
    const ratio = sum.deposits > 0 ? sum.outstanding / sum.deposits : sum.outstanding > 0 ? Infinity : 0;
    const active = loans.listLoans("current").filter((l) => l.status === "active");
    const lateAmount = active.filter((l) => l.health === "late").reduce((s, l) => s + l.remaining, 0);
    const { adj, reasons } = bankAdjust({ ratio, lateShare: sum.outstanding ? lateAmount / sum.outstanding : 0 });
    let clientAdj = 0;
    let score = null;
    if (clientId) {
        score = scoreOf(clientId).value;
        if (score >= 800) {
            clientAdj = -0.5;
            reasons.push(`−0,5 : très bon Score Buck (${score})`);
        } else if (score < 250) {
            clientAdj = 2;
            reasons.push(`+2 : Score Buck très faible (${score})`);
        } else if (score < 400) {
            clientAdj = 1;
            reasons.push(`+1 : Score Buck fragile (${score})`);
        }
    }
    return { rate: Math.max(0.5, Math.round((def.rate + adj + clientAdj) * 10) / 10), base: def.rate, score, reasons };
}

/* ---------- Alertes de mouvements suspects ---------- */

function ownerOf(accountNumber, cache) {
    if (cache.has(accountNumber)) return cache.get(accountNumber);
    const found = bank.findAccount(accountNumber);
    let out = null;
    if (found) {
        const r = found.row;
        const ownerId = found.kind === "company" ? r.owner_id : found.kind === "imperial_company" ? r.admin_id : r.discord_id;
        out = { name: found.name, ownerId: ownerId ? String(ownerId) : null, kind: found.kind };
    }
    cache.set(accountNumber, out);
    return out;
}

function alerts({ days = 7, includeDismissed = false, now = Date.now() } = {}) {
    const t = thresholds();
    const dismissed = setting("alerts_dismissed", {});
    const rows = q.recentTx.all(now - days * DAY).filter((r) => !INTERNAL.has(r.type) && r.wallet !== "savings");
    const out = [];
    const cache = new Map();
    const push = (key, rule, tx, label, detail, amount) => {
        const owner = ownerOf(tx.account_number, cache);
        out.push({
            key, rule, label, detail, amount, at: tx.at, account: tx.account_number,
            accountName: owner?.name || tx.account_number, ownerId: owner?.ownerId || null,
            dismissed: dismissed[key] || null
        });
    };

    // 1. Gros mouvement isolé
    for (const r of rows) {
        if (Math.abs(r.amount) >= t.bigMovement) {
            push(`big:${r.id}`, "big", r, "Mouvement important",
                `${r.amount > 0 ? "Reçu" : "Envoyé"} ${formatMoney(Math.abs(r.amount))} · ${r.label}${r.counterpart_name ? ` · ${r.counterpart_name}` : ""}`, Math.abs(r.amount));
        }
    }

    const byAccount = new Map();
    for (const r of rows) {
        if (!byAccount.has(r.account_number)) byAccount.set(r.account_number, []);
        byAccount.get(r.account_number).push(r);
    }
    for (const [account, list] of byAccount) {
        // 2. Reçu de beaucoup de personnes différentes en 24 h
        const ins = list.filter((r) => r.amount > 0 && r.counterpart_account);
        for (let i = 0; i < ins.length; i++) {
            const windowRows = ins.filter((r) => r.at >= ins[i].at && r.at < ins[i].at + DAY);
            const senders = new Set(windowRows.map((r) => r.counterpart_account));
            if (senders.size >= t.fanInCount) {
                const total = windowRows.reduce((s, r) => s + r.amount, 0);
                push(`fanin:${account}:${ins[i].id}`, "fanin", ins[i], "Nombreux expéditeurs",
                    `${senders.size} personnes différentes ont envoyé ${formatMoney(total)} en 24 h.`, total);
                break;
            }
        }
        // 3. Argent qui transite : reçu puis reparti presque entièrement en moins de 2 h
        for (const r of list) {
            if (r.amount < t.passThrough) continue;
            const outs = list.filter((o) => o.amount < 0 && o.at >= r.at && o.at <= r.at + 2 * HOUR);
            const sent = -outs.reduce((s, o) => s + o.amount, 0);
            if (sent >= r.amount * 0.9) {
                push(`pass:${r.id}`, "pass", r, "Argent qui transite",
                    `Reçu ${formatMoney(r.amount)} puis ${formatMoney(sent)} renvoyés en moins de 2 h.`, r.amount);
            }
        }
        // 4. Dépôts d'espèces fractionnés au distributeur
        const atm = list.filter((r) => r.type === "atm_deposit");
        for (let i = 0; i < atm.length; i++) {
            const windowRows = atm.filter((r) => r.at >= atm[i].at && r.at < atm[i].at + DAY);
            const total = windowRows.reduce((s, r) => s + r.amount, 0);
            if (windowRows.length >= t.atmCount && total >= t.atmTotal) {
                push(`atm:${account}:${atm[i].id}`, "atm", atm[i], "Espèces fractionnées",
                    `${windowRows.length} dépôts au distributeur pour ${formatMoney(total)} en 24 h.`, total);
                break;
            }
        }
    }
    out.sort((a, b) => b.at - a.at);
    const open = out.filter((a) => !a.dismissed);
    return { thresholds: t, open: open.length, list: includeDismissed ? out : open };
}

function dismissAlert(key, { note, byName, restore = false }) {
    const all = setting("alerts_dismissed", {});
    if (restore) delete all[key];
    else {
        const motif = String(note || "").trim().slice(0, 200);
        if (motif.length < 3) throw new BankError("Indique pourquoi l'alerte est classée.");
        all[String(key)] = { by: byName, at: Date.now(), note: motif };
    }
    // On garde les 500 dernières décisions
    const entries = Object.entries(all).sort((a, b) => b[1].at - a[1].at).slice(0, 500);
    saveSetting("alerts_dismissed", Object.fromEntries(entries), byName);
}

function setThresholds(values, byName) {
    const current = thresholds();
    const next = {};
    for (const key of Object.keys(DEFAULTS)) {
        const raw = values?.[key];
        if (raw === undefined || raw === "") continue;
        const n = Number(String(raw).replace(/\s/g, "").replace(",", "."));
        if (!Number.isFinite(n) || n <= 0) throw new BankError("Seuil invalide.");
        next[key] = key.endsWith("Count") ? Math.round(n) : Math.round(n * 100);
    }
    saveSetting("pilot_thresholds", { ...current, ...next }, byName);
    return thresholds();
}

/* ---------- Classement des clients par score (pour la direction) ---------- */

function scoreBoard() {
    return q.players.all().map((r) => {
        const s = scoreOf(r.discord_id);
        const p = bank.getPlayer(r.discord_id);
        return { id: r.discord_id, name: fullName(p), value: s.value, grade: s.grade, overridden: Boolean(s.override) };
    }).sort((a, b) => a.value - b.value);
}

module.exports = {
    WEIGHTS,
    DEFAULTS,
    scoreOf,
    setScoreOverride,
    capacityOf,
    crisis,
    setCrisis,
    checkCrisis,
    diagnostic,
    suggestRate,
    alerts,
    dismissAlert,
    setThresholds,
    scoreBoard
};
