// =========================================
// BASE DE DONNÉES AFTERBOT (SQLite intégré à Node)
// -----------------------------------------
// Un seul fichier partagé entre le bot Discord et le serveur du téléphone.
// Chemin : DATABASE_PATH dans .env, sinon database/afterbot.db
// Montants toujours en CENTIMES (nombres entiers).
// =========================================

const fs = require("fs");
const path = require("path");
const { DatabaseSync } = require("node:sqlite");

const dbPath = process.env.DATABASE_PATH
    || path.join(__dirname, "..", "..", "database", "afterbot.db");

if (dbPath !== ":memory:") {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
}

const db = new DatabaseSync(dbPath);

db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 5000;

    -- Un joueur = un compte Discord, créé par /telephone
    CREATE TABLE IF NOT EXISTS players (
        discord_id        TEXT PRIMARY KEY,
        first_name        TEXT NOT NULL,
        last_name         TEXT NOT NULL,
        phone_number      TEXT NOT NULL UNIQUE,
        account_number    TEXT NOT NULL UNIQUE,
        buckme_unlocked   INTEGER NOT NULL DEFAULT 0,
        savings_unlocked  INTEGER NOT NULL DEFAULT 0,
        current_balance   INTEGER NOT NULL DEFAULT 0 CHECK (current_balance >= 0),
        savings_balance   INTEGER NOT NULL DEFAULT 0 CHECK (savings_balance >= 0),
        created_at        INTEGER NOT NULL
    );

    -- Comptes entreprise Buckme Pro, créés par le banquier
    CREATE TABLE IF NOT EXISTS companies (
        id                INTEGER PRIMARY KEY AUTOINCREMENT,
        name              TEXT NOT NULL,
        account_number    TEXT NOT NULL UNIQUE,
        balance           INTEGER NOT NULL DEFAULT 0 CHECK (balance >= 0),
        owner_id          TEXT NOT NULL REFERENCES players(discord_id),
        access_code_hash  TEXT NOT NULL,
        created_at        INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS company_members (
        company_id  INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
        discord_id  TEXT NOT NULL REFERENCES players(discord_id),
        added_at    INTEGER NOT NULL,
        PRIMARY KEY (company_id, discord_id)
    );

    -- Historique : une ligne par mouvement et par compte concerné
    CREATE TABLE IF NOT EXISTS transactions (
        id                   INTEGER PRIMARY KEY AUTOINCREMENT,
        account_number       TEXT NOT NULL,
        wallet               TEXT NOT NULL,      -- current | savings | company
        type                 TEXT NOT NULL,      -- transfer_out | transfer_in | savings_deposit | staff_credit | staff_debit
        amount               INTEGER NOT NULL,   -- négatif = sortie
        label                TEXT NOT NULL,
        counterpart_name     TEXT NOT NULL DEFAULT '',
        counterpart_account  TEXT NOT NULL DEFAULT '',
        note                 TEXT NOT NULL DEFAULT '',
        by_id                TEXT,
        by_name              TEXT NOT NULL DEFAULT '',
        by_role              TEXT NOT NULL DEFAULT '',
        balance_after        INTEGER NOT NULL,
        at                   INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_tx_account ON transactions(account_number, wallet, at DESC);

    -- Sessions du téléphone (connexion Discord)
    CREATE TABLE IF NOT EXISTS sessions (
        token_hash    TEXT PRIMARY KEY,
        discord_id    TEXT NOT NULL,
        pro_unlocked  INTEGER NOT NULL DEFAULT 0,
        expires_at    INTEGER NOT NULL
    );
`);

// ---------- Mises à jour de la base (sans rien perdre) ----------
// phone_claimed : 0 = téléphone jamais ouvert depuis la création (ou le reset)
// du joueur. Le téléphone s'efface alors et refait la configuration de bienvenue.
const playerColumns = db.prepare("PRAGMA table_info(players)").all().map((c) => c.name);
if (!playerColumns.includes("phone_claimed")) {
    db.exec(`
        ALTER TABLE players ADD COLUMN phone_claimed INTEGER NOT NULL DEFAULT 0;
        UPDATE players SET phone_claimed = 1; -- joueurs déjà existants : on garde leur téléphone
    `);
}

// Distributeur /atm : code à 4 chiffres du joueur (le même pour Buckme, Pro et Imperial).
// Gardé lisible pour que le joueur puisse le revoir dans l'app (Face ID).
// atm_fails / atm_locked_until : 3 mauvais codes => distributeur bloqué quelques minutes.
if (!playerColumns.includes("atm_pin")) {
    db.exec(`
        ALTER TABLE players ADD COLUMN atm_pin TEXT;
        ALTER TABLE players ADD COLUMN atm_fails INTEGER NOT NULL DEFAULT 0;
        ALTER TABLE players ADD COLUMN atm_locked_until INTEGER NOT NULL DEFAULT 0;
    `);
}

// ---------- Buck Me Imperial (Banque Winchester) ----------
// imperial_clients : un client = un joueur dont le banquier a activé l'accès.
//   status : active | suspended | revoked (révoqué = définitif)
// imperial_audit : journal de TOUTES les interventions des banquiers.
//   Pas de lien vers players : la trace reste même si le joueur est effacé.
db.exec(`
    CREATE TABLE IF NOT EXISTS imperial_clients (
        discord_id         TEXT PRIMARY KEY REFERENCES players(discord_id) ON DELETE CASCADE,
        status             TEXT NOT NULL CHECK (status IN ('active', 'suspended', 'revoked')),
        access_code_hash   TEXT NOT NULL,
        activated_at       INTEGER NOT NULL,
        activated_by_id    TEXT NOT NULL,
        activated_by_name  TEXT NOT NULL,
        updated_at         INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS imperial_audit (
        id           INTEGER PRIMARY KEY AUTOINCREMENT,
        at           INTEGER NOT NULL,
        staff_id     TEXT NOT NULL,
        staff_name   TEXT NOT NULL,
        action       TEXT NOT NULL,
        discord_id   TEXT NOT NULL,
        client_name  TEXT NOT NULL DEFAULT '',
        old_value    TEXT NOT NULL DEFAULT '',
        new_value    TEXT NOT NULL DEFAULT '',
        note         TEXT NOT NULL DEFAULT ''
    );
    CREATE INDEX IF NOT EXISTS idx_imperial_audit ON imperial_audit(discord_id, at DESC);
`);

// Compte Imperial du client : SÉPARÉ de son compte Buckme (numéro et solde à lui).
// Le numéro est donné à l'activation (voir economy/imperial.js).
const imperialColumns = db.prepare("PRAGMA table_info(imperial_clients)").all().map((c) => c.name);
if (!imperialColumns.includes("account_number")) {
    db.exec(`
        ALTER TABLE imperial_clients ADD COLUMN account_number TEXT;
        ALTER TABLE imperial_clients ADD COLUMN balance INTEGER NOT NULL DEFAULT 0 CHECK (balance >= 0);
        CREATE UNIQUE INDEX IF NOT EXISTS idx_imperial_account ON imperial_clients(account_number);
    `);
}

// Cartes IMPERIAL NOIR : rattachées au compte Imperial d'un client (owner_id).
//   kind : primary (carte du titulaire) | secondary (personne autorisée : holder_id)
//   status : active | blocked (bloquée par le client) | suspended (par la banque)
//            | lost (perdue/compromise, définitif) | disabled (désactivée, définitif)
//   Plafonds en centimes, calculés sur 30 jours glissants.
// imperial_requests : demandes du client à son banquier (nouvelle carte, plafonds…)
db.exec(`
    CREATE TABLE IF NOT EXISTS imperial_cards (
        id               INTEGER PRIMARY KEY AUTOINCREMENT,
        owner_id         TEXT NOT NULL REFERENCES imperial_clients(discord_id) ON DELETE CASCADE,
        holder_id        TEXT NOT NULL REFERENCES players(discord_id) ON DELETE CASCADE,
        kind             TEXT NOT NULL CHECK (kind IN ('primary', 'secondary')),
        relation         TEXT NOT NULL DEFAULT '',
        number           TEXT NOT NULL UNIQUE,
        expires          TEXT NOT NULL,
        status           TEXT NOT NULL DEFAULT 'active',
        pay_limit        INTEGER NOT NULL CHECK (pay_limit >= 0),
        withdraw_limit   INTEGER NOT NULL CHECK (withdraw_limit >= 0),
        created_at       INTEGER NOT NULL,
        created_by       TEXT NOT NULL DEFAULT ''
    );
    CREATE INDEX IF NOT EXISTS idx_imperial_cards_owner ON imperial_cards(owner_id);
    CREATE INDEX IF NOT EXISTS idx_imperial_cards_holder ON imperial_cards(holder_id);

    CREATE TABLE IF NOT EXISTS imperial_requests (
        id           INTEGER PRIMARY KEY AUTOINCREMENT,
        client_id    TEXT NOT NULL REFERENCES imperial_clients(discord_id) ON DELETE CASCADE,
        kind         TEXT NOT NULL,
        payload      TEXT NOT NULL DEFAULT '{}',
        status       TEXT NOT NULL DEFAULT 'pending',
        created_at   INTEGER NOT NULL,
        handled_by   TEXT NOT NULL DEFAULT '',
        handled_at   INTEGER,
        response     TEXT NOT NULL DEFAULT ''
    );
`);

const txColumns = db.prepare("PRAGMA table_info(transactions)").all().map((c) => c.name);
if (!txColumns.includes("card_id")) {
    db.exec("ALTER TABLE transactions ADD COLUMN card_id INTEGER");
}

// imperial_unlocked : le client a tapé son code Imperial sur ce téléphone
const sessionColumns = db.prepare("PRAGMA table_info(sessions)").all().map((c) => c.name);
if (!sessionColumns.includes("imperial_unlocked")) {
    db.exec("ALTER TABLE sessions ADD COLUMN imperial_unlocked INTEGER NOT NULL DEFAULT 0");
}

// Banquiers Winchester : accès à l'espace banquier de l'app (code à eux).
//   Nommés avec /imperial banquier-ajouter ; « active = 0 » = retiré.
db.exec(`
    CREATE TABLE IF NOT EXISTS imperial_bankers (
        discord_id       TEXT PRIMARY KEY REFERENCES players(discord_id) ON DELETE CASCADE,
        active           INTEGER NOT NULL DEFAULT 1,
        access_code_hash TEXT NOT NULL,
        added_at         INTEGER NOT NULL,
        added_by_name    TEXT NOT NULL DEFAULT '',
        updated_at       INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_imperial_audit_at ON imperial_audit(at DESC);
`);
// banker_unlocked : le banquier a tapé son code banquier sur ce téléphone
if (!sessionColumns.includes("banker_unlocked")) {
    db.exec("ALTER TABLE sessions ADD COLUMN banker_unlocked INTEGER NOT NULL DEFAULT 0");
}

// Contrats Imperial négociés avec le banquier (jamais de taux affiché : les
// conditions sont un texte propre à chaque contrat).
//   kind : savings (épargne) | loan (crédit) | investment (placement)
//   balance : épargne = somme placée ; crédit = reste à rembourser ;
//             placement = valeur actuelle
// imperial_contract_ops : chaque mouvement d'un contrat (qui, quand, combien).
// imperial_messages : messagerie sécurisée client ↔ Banque Winchester.
db.exec(`
    CREATE TABLE IF NOT EXISTS imperial_contracts (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        client_id   TEXT NOT NULL REFERENCES imperial_clients(discord_id) ON DELETE CASCADE,
        kind        TEXT NOT NULL CHECK (kind IN ('savings', 'loan', 'investment')),
        title       TEXT NOT NULL,
        conditions  TEXT NOT NULL DEFAULT '',
        end_date    TEXT NOT NULL DEFAULT '',
        status      TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'closed')),
        principal   INTEGER NOT NULL DEFAULT 0 CHECK (principal >= 0),
        balance     INTEGER NOT NULL DEFAULT 0 CHECK (balance >= 0),
        opened_at   INTEGER NOT NULL,
        opened_by   TEXT NOT NULL DEFAULT '',
        closed_at   INTEGER,
        closed_by   TEXT NOT NULL DEFAULT ''
    );
    CREATE INDEX IF NOT EXISTS idx_imperial_contracts_client ON imperial_contracts(client_id);

    CREATE TABLE IF NOT EXISTS imperial_contract_ops (
        id            INTEGER PRIMARY KEY AUTOINCREMENT,
        contract_id   INTEGER NOT NULL REFERENCES imperial_contracts(id) ON DELETE CASCADE,
        at            INTEGER NOT NULL,
        type          TEXT NOT NULL,
        amount        INTEGER NOT NULL,
        balance_after INTEGER NOT NULL,
        by_name       TEXT NOT NULL DEFAULT '',
        note          TEXT NOT NULL DEFAULT ''
    );
    CREATE INDEX IF NOT EXISTS idx_imperial_contract_ops ON imperial_contract_ops(contract_id, id DESC);

    CREATE TABLE IF NOT EXISTS imperial_messages (
        id           INTEGER PRIMARY KEY AUTOINCREMENT,
        client_id    TEXT NOT NULL REFERENCES imperial_clients(discord_id) ON DELETE CASCADE,
        from_bank    INTEGER NOT NULL DEFAULT 0,
        author_id    TEXT NOT NULL,
        author_name  TEXT NOT NULL,
        body         TEXT NOT NULL,
        at           INTEGER NOT NULL,
        read_client  INTEGER NOT NULL DEFAULT 0,
        read_bank    INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS idx_imperial_messages ON imperial_messages(client_id, id DESC);
`);

// Espace entreprises Imperial : une société a SON compte (jamais mélangé avec
// celui de ses dirigeants), son administrateur principal, ses collaborateurs
// (permissions vérifiées par le serveur), ses cartes IMPERIAL SOVEREIGN, ses
// contrats, ses demandes et sa messagerie avec la banque.
//   status : active | suspended | revoked (révoqué = définitif)
//   perms des collaborateurs : liste séparée par des virgules
db.exec(`
    CREATE TABLE IF NOT EXISTS imperial_companies (
        id                 INTEGER PRIMARY KEY AUTOINCREMENT,
        name               TEXT NOT NULL,
        registration       TEXT NOT NULL DEFAULT '',
        legal_rep          TEXT NOT NULL DEFAULT '',
        sector             TEXT NOT NULL DEFAULT '',
        account_number     TEXT NOT NULL UNIQUE,
        balance            INTEGER NOT NULL DEFAULT 0 CHECK (balance >= 0),
        status             TEXT NOT NULL CHECK (status IN ('active', 'suspended', 'revoked')),
        admin_id           TEXT NOT NULL REFERENCES players(discord_id),
        advisor            TEXT NOT NULL DEFAULT '',
        access_code_hash   TEXT NOT NULL,
        activated_at       INTEGER NOT NULL,
        activated_by_name  TEXT NOT NULL DEFAULT '',
        updated_at         INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS imperial_company_members (
        company_id  INTEGER NOT NULL REFERENCES imperial_companies(id) ON DELETE CASCADE,
        discord_id  TEXT NOT NULL REFERENCES players(discord_id) ON DELETE CASCADE,
        role        TEXT NOT NULL DEFAULT '',
        perms       TEXT NOT NULL DEFAULT '',
        added_at    INTEGER NOT NULL,
        added_by    TEXT NOT NULL DEFAULT '',
        PRIMARY KEY (company_id, discord_id)
    );

    CREATE TABLE IF NOT EXISTS imperial_company_cards (
        id               INTEGER PRIMARY KEY AUTOINCREMENT,
        company_id       INTEGER NOT NULL REFERENCES imperial_companies(id) ON DELETE CASCADE,
        holder_id        TEXT NOT NULL REFERENCES players(discord_id) ON DELETE CASCADE,
        role             TEXT NOT NULL DEFAULT '',
        number           TEXT NOT NULL UNIQUE,
        expires          TEXT NOT NULL,
        status           TEXT NOT NULL DEFAULT 'active',
        pay_limit        INTEGER NOT NULL CHECK (pay_limit >= 0),
        withdraw_limit   INTEGER NOT NULL CHECK (withdraw_limit >= 0),
        created_at       INTEGER NOT NULL,
        created_by       TEXT NOT NULL DEFAULT ''
    );
    CREATE INDEX IF NOT EXISTS idx_company_cards ON imperial_company_cards(company_id);
    CREATE INDEX IF NOT EXISTS idx_company_cards_holder ON imperial_company_cards(holder_id);

    CREATE TABLE IF NOT EXISTS imperial_company_requests (
        id           INTEGER PRIMARY KEY AUTOINCREMENT,
        company_id   INTEGER NOT NULL REFERENCES imperial_companies(id) ON DELETE CASCADE,
        kind         TEXT NOT NULL,
        payload      TEXT NOT NULL DEFAULT '{}',
        status       TEXT NOT NULL DEFAULT 'pending',
        created_at   INTEGER NOT NULL,
        created_by   TEXT NOT NULL DEFAULT '',
        handled_by   TEXT NOT NULL DEFAULT '',
        handled_at   INTEGER,
        response     TEXT NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS imperial_company_contracts (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        client_id   INTEGER NOT NULL REFERENCES imperial_companies(id) ON DELETE CASCADE,
        kind        TEXT NOT NULL CHECK (kind IN ('savings', 'loan', 'investment')),
        title       TEXT NOT NULL,
        conditions  TEXT NOT NULL DEFAULT '',
        end_date    TEXT NOT NULL DEFAULT '',
        status      TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'closed')),
        principal   INTEGER NOT NULL DEFAULT 0 CHECK (principal >= 0),
        balance     INTEGER NOT NULL DEFAULT 0 CHECK (balance >= 0),
        opened_at   INTEGER NOT NULL,
        opened_by   TEXT NOT NULL DEFAULT '',
        closed_at   INTEGER,
        closed_by   TEXT NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS imperial_company_contract_ops (
        id            INTEGER PRIMARY KEY AUTOINCREMENT,
        contract_id   INTEGER NOT NULL REFERENCES imperial_company_contracts(id) ON DELETE CASCADE,
        at            INTEGER NOT NULL,
        type          TEXT NOT NULL,
        amount        INTEGER NOT NULL,
        balance_after INTEGER NOT NULL,
        by_name       TEXT NOT NULL DEFAULT '',
        note          TEXT NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS imperial_company_messages (
        id           INTEGER PRIMARY KEY AUTOINCREMENT,
        client_id    INTEGER NOT NULL REFERENCES imperial_companies(id) ON DELETE CASCADE,
        from_bank    INTEGER NOT NULL DEFAULT 0,
        author_id    TEXT NOT NULL,
        author_name  TEXT NOT NULL,
        body         TEXT NOT NULL,
        at           INTEGER NOT NULL,
        read_client  INTEGER NOT NULL DEFAULT 0,
        read_bank    INTEGER NOT NULL DEFAULT 0
    );
`);
// company_unlocked : id de l'entreprise dont le code a été tapé sur ce téléphone
if (!sessionColumns.includes("company_unlocked")) {
    db.exec("ALTER TABLE sessions ADD COLUMN company_unlocked INTEGER NOT NULL DEFAULT 0");
}

// ---------- Catégorie Banque du panel (Banque Winchester) ----------
// players.bank_plan : formule du compte Buck Me du joueur ('buckme' | 'premium').
//   La formule Impérial = un accès Buck Me Imperial actif (imperial_clients).
// players/companies.frozen_at : compte gelé (mandat judiciaire RP, impayé critique…).
//   Gelé = plus rien ne sort (virements, retraits ATM, épargne). L'argent peut encore arriver.
// imperial_bankers.bank_role : rang du banquier dans le panel
//   (conseiller < senior < directeur). Les anciens banquiers deviennent « senior ».
// bank_settings : réglages des formules modifiables par le Directeur (JSON).
// bank_audit : journal de chaque action faite dans la catégorie Banque (jamais effacé).
if (!playerColumns.includes("bank_plan")) {
    db.exec(`
        ALTER TABLE players ADD COLUMN bank_plan TEXT NOT NULL DEFAULT 'buckme';
        ALTER TABLE players ADD COLUMN frozen_at INTEGER NOT NULL DEFAULT 0;
        ALTER TABLE players ADD COLUMN frozen_reason TEXT NOT NULL DEFAULT '';
    `);
}
const companyColumns = db.prepare("PRAGMA table_info(companies)").all().map((c) => c.name);
if (!companyColumns.includes("frozen_at")) {
    db.exec(`
        ALTER TABLE companies ADD COLUMN frozen_at INTEGER NOT NULL DEFAULT 0;
        ALTER TABLE companies ADD COLUMN frozen_reason TEXT NOT NULL DEFAULT '';
    `);
}
const bankerColumns = db.prepare("PRAGMA table_info(imperial_bankers)").all().map((c) => c.name);
if (!bankerColumns.includes("bank_role")) {
    db.exec("ALTER TABLE imperial_bankers ADD COLUMN bank_role TEXT NOT NULL DEFAULT 'senior'");
}
db.exec(`
    CREATE TABLE IF NOT EXISTS bank_settings (
        key         TEXT PRIMARY KEY,
        value       TEXT NOT NULL,
        updated_at  INTEGER NOT NULL,
        updated_by  TEXT NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS bank_audit (
        id             INTEGER PRIMARY KEY AUTOINCREMENT,
        at             INTEGER NOT NULL,
        actor_id       TEXT NOT NULL,
        actor_name     TEXT NOT NULL DEFAULT '',
        actor_role     TEXT NOT NULL DEFAULT '',
        action         TEXT NOT NULL,
        target_id      TEXT NOT NULL DEFAULT '',
        target_name    TEXT NOT NULL DEFAULT '',
        account_number TEXT NOT NULL DEFAULT '',
        amount         INTEGER NOT NULL DEFAULT 0,
        old_value      TEXT NOT NULL DEFAULT '',
        new_value      TEXT NOT NULL DEFAULT '',
        note           TEXT NOT NULL DEFAULT ''
    );
    CREATE INDEX IF NOT EXISTS idx_bank_audit_target ON bank_audit(target_id, id DESC);
`);

// Cartes Buck Me (ORIGIN, ÉCLIPSE, ATELIER) : voir economy/bankCards.js
db.exec(`
    CREATE TABLE IF NOT EXISTS bank_cards (
        id              INTEGER PRIMARY KEY AUTOINCREMENT,
        account_kind    TEXT NOT NULL CHECK (account_kind IN ('player', 'company')),
        owner_id        TEXT NOT NULL,
        holder_id       TEXT NOT NULL,
        kind            TEXT NOT NULL CHECK (kind IN ('primary', 'secondary')),
        relation        TEXT NOT NULL DEFAULT '',
        number          TEXT NOT NULL UNIQUE,
        expires         TEXT NOT NULL,
        status          TEXT NOT NULL DEFAULT 'active',
        pay_limit       INTEGER NOT NULL,
        withdraw_limit  INTEGER NOT NULL,
        created_at      INTEGER NOT NULL,
        created_by      TEXT NOT NULL DEFAULT ''
    );
    CREATE INDEX IF NOT EXISTS idx_bank_cards_owner ON bank_cards(account_kind, owner_id);
    CREATE INDEX IF NOT EXISTS idx_bank_cards_holder ON bank_cards(holder_id);
`);

// Crédits de la banque (Prêt Express, sur garantie, paiement en plusieurs fois,
// caution, Prêt Pro) : voir economy/bankLoans.js. Montants en centimes.
//   client_id   : joueur dont c'est le dossier (patron / administrateur pour une entreprise)
//   account_key : compte emprunteur ('player', 'noir', 'company:<id>', 'sovereign:<id>')
//   status      : draft (préparé par un conseiller) | active | paid | seized | cancelled
// bank_loan_installments : l'échéancier (une ligne par échéance).
// bank_blacklist : liste noire des mauvais payeurs (plus de nouveau crédit, carte ou compte).
db.exec(`
    CREATE TABLE IF NOT EXISTS bank_loans (
        id                INTEGER PRIMARY KEY AUTOINCREMENT,
        client_id         TEXT NOT NULL,
        account_key       TEXT NOT NULL,
        account_number    TEXT NOT NULL,
        product           TEXT NOT NULL,
        title             TEXT NOT NULL DEFAULT '',
        principal         INTEGER NOT NULL CHECK (principal > 0),
        rate_pct          REAL NOT NULL DEFAULT 0,
        fee_pct           REAL NOT NULL DEFAULT 0,
        weeks             INTEGER NOT NULL DEFAULT 1,
        total_due         INTEGER NOT NULL,
        paid              INTEGER NOT NULL DEFAULT 0,
        penalties         INTEGER NOT NULL DEFAULT 0,
        penalty_until     INTEGER NOT NULL DEFAULT 0,
        penalties_frozen  INTEGER NOT NULL DEFAULT 0,
        collateral        TEXT NOT NULL DEFAULT '',
        collateral_value  INTEGER NOT NULL DEFAULT 0,
        clause            TEXT NOT NULL DEFAULT '',
        payee_account     TEXT NOT NULL DEFAULT '',
        payee_name        TEXT NOT NULL DEFAULT '',
        signed            INTEGER NOT NULL DEFAULT 0,
        status            TEXT NOT NULL DEFAULT 'active',
        created_at        INTEGER NOT NULL,
        created_by        TEXT NOT NULL DEFAULT '',
        started_at        INTEGER,
        started_by        TEXT NOT NULL DEFAULT '',
        reminder_at       INTEGER,
        closed_at         INTEGER,
        closed_note       TEXT NOT NULL DEFAULT ''
    );
    CREATE INDEX IF NOT EXISTS idx_bank_loans_client ON bank_loans(client_id);
    CREATE INDEX IF NOT EXISTS idx_bank_loans_status ON bank_loans(status);

    CREATE TABLE IF NOT EXISTS bank_loan_installments (
        id       INTEGER PRIMARY KEY AUTOINCREMENT,
        loan_id  INTEGER NOT NULL REFERENCES bank_loans(id) ON DELETE CASCADE,
        n        INTEGER NOT NULL,
        due_at   INTEGER NOT NULL,
        amount   INTEGER NOT NULL,
        paid     INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS idx_bank_loan_inst ON bank_loan_installments(loan_id, n);

    CREATE TABLE IF NOT EXISTS bank_loan_ops (
        id       INTEGER PRIMARY KEY AUTOINCREMENT,
        loan_id  INTEGER NOT NULL REFERENCES bank_loans(id) ON DELETE CASCADE,
        at       INTEGER NOT NULL,
        type     TEXT NOT NULL,
        amount   INTEGER NOT NULL DEFAULT 0,
        by_name  TEXT NOT NULL DEFAULT '',
        note     TEXT NOT NULL DEFAULT ''
    );
    CREATE INDEX IF NOT EXISTS idx_bank_loan_ops ON bank_loan_ops(loan_id, id DESC);

    -- Services aux entreprises (voir economy/bankBusiness.js)
    -- account_key : 'company:<id>' (Buck Me Pro) ou 'sovereign:<id>' (Corporate)
    CREATE TABLE IF NOT EXISTS bank_payroll (
        account_key  TEXT NOT NULL,
        discord_id   TEXT NOT NULL,
        role         TEXT NOT NULL DEFAULT '',
        salary       INTEGER NOT NULL CHECK (salary > 0),
        updated_at   INTEGER NOT NULL,
        PRIMARY KEY (account_key, discord_id)
    );

    CREATE TABLE IF NOT EXISTS bank_invoices (
        id              INTEGER PRIMARY KEY AUTOINCREMENT,
        issuer_key      TEXT NOT NULL,
        issuer_name     TEXT NOT NULL,
        issuer_account  TEXT NOT NULL,
        payer_id        TEXT NOT NULL DEFAULT '',
        payer_name      TEXT NOT NULL,
        payer_account   TEXT NOT NULL,
        amount          INTEGER NOT NULL CHECK (amount > 0),
        due_at          INTEGER NOT NULL,
        motif           TEXT NOT NULL DEFAULT '',
        status          TEXT NOT NULL DEFAULT 'open',
        created_at      INTEGER NOT NULL,
        created_by      TEXT NOT NULL DEFAULT '',
        factored_at     INTEGER,
        closed_at       INTEGER,
        closed_by       TEXT NOT NULL DEFAULT ''
    );
    CREATE INDEX IF NOT EXISTS idx_bank_invoices_issuer ON bank_invoices(issuer_key, status);
    CREATE INDEX IF NOT EXISTS idx_bank_invoices_payer ON bank_invoices(payer_account, status);

    CREATE TABLE IF NOT EXISTS bank_escrows (
        id              INTEGER PRIMARY KEY AUTOINCREMENT,
        buyer_id        TEXT NOT NULL,
        buyer_account   TEXT NOT NULL,
        seller_id       TEXT NOT NULL DEFAULT '',
        seller_name     TEXT NOT NULL,
        seller_account  TEXT NOT NULL,
        object          TEXT NOT NULL,
        amount          INTEGER NOT NULL CHECK (amount > 0),
        fee_pct         REAL NOT NULL DEFAULT 2,
        status          TEXT NOT NULL DEFAULT 'held',
        created_at      INTEGER NOT NULL,
        created_by      TEXT NOT NULL DEFAULT '',
        closed_at       INTEGER,
        closed_by       TEXT NOT NULL DEFAULT '',
        note            TEXT NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS bank_credit_lines (
        account_key  TEXT PRIMARY KEY,
        account_number TEXT NOT NULL,
        line_limit   INTEGER NOT NULL CHECK (line_limit >= 0),
        used         INTEGER NOT NULL DEFAULT 0 CHECK (used >= 0),
        rate_pct     REAL NOT NULL DEFAULT 3,
        status       TEXT NOT NULL DEFAULT 'active',
        opened_at    INTEGER NOT NULL,
        opened_by    TEXT NOT NULL DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS bank_blacklist (
        discord_id  TEXT PRIMARY KEY,
        reason      TEXT NOT NULL DEFAULT '',
        at          INTEGER NOT NULL,
        by_name     TEXT NOT NULL DEFAULT ''
    );
`);

// Exécute fn() dans une transaction : tout passe, ou rien ne bouge.
function transaction(fn) {
    db.exec("BEGIN IMMEDIATE");
    try {
        const result = fn();
        db.exec("COMMIT");
        return result;
    } catch (error) {
        db.exec("ROLLBACK");
        throw error;
    }
}

module.exports = { db, transaction };
