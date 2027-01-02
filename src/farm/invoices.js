// =========================================
// FERME ET MÉTALLURGIE — ventes : factures papier et caisse de l'entreprise
// -----------------------------------------
// Vente (choix de Lenzo) : le fermier sort la marchandise du stockage, la
// donne à l'acheteur (inventaire → donner), puis lui fait une FACTURE :
//   - l'acheteur reçoit un objet « Facture » (papier) dans son inventaire ;
//   - la facture s'affiche sur son écran (comme une carte d'identité qu'on montre) ;
//   - « Payer » : en liquide (argent sur lui) ou par Buckme, en choisissant le
//     compte s'il en a plusieurs (courant, Pro, Imperial) ;
//   - la facture passe « Payée » et l'argent entre dans la CAISSE de la ferme.
// Le patron reprend l'argent de la caisse sur son compte Buckme courant.
// Prix : le vendeur écrit son prix ; le staff règle des PRIX CONSEILLÉS
// provisoires (économie en cours), affichés au vendeur.
// La métallurgie (src/metal/) utilise les mêmes factures et la même caisse ; en plus,
// sa direction fixe SES prix (articles et caisses), pré-remplis dans ses factures.
// S'y ajoutent avec registerSeller :
//   - le concessionnaire (src/dealership/sales.js) : une facture payée remet le véhicule, une
//     facture annulée le remet sur le parc ;
//   - tous les autres secteurs (src/trade/) : leurs produits viennent de src/trade/market.js.
// Facture libre (services, prestations), pour tous les métiers : src/trade/billing.js.
// (Les tables gardent leur nom « farm_ » d'origine.)
// =========================================

const { db, transaction } = require("../database/db");
const bank = require("../economy/bank");
const inv = require("../inventory/inventory");
const company = require("../company/company");
const { getItem } = require("../inventory/catalogue");
const farm = require("./farm");
const metal = require("../metal/metal");
const metalRecipes = require("../metal/recipes");
const permits = require("../government/permits");

const { CompanyError } = company;
const { formatMoney } = bank;

const PAPER = "facture";
const MAX_LINES = 10;
const MAX_UNIT = 100_000;           // $ par unité
const MAX_TOTAL = 1_000_000;        // $ par facture
// Ce qu'une ferme peut facturer, avec le prix conseillé de départ ($ l'unité, provisoire)
const PRODUCTS = {
    engrais: 40, graines_cannabis: 15, tomate: 3, salade: 4, oignon: 2, pomme_de_terre: 2, ble: 20, pain: 5,
    fumier: 10, oeuf: 1, lait: 3, laine: 12, cuir: 40, viande_volaille: 8, viande_porc: 10, viande_boeuf: 12, viande_mouton: 10
};

// Selon le secteur : qui peut vendre, quels produits, et ce qui s'affiche.
// paid / cancelled (facultatif) : appelés dans la transaction pour TOUTE facture (l'entreprise a pu
// changer de secteur entre-temps) : chacun reconnaît les siennes à leur numéro
// moveFunds (facultatif) : la caisse qui encaisse, si ce n'est pas farm_funds (l'hôpital a la sienne)
const SELLERS = {
    [farm.SECTOR]: { products: PRODUCTS, trade: "Exploitation agricole", access: farm.requireFarmer },
    [metal.SECTOR]: { products: metalRecipes.PRICES, trade: "Métallurgie", access: metal.requireWorker }
};
const registerSeller = (sector, seller) => { SELLERS[sector] = { products: {}, ...seller }; };
// Suivi de TOUTES les factures payées ou annulées, sans être lié à un secteur (src/trade/sales.js)
const WATCHERS = [];
const onInvoice = (watcher) => WATCHERS.push(watcher);
const tell = (event, invoice) => { for (const s of [...Object.values(SELLERS), ...WATCHERS]) s[event]?.(invoice); };

