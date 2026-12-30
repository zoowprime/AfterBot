// =========================================
// PNJ DE LEONIDA — difficultés, faillites et pénuries de leurs entreprises
// -----------------------------------------
// Une seule crise à la fois, toujours annoncée à tous les joueurs (annonces du gouvernement, src/government/news.js) :
//   trouble_until   en difficulté : la ville a quelques jours pour réunir « need »
//                   (achats de ses produits au Grossiste du port, aide de l'État, prêt de la banque)
//   closed_until    en faillite : ses employés partent, ses produits manquent et coûtent plus cher. Puis elle est reprise
// Un produit en pénurie reste toujours en vente au grossiste, plus cher : aucun métier n'est bloqué.
// L'argent versé pour l'aider entre dans sa caisse ; en faillite, la caisse va à la réserve. Rien n'est créé.
// Prêt : remboursé un peu chaque jour au coffre de la banque, avec un intérêt. En faillite, le reste est perdu.
// need, raised et loan en centimes. trade.js charge ce fichier : le reste est chargé au moment de servir.
// =========================================

const { db, transaction } = require("../database/db");
const fund = require("./fund");
const cast = require("./cast");

const DAY = 24 * 3_600_000;
const INTEREST = 5;                 // % du prêt
const REPAY = 0.1;                  // part du prêt remboursée par jour
const HELP_MAX = 100_000;

// Ce que chaque entreprise fournit aux joueurs. Le « workers » : les ouvriers PNJ de ce secteur produisent moitié moins
const SUPPLIES = {
    packaging: { text: "les boissons et les chips", items: ["eau", "soda", "chips"] },
    freight: { text: "le café et les donuts", items: ["cafe", "donut"] },
    textile: { text: "les sacs, casquettes et bandages", items: ["sac_sport", "casquette", "bandage"] },
    plastic: { text: "les lampes, jumelles, lunettes et cannes à pêche", items: ["lampe_torche", "jumelles", "lunettes_soleil", "canne_peche"] },
    quarry: { text: "le minerai", items: [], workers: "metallurgy" }
};

const get = (id) => db.prepare("SELECT * FROM npc_companies WHERE id = ?").get(Number(id)) || null;
const crisis = () => db.prepare("SELECT * FROM npc_companies WHERE trouble_until > 0 OR closed_until > 0 LIMIT 1").get() || null;
const setting = (key) => require("./npcs").getSetting(key);
const usd = (cents) => `${Math.round(cents / 100).toLocaleString("fr-FR")} $`;
const tell = (title, body) => require("../government/news").addRaw({ kind: "economy", title: title.slice(0, 80), body: body.slice(0, 500), authorId: "" });

/* ---------- Pour les joueurs ---------- */

// Produit en pénurie : { firm, percent }, sinon null
function shortageOf(itemId) {
    const c = crisis();
    return c?.closed_until && SUPPLIES[c.key]?.items.includes(itemId) ? { firm: c.name, percent: setting("crisis_percent") } : null;
}
// Produit qu'il faut commander pour sauver l'entreprise en difficulté
const helpedBy = (itemId) => { const c = crisis(); return c?.trouble_until && SUPPLIES[c.key]?.items.includes(itemId) ? c.name : ""; };
const importPrice = (itemId, price) => { const s = shortageOf(itemId); return s ? Math.ceil((price * s.percent) / 100) : price; };
const workersSlowed = (sector) => { const c = crisis(); return Boolean(c?.closed_until && SUPPLIES[c.key]?.workers === sector); };

// La crise en cours, telle que tout le monde peut la connaître
function publicView() {
    const c = crisis();
    if (!c) return null;
    const s = SUPPLIES[c.key];
    return {
        id: c.id, name: c.name, trade: c.trade, supplies: s?.text || "", items: s?.items || [], closed: Boolean(c.closed_until), until: c.closed_until || c.trouble_until,
        need: c.need, raised: Math.min(c.raised, c.need), percent: setting("crisis_percent"), helpMax: HELP_MAX
    };
}

/* ---------- Les aider ---------- */

function raiseRaw(c, cents) {
    const raised = c.raised + cents;
    if (raised < c.need) {
        db.prepare("UPDATE npc_companies SET raised = ? WHERE id = ?").run(raised, c.id);
        return false;
    }
    db.prepare("UPDATE npc_companies SET trouble_until = 0, need = 0, raised = 0 WHERE id = ?").run(c.id);
    tell(`${c.name} est sauvée`, `L'entreprise a réuni l'argent qu'il lui fallait. Rien ne manquera en ville.`);
    return true;
}

// Commande d'un joueur au grossiste (dans sa transaction) : l'argent est déjà dans les caisses des PNJ
function boughtRaw(lines) {
    const c = crisis();
    const items = c?.trouble_until ? SUPPLIES[c.key]?.items || [] : [];
    const cents = lines.filter((l) => items.includes(l.itemId)).reduce((s, l) => s + l.quantity * l.price * 100, 0);
    if (cents) raiseRaw(c, cents);
}

