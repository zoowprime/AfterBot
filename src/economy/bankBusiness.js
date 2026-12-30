// =========================================
// SERVICES AUX ENTREPRISES ET ENTRE JOUEURS (Banque Winchester)
// -----------------------------------------
//   Paie groupée     : liste des employés + salaire fixe ; le banquier lance la paie,
//                      l'entreprise paie salaires + commission (Pro 2 %, Corporate 1 %).
//   Factures         : une entreprise facture un joueur ou une autre entreprise ;
//                      payée en un clic (1 % pour la banque) ou affacturée (la banque
//                      paie tout de suite moins 5 %, puis encaisse le client).
//   Séquestre        : l'argent de l'acheteur est bloqué par la banque jusqu'à la
//                      livraison RP ; libéré au vendeur moins 2 %, ou rendu.
//   Ligne de trésorerie : réserve plafonnée (conseil du bot : CA de la semaine) ;
//                      intérêts chaque semaine sur ce qui est utilisé (rituel du dimanche).
//   Leasing          : produit « lease » des crédits (bankLoans.js).
// Comptes d'entreprise : 'company:<id>' (Buck Me Pro) ou 'sovereign:<id>' (Corporate).
// Montants en centimes. Ce fichier ne connaît pas les rangs (voir bankOfficeBusiness.js).
// =========================================

const { db, transaction } = require("../database/db");
const bank = require("./bank");
const vault = require("./bankVault");
const ritual = require("./bankRitual");

const { BankError, formatMoney, fullName } = bank;
const DAY = 24 * 3_600_000;
const WEEK = 7 * DAY;

const DEFAULTS = {
    payrollPct: { pro: 2, corporate: 1 },
    invoiceFeePct: 1,
    factoringPct: 5,
    escrowPct: 2,
    escrowAlertHours: 72,
    creditRate: { pro: 3.5, corporate: 3 }
};

const q = {
    pro: db.prepare("SELECT * FROM companies WHERE id = ?"),
    corp: db.prepare("SELECT * FROM imperial_companies WHERE id = ?"),
    payroll: db.prepare("SELECT * FROM bank_payroll WHERE account_key = ? ORDER BY updated_at"),
    setPay: db.prepare(`INSERT INTO bank_payroll (account_key, discord_id, role, salary, updated_at) VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(account_key, discord_id) DO UPDATE SET role = excluded.role, salary = excluded.salary, updated_at = excluded.updated_at`),
    delPay: db.prepare("DELETE FROM bank_payroll WHERE account_key = ? AND discord_id = ?"),
    invoice: db.prepare("SELECT * FROM bank_invoices WHERE id = ?"),
    invoicesOf: db.prepare("SELECT * FROM bank_invoices WHERE issuer_key = ? ORDER BY status = 'open' DESC, id DESC LIMIT 60"),
    invoicesToPay: db.prepare("SELECT * FROM bank_invoices WHERE payer_account IN (SELECT value FROM json_each(?)) AND status IN ('open', 'factored') ORDER BY due_at"),
    openInvoices: db.prepare("SELECT * FROM bank_invoices WHERE status IN ('open', 'factored') ORDER BY due_at LIMIT 300"),
    escrow: db.prepare("SELECT * FROM bank_escrows WHERE id = ?"),
    escrowsOf: db.prepare("SELECT * FROM bank_escrows WHERE buyer_id = ? OR seller_id = ? ORDER BY status = 'held' DESC, id DESC LIMIT 40"),
    heldEscrows: db.prepare("SELECT * FROM bank_escrows WHERE status = 'held' ORDER BY created_at"),
    line: db.prepare("SELECT * FROM bank_credit_lines WHERE account_key = ?"),
    lines: db.prepare("SELECT * FROM bank_credit_lines WHERE status = 'active'"),
    inflow: db.prepare("SELECT COALESCE(SUM(amount), 0) AS total FROM transactions WHERE account_number = ? AND amount > 0 AND at >= ? AND type NOT IN ('loan_out', 'credit_line')")
};

