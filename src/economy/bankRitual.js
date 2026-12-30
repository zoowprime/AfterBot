// =========================================
// LE RITUEL DU DIMANCHE (clôture de la semaine)
// -----------------------------------------
// Le bot PRÉPARE la liste de tout ce qui doit bouger cette semaine :
//   fee      : abonnements des formules (Premium, Impérial, Corporate, Pro si > 0)
//   interest : intérêts des livrets (Buck Me, Premium) et des épargnes Impérial
//   loan     : échéances de crédit arrivées à terme (et pénalités déjà appliquées)
//   credit   : intérêts des lignes de trésorerie utilisées (lot 5, voir bankBusiness.js)
// Le banquier relit, change un montant, exonère une ligne (parrainage, geste…),
// puis valide : chaque ligne passe seule (une ligne refusée ne bloque pas les autres).
// Les relevés de la semaine peuvent partir en MP au même moment.
// Montants en centimes. Taux : les taux des formules (minimum), modifiables ligne par ligne.
// =========================================

const { db } = require("../database/db");
const bank = require("./bank");
const plans = require("./bankPlans");
const loans = require("./bankLoans");
const vault = require("./bankVault");
const contracts = require("./imperialContracts");

const { BankError, formatMoney, fullName } = bank;
const WEEK = 7 * 24 * 3_600_000;

const q = {
    players: db.prepare(`
        SELECT p.*, i.status AS imperial_status, i.balance AS imperial_balance, i.account_number AS imperial_account
        FROM players p LEFT JOIN imperial_clients i ON i.discord_id = p.discord_id
        WHERE p.buckme_unlocked = 1 OR i.status = 'active'`),
    corporates: db.prepare("SELECT * FROM imperial_companies WHERE status = 'active'"),
    pros: db.prepare("SELECT * FROM companies"),
    imperialSavings: db.prepare(`
        SELECT c.* FROM imperial_contracts c JOIN imperial_clients i ON i.discord_id = c.client_id
        WHERE c.kind = 'savings' AND c.status = 'active' AND c.balance > 0 AND i.status = 'active'`),
    getSetting: db.prepare("SELECT value FROM bank_settings WHERE key = ?"),
    setSetting: db.prepare(`
        INSERT INTO bank_settings (key, value, updated_at, updated_by) VALUES (?, ?, ?, ?)
        ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at, updated_by = excluded.updated_by`),
    txSince: db.prepare(`
        SELECT wallet, SUM(CASE WHEN amount > 0 THEN amount ELSE 0 END) AS inflow,
               SUM(CASE WHEN amount < 0 THEN -amount ELSE 0 END) AS outflow, COUNT(*) AS n
        FROM transactions WHERE account_number = ? AND at >= ? GROUP BY wallet`)
};

// Lignes supplémentaires fournies par d'autres modules (ligne de trésorerie…)
const extraSources = [];
function addSource(fn) {
    extraSources.push(fn);
}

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

// Semaine « ISO » simple : lundi 00:00 (heure de Paris approximée en UTC+1)
function weekKey(at = Date.now()) {
    const d = new Date(at + 3_600_000);
    const day = (d.getUTCDay() + 6) % 7;
    const monday = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - day);
    return new Date(monday).toISOString().slice(0, 10);
}

function status() {
    const last = setting("ritual", null);
    return {
        lastRunAt: last?.at || null,
        lastRunBy: last?.by || "",
        lastWeek: last?.week || null,
        thisWeek: weekKey(),
        doneThisWeek: last?.week === weekKey(),
        lastTotals: last?.totals || null
    };
}

/* ---------- Préparation ---------- */