db.exec(`
    -- Prix fixés par la direction d'une entreprise (sinon : prix conseillé du staff)
    CREATE TABLE IF NOT EXISTS company_prices (
        company_id INTEGER NOT NULL,
        item_id    TEXT NOT NULL,
        price      INTEGER NOT NULL,
        PRIMARY KEY (company_id, item_id)
    );
    CREATE TABLE IF NOT EXISTS farm_prices (
        item_id TEXT PRIMARY KEY,
        price   INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS farm_funds (
        company_id INTEGER PRIMARY KEY,
        balance    INTEGER NOT NULL DEFAULT 0 CHECK (balance >= 0)
    );
    CREATE TABLE IF NOT EXISTS farm_ledger (
        id         INTEGER PRIMARY KEY AUTOINCREMENT,
        company_id INTEGER NOT NULL,
        kind       TEXT NOT NULL,          -- sale | payout
        amount     INTEGER NOT NULL,       -- centimes, + entrée / - sortie
        label      TEXT NOT NULL DEFAULT '',
        actor_id   TEXT NOT NULL DEFAULT '',
        at         INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_farm_ledger ON farm_ledger(company_id, id DESC);
    CREATE TABLE IF NOT EXISTS farm_invoices (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        company_id  INTEGER NOT NULL,
        seller_id   TEXT NOT NULL,
        buyer_id    TEXT NOT NULL,
        lines       TEXT NOT NULL,         -- [{ itemId, name, quantity, price }]  price en $
        total       INTEGER NOT NULL,      -- centimes
        note        TEXT NOT NULL DEFAULT '',
        status      TEXT NOT NULL DEFAULT 'unpaid',   -- unpaid | paid | cancelled
        method      TEXT NOT NULL DEFAULT '',          -- cash | buckme | pro | imperial
        paper       INTEGER NOT NULL DEFAULT 1,        -- 1 = le papier a été remis dans l'inventaire
        seen        INTEGER NOT NULL DEFAULT 0,        -- 1 = l'acheteur a fermé la fenêtre
        created_at  INTEGER NOT NULL,
        paid_at     INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS idx_farm_invoices_buyer ON farm_invoices(buyer_id, status);
    CREATE INDEX IF NOT EXISTS idx_farm_invoices_company ON farm_invoices(company_id, id DESC);
`);

const STATUS_LABELS = { unpaid: "À payer", paid: "Payée", cancelled: "Annulée" };
const METHOD_LABELS = { cash: "Liquide", buckme: "Buckme", pro: "Buckme Pro", imperial: "Buck Me Imperial" };

// Membre de l'entreprise qui vend : { company, isBoss, isLead?, seller }
function requireSeller(actorId, companyId) {
    const seller = SELLERS[company.getCompany(companyId)?.sector || ""];
    if (!seller) throw new CompanyError("Cette entreprise ne fait pas de factures ici.");
    return { ...seller.access(actorId, companyId), seller };
}

/* ---------- Prix conseillés (staff) ---------- */

// Un même objet peut être vendu par plusieurs secteurs : chacun a son prix conseillé
// (ferme et métallurgie gardent leur clé d'origine, le nom de l'objet seul)
const priceKey = (sector, itemId) => (sector === farm.SECTOR || sector === metal.SECTOR ? itemId : `${sector}:${itemId}`);

function prices(sector = farm.SECTOR) {
    const saved = new Map(db.prepare("SELECT * FROM farm_prices").all().map((r) => [r.item_id, r.price]));
    return Object.entries(SELLERS[sector].products).map(([itemId, def]) => ({
        itemId, name: getItem(itemId)?.name || itemId, emoji: getItem(itemId)?.emoji || "", price: saved.get(priceKey(sector, itemId)) ?? def, default: def
    }));
}

function setPrices({ values, sector = farm.SECTOR }) {
    const changed = [];
    return transaction(() => {
        const now = new Map(prices(sector).map((p) => [p.itemId, p]));
        for (const [itemId, raw] of Object.entries(values || {})) {
            if (!now.has(itemId)) continue;
            const n = Number(raw);
            if (!Number.isInteger(n) || n < 1 || n > MAX_UNIT) throw new CompanyError(`Prix de ${now.get(itemId).name} : nombre entier entre 1 et ${MAX_UNIT} $.`);
            if (n === now.get(itemId).price) continue;
            db.prepare("INSERT INTO farm_prices (item_id, price) VALUES (?, ?) ON CONFLICT(item_id) DO UPDATE SET price = excluded.price").run(priceKey(sector, itemId), n);
            changed.push(`${now.get(itemId).name} : ${n} $`);
        }
        return changed;
    });
}

/* ---------- Prix de l'entreprise (fixés par sa direction) ---------- */