const text = (v, max) => String(v || "").trim().slice(0, max);
const playerName = (id) => {
    const p = bank.getPlayer(id);
    return p ? fullName(p) : "Joueur inconnu";
};

function checkMoney(cents, label = "Montant") {
    if (!Number.isSafeInteger(cents) || cents <= 0) throw new BankError(`${label} invalide.`);
    if (cents > 100_000_000_00) throw new BankError(`${label} trop élevé.`);
}

function pct(value, fallback) {
    if (value === undefined || value === null || value === "") return fallback;
    const n = Number(String(value).replace(",", "."));
    if (!Number.isFinite(n) || n < 0 || n > 50) throw new BankError("Pourcentage invalide (0 à 50 %).");
    return Math.round(n * 100) / 100;
}

/* ---------- Comptes d'entreprise ---------- */

// key -> { key, plan, id, name, accountNumber, ownerId, members:[ids] }
function businessOf(key) {
    const [kind, raw] = String(key || "").split(":");
    const id = Number(raw);
    if (kind === "company") {
        const c = q.pro.get(id);
        if (!c) throw new BankError("Compte Pro introuvable.");
        return { key: `company:${c.id}`, plan: "pro", id: c.id, name: c.name, accountNumber: c.account_number, ownerId: c.owner_id,
            members: [c.owner_id, ...bank.getMembers(c.id).map((m) => m.discord_id)] };
    }
    if (kind === "sovereign") {
        const c = q.corp.get(id);
        if (!c) throw new BankError("Entreprise Corporate introuvable.");
        const members = db.prepare("SELECT discord_id FROM imperial_company_members WHERE company_id = ?").all(c.id).map((m) => m.discord_id);
        return { key: `sovereign:${c.id}`, plan: "corporate", id: c.id, name: c.name, accountNumber: c.account_number, ownerId: c.admin_id,
            members: [c.admin_id, ...members], status: c.status };
    }
    throw new BankError("Compte d'entreprise inconnu.");
}

// Les comptes d'entreprise que ce joueur dirige
function businessesOf(discordId) {
    const id = String(discordId);
    const out = [];
    const pro = db.prepare("SELECT id FROM companies WHERE owner_id = ?").get(id);
    if (pro) out.push(businessOf(`company:${pro.id}`));
    for (const c of db.prepare("SELECT id FROM imperial_companies WHERE admin_id = ? AND status != 'revoked'").all(id)) out.push(businessOf(`sovereign:${c.id}`));
    return out;
}

function targetOf(accountNumber) {
    const target = bank.findAccount(accountNumber);
    if (!target) throw new BankError("Compte introuvable.");
    return target;
}

// Chiffre d'affaires : argent entré sur le compte (hors crédits de la banque)
function revenue(accountNumber, days = 7) {
    return q.inflow.get(String(accountNumber), Date.now() - days * DAY).total || 0;
}

/* ---------- Paie groupée ---------- */

function payrollOf(key) {
    const biz = businessOf(key);
    const rows = q.payroll.all(biz.key).map((r) => {
        const p = bank.getPlayer(r.discord_id);
        return { id: r.discord_id, name: p ? fullName(p) : "Joueur inconnu", role: r.role, salary: r.salary, account: p?.account_number || "", ready: Boolean(p?.buckme_unlocked) };
    });
    const total = rows.reduce((s, r) => s + r.salary, 0);
    const rate = DEFAULTS.payrollPct[biz.plan];
    return { key: biz.key, name: biz.name, employees: rows, total, defaultPct: rate, fee: Math.round(total * rate / 100), balance: bank.balanceOf(targetOf(biz.accountNumber)) };
}

function setEmployee(key, { discordId, role, salaryCents }) {
    const biz = businessOf(key);
    if (!bank.getPlayer(discordId)) throw new BankError("Cet employé n'a pas de téléphone.");
    checkMoney(salaryCents, "Salaire");
    q.setPay.run(biz.key, String(discordId), text(role, 40), salaryCents, Date.now());
    return payrollOf(biz.key);
}