function preview() {
    const lines = [];
    const all = plans.getPlans();
    for (const p of q.players.all()) {
        const name = fullName(p);
        const imperialActive = p.imperial_status === "active";
        const basePlan = p.bank_plan === "premium" ? "premium" : "buckme";
        // Abonnement : un client Impérial paie l'abonnement Impérial (pas celui de son compte Buck Me)
        if (imperialActive && all.imperial.weeklyFee > 0) {
            lines.push({
                key: `fee:imperial:${p.discord_id}`, kind: "fee", clientId: p.discord_id, clientName: name,
                account: p.imperial_account, label: `Abonnement ${all.imperial.label}`, amount: all.imperial.weeklyFee * 100,
                balance: p.imperial_balance || 0
            });
        } else if (p.buckme_unlocked && all[basePlan].weeklyFee > 0) {
            lines.push({
                key: `fee:player:${p.discord_id}`, kind: "fee", clientId: p.discord_id, clientName: name,
                account: p.account_number, label: `Abonnement ${all[basePlan].label}`, amount: all[basePlan].weeklyFee * 100,
                balance: p.current_balance
            });
        }
        // Livret : taux minimum de la formule (le banquier peut monter jusqu'au maximum)
        if (p.buckme_unlocked && p.savings_unlocked && p.savings_balance > 0) {
            const plan = all[basePlan];
            const rate = plan.savingsRateMin;
            if (rate > 0) {
                lines.push({
                    key: `interest:savings:${p.discord_id}`, kind: "interest", clientId: p.discord_id, clientName: name,
                    account: p.account_number, label: `Intérêts du livret ${plan.label} (${String(rate).replace(".", ",")} %)`,
                    amount: Math.round(p.savings_balance * rate / 100), base: p.savings_balance,
                    rate, rateMax: plan.savingsRateMax, balance: p.savings_balance
                });
            }
        }
    }
    for (const c of q.imperialSavings.all()) {
        const p = bank.getPlayer(c.client_id);
        const rate = all.imperial.savingsRateMin;
        lines.push({
            key: `interest:contract:${c.id}`, kind: "interest", clientId: c.client_id, clientName: p ? fullName(p) : "",
            account: "", label: `Intérêts Livret Impérial « ${c.title} » (${String(rate).replace(".", ",")} %)`,
            amount: Math.round(c.balance * rate / 100), base: c.balance, rate, rateMax: all.imperial.savingsRateMax, balance: c.balance
        });
    }
    for (const c of q.corporates.all()) {
        if (all.corporate.weeklyFee <= 0) continue;
        lines.push({
            key: `fee:corporate:${c.id}`, kind: "fee", clientId: c.admin_id, clientName: c.name,
            account: c.account_number, label: `Abonnement ${all.corporate.label}`, amount: all.corporate.weeklyFee * 100, balance: c.balance
        });
    }
    if (all.pro.weeklyFee > 0) {
        for (const c of q.pros.all()) {
            lines.push({
                key: `fee:pro:${c.id}`, kind: "fee", clientId: c.owner_id, clientName: c.name,
                account: c.account_number, label: `Abonnement ${all.pro.label}`, amount: all.pro.weeklyFee * 100, balance: c.balance
            });
        }
    }
    for (const l of loans.listLoans("current")) {
        if (l.status !== "active" || l.dueNow <= 0) continue;
        const target = bank.findAccount(l.accountNumber);
        lines.push({
            key: `loan:${l.id}`, kind: "loan", clientId: l.clientId, clientName: l.clientName, account: l.accountNumber,
            label: `Échéance du crédit n°${l.id} · ${l.title}${l.penaltiesDue ? " (pénalités comprises)" : ""}`,
            amount: l.dueNow, balance: target ? bank.balanceOf(target) : 0, late: l.health === "late"
        });
    }
    for (const source of extraSources) lines.push(...source());
    // Abonnements et intérêts déjà passés (ou exonérés) cette semaine : pas deux fois
    const last = setting("ritual", null);
    const done = new Set(last?.week === weekKey() ? last.doneKeys || [] : []);
    for (let i = lines.length - 1; i >= 0; i--) if (lines[i].kind !== "loan" && done.has(lines[i].key)) lines.splice(i, 1);
    for (const line of lines) {
        // Prélèvement : le bot prévient si le solde ne suffit pas (la ligne sera refusée)
        line.short = line.kind !== "interest" && line.balance < line.amount;
    }
    const sum = (kind) => lines.filter((l) => l.kind === kind).reduce((s, l) => s + l.amount, 0);
    const upcoming = loans.listLoans("current").filter((l) => l.status === "active" && l.dueNow <= 0 && l.next && l.next.dueAt < Date.now() + WEEK).length;
    return {
        ...status(),
        lines,
        totals: { fee: sum("fee"), interest: sum("interest"), loan: sum("loan"), credit: sum("credit") },
        upcoming
    };
}