// Prix pré-remplis des factures : celui de l'entreprise, sinon le prix conseillé (advised)
function companyPrices(c) {
    const own = new Map(db.prepare("SELECT * FROM company_prices WHERE company_id = ?").all(c.id).map((r) => [r.item_id, r.price]));
    return prices(c.sector).map((p) => ({ ...p, advised: p.price, price: own.get(p.itemId) ?? p.price, own: own.has(p.itemId) }));
}

// values : { objet: prix } ; prix vide (null) = revenir au prix conseillé
function setCompanyPrices({ actorId, companyId, values, access = metal.requireLead }) {
    const a = access(actorId, companyId);
    const changed = [];
    return transaction(() => {
        const now = new Map(companyPrices(a.company).map((p) => [p.itemId, p]));
        for (const [itemId, raw] of Object.entries(values || {})) {
            const p = now.get(itemId);
            if (!p) continue;
            if (raw === null || raw === "") {
                if (!p.own) continue;
                db.prepare("DELETE FROM company_prices WHERE company_id = ? AND item_id = ?").run(a.company.id, itemId);
                changed.push(`${p.name} : prix conseillé`);
                continue;
            }
            const n = Number(raw);
            if (!Number.isInteger(n) || n < 1 || n > MAX_UNIT) throw new CompanyError(`Prix de ${p.name} : nombre entier entre 1 et ${MAX_UNIT} $.`);
            if (p.own ? n === p.price : n === p.advised) continue;
            db.prepare("INSERT INTO company_prices (company_id, item_id, price) VALUES (?, ?, ?) ON CONFLICT(company_id, item_id) DO UPDATE SET price = excluded.price").run(a.company.id, itemId, n);
            changed.push(`${p.name} : ${n} $`);
        }
        if (changed.length) company.log(a.company.id, "prices", { actorId, note: changed.join(", ").slice(0, 300) });
        return changed;
    });
}

/* ---------- Caisse ---------- */

function balanceOf(companyId) {
    return db.prepare("SELECT balance FROM farm_funds WHERE company_id = ?").get(Number(companyId))?.balance || 0;
}

function moveFunds(companyId, delta, kind, label, actorId) {
    const now = balanceOf(companyId) + delta;
    if (now < 0) throw new CompanyError(`La caisse n'a que ${formatMoney(balanceOf(companyId))}.`);
    db.prepare(`INSERT INTO farm_funds (company_id, balance) VALUES (?, ?)
        ON CONFLICT(company_id) DO UPDATE SET balance = excluded.balance`).run(Number(companyId), now);
    db.prepare("INSERT INTO farm_ledger (company_id, kind, amount, label, actor_id, at) VALUES (?, ?, ?, ?, ?, ?)")
        .run(Number(companyId), kind, delta, label, String(actorId || ""), Date.now());
}

// Beaucoup de petits mouvements (achats des PNJ, src/npc/) : une seule ligne de journal par soirée et par type
function moveDaily(companyId, delta, kind, label, now = Date.now()) {
    const balance = balanceOf(companyId) + delta;
    if (balance < 0) throw new CompanyError(`La caisse n'a que ${formatMoney(balanceOf(companyId))}.`);
    db.prepare(`INSERT INTO farm_funds (company_id, balance) VALUES (?, ?)
        ON CONFLICT(company_id) DO UPDATE SET balance = excluded.balance`).run(Number(companyId), balance);
    const line = db.prepare("SELECT id FROM farm_ledger WHERE company_id = ? AND kind = ? AND label = ? AND at > ? ORDER BY id DESC LIMIT 1")
        .get(Number(companyId), kind, label, now - 14 * 3_600_000);
    if (line) db.prepare("UPDATE farm_ledger SET amount = amount + ? WHERE id = ?").run(delta, line.id);
    else db.prepare("INSERT INTO farm_ledger (company_id, kind, amount, label, at) VALUES (?, ?, ?, ?, ?)").run(Number(companyId), kind, delta, label, now);
}

function ledger(companyId, limit = 40) {
    return db.prepare("SELECT * FROM farm_ledger WHERE company_id = ? ORDER BY id DESC LIMIT ?").all(Number(companyId), limit)
        .map((r) => ({ id: r.id, kind: r.kind, amount: r.amount, label: r.label, actor: r.actor_id ? company.nameOf(r.actor_id) || "" : "", at: r.at }));
}