function removeEmployee(key, discordId) {
    const biz = businessOf(key);
    q.delPay.run(biz.key, String(discordId));
    return payrollOf(biz.key);
}

// Tout ou rien : si la trésorerie ou un compte d'employé bloque, rien ne part
function runPayroll(key, { feePct, byName }) {
    return transaction(() => {
        const pay = payrollOf(key);
        if (!pay.employees.length) throw new BankError("Aucun employé dans la paie.");
        const rate = pct(feePct, pay.defaultPct);
        const fee = Math.round(pay.total * rate / 100);
        const company = targetOf(businessOf(key).accountNumber);
        const frozen = bank.frozenError(company);
        if (frozen) throw new BankError(frozen);
        if (bank.balanceOf(company) < pay.total + fee) {
            throw new BankError(`Trésorerie insuffisante : ${formatMoney(bank.balanceOf(company))} pour ${formatMoney(pay.total + fee)} (salaires + commission).`);
        }
        const targets = pay.employees.map((e) => {
            if (!e.account) throw new BankError(`${e.name} n'a pas de compte Buckme.`);
            const t = targetOf(e.account);
            const problem = bank.ceilingError(t, e.salary);
            if (problem) throw new BankError(`${e.name} : ${problem}`);
            return { e, t };
        });
        bank.applyMovement(company, -pay.total, { type: "payroll_out", label: `Paie groupée · ${pay.employees.length} employé(s)`, counterpartName: "Banque Winchester", byName });
        if (fee) bank.applyMovement(company, -fee, { type: "bank_fee", label: `Commission paie groupée (${String(rate).replace(".", ",")} %)`, counterpartName: "Banque Winchester", byName });
        vault.moveRaw(fee, `Commission paie groupée · ${pay.name}`, byName);
        for (const { e, t } of targets) {
            bank.applyMovement(t, e.salary, { type: "payroll_in", label: `Salaire · ${pay.name}`, counterpartName: pay.name, counterpartAccount: businessOf(key).accountNumber, byName });
        }
        return { total: pay.total, fee, rate, count: targets.length, name: pay.name, employees: targets.map(({ e }) => e.id) };
    });
}

/* ---------- Factures ---------- */

function invoiceView(i, now = Date.now()) {
    return {
        id: i.id, issuerKey: i.issuer_key, issuerName: i.issuer_name, issuerAccount: i.issuer_account,
        payerId: i.payer_id, payerName: i.payer_name, payerAccount: i.payer_account, amount: i.amount,
        dueAt: i.due_at, motif: i.motif, status: i.status, createdAt: i.created_at, createdBy: i.created_by,
        factoredAt: i.factored_at, closedAt: i.closed_at, closedBy: i.closed_by,
        late: ["open", "factored"].includes(i.status) && now > i.due_at
    };
}

