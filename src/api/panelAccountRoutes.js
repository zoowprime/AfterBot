// =========================================
// PANEL — COMPTE BANCAIRE DE L'ENTREPRISE (app « Buckme » de toutes les tablettes)
// -----------------------------------------
//   GET  /api/panel/trade/:companyId/account                  compte, historique, membres, factures à payer
//   GET  /api/panel/trade/:companyId/account/holder/:number   nom du titulaire d'un numéro, avant un virement
//   POST /api/panel/trade/:companyId/account/unlock           { code }  (+ /lock)
//   POST /api/panel/trade/:companyId/account/choose           { key }  patron : quel compte montrer
//   POST /api/panel/trade/:companyId/account/transfer         { playerId | toAccount, amountCents, note }
//   POST /api/panel/trade/:companyId/account/till/:op         patron : in (caisse -> compte) | out { amount }
//   POST /api/panel/trade/:companyId/account/bills/:id        titulaire : payer une facture de la banque
// Les règles et les droits sont dans src/trade/account.js. Fermé hors session (rpGate).
// =========================================

const company = require("../company/company");
const inv = require("../inventory/inventory");
const bank = require("../economy/bank");
const account = require("../trade/account");

const TRIES = 5;
const TRY_WINDOW_MS = 10 * 60_000;

function registerPanelAccountRoutes(app, { panelAuth, txOut, notifyAccount, makeLimiter }) {
    const mayTry = makeLimiter(TRIES, TRY_WINDOW_MS);
    const handle = (fn) => (req, res) => {
        try {
            fn(req, res, { actorId: req.discordId, companyId: Number(req.params.companyId), session: req.session });
        } catch (error) {
            if (error instanceof company.CompanyError || error instanceof inv.InventoryError || error instanceof bank.BankError) {
                return res.status(400).json({ error: error.message.replace(/\*\*/g, "") });
            }
            console.error("❌ Erreur compte d'entreprise panel :", error);
            res.status(500).json({ error: "Erreur du serveur, réessaie." });
        }
    };
    const root = "/api/panel/trade/:companyId/account";
    const view = (who) => {
        const out = account.view(who);
        return out.transactions ? { ...out, transactions: out.transactions.map(txOut) } : out;
    };
    const done = (res, who, message) => res.json({ message, account: view(who) });

    app.get(root, panelAuth, handle((req, res, who) => {
        res.json(view(who));
    }));

    app.get(`${root}/holder/:number`, panelAuth, handle((req, res, who) => {
        res.json(account.lookup(who, req.params.number));
    }));

    app.post(`${root}/unlock`, panelAuth, handle((req, res, who) => {
        if (!mayTry(who.actorId)) throw new bank.BankError("Trop d'essais. Réessaie dans 10 minutes.");
        account.unlock(who, req.body?.code);
        done(res, who, "Compte ouvert.");
    }));

    app.post(`${root}/lock`, panelAuth, handle((req, res, who) => {
        account.lock(who);
        done(res, who, "Compte verrouillé.");
    }));

    app.post(`${root}/choose`, panelAuth, handle((req, res, who) => {
        account.choose(who, String(req.body?.key || ""));
        done(res, who, "La tablette montre ce compte.");
    }));

    app.post(`${root}/transfer`, panelAuth, handle((req, res, who) => {
        const { playerId, toAccount, amountCents, note } = req.body || {};
        const out = account.transfer(who, { playerId, toAccount, amountCents, note });
        notifyAccount(out.to);
        notifyAccount(out.from);
        done(res, who, `${bank.formatMoney(amountCents)} envoyés à ${out.name}.`);
    }));

    app.post(`${root}/till/:op`, panelAuth, handle((req, res, who) => {
        const { op } = req.params;
        if (!["in", "out"].includes(op)) return res.status(404).json({ error: "Action inconnue." });
        const out = account.moveTill(who, op, req.body?.amount);
        notifyAccount(out.account);
        done(res, who, op === "in" ? `${bank.formatMoney(out.amount)} déposés sur le compte.` : `${bank.formatMoney(out.amount)} remis dans la caisse.`);
    }));

    app.post(`${root}/bills/:id`, panelAuth, handle((req, res, who) => {
        const out = account.payBill(who, req.params.id);
        notifyAccount(out.account);
        notifyAccount(out.invoice.issuerAccount);
        done(res, who, `Facture de ${out.invoice.issuerName} payée.`);
    }));
}

module.exports = { registerPanelAccountRoutes };