// Le patron reprend de l'argent de la caisse sur son compte Buckme courant
function payout({ actorId, companyId, amount }) {
    const a = requireSeller(actorId, companyId);
    if (!a.isBoss) throw new CompanyError("Seul le patron peut reprendre l'argent de la caisse.");
    if (a.company.sector === "government") throw new CompanyError("Le trésor public ne se verse pas sur un compte personnel.");
    if (a.company.sector === "justice") throw new CompanyError("L'argent de la cour ne se verse pas sur un compte personnel.");
    const n = Math.round(Number(amount) * 100);
    if (!Number.isInteger(n) || n < 100 || n > MAX_TOTAL * 100) throw new CompanyError(`Montant invalide (entre 1 $ et ${formatMoney(MAX_TOTAL * 100)}).`);
    return transaction(() => {
        const row = bank.getPlayer(actorId);
        if (!row) throw new CompanyError("Tu n'as pas de compte Buckme.");
        const target = { kind: "player", row };
        const problem = bank.ceilingError(target, n);
        if (problem) throw new CompanyError(problem);
        moveFunds(a.company.id, -n, "payout", "Versé au patron (Buckme)", actorId);
        bank.applyMovement(target, n, { type: "farm", label: `Caisse de ${a.company.name}`, counterpartName: a.company.name, note: "Reprise de la caisse", byId: actorId });
        return { balance: balanceOf(a.company.id), amount: n };
    });
}

// Le patron met de l'argent dans la caisse (liquide sur lui, ou un de ses comptes)
function addFunds({ actorId, companyId, amount, method }) {
    const a = requireSeller(actorId, companyId);
    if (!a.isBoss) throw new CompanyError("Seul le patron peut remplir la caisse.");
    const dollars = Number(amount);
    if (!Number.isInteger(dollars) || dollars < 1 || dollars > MAX_TOTAL) throw new CompanyError(`Montant invalide (entre 1 $ et ${formatMoney(MAX_TOTAL * 100)}).`);
    return transaction(() => {
        charge(actorId, method, dollars * 100, { label: `Caisse de ${a.company.name}`, counterpartName: a.company.name, note: "Apport du patron", history: "company_funds", companyId: a.company.id });
        moveFunds(a.company.id, dollars * 100, "funding", `Apport du patron (${METHOD_LABELS[method]})`, actorId);
        return { balance: balanceOf(a.company.id), amount: dollars * 100 };
    });
}

/* ---------- Factures ---------- */

function invoiceView(r) {
    const c = company.getCompany(r.company_id);
    return {
        id: r.id, number: `F-${String(r.company_id).padStart(3, "0")}-${String(r.id).padStart(5, "0")}`,
        companyId: r.company_id, company: c?.name || "Entreprise", trade: SELLERS[c?.sector]?.trade || "", seller: company.nameOf(r.seller_id) || "", sellerId: r.seller_id,
        buyer: company.nameOf(r.buyer_id) || "", buyerId: r.buyer_id,
        lines: JSON.parse(r.lines || "[]"), total: r.total, note: r.note, status: r.status, statusLabel: STATUS_LABELS[r.status] || r.status,
        method: r.method || null, methodLabel: r.method ? METHOD_LABELS[r.method] : null, createdAt: r.created_at, paidAt: r.paid_at || null
    };
}

function cleanLines(lines, products) {
    const list = Array.isArray(lines) ? lines : [];
    if (!list.length) throw new CompanyError("Ajoute au moins un produit à la facture.");
    if (list.length > MAX_LINES) throw new CompanyError(`${MAX_LINES} lignes au plus par facture.`);
    const seen = new Set();
    return list.map((l) => {
        const itemId = String(l?.itemId || "");
        if (!Object.hasOwn(products, itemId)) throw new CompanyError("Cette entreprise ne vend pas ce produit.");
        if (seen.has(itemId)) throw new CompanyError("Chaque produit ne doit apparaître qu'une fois.");
        seen.add(itemId);
        const quantity = Number(l.quantity);
        const price = Number(l.price);
        if (!Number.isInteger(quantity) || quantity < 1 || quantity > 100_000) throw new CompanyError("Quantité invalide.");
        if (!Number.isInteger(price) || price < 1 || price > MAX_UNIT) throw new CompanyError(`Prix à l'unité : nombre entier entre 1 et ${MAX_UNIT} $.`);
        return { itemId, name: getItem(itemId)?.name || itemId, quantity, price };
    });
}

