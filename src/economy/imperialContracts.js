// =========================================
// BUCK ME IMPERIAL — CONTRATS (épargne, crédit, placement)
// -----------------------------------------
// Ouverts par un banquier Winchester, aux conditions négociées avec le client
// (texte libre : aucun taux fixe n'est affiché ni calculé ici). Les intérêts,
// la valeur d'un placement et le coût d'un crédit sont saisis par le banquier.
//
// Chaque mouvement :
// - se fait en une seule transaction (compte Imperial + contrat ensemble) ;
// - est noté dans imperial_contract_ops (historique du contrat) ;
// - s'il vient d'un banquier, est écrit dans le journal d'audit.
//
// balance : épargne = somme placée ; crédit = reste à rembourser ;
//           placement = valeur actuelle.
//
// Le même code sert aux clients (imperial_contracts) et aux entreprises
// (imperial_company_contracts) : voir createContracts() en bas du fichier.
// =========================================

const { db, transaction } = require("../database/db");
const bank = require("./bank");
const vault = require("./bankVault");

const { BankError } = bank;
const MAX_AMOUNT = 100_000_000_00; // 100 M$ par opération

const KIND_LABELS = { savings: "Épargne", loan: "Crédit", investment: "Placement" };

// Ce que chaque type de contrat accepte (qui = client ou banquier)
const OPS = {
    savings: {
        client: ["deposit"],
        banker: ["deposit", "withdraw", "interest"]
    },
    loan: {
        client: ["repay"],
        banker: ["repay", "adjust_up", "adjust_down"]
    },
    investment: {
        client: ["deposit"],
        banker: ["deposit", "value_up", "value_down"]
    }
};

const OP_LABELS = {
    open: "Ouverture",
    deposit: "Versement",
    withdraw: "Retrait vers le compte",
    interest: "Intérêts versés",
    repay: "Remboursement",
    adjust_up: "Ajustement (hausse)",
    adjust_down: "Ajustement (baisse)",
    value_up: "Revalorisation (hausse)",
    value_down: "Revalorisation (baisse)",
    close: "Clôture"
};

const auditInsert = db.prepare(`
    INSERT INTO imperial_audit (at, staff_id, staff_name, action, discord_id, client_name, old_value, new_value, note)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`);

function checkMoney(cents, label = "Montant") {
    if (!Number.isSafeInteger(cents) || cents <= 0) throw new BankError(`${label} invalide.`);
    if (cents > MAX_AMOUNT) throw new BankError(`${label} trop élevé (maximum ${bank.formatMoney(MAX_AMOUNT)}).`);
}

