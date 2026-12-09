// =========================================
// PANEL — ACTIONS → ATM BUCKME
// -----------------------------------------
// Le même distributeur que /atm, dans le panel :
//   - même code à 4 chiffres (3 erreurs = bloqué 10 min, compteur partagé avec /atm) ;
//   - mêmes comptes (Buckme, Buckme Pro, Buck Me Imperial) et mêmes règles
//     (compte gelé, solde, plafond du compte, liquide sur soi) ;
//   - même log de retrait / dépôt et même rafraîchissement des téléphones.
// En plus : consulter ses comptes (solde, livret, dernières transactions).
//
//   GET  /api/panel/atm                         état (code créé ? bloqué ?)
//   POST /api/panel/atm/unlock     { pin }      => { session, ...écran }
//   GET  /api/panel/atm/:session                comptes et soldes
//   GET  /api/panel/atm/:session/transactions?account=buckme|savings|pro|imperial
//   POST /api/panel/atm/:session/move  { account, withdraw, dollars }
//   POST /api/panel/atm/:session/logout
//   GET  /api/panel/cards                       mes cartes et ce qu'il reste à dépenser (ex-/carte infos)
//   POST /api/panel/cards/pay      { key, toAccount, amount, motif }  (ex-/carte payer)
//   POST /api/panel/cards/withdraw { key, dollars }                   (ex-/carte retirer)
// =========================================

const bank = require("../economy/bank");
const atm = require("../economy/atm");
const inv = require("../inventory/inventory");
const screens = require("../atm/screens");
const live = require("./live");
const { sendLog } = require("./panelLog");
const cardUse = require("../economy/cardUse");

const GOLD = 0xC9A45C;

const LABELS = { buckme: "Buckme", savings: "Livret Buckme", pro: "Buckme Pro", imperial: "Buck Me Imperial" };

function accountsOut(discordId) {
    const me = bank.getPlayer(discordId);
    const list = bank.atmAccounts(discordId).map((a) => ({
        key: a.key,
        label: a.key === "pro" ? `Buckme Pro · ${a.name}` : LABELS[a.key],
        holder: a.key === "pro" ? `${a.name} · ${a.role === "boss" ? "Patron" : "Membre"}` : a.name,
        number: a.row.account_number,
        balance: bank.balanceOf(a),
        frozen: Boolean(bank.frozenError(a)),
        // Le livret se consulte seulement (on y place de l'argent depuis l'app Buckme)
        cash: true
    }));
    if (me?.buckme_unlocked && me.savings_unlocked) {
        const at = list.findIndex((a) => a.key === "buckme");
        list.splice(at + 1, 0, {
            key: "savings", label: LABELS.savings, holder: bank.fullName(me), number: me.account_number,
            balance: me.savings_balance, frozen: false, cash: false
        });
    }
    return list;
}

function txOut(tx) {
    return { id: tx.id, label: tx.label, counterpart: tx.counterpart_name, amount: tx.amount, balanceAfter: tx.balance_after, at: tx.at };
}

