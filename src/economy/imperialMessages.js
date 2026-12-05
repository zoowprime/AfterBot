// =========================================
// BUCK ME IMPERIAL — MESSAGERIE SÉCURISÉE
// -----------------------------------------
// Une conversation par client (ou par entreprise) avec « la Banque
// Winchester » : n'importe quel banquier peut répondre (son nom est affiché).
// Les messages sont gardés tant que le titulaire existe. Lu / non lu suivi
// des deux côtés. Le même code sert aux particuliers et aux entreprises :
// voir createMessages() plus bas.
// =========================================

const { db } = require("../database/db");
const bank = require("./bank");

const { BankError } = bank;
const MAX_LENGTH = 1000;

function cleanBody(text) {
    const body = String(text || "").replace(/\r/g, "").trim();
    if (!body) throw new BankError("Le message est vide.");
    if (body.length > MAX_LENGTH) throw new BankError(`Message trop long (${MAX_LENGTH} caractères maximum).`);
    return body;
}

// scope :
//   table          : table des messages (client_id = titulaire)
//   owner(id)      : ligne du titulaire { status } ou null
//   key(id)        : identifiant tel qu'il est rangé dans client_id
//   conversations  : requête SQL (dernier message de chaque titulaire)
//   noOwner        : message si le titulaire n'existe pas
function createMessages(scope) {
    const t = scope.table;
    const q = {
        insert: db.prepare(`
            INSERT INTO ${t} (client_id, from_bank, author_id, author_name, body, at, read_client, read_bank)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)`),
        get: db.prepare(`SELECT * FROM ${t} WHERE id = ?`),
        thread: db.prepare(`SELECT * FROM (SELECT * FROM ${t} WHERE client_id = ? ORDER BY id DESC LIMIT ?) ORDER BY id ASC`),
        readClient: db.prepare(`UPDATE ${t} SET read_client = 1 WHERE client_id = ? AND from_bank = 1 AND read_client = 0`),
        readBank: db.prepare(`UPDATE ${t} SET read_bank = 1 WHERE client_id = ? AND from_bank = 0 AND read_bank = 0`),
        unreadClient: db.prepare(`SELECT COUNT(*) AS n FROM ${t} WHERE client_id = ? AND from_bank = 1 AND read_client = 0`),
        unreadBank: db.prepare(`SELECT COUNT(*) AS n FROM ${t} WHERE from_bank = 0 AND read_bank = 0`),
        conversations: db.prepare(scope.conversations)
    };

    // fromBank : true = un banquier écrit au titulaire ; author = { id, name }
    function send({ clientId, fromBank, author, body }) {
        const text = cleanBody(body);
        const owner = scope.owner(clientId);
        if (!owner) throw new BankError(scope.noOwner);
        if (owner.status === "revoked") throw new BankError("Ce dossier est clôturé.");
        if (!fromBank && owner.status !== "active") throw new BankError("Votre accès Buck Me Imperial n'est pas actif.");
        const info = q.insert.run(
            scope.key(clientId), fromBank ? 1 : 0, String(author.id), String(author.name || "").slice(0, 80), text, Date.now(),
            fromBank ? 0 : 1, fromBank ? 1 : 0
        );
        return q.get.get(info.lastInsertRowid);
    }

    return {
        MAX_LENGTH,
        send,
        thread: (clientId, limit = 100) => q.thread.all(scope.key(clientId), limit),
        markRead: (clientId, side) => (side === "bank" ? q.readBank : q.readClient).run(scope.key(clientId)),
        unreadForClient: (clientId) => q.unreadClient.get(scope.key(clientId)).n,
        unreadForBank: () => q.unreadBank.get().n,
        conversations: () => q.conversations.all()
    };
}

// Particuliers : la conversation porte le nom du client
const clientRow = db.prepare("SELECT * FROM imperial_clients WHERE discord_id = ?");
const personal = createMessages({
    table: "imperial_messages",
    owner: (id) => clientRow.get(String(id)) || null,
    key: (id) => String(id),
    noOwner: "Ce joueur n'est pas client Buck Me Imperial.",
    conversations: `
        SELECT m.client_id, m.body, m.at, m.from_bank, m.author_name, p.first_name, p.last_name, c.status,
            (SELECT COUNT(*) FROM imperial_messages u WHERE u.client_id = m.client_id AND u.from_bank = 0 AND u.read_bank = 0) AS unread
        FROM imperial_messages m
        JOIN players p ON p.discord_id = m.client_id
        JOIN imperial_clients c ON c.discord_id = m.client_id
        WHERE m.id = (SELECT MAX(id) FROM imperial_messages x WHERE x.client_id = m.client_id)
        ORDER BY m.id DESC`
});

module.exports = { ...personal, createMessages };
