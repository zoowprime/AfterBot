// =========================================
// BANQUE BUCKME — toutes les règles de l'économie
// -----------------------------------------
// Le bot (commandes /banque, /telephone) et le serveur du téléphone
// passent TOUS par ce fichier. Les vérifications sont faites ici, côté
// serveur : le téléphone ne peut pas tricher.
// Montants en CENTIMES : 12,50 $ => 1250.
// =========================================

const crypto = require("crypto");
const { db, transaction } = require("../database/db");
const plans = require("./bankPlans");

// ---------- Règles du jeu (en dollars) ----------
const CURRENT_CEILING = 500_000;      // plafond compte courant Buckme
const COMPANY_CEILING = 1_500_000;    // plafond compte entreprise Buckme Pro
const MAX_TRANSFER = 10_000_000;      // virement maximum (anti faute de frappe)
const SAVINGS_TIERS = [25_000, 100_000, 500_000, 1_000_000, 2_000_000];
const ACCESS_CODE_LENGTH = 6;
const NOTE_MAX = 120;

// Erreur « normale » (solde insuffisant…) : le message est montré au joueur
class BankError extends Error {}

// ---------- Outils ----------

function formatMoney(cents) {
    const value = Math.abs(cents) / 100;
    const text = value.toLocaleString("fr-FR", {
        minimumFractionDigits: value % 1 === 0 ? 0 : 2,
        maximumFractionDigits: 2
    }).replace(/ | /g, " ");
    return `${cents < 0 ? "−" : ""}${text} $`;
}

function cleanAccount(input) {
    return String(input || "").replace(/\D/g, "");
}

function randomDigits(length) {
    let out = "";
    for (let i = 0; i < length; i++) out += crypto.randomInt(10);
    return out;
}

function checkAmount(amountCents) {
    if (!Number.isSafeInteger(amountCents) || amountCents <= 0) {
        throw new BankError("Montant invalide.");
    }
    if (amountCents > MAX_TRANSFER * 100) {
        throw new BankError(`Un virement ne peut pas dépasser ${formatMoney(MAX_TRANSFER * 100)}.`);
    }
}

function cleanNote(note) {
    return String(note || "").trim().slice(0, NOTE_MAX);
}

const fullName = (p) => `${p.first_name} ${p.last_name}`.trim();

// ---------- Lecture ----------

const q = {
    playerById: db.prepare("SELECT * FROM players WHERE discord_id = ?"),
    playerByAccount: db.prepare("SELECT * FROM players WHERE account_number = ?"),
    playerByPhone: db.prepare("SELECT * FROM players WHERE phone_number = ?"),
    companyById: db.prepare("SELECT * FROM companies WHERE id = ?"),
    companyByAccount: db.prepare("SELECT * FROM companies WHERE account_number = ?"),
    companyByOwner: db.prepare("SELECT * FROM companies WHERE owner_id = ?"),
    companyOfMember: db.prepare(`
        SELECT c.* FROM companies c
        JOIN company_members m ON m.company_id = c.id
        WHERE m.discord_id = ?`),
    accountTaken: db.prepare(`
        SELECT 1 FROM players WHERE account_number = ?
        UNION SELECT 1 FROM companies WHERE account_number = ?
        UNION SELECT 1 FROM imperial_clients WHERE account_number = ?
        UNION SELECT 1 FROM imperial_companies WHERE account_number = ?`),
    imperialCompanyByAccount: db.prepare("SELECT * FROM imperial_companies WHERE account_number = ?"),
    setImperialCompany: db.prepare("UPDATE imperial_companies SET balance = ? WHERE id = ?"),
    imperialAdminOf: db.prepare("SELECT name FROM imperial_companies WHERE admin_id = ? AND status != 'revoked'"),
    imperialMember: db.prepare(`
        SELECT 1 FROM imperial_companies WHERE id = ? AND admin_id = ?
        UNION SELECT 1 FROM imperial_company_members WHERE company_id = ? AND discord_id = ?`),
    imperialByAccount: db.prepare(`
        SELECT i.*, p.first_name, p.last_name FROM imperial_clients i
        JOIN players p ON p.discord_id = i.discord_id
        WHERE i.account_number = ?`),
    imperialById: db.prepare("SELECT * FROM imperial_clients WHERE discord_id = ?"),
    setImperial: db.prepare("UPDATE imperial_clients SET balance = ? WHERE discord_id = ?"),
    imperialAudit: db.prepare(`
        INSERT INTO imperial_audit (at, staff_id, staff_name, action, discord_id, client_name, old_value, new_value, note)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`),
    insertTx: db.prepare(`
        INSERT INTO transactions
            (account_number, wallet, type, amount, label, counterpart_name,
             counterpart_account, note, by_id, by_name, by_role, balance_after, at, card_id)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`),
    setCurrent: db.prepare("UPDATE players SET current_balance = ? WHERE discord_id = ?"),
    setSavings: db.prepare("UPDATE players SET savings_balance = ? WHERE discord_id = ?"),
    setCompany: db.prepare("UPDATE companies SET balance = ? WHERE id = ?")
};