/* ---------- Exécution ---------- */

const handlers = {};
function addHandler(prefix, fn) {
    handlers[prefix] = fn;
}

function debit(target, amount, label, byName) {
    const balance = bank.balanceOf(target);
    if (balance < amount) throw new BankError(`Solde insuffisant (${formatMoney(balance)}) : à relancer en RP.`);
    bank.applyMovement(target, -amount, { type: "bank_fee", label, counterpartName: "Banque Winchester", byName });
    vault.moveRaw(amount, `${label} · ${target.name}`, byName);
}

// Une ligne, dans sa propre transaction quand c'est possible
function runLine(line, amount, actor) {
    const [kind, sub, id] = line.split(":");
    const byName = actor.name;
    if (kind === "fee") {
        const { transaction } = require("../database/db");
        return transaction(() => {
            let target = null;
            let label = "Abonnement";
            if (sub === "player") {
                const p = bank.getPlayer(sub === "player" ? id : "");
                if (!p) throw new BankError("Client introuvable.");
                target = bank.findAccount(p.account_number);
                label = `Abonnement ${plans.getPlan(p.bank_plan === "premium" ? "premium" : "buckme").label}`;
            } else if (sub === "imperial") {
                const row = db.prepare("SELECT account_number FROM imperial_clients WHERE discord_id = ?").get(id);
                target = row && bank.findAccount(row.account_number);
                label = `Abonnement ${plans.getPlan("imperial").label}`;
            } else if (sub === "corporate") {
                const row = db.prepare("SELECT account_number FROM imperial_companies WHERE id = ?").get(Number(id));
                target = row && bank.findAccount(row.account_number);
                label = `Abonnement ${plans.getPlan("corporate").label}`;
            } else if (sub === "pro") {
                const row = db.prepare("SELECT account_number FROM companies WHERE id = ?").get(Number(id));
                target = row && bank.findAccount(row.account_number);
                label = `Abonnement ${plans.getPlan("pro").label}`;
            }
            if (!target) throw new BankError("Compte introuvable.");
            debit(target, amount, label, byName);
            return `${formatMoney(amount)} prélevés`;
        });
    }
    if (kind === "interest" && sub === "savings") {
        const { transaction } = require("../database/db");
        return transaction(() => {
            const p = bank.getPlayer(id);
            if (!p) throw new BankError("Client introuvable.");
            vault.moveRaw(-amount, `Intérêts du livret · ${fullName(p)}`, byName);
            bank.applySavingsMovement(p, amount, { type: "savings_interest", label: "Intérêts de la semaine", counterpartName: "Banque Winchester", byName });
            return `${formatMoney(amount)} versés sur le livret`;
        });
    }
    if (kind === "interest" && sub === "contract") {
        contracts.operate({ contractId: Number(id), type: "interest", amountCents: amount, by: { id: actor.id, name: byName, banker: true }, note: "Rituel du dimanche" });
        return `${formatMoney(amount)} versés sur le Livret Impérial`;
    }
    if (kind === "loan") {
        const out = loans.repay(Number(sub), { amountCents: amount, byName, note: "Rituel du dimanche" });
        return `${formatMoney(out.amount)} prélevés${out.loan.status === "paid" ? " · crédit soldé" : ""}`;
    }
    if (handlers[kind]) return handlers[kind]({ sub, id, amount, actor, key: line });
    throw new BankError("Ligne inconnue.");
}