function requireTrouble(id, dollars, Refusal) {
    const c = get(id);
    const n = Number(dollars);
    if (!c?.trouble_until) throw new Refusal("Cette entreprise n'a plus besoin d'aide.");
    if (!Number.isInteger(n) || n < 1 || n > HELP_MAX) throw new Refusal(`Montant : nombre entier entre 1 et ${HELP_MAX.toLocaleString("fr-FR")} $.`);
    return { c, cents: n * 100 };
}

// Aide de l'État : takeRaw sort l'argent du trésor (government/money.js)
function helpRaw({ id, dollars, takeRaw, Refusal }) {
    const { c, cents } = requireTrouble(id, dollars, Refusal);
    takeRaw(cents, c.name);
    fund.moveCash(c.id, cents);
    fund.record("relief", cents, Date.now());
    return { name: c.name, amount: usd(cents), saved: raiseRaw(c, cents) };
}

// Prêt de la banque, payé par son coffre
function lend(actor, { id, dollars }) {
    const { BankError } = require("../economy/bank");
    const { c, cents } = requireTrouble(id, dollars, BankError);
    return transaction(() => {
        require("../economy/bankVault").moveRaw(-cents, `Prêt à ${c.name}`, actor.name);
        fund.moveCash(c.id, cents);
        db.prepare("UPDATE npc_companies SET loan = loan + ? WHERE id = ?").run(Math.round(cents * (1 + INTEREST / 100)), c.id);
        fund.record("firmloan", cents, Date.now());
        require("../economy/bankOffice").audit(actor, { action: "firm_loan", target: `firm:${c.id}`, targetName: c.name, amount: cents, note: `Entreprise en difficulté, intérêt ${INTEREST} %` });
        const saved = raiseRaw(c, cents);
        return saved ? `Prêt versé. ${c.name} est sauvée et remboursera un peu chaque jour.` : `Prêt versé à ${c.name}.`;
    });
}

/* ---------- Une journée (dans la transaction de life.js) ---------- */

function repayRaw(now) {
    for (const c of fund.companies().filter((x) => x.loan > 0 && !x.trouble_until)) {
        const n = Math.min(c.loan, c.cash, Math.max(100, Math.ceil(c.loan * REPAY)));
        if (n <= 0) continue;
        fund.moveCash(c.id, -n);
        db.prepare("UPDATE npc_companies SET loan = loan - ? WHERE id = ?").run(n, c.id);
        require("../economy/bankVault").moveRaw(n, `Remboursement de ${c.name}`);
        fund.record("firmrepay", n, now);
    }
}

function startRaw(c, now) {
    const s = SUPPLIES[c.key];
    const need = setting("crisis_need") * 100;
    const days = setting("crisis_days");
    db.prepare("UPDATE npc_companies SET trouble_until = ?, need = ?, raised = 0 WHERE id = ?").run(now + days * DAY, need, c.id);
    tell(`${c.name} est au bord de la faillite`, `Il lui faut ${usd(need)} d'ici ${days} jours. Sans cela, ${s.text} vont manquer en ville. ${s.items.length ? "Commander ses produits au Grossiste du port l'aide. " : ""}Le gouvernement et la banque peuvent aussi la soutenir.`);
}

function failRaw(c, now, random) {
    const s = SUPPLIES[c.key];
    const days = setting("shortage_days");
    db.prepare("UPDATE npc_companies SET cash = 0, trouble_until = 0, need = 0, raised = 0, loan = 0, closed_until = ? WHERE id = ?").run(now + days * DAY, c.id);
    fund.moveReserve(c.cash);
    require("./npcs").layOffRaw(c, fund.companies(), random, "a fait faillite");
    tell(`Faillite : ${c.name}`, `${s.items.length ? `Pénurie en ville : ${s.text} coûtent plus cher au Grossiste du port` : `Pénurie en ville : ${s.text} arrive au ralenti`} pendant ${days} jours, le temps qu'un repreneur s'installe.`);
}

function reopenRaw(c) {
    const cash = Math.min(fund.CAPITAL, fund.reserve());
    fund.moveReserve(-cash);
    db.prepare("UPDATE npc_companies SET closed_until = 0, cash = cash + ? WHERE id = ?").run(cash, c.id);
    tell(`${c.name} rouvre ses portes`, "Un repreneur s'est installé. Les prix reviennent à la normale.");
}

function dayRaw(now, random) {
    repayRaw(now);
    const c = crisis();
    if (c) {
        if (c.closed_until ? c.closed_until <= now : c.trouble_until <= now) (c.closed_until ? reopenRaw(c) : failRaw(c, now, random));
        return;
    }
    const every = setting("crisis_every");
    if (!every || !fund.get("target") || random() >= 1 / every) return;
    const list = fund.companies().filter((x) => Object.hasOwn(SUPPLIES, x.key));
    // Une caisse plus maigre risque davantage
    if (list.length && fund.companies().length > 3) startRaw(cast.weighted(list.map((x) => ({ ...x, w: 1 / (1 + x.cash / fund.CAPITAL) })), random), now);
}

module.exports = { SUPPLIES, crisis, shortageOf, helpedBy, importPrice, workersSlowed, publicView, boughtRaw, helpRaw, lend, dayRaw, startRaw };