function getPlayer(discordId) {
    return q.playerById.get(String(discordId)) || null;
}

function getPlayerByPhone(phone) {
    return q.playerByPhone.get(String(phone)) || null;
}

function getCompanyByAccount(accountNumber) {
    return q.companyByAccount.get(cleanAccount(accountNumber)) || null;
}

// Le compte entreprise d'un joueur (patron ou membre)
function getCompanyFor(discordId) {
    const owned = q.companyByOwner.get(String(discordId));
    if (owned) return { company: owned, role: "boss" };
    const member = q.companyOfMember.get(String(discordId));
    if (member) return { company: member, role: "member" };
    return null;
}

function getTransactions(accountNumber, wallet, limit = 100) {
    return db.prepare(`
        SELECT * FROM transactions
        WHERE account_number = ? AND wallet = ?
        ORDER BY at DESC, id DESC LIMIT ?`).all(accountNumber, wallet, limit);
}

// Comptes d'un service public (VDPD) : { taken(n), find(n) → { id, account_number, name, balance }, move(row, delta, entry) }
// Leur argent est la caisse de l'entreprise, tenue ailleurs (src/police/account.js)
let services = null;
const registerServiceAccounts = (accounts) => { services = accounts; };

// Qui possède ce numéro de compte ? (pour afficher un nom)
function findAccount(accountNumber) {
    const clean = cleanAccount(accountNumber);
    const player = q.playerByAccount.get(clean);
    if (player) return { kind: "player", name: fullName(player), row: player };
    const company = q.companyByAccount.get(clean);
    if (company) return { kind: "company", name: company.name, row: company };
    // Compte Buck Me Imperial (Banque Winchester) : au nom du client
    const imperial = q.imperialByAccount.get(clean);
    if (imperial) return { kind: "imperial", name: fullName(imperial), row: imperial };
    // Compte professionnel Imperial : au nom de la société, jamais de ses dirigeants
    const imperialCompany = q.imperialCompanyByAccount.get(clean);
    if (imperialCompany) return { kind: "imperial_company", name: imperialCompany.name, row: imperialCompany };
    const service = services?.find(clean);
    if (service) return { kind: "service", name: service.name, row: service };
    return null;
}

// Compte Imperial (perso ou entreprise) fermé : il ne reçoit plus rien
function closedError(target) {
    if ((target.kind === "imperial" || target.kind === "imperial_company") && target.row.status === "revoked") {
        return "Ce compte est clôturé.";
    }
    return null;
}

// Le joueur fait-il partie de cette entreprise Imperial (administrateur ou collaborateur) ?
function isImperialCompanyMember(companyId, discordId) {
    return Boolean(q.imperialMember.get(Number(companyId), String(discordId), Number(companyId), String(discordId)));
}