// Montants du journal Imperial en dollars américains : $1,250,000.00
const usd = (cents) => `$${(cents / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const contractName = (c) => `${KIND_LABELS[c.kind]} « ${c.title} »`;

// scope :
//   table, opsTable : tables des contrats et de leurs mouvements
//   owner(id)       : ligne du titulaire { status, account_number } ou null
//   key(id)         : identifiant tel qu'il est rangé dans client_id
//   auditOf(id)     : { id, name } écrits dans le journal d'audit
//   noOwner         : message si le titulaire n'existe pas
function createContracts(scope) {
    const q = {
        contract: db.prepare(`SELECT * FROM ${scope.table} WHERE id = ?`),
        ofClient: db.prepare(`SELECT * FROM ${scope.table} WHERE client_id = ? ORDER BY status = 'active' DESC, id DESC`),
        insert: db.prepare(`
            INSERT INTO ${scope.table} (client_id, kind, title, conditions, end_date, principal, balance, opened_at, opened_by)
            VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)`),
        setBalance: db.prepare(`UPDATE ${scope.table} SET balance = ? WHERE id = ?`),
        close: db.prepare(`UPDATE ${scope.table} SET status = 'closed', balance = 0, closed_at = ?, closed_by = ? WHERE id = ?`),
        op: db.prepare(`
            INSERT INTO ${scope.opsTable} (contract_id, at, type, amount, balance_after, by_name, note)
            VALUES (?, ?, ?, ?, ?, ?, ?)`),
        ops: db.prepare(`SELECT * FROM ${scope.opsTable} WHERE contract_id = ? ORDER BY id DESC LIMIT ?`),
        totals: db.prepare(`SELECT kind, SUM(balance) AS total, COUNT(*) AS n FROM ${scope.table} WHERE status = 'active' GROUP BY kind`)
    };

    function requireContract(contractId) {
        const contract = q.contract.get(Number(contractId));
        if (!contract) throw new BankError("Contrat introuvable.");
        return contract;
    }

    // Compte Imperial du titulaire, prêt à bouger (findAccount renvoie la ligne fraîche)
    function accountOf(clientId) {
        const client = scope.owner(clientId);
        if (!client) throw new BankError(scope.noOwner);
        return { client, target: bank.findAccount(client.account_number) };
    }

    function audit(staff, action, contract, oldValue, newValue, note) {
        const who = scope.auditOf(contract.client_id);
        auditInsert.run(
            Date.now(), String(staff.id), String(staff.name || "").slice(0, 80), action, String(who.id),
            who.name || "", oldValue ? `Contrat #${contract.id} : ${oldValue}` : "",
            `Contrat #${contract.id} : ${newValue}`, String(note || "").slice(0, 200)
        );
    }

    // Argent qui passe du compte Imperial au contrat (négatif) ou du contrat au compte (positif)
    function moveAccount(target, delta, contract, byId, byName) {
        if (delta < 0 && bank.balanceOf(target) < -delta) {
            throw new BankError(`Solde insuffisant sur le compte Imperial (${bank.formatMoney(bank.balanceOf(target))}).`);
        }
        bank.applyMovement(target, delta, {
            type: delta < 0 ? "contract_out" : "contract_in",
            label: contractName(contract).slice(0, 80),
            counterpartName: KIND_LABELS[contract.kind],
            byId,
            byName
        });
    }

    function writeOp(contract, type, amount, balanceAfter, byName, note) {
        q.op.run(contract.id, Date.now(), type, amount, balanceAfter, String(byName || "").slice(0, 80), String(note || "").slice(0, 200));
    }

    // ---------- Ouverture (banquier) ----------
    // savings : amountCents (facultatif) = premier versement pris sur le compte
    // loan : amountCents = somme prêtée (versée sur le compte), totalDueCents = total à rembourser
    // investment : amountCents = somme investie (prise sur le compte)
    function open({ clientId, kind, title, conditions = "", endDate = "", amountCents = 0, totalDueCents, staff, note = "" }) {
        if (!KIND_LABELS[kind]) throw new BankError("Type de contrat inconnu.");
        const cleanTitle = String(title || "").trim().slice(0, 60);
        if (cleanTitle.length < 2) throw new BankError("Donnez un nom au contrat.");
        const cleanConditions = String(conditions || "").trim().slice(0, 600);
        if (cleanConditions.length < 3) throw new BankError("Indiquez les conditions négociées avec le client.");
        const amount = Number(amountCents) || 0;
        if (kind !== "savings" || amount) checkMoney(amount, kind === "loan" ? "Montant prêté" : "Montant");
        let due = 0;
        if (kind === "loan") {
            due = Number(totalDueCents);
            checkMoney(due, "Total à rembourser");
            if (due < amount) throw new BankError("Le total à rembourser ne peut pas être inférieur à la somme prêtée.");
        }
        return transaction(() => {
            const { client, target } = accountOf(clientId);
            if (client.status !== "active") throw new BankError("L'accès de ce titulaire n'est pas actif.");
            const info = q.insert.run(scope.key(clientId), kind, cleanTitle, cleanConditions, String(endDate || "").slice(0, 30),
                amount, Date.now(), String(staff.name || ""));
            const contract = q.contract.get(info.lastInsertRowid);
            let balance = 0;
            if (kind === "loan") {
                // La banque prête : la somme arrive sur le compte, le client doit le total négocié
                moveAccount(target, amount, contract, staff.id, staff.name);
                vault.moveRaw(-amount, `${contractName(contract)} versé`, staff.name);
                balance = due;
            } else if (amount) {
                moveAccount(target, -amount, contract, staff.id, staff.name);
                balance = amount;
            }
            q.setBalance.run(balance, contract.id);
            writeOp(contract, "open", amount, balance, staff.name, note);
            audit(staff, "contract_open", contract, "", `${contractName(contract)} · ${usd(balance)}`, note || cleanConditions);
            return q.contract.get(contract.id);
        });
    }

    // ---------- Mouvements ----------
    // by = { id, name, banker: true|false }
    function operate({ contractId, type, amountCents, by, note = "" }) {
        const amount = Number(amountCents);
        checkMoney(amount);
        return transaction(() => {
            const contract = requireContract(contractId);
            if (contract.status !== "active") throw new BankError("Ce contrat est clôturé.");
            const allowed = OPS[contract.kind][by.banker ? "banker" : "client"];
            if (!allowed.includes(type)) throw new BankError("Opération impossible sur ce contrat.");
            const { client, target } = accountOf(contract.client_id);
            if (client.status === "revoked") throw new BankError("Ce compte est clôturé.");
            if (!by.banker && client.status !== "active") throw new BankError("Votre accès Buck Me Imperial n'est pas actif.");
            if (by.banker && String(note).trim().length < 3) throw new BankError("Indiquez le motif de l'opération.");

            let balance = contract.balance;
            switch (type) {
                case "deposit":
                    moveAccount(target, -amount, contract, by.id, by.name);
                    balance += amount;
                    break;
                case "withdraw":
                    if (amount > balance) throw new BankError(`Le contrat ne contient que ${bank.formatMoney(balance)}.`);
                    moveAccount(target, amount, contract, by.id, by.name);
                    balance -= amount;
                    break;
                case "repay":
                    if (amount > balance) throw new BankError(`Il ne reste que ${bank.formatMoney(balance)} à rembourser.`);
                    moveAccount(target, -amount, contract, by.id, by.name);
                    vault.moveRaw(amount, `${contractName(contract)} remboursé`, by.name);
                    balance -= amount;
                    break;
                case "interest":
                case "adjust_up":
                case "value_up":
                    balance += amount;
                    break;
                case "adjust_down":
                case "value_down":
                    if (amount > balance) throw new BankError(`Le contrat est à ${bank.formatMoney(balance)}.`);
                    balance -= amount;
                    break;
            }
            // Épargne et placement : ce que le contrat gagne ou perd vient du coffre ou y va
            // (l'ajustement d'un crédit change la dette, pas l'argent)
            if (["interest", "value_up"].includes(type)) vault.moveRaw(-amount, `${contractName(contract)} · ${OP_LABELS[type]}`, by.name);
            if (type === "value_down") vault.moveRaw(amount, `${contractName(contract)} · ${OP_LABELS[type]}`, by.name);
            if (balance > MAX_AMOUNT * 10) throw new BankError("Montant du contrat trop élevé.");
            q.setBalance.run(balance, contract.id);
            const signed = ["withdraw", "repay", "adjust_down", "value_down"].includes(type) ? -amount : amount;
            writeOp(contract, type, signed, balance, by.name, note);
            if (by.banker) {
                audit(by, `contract_${type}`, contract, usd(contract.balance), usd(balance), note);
            }
            return q.contract.get(contract.id);
        });
    }

    // ---------- Clôture (banquier) ----------
    // Épargne / placement : ce qui reste revient sur le compte.
    // Crédit : clôture possible avec un reste dû seulement en le remettant (motif obligatoire).
    function closeContract({ contractId, staff, note = "" }) {
        return transaction(() => {
            const contract = requireContract(contractId);
            if (contract.status !== "active") throw new BankError("Ce contrat est déjà clôturé.");
            const { target } = accountOf(contract.client_id);
            if (contract.kind === "loan") {
                if (contract.balance > 0 && String(note).trim().length < 3) {
                    throw new BankError(`Il reste ${bank.formatMoney(contract.balance)} à rembourser : indiquez le motif de la remise.`);
                }
            } else if (contract.balance > 0) {
                moveAccount(target, contract.balance, contract, staff.id, staff.name);
            }
            q.close.run(Date.now(), String(staff.name || ""), contract.id);
            writeOp(contract, "close", contract.kind === "loan" ? -contract.balance : contract.balance, 0, staff.name, note);
            audit(staff, "contract_close", contract, usd(contract.balance), "clôturé", note);
            return q.contract.get(contract.id);
        });
    }

    // ---------- Lecture ----------

    function contractsOf(clientId) {
        return q.ofClient.all(scope.key(clientId));
    }

    function opsOf(contractId, limit = 40) {
        return q.ops.all(Number(contractId), limit);
    }

    // Encours total par type (tableau de bord du banquier)
    function totals() {
        const out = { savings: 0, loan: 0, investment: 0, count: 0 };
        for (const row of q.totals.all()) {
            out[row.kind] = row.total || 0;
            out.count += row.n;
        }
        return out;
    }

    return {
        KIND_LABELS,
        OP_LABELS,
        OPS,
        getContract: (id) => q.contract.get(Number(id)) || null,
        contractName,
        open,
        operate,
        closeContract,
        contractsOf,
        opsOf,
        totals
    };
}

// Contrats des clients particuliers
const clientRow = db.prepare("SELECT * FROM imperial_clients WHERE discord_id = ?");
const personal = createContracts({
    table: "imperial_contracts",
    opsTable: "imperial_contract_ops",
    owner: (id) => clientRow.get(String(id)) || null,
    key: (id) => String(id),
    auditOf: (id) => {
        const player = bank.getPlayer(id);
        return { id: String(id), name: player ? bank.fullName(player) : "" };
    },
    noOwner: "Ce joueur n'est pas client Buck Me Imperial."
});

module.exports = { ...personal, createContracts };