// payer : discordId d'un joueur, ou n° de compte (une autre entreprise)
function createInvoice(key, { payer, amountCents, dueDays = 7, motif, byName }) {
    const biz = businessOf(key);
    checkMoney(amountCents);
    let payerId = "";
    let target;
    const p = bank.getPlayer(String(payer || ""));
    if (p) {
        payerId = p.discord_id;
        target = targetOf(p.account_number);
    } else {
        target = targetOf(String(payer || ""));
        payerId = target.kind === "player" ? target.row.discord_id : "";
    }
    if (target.row.account_number === biz.accountNumber) throw new BankError("Une entreprise ne se facture pas elle-même.");
    const days = Math.max(0, Math.min(60, Math.round(Number(dueDays) || 0)));
    const info = db.prepare(`INSERT INTO bank_invoices (issuer_key, issuer_name, issuer_account, payer_id, payer_name, payer_account, amount, due_at, motif, created_at, created_by)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(biz.key, biz.name, biz.accountNumber, payerId, target.name, target.row.account_number,
        amountCents, Date.now() + days * DAY, text(motif, 120), Date.now(), text(byName, 80));
    return invoiceView(q.invoice.get(info.lastInsertRowid));
}

function requireInvoice(id) {
    const i = q.invoice.get(Number(id));
    if (!i) throw new BankError("Facture introuvable.");
    return i;
}

// Paiement par le client (téléphone) ou encaissement par la banque (panel)
function payInvoice(id, { byName, byId = null, payerCheck = null }) {
    return transaction(() => {
        const i = requireInvoice(id);
        if (!["open", "factored"].includes(i.status)) throw new BankError("Cette facture n'est plus à payer.");
        if (payerCheck && !payerCheck(i)) throw new BankError("Cette facture ne t'est pas adressée.");
        const payer = targetOf(i.payer_account);
        const frozen = bank.frozenError(payer);
        if (frozen) throw new BankError(frozen);
        if (bank.balanceOf(payer) < i.amount) throw new BankError(`Solde insuffisant (${formatMoney(bank.balanceOf(payer))}) pour payer ${formatMoney(i.amount)}.`);
        bank.applyMovement(payer, -i.amount, { type: "invoice_out", label: `Facture n°${i.id} · ${i.issuer_name}`, counterpartName: i.issuer_name, counterpartAccount: i.issuer_account, byId, byName });
        let fee = 0;
        if (i.status === "open") {
            // L'entreprise reçoit le montant moins 1 % pour la banque
            fee = Math.round(i.amount * DEFAULTS.invoiceFeePct / 100);
            const issuer = targetOf(i.issuer_account);
            bank.applyMovement(issuer, i.amount - fee, { type: "invoice_in", label: `Facture n°${i.id} payée · ${i.payer_name}`, counterpartName: i.payer_name, counterpartAccount: i.payer_account, byName });
        }
        vault.moveRaw(i.status === "factored" ? i.amount : fee, i.status === "factored" ? `Facture affacturée n°${i.id} payée` : `Commission facture n°${i.id}`, byName);
        // Facture affacturée : la banque a déjà payé l'entreprise, l'argent revient à la banque
        db.prepare("UPDATE bank_invoices SET status = 'paid', closed_at = ?, closed_by = ? WHERE id = ?").run(Date.now(), text(byName, 80), i.id);
        return { invoice: invoiceView(q.invoice.get(i.id)), fee, factored: i.status === "factored" };
    });
}

function factorInvoice(id, { byName }) {
    return transaction(() => {
        const i = requireInvoice(id);
        if (i.status !== "open") throw new BankError("Seule une facture en attente peut être affacturée.");
        const fee = Math.round(i.amount * DEFAULTS.factoringPct / 100);
        bank.applyMovement(targetOf(i.issuer_account), i.amount - fee, {
            type: "invoice_in", label: `Affacturage facture n°${i.id} (−${DEFAULTS.factoringPct} %)`, counterpartName: "Banque Winchester", byName
        });
        vault.moveRaw(-(i.amount - fee), `Affacturage facture n°${i.id} · ${i.issuer_name}`, byName);
        db.prepare("UPDATE bank_invoices SET status = 'factored', factored_at = ? WHERE id = ?").run(Date.now(), i.id);
        return { invoice: invoiceView(q.invoice.get(i.id)), paid: i.amount - fee, fee };
    });
}

function cancelInvoice(id, { byName }) {
    const i = requireInvoice(id);
    if (i.status !== "open") throw new BankError("Seule une facture en attente peut être annulée (une facture affacturée est due à la banque).");
    db.prepare("UPDATE bank_invoices SET status = 'cancelled', closed_at = ?, closed_by = ? WHERE id = ?").run(Date.now(), text(byName, 80), i.id);
    return invoiceView(q.invoice.get(i.id));
}

function invoicesOf(key) {
    return q.invoicesOf.all(businessOf(key).key).map((i) => invoiceView(i));
}

// Factures qu'un joueur doit payer (son compte et les entreprises qu'il dirige)
function invoicesToPay(discordId) {
    const accounts = [];
    const p = bank.getPlayer(discordId);
    if (p) accounts.push(p.account_number);
    for (const b of businessesOf(discordId)) accounts.push(b.accountNumber);
    return q.invoicesToPay.all(JSON.stringify(accounts)).map((i) => invoiceView(i));
}

/* ---------- Séquestre ---------- */

function escrowView(e, now = Date.now()) {
    return {
        id: e.id, buyerId: e.buyer_id, buyerName: playerName(e.buyer_id), buyerAccount: e.buyer_account,
        sellerId: e.seller_id, sellerName: e.seller_name, sellerAccount: e.seller_account, object: e.object,
        amount: e.amount, feePct: e.fee_pct, fee: Math.round(e.amount * e.fee_pct / 100), status: e.status,
        createdAt: e.created_at, createdBy: e.created_by, closedAt: e.closed_at, closedBy: e.closed_by, note: e.note,
        overdue: e.status === "held" && now - e.created_at > DEFAULTS.escrowAlertHours * 3_600_000
    };
}

// seller : discordId ou n° de compte du vendeur
function createEscrow({ buyerId, seller, object, amountCents, feePct, byName }) {
    checkMoney(amountCents);
    const obj = text(object, 120);
    if (obj.length < 3) throw new BankError("Décris l'objet de la vente.");
    return transaction(() => {
        const buyer = bank.getPlayer(buyerId);
        if (!buyer?.buckme_unlocked) throw new BankError("L'acheteur doit avoir un compte Buck Me ouvert.");
        const buyerTarget = targetOf(buyer.account_number);
        const frozen = bank.frozenError(buyerTarget);
        if (frozen) throw new BankError(frozen);
        const sp = bank.getPlayer(String(seller || ""));
        const sellerTarget = sp ? targetOf(sp.account_number) : targetOf(String(seller || ""));
        if (sellerTarget.row.account_number === buyer.account_number) throw new BankError("L'acheteur et le vendeur sont la même personne.");
        if (bank.balanceOf(buyerTarget) < amountCents) throw new BankError(`L'acheteur n'a que ${formatMoney(bank.balanceOf(buyerTarget))}.`);
        bank.applyMovement(buyerTarget, -amountCents, { type: "escrow_hold", label: `Séquestre · ${obj}`.slice(0, 80), counterpartName: "Banque Winchester", byName });
        const info = db.prepare(`INSERT INTO bank_escrows (buyer_id, buyer_account, seller_id, seller_name, seller_account, object, amount, fee_pct, created_at, created_by)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(buyer.discord_id, buyer.account_number, sp ? sp.discord_id : (sellerTarget.kind === "player" ? sellerTarget.row.discord_id : ""),
            sellerTarget.name, sellerTarget.row.account_number, obj, amountCents, pct(feePct, DEFAULTS.escrowPct), Date.now(), text(byName, 80));
        return escrowView(q.escrow.get(info.lastInsertRowid));
    });
}