// Solde d'un compte trouvé par findAccount
function balanceOf(target) {
    return target.kind === "player" ? target.row.current_balance : target.row.balance;
}

function newAccountNumber() {
    for (;;) {
        const n = randomDigits(10);
        if (!q.accountTaken.get(n, n, n, n) && !services?.taken(n)) return n;
    }
}

// ---------- /telephone : création du joueur ----------

function createPlayer({ discordId, firstName, lastName }) {
    return transaction(() => {
        const existing = getPlayer(discordId);
        if (existing) return { player: existing, created: false };

        const count = db.prepare("SELECT COUNT(*) AS n FROM players").get().n;
        if (count >= 10000) throw new BankError("Plus aucun numéro 555-XXXX disponible.");
        let phone;
        do {
            phone = `555-${String(crypto.randomInt(10000)).padStart(4, "0")}`;
        } while (getPlayerByPhone(phone));

        db.prepare(`
            INSERT INTO players (discord_id, first_name, last_name, phone_number, account_number, created_at)
            VALUES (?, ?, ?, ?, ?, ?)`).run(
            String(discordId), firstName.trim(), lastName.trim(), phone, newAccountNumber(), Date.now()
        );
        return { player: getPlayer(discordId), created: true };
    });
}

// Nouveau nom RP (refait avec /personnage après un reset du personnage)
function renamePlayer(discordId, firstName, lastName) {
    db.prepare("UPDATE players SET first_name = ?, last_name = ? WHERE discord_id = ?")
        .run(String(firstName).trim(), String(lastName).trim(), String(discordId));
}

// ---------- Réinitialisation du téléphone (comme un nouveau joueur) ----------
// Efface : numéro, compte Buckme, soldes, historique, connexion au téléphone,
// place dans une entreprise. Au prochain /telephone : tout est neuf.
// Refusé si le joueur est patron (l'argent de l'entreprise serait perdu).
function resetPlayer(discordId) {
    return transaction(() => {
        const id = String(discordId);
        const player = getPlayer(id);
        if (!player) throw new BankError("Ce joueur n'a pas de téléphone : il n'y a rien à réinitialiser.");
        const owned = q.companyByOwner.get(id);
        if (owned) {
            throw new BankError(`Ce joueur est patron de l'entreprise « ${owned.name} ». Son téléphone ne peut pas être réinitialisé tant qu'il possède une entreprise.`);
        }
        const imperial = q.imperialById.get(id);
        if (imperial && imperial.balance > 0) {
            throw new BankError(`Ce joueur a encore ${formatMoney(imperial.balance)} sur son compte Buck Me Imperial. Un banquier doit d'abord le vider (Banque du panel).`);
        }
        // Administrateur d'une entreprise Imperial : la banque doit d'abord en désigner un autre
        const imperialCompany = q.imperialAdminOf.get(id);
        if (imperialCompany) {
            throw new BankError(`Ce joueur est administrateur de l'entreprise Imperial « ${imperialCompany.name} ». Un banquier doit d'abord désigner un autre administrateur.`);
        }
        // Contrats Imperial ouverts (épargne, crédit, placement) : à clôturer d'abord
        const contracts = db.prepare("SELECT COUNT(*) AS n FROM imperial_contracts WHERE client_id = ? AND status = 'active'").get(id);
        if (contracts.n > 0) {
            throw new BankError("Ce joueur a encore des contrats Buck Me Imperial ouverts (épargne, crédit ou placement). Un banquier doit d'abord les clôturer.");
        }
        // Crédit en cours à la banque : la dette ne disparaît pas avec le téléphone
        const loans = db.prepare("SELECT COUNT(*) AS n FROM bank_loans WHERE client_id = ? AND status = 'active'").get(id);
        if (loans.n > 0) {
            throw new BankError("Ce joueur a encore un crédit en cours à la banque. Il doit être remboursé, saisi ou annulé d'abord (catégorie Banque).");
        }
        const company = q.companyOfMember.get(id) || null;

        db.prepare("DELETE FROM company_members WHERE discord_id = ?").run(id);
        // Cartes Buck Me : celles de son compte et celles qu'il portait sur d'autres comptes
        db.prepare("DELETE FROM bank_cards WHERE (account_kind = 'player' AND owner_id = ?) OR holder_id = ?").run(id, id);
        db.prepare("DELETE FROM transactions WHERE account_number = ?").run(player.account_number);
        if (imperial?.account_number) {
            db.prepare("DELETE FROM transactions WHERE account_number = ?").run(imperial.account_number);
        }
        // La connexion Discord (panel) reste valable : sans ligne « players », le téléphone
        // se verrouille tout seul jusqu'au prochain /telephone. On referme seulement
        // les espaces déverrouillés par code (Pro, Imperial, banquier, entreprise).
        db.prepare(`UPDATE sessions SET pro_unlocked = 0, imperial_unlocked = 0, banker_unlocked = 0, company_unlocked = 0
                    WHERE discord_id = ?`).run(id);
        // Son appareil et les données gardées par le téléphone (contacts, fonds d'écran…)
        require("../phone/handsets").forget(id);
        require("../phone/tablets").forget(id);
        db.prepare("DELETE FROM players WHERE discord_id = ?").run(id);
        return { player, company };
    });
}