function create({ actorId, companyId, buyerId, lines, note = "" }) {
    const a = requireSeller(actorId, companyId);
    const buyer = String(buyerId || "");
    if (!buyer || buyer === String(actorId)) throw new CompanyError("Choisis l'acheteur (pas toi-même).");
    if (!inv.getCharacter(buyer)) throw new CompanyError("Cet acheteur n'a pas de personnage.");
    const clean = cleanLines(lines, a.seller.products);
    const totalDollars = clean.reduce((s, l) => s + l.quantity * l.price, 0);
    if (totalDollars > MAX_TOTAL) throw new CompanyError(`Une facture ne peut pas dépasser ${formatMoney(MAX_TOTAL * 100)}.`);
    return transaction(() => issue({ company: a.company, actorId, buyer, lines: clean, totalDollars, note }));
}

// Enregistre la facture et remet le papier (à appeler dans une transaction, tout est déjà vérifié)
function issue({ company: c, actorId, buyer, lines, totalDollars, note = "" }) {
    permits.requireValid(c); // licence suspendue par le gouvernement
    const info = db.prepare(`INSERT INTO farm_invoices (company_id, seller_id, buyer_id, lines, total, note, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)`).run(c.id, String(actorId), buyer, JSON.stringify(lines), totalDollars * 100, String(note || "").trim().slice(0, 200), Date.now());
    const id = Number(info.lastInsertRowid);
    // Le papier dans l'inventaire de l'acheteur (si son inventaire est plein, la facture existe quand même)
    let paper = true;
    try {
        inv.addRaw(buyer, PAPER, 1, "l'acheteur");
        inv.logHistory(buyer, "invoice_received", PAPER, 1, String(c.id));
    } catch (e) {
        if (!(e instanceof inv.InventoryError)) throw e;
        paper = false;
        db.prepare("UPDATE farm_invoices SET paper = 0 WHERE id = ?").run(id);
    }
    company.log(c.id, "invoice", { actorId, targetId: buyer, note: `Facture n° ${id} : ${formatMoney(totalDollars * 100)}` });
    return { ...invoiceView(db.prepare("SELECT * FROM farm_invoices WHERE id = ?").get(id)), paper };
}

function cancel({ actorId, companyId, invoiceId }) {
    const a = requireSeller(actorId, companyId);
    const r = db.prepare("SELECT * FROM farm_invoices WHERE id = ? AND company_id = ?").get(Number(invoiceId), a.company.id);
    if (!r) throw new CompanyError("Facture introuvable.");
    if (r.status !== "unpaid") throw new CompanyError("Cette facture n'est plus à payer.");
    if (!a.isBoss && !a.isLead && r.seller_id !== String(actorId)) throw new CompanyError("Seuls le vendeur et la direction peuvent annuler cette facture.");
    return transaction(() => {
        db.prepare("UPDATE farm_invoices SET status = 'cancelled' WHERE id = ?").run(r.id);
        tell("cancelled", r);
        company.log(a.company.id, "invoice_cancel", { actorId, targetId: r.buyer_id, note: `Facture n° ${r.id} annulée` });
        return invoiceView({ ...r, status: "cancelled" });
    });
}

// Annulée d'office : bien repris, client disparu… (src/realestate/). À appeler dans une transaction.
function cancelRaw(invoiceId, actorId = null) {
    const r = db.prepare("SELECT * FROM farm_invoices WHERE id = ? AND status = 'unpaid'").get(Number(invoiceId));
    if (!r) return;
    db.prepare("UPDATE farm_invoices SET status = 'cancelled' WHERE id = ?").run(r.id);
    tell("cancelled", r);
    company.log(r.company_id, "invoice_cancel", { actorId, targetId: r.buyer_id, note: `Facture n° ${r.id} annulée` });
}

/* ---------- Côté acheteur ---------- */

// Comptes avec lesquels l'acheteur peut payer
function payOptions(discordId) {
    const accounts = bank.atmAccounts(discordId).map((acc) => ({
        key: acc.key,
        label: acc.key === "buckme" ? "Buckme · compte courant" : acc.key === "pro" ? `Buckme Pro · ${acc.name}` : "Buck Me Imperial",
        balance: bank.balanceOf(acc),
        frozen: Boolean(bank.frozenError(acc))
    }));
    return { cash: inv.countOf(discordId, "argent") * 100, accounts };
}

