// =========================================
// BUCK ME IMPERIAL — MESSAGERIE SÉCURISÉE
// -----------------------------------------
// Une conversation par client avec « la Banque Winchester » : n'importe quel
// banquier peut répondre (son nom est affiché). Les messages sont gardés
// tant que le client existe. Lu / non lu suivi des deux côtés.
// =========================================

const { db } = require("../database/db");
const bank = require("./bank");

const { BankError } = bank;
const MAX_LENGTH = 1000;

const q = {
    client: db.prepare("SELECT * FROM imperial_clients WHERE discord_id = ?"),
    insert: db.prepare(`
        INSERT INTO imperial_messages (client_id, from_bank, author_id, author_name, body, at, read_client, read_bank)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)`),
    get: db.prepare("SELECT * FROM imperial_messages WHERE id = ?"),
    thread: db.prepare("SELECT * FROM (SELECT * FROM imperial_messages WHERE client_id = ? ORDER BY id DESC LIMIT ?) ORDER BY id ASC"),
    readClient: db.prepare("UPDATE imperial_messages SET read_client = 1 WHERE client_id = ? AND from_bank = 1 AND read_client = 0"),
    readBank: db.prepare("UPDATE imperial_messages SET read_bank = 1 WHERE client_id = ? AND from_bank = 0 AND read_bank = 0"),
    unreadClient: db.prepare("SELECT COUNT(*) AS n FROM imperial_messages WHERE client_id = ? AND from_bank = 1 AND read_client = 0"),
    unreadBank: db.prepare("SELECT COUNT(*) AS n FROM imperial_messages WHERE from_bank = 0 AND read_bank = 0"),
    conversations: db.prepare(`
        SELECT m.client_id, m.body, m.at, m.from_bank, m.author_name, p.first_name, p.last_name, c.status,
            (SELECT COUNT(*) FROM imperial_messages u WHERE u.client_id = m.client_id AND u.from_bank = 0 AND u.read_bank = 0) AS unread
        FROM imperial_messages m
        JOIN players p ON p.discord_id = m.client_id
        JOIN imperial_clients c ON c.discord_id = m.client_id
        WHERE m.id = (SELECT MAX(id) FROM imperial_messages x WHERE x.client_id = m.client_id)
        ORDER BY m.id DESC`)
};

function cleanBody(text) {
    const body = String(text || "").replace(/\r/g, "").trim();
    if (!body) throw new BankError("Le message est vide.");
    if (body.length > MAX_LENGTH) throw new BankError(`Message trop long (${MAX_LENGTH} caractères maximum).`);
    return body;
}

// fromBank : true = un banquier écrit au client ; author = { id, name }
function send({ clientId, fromBank, author, body }) {
    const text = cleanBody(body);
    const client = q.client.get(String(clientId));
    if (!client) throw new BankError("Ce joueur n'est pas client Buck Me Imperial.");
    if (client.status === "revoked") throw new BankError("Ce dossier est clôturé.");
    if (!fromBank && client.status !== "active") throw new BankError("Votre accès Buck Me Imperial n'est pas actif.");
    const info = q.insert.run(
        client.discord_id, fromBank ? 1 : 0, String(author.id), String(author.name || "").slice(0, 80), text, Date.now(),
        fromBank ? 0 : 1, fromBank ? 1 : 0
    );
    return q.get.get(info.lastInsertRowid);
}

function thread(clientId, limit = 100) {
    return q.thread.all(String(clientId), limit);
}

function markRead(clientId, side) {
    (side === "bank" ? q.readBank : q.readClient).run(String(clientId));
}

const unreadForClient = (clientId) => q.unreadClient.get(String(clientId)).n;
const unreadForBank = () => q.unreadBank.get().n;
const conversations = () => q.conversations.all();

module.exports = { MAX_LENGTH, send, thread, markRead, unreadForClient, unreadForBank, conversations };