// ---------- Commandes du banquier ----------

function requirePlayer(discordId) {
    const player = getPlayer(discordId);
    if (!player) throw new BankError("Ce joueur n'a pas encore de téléphone (il doit d'abord créer son personnage sur le panel).");
    return player;
}

function setBuckmeUnlocked(discordId, unlocked) {
    requirePlayer(discordId);
    db.prepare("UPDATE players SET buckme_unlocked = ? WHERE discord_id = ?").run(unlocked ? 1 : 0, String(discordId));
    return getPlayer(discordId);
}

function setSavingsUnlocked(discordId, unlocked) {
    const player = requirePlayer(discordId);
    if (unlocked && !player.buckme_unlocked) {
        throw new BankError("Le compte Buckme de ce joueur doit d'abord être ouvert.");
    }
    db.prepare("UPDATE players SET savings_unlocked = ? WHERE discord_id = ?").run(unlocked ? 1 : 0, String(discordId));
    return getPlayer(discordId);
}

// Plafond du compte (centimes) selon la formule : réglé par le Directeur dans le panel
function ceilingOf(target) {
    // Banque privée Imperial et services publics : pas de plafond de compte
    if (target.kind === "service" || target.kind === "imperial" || target.kind === "imperial_company") return Infinity;
    return target.kind === "player" ? plans.ceilingCents(target.row.bank_plan) : plans.ceilingCents("pro");
}

function roomLeft(target) {
    return ceilingOf(target) - balanceOf(target);
}

function ceilingError(target, amountCents) {
    const left = roomLeft(target);
    if (amountCents <= left) return null;
    const ceiling = ceilingOf(target);
    return left > 0
        ? `Plafond de ${formatMoney(ceiling)} : ce compte ne peut plus recevoir que ${formatMoney(left)}.`
        : `Ce compte a atteint son plafond de ${formatMoney(ceiling)}.`;
}

// Compte gelé par la banque : plus rien ne sort (l'argent peut encore arriver)
function frozenError(target) {
    if ((target.kind === "player" || target.kind === "company") && target.row.frozen_at) {
        return target.kind === "company"
            ? "Le compte de l'entreprise est gelé par la banque : aucune opération sortante possible."
            : "Ce compte est gelé par la banque : aucune opération sortante possible.";
    }
    return null;
}