// release : vendeur payé moins la commission. cancel : acheteur remboursé
// (keepFee = la commission reste à la banque si l'acheteur est fautif).
function closeEscrow(id, { release, keepFee = false, byName, note = "" }) {
    return transaction(() => {
        const e = q.escrow.get(Number(id));
        if (!e) throw new BankError("Séquestre introuvable.");
        if (e.status !== "held") throw new BankError("Ce séquestre est déjà clos.");
        const fee = Math.round(e.amount * e.fee_pct / 100);
        if (release) {
            const seller = targetOf(e.seller_account);
            const problem = bank.ceilingError(seller, e.amount - fee);
            if (problem) throw new BankError(`Vendeur : ${problem}`);
            bank.applyMovement(seller, e.amount - fee, { type: "escrow_release", label: `Séquestre n°${e.id} · ${e.object}`.slice(0, 80), counterpartName: "Banque Winchester", byName });
        } else {
            const back = keepFee ? e.amount - fee : e.amount;
            bank.applyMovement(targetOf(e.buyer_account), back, { type: "escrow_refund", label: `Séquestre n°${e.id} annulé`, counterpartName: "Banque Winchester", byName });
        }
        if (release || keepFee) vault.moveRaw(fee, `Commission séquestre n°${e.id}`, byName);
        db.prepare("UPDATE bank_escrows SET status = ?, closed_at = ?, closed_by = ?, note = ? WHERE id = ?")
            .run(release ? "released" : "cancelled", Date.now(), text(byName, 80), text(note, 200), e.id);
        return escrowView(q.escrow.get(e.id));
    });
}

