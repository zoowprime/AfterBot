// =========================================
// PNJ DE LEONIDA — leur compte à la banque de la ville
// -----------------------------------------
// Une seule banque : l'entreprise du secteur « bank », tenue par des joueurs. Un PNJ n'a un compte que si
// un banquier le lui ouvre (requests.js lui envoie la demande, quand la banque est ouverte).
//   Sans compte, banque fermée ou absente : il est payé en liquide, vit normalement et redemandera.
//   Avec un compte : chaque matin il y dépose son salaire et garde un peu de liquide.
// Règles de la banque : formule Buck Me (src/economy/bankPlans.js), donc son plafond et son abonnement de
// la semaine, versé au coffre. Gelé : l'argent du compte est bloqué, il vit avec son liquide.
// Comme pour les joueurs, l'argent du compte est au client : il ne passe pas par le coffre.
// La drogue se paie toujours en liquide. Chaque geste d'un banquier est au journal de la banque.
// =========================================

const { db, transaction } = require("../database/db");
const bank = require("../economy/bank");
const office = require("../economy/bankOffice");
const plans = require("../economy/bankPlans");
const vault = require("../economy/bankVault");
const fund = require("./fund");
const npcs = require("./npcs");

const { BankError } = bank;
const SECTOR = "bank";
const DAY = 24 * 3_600_000;
const RETRY_MS = 3 * DAY;           // refusé : il revient plus tard
const PLAN = "buckme";
const REASONS = [
    "Mon patron veut me payer par virement, il me faut un compte.", "J'en ai assez de garder mon argent sous le matelas.", "On m'a volé mon portefeuille, je préfère une carte.",
    "Je viens d'arriver à Leonida et je n'ai pas encore de banque.", "Je voudrais mettre un peu d'argent de côté pour ma famille."
];

const canOpen = (discordId) => Boolean(office.accessOf(discordId)?.can.operate);
const waiting = (now) => db.prepare("SELECT * FROM npc_people WHERE active = 1 AND bank_status = '' AND ask_at <= ?").all(now);
const cashFor = (p) => p.salary * (p.habit ? 3 : 1);
const save = (p) => db.prepare("UPDATE npc_people SET wallet = ?, bank = ? WHERE id = ?").run(p.wallet, p.bank, p.id);

// Le liquide en trop va au compte ; s'il en manque, il en retire
function balanceRaw(p) {
    const wish = p.wallet - cashFor(p);
    const move = wish > 0 ? Math.min(wish, Math.max(0, plans.ceilingCents(PLAN) - p.bank)) : -Math.min(-wish, p.bank);
    p.wallet -= move;
    p.bank += move;
    save(p);
}

const actorOf = (discordId, access = office.accessOf(discordId)) => ({ id: discordId, name: require("../company/company").nameOf(discordId) || discordId, access });
const note = (actor, p, action, extra = {}) => office.audit(actor, { action, target: `npc:${p.id}`, targetName: npcs.fullName(p), account: p.account, ...extra });

function openRaw({ actorId, npc, now }) {
    if (npc.bank_status) throw new BankError("Ce compte est déjà ouvert.");
    npc.account = `88${String(npc.id).padStart(4, "0")}${String(Math.floor(Math.random() * 10_000)).padStart(4, "0")}`;
    npc.bank_status = "open";
    db.prepare("UPDATE npc_people SET bank_status = 'open', account = ? WHERE id = ?").run(npc.account, npc.id);
    balanceRaw(npc);
    note(actorOf(actorId), npc, "account_open", { newValue: PLAN, note: "Habitant de Leonida" });
    npcs.event(npc.id, "life", "Ouvre un compte à la banque", { now });
    return npc.account;
}

function refused({ actorId, npc, now }) {
    db.prepare("UPDATE npc_people SET ask_at = ? WHERE id = ?").run(now + RETRY_MS, npc.id);
    note(actorOf(actorId), npc, "account_refused", { note: "Habitant de Leonida" });
}

// Chaque matin (dans la transaction de la journée) : dépôt du salaire, et l'abonnement une fois par semaine
function settleRaw(now) {
    const fee = plans.getPlan(PLAN).weeklyFee * 100;
    const due = now - fund.get("bank_fee_at") * 1000 >= 7 * DAY;
    let fees = 0;
    for (const p of db.prepare("SELECT * FROM npc_people WHERE active = 1 AND bank_status = 'open'").all()) {
        if (due && fee) {
            const n = Math.min(fee, p.bank);
            p.bank -= n;
            fees += n;
        }
        balanceRaw(p);
    }
    if (due) fund.set("bank_fee_at", Math.floor(now / 1000));
    if (!fees) return;
    vault.moveRaw(fees, "Abonnements des habitants");
    fund.record("bankfee", fees, now);
}

/* ---------- Au guichet (onglet Habitants de la banque) ---------- */

const out = (p) => ({ id: p.id, name: npcs.fullName(p), job: p.job, district: p.district, avatar: JSON.parse(p.avatar), account: p.account, balance: p.bank, status: p.bank_status });

function view() {
    const list = db.prepare("SELECT * FROM npc_people WHERE bank_status != '' ORDER BY last_name, first_name").all();
    return { clients: list.map(out), deposits: list.reduce((s, p) => s + p.bank, 0), without: db.prepare("SELECT COUNT(*) AS n FROM npc_people WHERE active = 1 AND bank_status = ''").get().n };
}

// op : freeze { note } · unfreeze · close { note }. Clôturé : il récupère son argent en liquide
function act(actor, { id, op, reason = "" }) {
    const text = String(reason).replace(/\s+/g, " ").trim().slice(0, 200);
    return transaction(() => {
        const p = npcs.one(id);
        if (!p?.bank_status) throw new BankError("Ce client n'a plus de compte ici.");
        if (op !== "unfreeze" && text.length < 3) throw new BankError("Indique le motif.");
        if (op === "freeze" ? p.bank_status === "frozen" : op === "unfreeze" ? p.bank_status === "open" : !["close"].includes(op)) throw new BankError("Rien à changer sur ce compte.");
        note(actor, p, { freeze: "freeze", unfreeze: "unfreeze", close: "account_close" }[op], { note: text });
        if (op === "close") {
            db.prepare("UPDATE npc_people SET wallet = wallet + bank, bank = 0, bank_status = '', account = '', ask_at = ? WHERE id = ?").run(Date.now() + 10 * RETRY_MS, p.id);
        } else db.prepare("UPDATE npc_people SET bank_status = ? WHERE id = ?").run(op === "freeze" ? "frozen" : "open", p.id);
        npcs.event(p.id, "life", { freeze: "Son compte est gelé par la banque", unfreeze: "Son compte est débloqué", close: "La banque ferme son compte" }[op]);
        return `${npcs.fullName(p)} : ${{ freeze: "compte gelé", unfreeze: "compte débloqué", close: "compte clôturé, l'argent lui est rendu" }[op]}.`;
    });
}

module.exports = { SECTOR, REASONS, canOpen, waiting, openRaw, refused, settleRaw, view, act };