// Écrit le nouveau solde d'un compte + la ligne d'historique
function applyMovement(target, delta, entry) {
    if (target.kind === "player") {
        const balance = target.row.current_balance + delta;
        q.setCurrent.run(balance, target.row.discord_id);
        target.row.current_balance = balance;
        writeTx(target.row.account_number, "current", delta, balance, entry);
    } else if (target.kind === "imperial") {
        const balance = target.row.balance + delta;
        q.setImperial.run(balance, target.row.discord_id);
        target.row.balance = balance;
        writeTx(target.row.account_number, "imperial", delta, balance, entry);
    } else if (target.kind === "imperial_company") {
        const balance = target.row.balance + delta;
        q.setImperialCompany.run(balance, target.row.id);
        target.row.balance = balance;
        writeTx(target.row.account_number, "imperial_company", delta, balance, entry);
    } else if (target.kind === "service") {
        services.move(target.row, delta, entry);
        target.row.balance += delta;
    } else {
        const balance = target.row.balance + delta;
        q.setCompany.run(balance, target.row.id);
        target.row.balance = balance;
        writeTx(target.row.account_number, "company", delta, balance, entry);
    }
}

// Livret d'un joueur : intérêts versés, frais… (row = ligne players, mise à jour sur place)
function applySavingsMovement(row, delta, entry) {
    const balance = row.savings_balance + delta;
    if (balance < 0) throw new BankError("Solde du livret insuffisant.");
    q.setSavings.run(balance, row.discord_id);
    row.savings_balance = balance;
    writeTx(row.account_number, "savings", delta, balance, entry);
}

function writeTx(accountNumber, wallet, amount, balanceAfter, e) {
    q.insertTx.run(
        accountNumber, wallet, e.type, amount, e.label,
        e.counterpartName || "", e.counterpartAccount || "", e.note || "",
        e.byId || null, e.byName || "", e.byRole || "", balanceAfter, Date.now(), e.cardId || null
    );
}

// Dépôt / retrait par le staff (salaire, espèces déposées…)
// fromVault : fait par un banquier RP, l'argent vient du coffre de la banque (ou y va)
function staffMove({ accountNumber, amountCents, reason, staffId, staffName, credit, fromVault = false }) {
    checkAmount(amountCents);
    return transaction(() => {
        const target = findAccount(accountNumber);
        if (!target) throw new BankError("Numéro de compte introuvable.");
        if (credit) {
            const problem = ceilingError(target, amountCents);
            if (problem) throw new BankError(problem);
        } else {
            const balance = balanceOf(target);
            if (amountCents > balance) throw new BankError(`Solde insuffisant (${formatMoney(balance)}).`);
        }
        const before = balanceOf(target);
        applyMovement(target, credit ? amountCents : -amountCents, {
            type: credit ? "staff_credit" : "staff_debit",
            label: reason ? String(reason).slice(0, 80) : (credit ? "Dépôt Buckme" : "Retrait Buckme"),
            byId: staffId,
            byName: staffName
        });
        if (fromVault) require("./bankVault").moveRaw(credit ? -amountCents : amountCents, `${credit ? "Dépôt sur" : "Retrait sur"} ${target.name}`, staffName);
        // Compte Imperial : trace dans le journal d'audit de la Banque Winchester
        if (target.kind === "imperial" || target.kind === "imperial_company") {
            q.imperialAudit.run(
                Date.now(), String(staffId || ""), String(staffName || ""), credit ? "staff_credit" : "staff_debit",
                target.kind === "imperial" ? target.row.discord_id : `company:${target.row.id}`,
                target.name, String(before), String(balanceOf(target)),
                reason ? String(reason).slice(0, 200) : ""
            );
        }
        return target;
    });
}