function escrowsOf(discordId) {
    return q.escrowsOf.all(String(discordId), String(discordId)).map((e) => escrowView(e));
}

/* ---------- Ligne de trésorerie ---------- */

function lineView(row, biz) {
    if (!row) return null;
    return { key: row.account_key, name: biz?.name || "", limit: row.line_limit, used: row.used, available: Math.max(0, row.line_limit - row.used),
        rate: row.rate_pct, status: row.status, openedAt: row.opened_at, openedBy: row.opened_by, weeklyCost: Math.round(row.used * row.rate_pct / 100) };
}

function creditLineOf(key) {
    const biz = businessOf(key);
    const rev = revenue(biz.accountNumber, 7);
    const rev4 = revenue(biz.accountNumber, 28);
    return {
        line: lineView(q.line.get(biz.key), biz),
        // Conseil du bot : le plafond suit le chiffre d'affaires (une semaine de CA, moyenne sur 4 semaines)
        advice: { weekRevenue: rev, avgRevenue: Math.round(rev4 / 4), limit: Math.max(rev, Math.round(rev4 / 4)), rate: DEFAULTS.creditRate[biz.plan] }
    };
}

function setCreditLine(key, { limitCents, rate, closed, byName }) {
    const biz = businessOf(key);
    const row = q.line.get(biz.key);
    if (closed) {
        if (!row) throw new BankError("Pas de ligne de trésorerie.");
        if (row.used > 0) throw new BankError(`Il reste ${formatMoney(row.used)} utilisés : à rembourser avant de fermer la ligne.`);
        db.prepare("DELETE FROM bank_credit_lines WHERE account_key = ?").run(biz.key);
        return null;
    }
    if (!Number.isSafeInteger(limitCents) || limitCents < 0) throw new BankError("Plafond invalide.");
    if (row && limitCents < row.used) throw new BankError(`Plafond plus bas que ce qui est déjà utilisé (${formatMoney(row.used)}).`);
    const r = pct(rate, row?.rate_pct ?? DEFAULTS.creditRate[biz.plan]);
    if (row) db.prepare("UPDATE bank_credit_lines SET line_limit = ?, rate_pct = ? WHERE account_key = ?").run(limitCents, r, biz.key);
    else db.prepare("INSERT INTO bank_credit_lines (account_key, account_number, line_limit, rate_pct, opened_at, opened_by) VALUES (?, ?, ?, ?, ?, ?)")
        .run(biz.key, biz.accountNumber, limitCents, r, Date.now(), text(byName, 80));
    return lineView(q.line.get(biz.key), biz);
}