// choices : [{ key, amount (centimes), include }] ; les lignes absentes ne bougent pas.
function execute(actor, choices) {
    const known = new Map(preview().lines.map((l) => [l.key, l]));
    const results = [];
    const totals = { fee: 0, interest: 0, loan: 0, credit: 0, skipped: 0, failed: 0 };
    for (const choice of Array.isArray(choices) ? choices : []) {
        const line = known.get(String(choice.key));
        if (!line) continue;
        if (!choice.include) {
            totals.skipped++;
            results.push({ key: line.key, clientId: line.clientId, ok: true, skipped: true, message: "Exonéré" });
            continue;
        }
        const amount = Math.round(Number(choice.amount));
        if (!Number.isSafeInteger(amount) || amount <= 0) {
            totals.skipped++;
            results.push({ key: line.key, clientId: line.clientId, ok: true, skipped: true, message: "Montant à 0 : rien à faire" });
            continue;
        }
        try {
            const message = runLine(line.key, amount, actor);
            totals[line.kind] = (totals[line.kind] || 0) + amount;
            results.push({ key: line.key, clientId: line.clientId, kind: line.kind, ok: true, message, amount });
        } catch (error) {
            if (!(error instanceof BankError)) console.error("Rituel du dimanche :", error);
            totals.failed++;
            results.push({ key: line.key, clientId: line.clientId, kind: line.kind, ok: false, message: error instanceof BankError ? error.message : "Erreur du serveur" });
        }
    }
    const last = setting("ritual", null);
    const doneKeys = new Set(last?.week === weekKey() ? last.doneKeys || [] : []);
    for (const r of results) if (r.ok) doneKeys.add(r.key);
    saveSetting("ritual", { at: Date.now(), by: actor.name, week: weekKey(), totals, doneKeys: [...doneKeys] }, actor.name);
    return { results, totals };
}

/* ---------- Relevés ---------- */

// Le relevé de la semaine d'un client (tous ses comptes)
function statementOf(discordId, since = Date.now() - WEEK) {
    const p = bank.getPlayer(discordId);
    if (!p) return null;
    const accounts = [];
    const flows = (number) => {
        const rows = q.txSince.all(number, since);
        return rows.reduce((o, r) => ({ ...o, [r.wallet]: { inflow: r.inflow || 0, outflow: r.outflow || 0, count: r.n } }), {});
    };
    if (p.buckme_unlocked) {
        const f = flows(p.account_number);
        accounts.push({ label: `Compte ${plans.getPlan(p.bank_plan === "premium" ? "premium" : "buckme").label}`, balance: p.current_balance, ...(f.current || { inflow: 0, outflow: 0, count: 0 }) });
        if (p.savings_unlocked) accounts.push({ label: "Livret", balance: p.savings_balance, ...(f.savings || { inflow: 0, outflow: 0, count: 0 }) });
    }
    const imp = db.prepare("SELECT * FROM imperial_clients WHERE discord_id = ? AND status = 'active'").get(String(discordId));
    if (imp?.account_number) {
        const f = flows(imp.account_number);
        accounts.push({ label: "Compte Impérial", balance: imp.balance, ...(f.imperial || { inflow: 0, outflow: 0, count: 0 }) });
    }
    const link = bank.getCompanyFor(discordId);
    if (link?.role === "boss") {
        const f = flows(link.company.account_number);
        accounts.push({ label: `Pro · ${link.company.name}`, balance: link.company.balance, ...(f.company || { inflow: 0, outflow: 0, count: 0 }) });
    }
    const myLoans = loans.loansOf(discordId).filter((l) => l.status === "active");
    return {
        clientId: String(discordId),
        name: fullName(p),
        accounts,
        loans: myLoans.map((l) => ({ id: l.id, title: l.title, remaining: l.remaining, next: l.next, health: l.health })),
        total: accounts.reduce((s, a) => s + a.balance, 0)
    };
}

// Clients qui reçoivent un relevé : tous les comptes ouverts
function statementTargets() {
    return q.players.all().map((p) => p.discord_id);
}

module.exports = { weekKey, status, preview, execute, statementOf, statementTargets, addSource, addHandler, setting, saveSetting };