// ---------- Distributeur (/atm) ----------
// Les comptes qu'un joueur peut utiliser au distributeur :
//   buckme   : son compte courant (ouvert par un banquier)
//   pro      : le compte Buckme Pro de son entreprise (patron ou membre)
//   imperial : son compte Buck Me Imperial (accès actif)
function atmAccounts(discordId) {
    const me = getPlayer(discordId);
    if (!me) return [];
    const out = [];
    if (me.buckme_unlocked) {
        out.push({ key: "buckme", kind: "player", row: me, name: fullName(me), wallet: "current" });
    }
    const link = getCompanyFor(discordId);
    if (link) {
        out.push({ key: "pro", kind: "company", row: link.company, name: link.company.name, wallet: "company", role: link.role });
    }
    const imperial = q.imperialById.get(me.discord_id);
    if (imperial && imperial.status === "active" && imperial.account_number) {
        out.push({ key: "imperial", kind: "imperial", row: imperial, name: fullName(me), wallet: "imperial" });
    }
    return out;
}

// Retrait : compte => liquide. Dépôt : liquide => compte.
// À appeler DANS une transaction (l'inventaire bouge en même temps).
function cashMovement({ discordId, amountCents, withdraw, account = "buckme" }) {
    checkAmount(amountCents);
    const me = requirePlayer(discordId);
    const target = atmAccounts(discordId).find((a) => a.key === account);
    if (!target) {
        if (account === "buckme") throw new BankError("Ton compte Buckme est verrouillé : un banquier doit d'abord l'ouvrir.");
        if (account === "pro") throw new BankError("Tu n'as accès à aucun compte Buckme Pro.");
        throw new BankError("Ton accès Buck Me Imperial n'est pas actif.");
    }
    if (withdraw) {
        const frozen = frozenError(target);
        if (frozen) throw new BankError(frozen);
        const balance = balanceOf(target);
        if (amountCents > balance) {
            throw new BankError(`Solde insuffisant (${formatMoney(balance)} sur ${account === "pro" ? "le compte de l'entreprise" : "ton compte"}).`);
        }
    } else {
        const problem = ceilingError(target, amountCents);
        if (problem) throw new BankError(problem);
    }
    applyMovement(target, withdraw ? -amountCents : amountCents, {
        type: withdraw ? "atm_withdrawal" : "atm_deposit",
        label: withdraw ? "Retrait ATM" : "Dépôt ATM",
        byId: me.discord_id,
        byName: fullName(me),
        byRole: target.role || ""
    });
    return target;
}

// ---------- Virements (téléphone) ----------

// from = { kind: 'player', discordId } ou { kind: 'company', discordId } (patron/membre)
// fromImperial : depuis le compte Buck Me Imperial du joueur (accès vérifié par l'API)
function transfer({ discordId, fromCompany = false, fromImperial = false, toAccount, amountCents, note }) {
    checkAmount(amountCents);
    const to = cleanAccount(toAccount);
    if (!/^\d{10}$/.test(to)) throw new BankError("Le numéro de compte doit contenir 10 chiffres.");

    return transaction(() => {
        const me = requirePlayer(discordId);
        let source;
        let byRole = "";
        if (fromCompany) {
            const link = getCompanyFor(discordId);
            if (!link) throw new BankError("Vous n'avez accès à aucun compte entreprise.");
            source = { kind: "company", row: link.company, name: link.company.name };
            byRole = link.role;
        } else if (fromImperial) {
            const row = q.imperialById.get(me.discord_id);
            if (!row || row.status !== "active" || !row.account_number) {
                throw new BankError("Votre accès Buck Me Imperial n'est pas actif.");
            }
            source = { kind: "imperial", row, name: fullName(me) };
        } else {
            if (!me.buckme_unlocked) throw new BankError("Votre compte Buckme est verrouillé.");
            source = { kind: "player", row: me, name: fullName(me) };
        }

        const frozen = frozenError(source);
        if (frozen) throw new BankError(frozen);
        if (to === source.row.account_number) {
            throw new BankError("Vous ne pouvez pas vous faire un virement à vous-même.");
        }
        const target = findAccount(to);
        if (!target) throw new BankError("Ce numéro de compte n'existe pas.");
        if (target.kind === "player" && !target.row.buckme_unlocked) {
            throw new BankError("Ce compte n'est pas encore actif.");
        }
        const closed = closedError(target);
        if (closed) throw new BankError(closed);
        // Argent personnel versé à une entreprise dont on fait partie : opération distincte
        const toOwnCompany = target.kind === "imperial_company" && isImperialCompanyMember(target.row.id, me.discord_id);

        const available = balanceOf(source);
        if (amountCents > available) {
            throw new BankError(source.kind === "company" ? "Solde de l'entreprise insuffisant." : "Solde insuffisant.");
        }
        const problem = ceilingError(target, amountCents);
        if (problem) throw new BankError(problem);

        const cleanedNote = cleanNote(note);
        applyMovement(source, -amountCents, {
            type: toOwnCompany ? "personal_to_company" : "transfer_out",
            label: target.name,
            counterpartName: target.name,
            counterpartAccount: target.row.account_number,
            note: cleanedNote,
            byId: me.discord_id,
            byName: fullName(me),
            byRole
        });
        applyMovement(target, amountCents, {
            type: toOwnCompany ? "personal_to_company" : "transfer_in",
            label: source.name,
            counterpartName: source.name,
            counterpartAccount: source.row.account_number,
            note: cleanedNote,
            byId: me.discord_id,
            byName: fullName(me),
            byRole
        });
        return { source, target };
    });
}