// draw : l'entreprise tire sur sa ligne (sur simple message) ; repay : elle rembourse
function moveCreditLine(key, { draw, amountCents, byName }) {
    checkMoney(amountCents);
    return transaction(() => {
        const biz = businessOf(key);
        const row = q.line.get(biz.key);
        if (!row) throw new BankError("Pas de ligne de trésorerie ouverte.");
        const target = targetOf(biz.accountNumber);
        if (draw) {
            if (row.used + amountCents > row.line_limit) throw new BankError(`Disponible sur la ligne : ${formatMoney(row.line_limit - row.used)}.`);
            const problem = bank.ceilingError(target, amountCents);
            if (problem) throw new BankError(problem);
            bank.applyMovement(target, amountCents, { type: "credit_line", label: "Tirage ligne de trésorerie", counterpartName: "Banque Winchester", byName });
            vault.moveRaw(-amountCents, `Tirage ligne de trésorerie · ${biz.name}`, byName);
            db.prepare("UPDATE bank_credit_lines SET used = used + ? WHERE account_key = ?").run(amountCents, biz.key);
        } else {
            const amount = Math.min(amountCents, row.used);
            if (!amount) throw new BankError("Rien à rembourser sur la ligne.");
            if (bank.balanceOf(target) < amount) throw new BankError(`Trésorerie insuffisante (${formatMoney(bank.balanceOf(target))}).`);
            bank.applyMovement(target, -amount, { type: "credit_line_repay", label: "Remboursement ligne de trésorerie", counterpartName: "Banque Winchester", byName });
            vault.moveRaw(amount, `Ligne de trésorerie remboursée · ${biz.name}`, byName);
            db.prepare("UPDATE bank_credit_lines SET used = used - ? WHERE account_key = ?").run(amount, biz.key);
        }
        return lineView(q.line.get(biz.key), biz);
    });
}

// Rituel du dimanche : intérêts des lignes utilisées (prélevés ; ajoutés à la ligne si la trésorerie manque)
ritual.addSource(() => q.lines.all().filter((l) => l.used > 0).map((l) => {
    let biz = null;
    try { biz = businessOf(l.account_key); } catch { return null; }
    const target = bank.findAccount(l.account_number);
    return {
        key: `credit:line:${l.account_key}`, kind: "credit", clientId: biz.ownerId, clientName: biz.name, account: l.account_number,
        label: `Intérêts ligne de trésorerie (${String(l.rate_pct).replace(".", ",")} % sur ${formatMoney(l.used)})`,
        amount: Math.round(l.used * l.rate_pct / 100), balance: target ? bank.balanceOf(target) : 0, capitalize: true
    };
}).filter(Boolean));

// Intérêts d'une ligne (clé complète « credit:line:<compte> »)
function chargeLine(key, amount, byName) {
    return transaction(() => {
        const row = q.line.get(key);
        if (!row) throw new BankError("Ligne de trésorerie introuvable.");
        const target = targetOf(row.account_number);
        if (bank.balanceOf(target) >= amount) {
            bank.applyMovement(target, -amount, { type: "bank_fee", label: "Intérêts ligne de trésorerie", counterpartName: "Banque Winchester", byName });
            vault.moveRaw(amount, `Intérêts ligne de trésorerie · ${target.name}`, byName);
            return `${formatMoney(amount)} prélevés`;
        }
        // Trésorerie vide : les intérêts s'ajoutent à la ligne (dépassement possible, à surveiller)
        db.prepare("UPDATE bank_credit_lines SET used = used + ? WHERE account_key = ?").run(amount, key);
        return `${formatMoney(amount)} ajoutés à la ligne (trésorerie insuffisante)`;
    });
}
ritual.addHandler("credit", ({ amount, actor, key }) => chargeLine(key.split(":").slice(2).join(":"), amount, actor.name));

/* ---------- Vue d'ensemble (onglet Services) ---------- */

function overview() {
    return {
        escrows: q.heldEscrows.all().map((e) => escrowView(e)),
        invoices: q.openInvoices.all().map((i) => invoiceView(i)),
        lines: q.lines.all().map((l) => {
            let biz = null;
            try { biz = businessOf(l.account_key); } catch { /* entreprise supprimée */ }
            return { ...lineView(l, biz), ownerId: biz?.ownerId || "" };
        }),
        rates: DEFAULTS
    };
}

module.exports = {
    DEFAULTS,
    businessOf,
    businessesOf,
    revenue,
    payrollOf,
    setEmployee,
    removeEmployee,
    runPayroll,
    createInvoice,
    payInvoice,
    factorInvoice,
    cancelInvoice,
    invoicesOf,
    invoicesToPay,
    createEscrow,
    closeEscrow,
    escrowsOf,
    creditLineOf,
    setCreditLine,
    moveCreditLine,
    overview
};