function mine(discordId) {
    const rows = db.prepare("SELECT * FROM farm_invoices WHERE buyer_id = ? AND status != 'cancelled' ORDER BY id DESC LIMIT 30").all(String(discordId));
    return {
        invoices: rows.map(invoiceView),
        // À afficher en grand : à payer et pas encore fermées
        popup: rows.filter((r) => r.status === "unpaid" && !r.seen).map(invoiceView),
        options: payOptions(discordId)
    };
}

function dismiss({ discordId, invoiceId }) {
    db.prepare("UPDATE farm_invoices SET seen = 1 WHERE id = ? AND buyer_id = ?").run(Number(invoiceId), String(discordId));
    return { ok: true };
}

// Prend l'argent d'un joueur : liquide sur lui ou un de ses comptes (dans une transaction ; cents = dollars entiers)
function charge(discordId, method, cents, { label, counterpartName, note, history, companyId }) {
    if (method === "cash") {
        const have = inv.countOf(discordId, "argent");
        inv.removeByItem(discordId, "argent", cents / 100, `Tu n'as que ${formatMoney(have * 100)} en liquide sur toi.`);
        inv.logHistory(discordId, history, "argent", cents / 100, String(companyId));
        return;
    }
    const target = bank.atmAccounts(discordId).find((a) => a.key === method);
    if (!target) throw new CompanyError("Choisis un compte avec lequel payer.");
    const frozen = bank.frozenError(target);
    if (frozen) throw new CompanyError(frozen);
    const balance = bank.balanceOf(target);
    if (balance < cents) throw new CompanyError(`Solde insuffisant : ${formatMoney(balance)} sur ce compte.`);
    bank.applyMovement(target, -cents, { type: "farm", label, counterpartName, note, byId: discordId });
}

function pay({ discordId, invoiceId, method }) {
    return transaction(() => {
        const r = db.prepare("SELECT * FROM farm_invoices WHERE id = ? AND buyer_id = ?").get(Number(invoiceId), String(discordId));
        if (!r) throw new CompanyError("Facture introuvable.");
        if (r.status !== "unpaid") throw new CompanyError(r.status === "paid" ? "Cette facture est déjà payée." : "Cette facture a été annulée.");
        const c = company.getCompany(r.company_id);
        if (!c) throw new CompanyError("Cette entreprise n'existe plus : la facture ne peut plus être payée.");
        const m = String(method || "");
        charge(discordId, m, r.total, { label: `Facture ${c.name}`, counterpartName: c.name, note: `Facture n° ${r.id}`, history: "invoice_cash", companyId: r.company_id });
        const move = SELLERS[c.sector]?.moveFunds || moveFunds;
        move(r.company_id, r.total, "sale", `Facture n° ${r.id} payée (${company.nameOf(discordId) || "client"}, ${METHOD_LABELS[m] || m})`, discordId);
        require("../government/money").collectRaw(c, r.id, r.total, move); // taxe de l'État, prise sur la caisse (chargé ici : money.js charge ce fichier)
        db.prepare("UPDATE farm_invoices SET status = 'paid', method = ?, paid_at = ?, seen = 1 WHERE id = ?").run(m, Date.now(), r.id);
        tell("paid", r);
        company.log(r.company_id, "invoice_paid", { actorId: discordId, note: `Facture n° ${r.id} payée : ${formatMoney(r.total)} (${METHOD_LABELS[m] || m})` });
        return invoiceView({ ...r, status: "paid", method: m, paid_at: Date.now() });
    });
}

/* ---------- Côté ferme ---------- */

function companyView(actorId, companyId) {
    const a = requireSeller(actorId, companyId);
    const rows = db.prepare("SELECT * FROM farm_invoices WHERE company_id = ? ORDER BY id DESC LIMIT 40").all(a.company.id);
    return {
        balance: balanceOf(a.company.id),
        ledger: a.isBoss ? ledger(a.company.id) : [],
        invoices: rows.map(invoiceView),
        prices: companyPrices(a.company),
        maxUnit: MAX_UNIT,
        maxTotal: MAX_TOTAL
    };
}

module.exports = { registerSeller, onInvoice, moveFunds, moveDaily, addFunds, charge, issue, cancelRaw, PAPER, PRODUCTS, prices, setPrices, companyPrices, setCompanyPrices, balanceOf, ledger, payout, create, cancel, mine, dismiss, pay, payOptions, companyView, invoiceView };