// Compte courant => épargne (seul mouvement possible vers/depuis l'épargne)
function depositToSavings({ discordId, amountCents }) {
    checkAmount(amountCents);
    return transaction(() => {
        const me = requirePlayer(discordId);
        if (!me.buckme_unlocked) throw new BankError("Votre compte Buckme est verrouillé.");
        if (!me.savings_unlocked) throw new BankError("Votre compte épargne est verrouillé.");
        if (me.frozen_at) throw new BankError("Votre compte est gelé par la banque.");
        if (amountCents > me.current_balance) throw new BankError("Solde insuffisant.");
        const savingsMax = plans.savingsCeilingCents(me.bank_plan);
        if (me.savings_balance + amountCents > savingsMax) {
            const left = Math.max(0, savingsMax - me.savings_balance);
            throw new BankError(left > 0
                ? `Plafond du livret : ${formatMoney(savingsMax)}. Vous pouvez encore y placer ${formatMoney(left)}.`
                : `Votre livret a atteint son plafond de ${formatMoney(savingsMax)}.`);
        }

        const current = me.current_balance - amountCents;
        const savings = me.savings_balance + amountCents;
        q.setCurrent.run(current, me.discord_id);
        q.setSavings.run(savings, me.discord_id);
        const entry = { type: "savings_deposit", label: "Dépôt sur l'épargne", byId: me.discord_id, byName: fullName(me) };
        writeTx(me.account_number, "current", -amountCents, current, { ...entry, label: "Vers l'épargne" });
        writeTx(me.account_number, "savings", amountCents, savings, entry);
        return getPlayer(discordId);
    });
}

// ---------- Buckme Pro ----------

function hashCode(code) {
    const salt = crypto.randomBytes(16).toString("hex");
    const hash = crypto.scryptSync(String(code), salt, 32).toString("hex");
    return `${salt}:${hash}`;
}

function checkCode(code, stored) {
    const [salt, hash] = String(stored).split(":");
    const test = crypto.scryptSync(String(code), salt, 32);
    return crypto.timingSafeEqual(test, Buffer.from(hash, "hex"));
}