function registerPanelAtmRoutes(app, { panelAuth, client }) {
    const handle = (fn) => async (req, res) => {
        try {
            await fn(req, res);
        } catch (error) {
            if (error instanceof bank.BankError || error instanceof inv.InventoryError) {
                return res.status(400).json({ error: error.message.replace(/\*\*/g, ""), expired: Boolean(error.expired) });
            }
            console.error("❌ Erreur ATM panel :", error);
            res.status(500).json({ error: "Erreur du serveur, réessaie." });
        }
    };
    const fail = (message) => new bank.BankError(message);

    function sessionOf(req) {
        const s = screens.getSession(req.params.session, req.discordId);
        if (!s || !s.unlocked) {
            const err = fail("Le distributeur s'est déconnecté : retape ton code.");
            err.expired = true;
            throw err;
        }
        return s;
    }
    const screen = (discordId) => ({
        accounts: accountsOut(discordId),
        cash: inv.countOf(discordId, "argent"),
        maxDollars: screens.MAX_DOLLARS
    });

    app.get("/api/panel/atm", panelAuth, handle(async (req, res) => {
        const id = req.discordId;
        const player = bank.getPlayer(id);
        res.json({
            hasPhone: Boolean(player),
            hasPin: Boolean(player && atm.getPin(id)),
            lockedMinutes: player ? atm.lockedMinutes(id) : 0,
            hasAccount: bank.atmAccounts(id).length > 0
        });
    }));

    app.post("/api/panel/atm/unlock", panelAuth, handle(async (req, res) => {
        const id = req.discordId;
        if (!bank.getPlayer(id)) throw fail("Tu n'as pas encore de compte Buckme : crée d'abord ton personnage sur le panel.");
        if (!atm.getPin(id)) throw fail("Tu n'as pas encore de code ATM. Choisis-le dans ton téléphone : app Buckme, rubrique « Code ATM ».");
        if (!bank.atmAccounts(id).length) throw fail("Tu n'as aucun compte ouvert (Buckme, Buckme Pro ou Buck Me Imperial). Va voir un banquier.");
        const pin = String(req.body?.pin || "");
        if (!atm.isValidPin(pin)) throw fail("Le code a 4 chiffres.");
        const result = atm.verifyPin(id, pin);
        if (!result.ok) {
            if (result.lockedMinutes) {
                return res.status(400).json({ error: `Trop de codes faux : distributeur bloqué ${result.lockedMinutes} min. Tu peux revoir ton code dans ton téléphone (Face ID).`, lockedMinutes: result.lockedMinutes });
            }
            return res.status(400).json({ error: `Code incorrect : ${result.left} essai${result.left > 1 ? "s" : ""} restant${result.left > 1 ? "s" : ""}.`, left: result.left });
        }
        const session = screens.createSession(id);
        session.unlocked = true;
        res.json({ session: session.id, ...screen(id) });
    }));

    app.get("/api/panel/atm/:session", panelAuth, handle(async (req, res) => {
        sessionOf(req);
        res.json(screen(req.discordId));
    }));

    app.get("/api/panel/atm/:session/transactions", panelAuth, handle(async (req, res) => {
        sessionOf(req);
        const key = String(req.query.account || "buckme");
        const account = accountsOut(req.discordId).find((a) => a.key === key);
        if (!account) throw fail("Ce compte n'est pas disponible.");
        const wallet = { buckme: "current", savings: "savings", pro: "company", imperial: "imperial" }[key];
        res.json({ account, transactions: bank.getTransactions(account.number, wallet, 30).map(txOut) });
    }));

    app.post("/api/panel/atm/:session/move", panelAuth, handle(async (req, res) => {
        const session = sessionOf(req);
        const id = req.discordId;
        const withdraw = Boolean(req.body?.withdraw);
        const account = String(req.body?.account || "");
        const dollars = screens.parseDollars(req.body?.dollars);
        if (!dollars) throw fail(`Montant invalide : un nombre entier entre 1 et ${screens.MAX_DOLLARS.toLocaleString("fr-FR")} $.`);
        if (!bank.atmAccounts(id).some((a) => a.key === account)) throw fail("Ce compte ne permet pas de retrait ni de dépôt au distributeur.");
        session.account = account;
        const result = withdraw
            ? inv.withdrawCash({ discordId: id, dollars, account })
            : inv.depositCash({ discordId: id, dollars, account });

        const target = result.target;
        if (target.key === "pro") {
            live.emit([target.row.owner_id, ...bank.getMembers(target.row.id).map((m) => m.discord_id)], "bank", {});
        } else {
            live.emit(id, target.key === "imperial" ? "imperial" : "bank", {});
        }
        const amount = bank.formatMoney(dollars * 100);
        await sendLog(client, {
            title: withdraw ? "🏧 Retrait au distributeur (panel)" : "🏧 Dépôt au distributeur (panel)",
            memberId: id,
            fields: [
                { name: "🪪 Titulaire", value: bank.fullName(result.player), inline: true },
                { name: "🏦 Compte", value: `${screens.accountLabel(target)}\n${target.row.account_number.match(/.{2}/g).join(" ")}`, inline: true },
                { name: withdraw ? "💵 Retiré" : "🏦 Déposé", value: `**${amount}**`, inline: true },
                { name: "💵 Liquide sur lui", value: bank.formatMoney(result.cash * 100), inline: true },
                { name: "🏦 Solde du compte", value: bank.formatMoney(bank.balanceOf(target)), inline: true }
            ]
        }).catch(() => {});
        res.json({ ok: true, message: `${withdraw ? "Retrait" : "Dépôt"} de ${amount} effectué.`, ...screen(id) });
    }));

    /* ---------- Cartes bancaires (ex-/carte) ---------- */

    app.get("/api/panel/cards", panelAuth, handle(async (req, res) => {
        res.json({ cards: cardUse.cardsOf(req.discordId), cash: inv.countOf(req.discordId, "argent") });
    }));

    app.post("/api/panel/cards/pay", panelAuth, handle(async (req, res) => {
        const id = req.discordId;
        const amountCents = Math.round(Number(String(req.body?.amount ?? "").replace(",", ".")) * 100);
        if (!Number.isFinite(amountCents) || amountCents < 1) throw fail("Montant invalide.");
        const motif = String(req.body?.motif || "").trim().slice(0, 80);
        const out = cardUse.pay(id, { key: req.body?.key, toAccount: String(req.body?.toAccount || ""), amountCents, note: motif });
        const fields = [
            { name: "💳 Carte", value: out.name, inline: true },
            { name: "🏦 Payé à", value: out.target.name, inline: true },
            { name: "💵 Montant", value: `**${bank.formatMoney(amountCents)}**`, inline: false },
            { name: "📊 Reste à dépenser (30 j)", value: bank.formatMoney(out.usage.payLeft), inline: true }
        ];
        if (motif) fields.push({ name: "📝 Motif", value: motif, inline: true });
        await sendLog(client, { title: `💳 Paiement par carte · ${out.name} (panel)`, memberId: id, color: GOLD, fields }).catch(() => {});
        res.json({ ok: true, message: `Paiement de ${bank.formatMoney(amountCents)} accepté (${out.target.name}).`, cards: cardUse.cardsOf(id), cash: inv.countOf(id, "argent") });
    }));

    app.post("/api/panel/cards/withdraw", panelAuth, handle(async (req, res) => {
        const id = req.discordId;
        const dollars = screens.parseDollars(req.body?.dollars);
        if (!dollars) throw fail(`Montant invalide : un nombre entier entre 1 et ${screens.MAX_DOLLARS.toLocaleString("fr-FR")} $.`);
        const out = cardUse.withdraw(id, { key: req.body?.key, dollars });
        await sendLog(client, {
            title: `💵 Retrait par carte · ${out.name} (panel)`, memberId: id, color: GOLD,
            fields: [
                { name: "💳 Carte", value: out.name, inline: true },
                { name: "💵 Retiré", value: `**${bank.formatMoney(dollars * 100)}**`, inline: true },
                { name: "💵 Liquide sur lui", value: bank.formatMoney(out.cash * 100), inline: true }
            ]
        }).catch(() => {});
        res.json({ ok: true, message: `Retrait de ${bank.formatMoney(dollars * 100)} effectué : le liquide est dans ton inventaire.`, cards: cardUse.cardsOf(id), cash: out.cash });
    }));

    app.post("/api/panel/atm/:session/logout", panelAuth, handle(async (req, res) => {
        screens.endSession(req.params.session);
        res.json({ ok: true });
    }));
}

module.exports = { registerPanelAtmRoutes };