// Le banquier crée le compte entreprise. Renvoie le code EN CLAIR une seule fois.
function createCompany({ name, ownerId }) {
    return transaction(() => {
        const owner = requirePlayer(ownerId);
        if (!owner.buckme_unlocked) throw new BankError("Le compte Buckme du patron doit d'abord être ouvert.");
        if (getCompanyFor(ownerId)) throw new BankError("Ce joueur a déjà accès à un compte entreprise.");
        const code = randomDigits(ACCESS_CODE_LENGTH);
        const accountNumber = newAccountNumber();
        db.prepare(`
            INSERT INTO companies (name, account_number, owner_id, access_code_hash, created_at)
            VALUES (?, ?, ?, ?, ?)`).run(String(name).trim().slice(0, 40), accountNumber, owner.discord_id, hashCode(code), Date.now());
        return { company: getCompanyByAccount(accountNumber), code };
    });
}

function regenerateCode(accountNumber) {
    const company = getCompanyByAccount(accountNumber);
    if (!company) throw new BankError("Compte entreprise introuvable.");
    const code = randomDigits(ACCESS_CODE_LENGTH);
    db.prepare("UPDATE companies SET access_code_hash = ? WHERE id = ?").run(hashCode(code), company.id);
    // Le patron devra retaper le nouveau code sur son téléphone
    db.prepare("UPDATE sessions SET pro_unlocked = 0 WHERE discord_id = ?").run(company.owner_id);
    return { company, code };
}

function verifyAccessCode(companyId, code) {
    const company = q.companyById.get(companyId);
    if (!company || !/^\d{6}$/.test(String(code))) return false;
    return checkCode(code, company.access_code_hash);
}

function getMembers(companyId) {
    return db.prepare(`
        SELECT p.discord_id, p.first_name, p.last_name, p.phone_number, m.added_at
        FROM company_members m JOIN players p ON p.discord_id = m.discord_id
        WHERE m.company_id = ? ORDER BY p.first_name, p.last_name`).all(companyId);
}

function requireBoss(discordId) {
    const link = getCompanyFor(discordId);
    if (!link || link.role !== "boss") throw new BankError("Seul le patron peut gérer l'équipe.");
    return link.company;
}

function addMember({ bossId, phone }) {
    return transaction(() => {
        const company = requireBoss(bossId);
        const player = getPlayerByPhone(phone);
        if (!player) throw new BankError("Aucun joueur n'a ce numéro de téléphone.");
        if (player.discord_id === company.owner_id) throw new BankError("Vous êtes déjà le patron.");
        const other = getCompanyFor(player.discord_id);
        if (other && other.company.id === company.id) throw new BankError(`${fullName(player)} fait déjà partie de l'équipe.`);
        if (other) throw new BankError(`${fullName(player)} a déjà accès à une autre entreprise.`);
        db.prepare("INSERT INTO company_members (company_id, discord_id, added_at) VALUES (?, ?, ?)")
            .run(company.id, player.discord_id, Date.now());
        return player;
    });
}

function removeMember({ bossId, memberId }) {
    const company = requireBoss(bossId);
    db.prepare("DELETE FROM company_members WHERE company_id = ? AND discord_id = ?").run(company.id, String(memberId));
}

module.exports = {
    BankError,
    registerServiceAccounts,
    CURRENT_CEILING,
    COMPANY_CEILING,
    MAX_TRANSFER,
    SAVINGS_TIERS,
    ACCESS_CODE_LENGTH,
    formatMoney,
    fullName,
    cleanAccount,
    getPlayer,
    getPlayerByPhone,
    getCompanyByAccount,
    getCompanyFor,
    newAccountNumber,
    balanceOf,
    applyMovement,
    applySavingsMovement,
    ceilingError,
    ceilingOf,
    frozenError,
    checkAmount,
    cleanNote,
    getTransactions,
    findAccount,
    closedError,
    isImperialCompanyMember,
    createPlayer,
    resetPlayer,
    renamePlayer,
    setBuckmeUnlocked,
    setSavingsUnlocked,
    staffMove,
    cashMovement,
    atmAccounts,
    transfer,
    depositToSavings,
    createCompany,
    regenerateCode,
    verifyAccessCode,
    getMembers,
    addMember,
    removeMember
};
