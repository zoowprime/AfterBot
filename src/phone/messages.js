// =========================================
// APP MESSAGES — discussions entre joueurs (à deux ou en groupe)
// -----------------------------------------
// Les joueurs sont reconnus par leur numéro 555-XXXX.
// Chaque nouveau message est envoyé en direct aux membres (live.js).
//
// Discussion avec un service (type « service », services.js) : created_by est l'habitant, les autres membres
// sont l'équipe du moment, remise à jour à chaque lecture. L'habitant ne voit que le numéro du service.
// =========================================

const { db, transaction } = require("../database/db");
const { emit } = require("../api/live");
const { PhoneError, normalizeNumber, playerByNumber, cleanText } = require("./common");
const { pictureUrl } = require("./pictures");
const services = require("./services");

const TEXT_MAX = 2000;
const NAME_MAX = 40;
const GROUP_MAX = 30;
const HISTORY = 300;
const SPOT_NAME_MAX = 60;
const MAP_SIZE = 1024; // carte de Leonida : x et y de 0 à 1024 (voir citymap.js)

db.exec(`
    CREATE TABLE IF NOT EXISTS chats (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        type        TEXT NOT NULL,              -- direct | group
        name        TEXT NOT NULL DEFAULT '',
        direct_key  TEXT UNIQUE,                -- « idA:idB » pour une discussion à deux, « service:police:id » avec un service
        created_by  TEXT,
        created_at  INTEGER NOT NULL,
        updated_at  INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS chat_members (
        chat_id     INTEGER NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
        discord_id  TEXT NOT NULL REFERENCES players(discord_id) ON DELETE CASCADE,
        joined_at   INTEGER NOT NULL,
        last_read   INTEGER NOT NULL DEFAULT 0,
        hidden      INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (chat_id, discord_id)
    );
    CREATE TABLE IF NOT EXISTS chat_messages (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        chat_id     INTEGER NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
        sender_id   TEXT REFERENCES players(discord_id) ON DELETE CASCADE,
        body        TEXT NOT NULL DEFAULT '',
        event       TEXT,                       -- message système (JSON)
        spot        TEXT,                       -- point GPS (JSON { x, y, name })
        at          INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_chat_messages ON chat_messages(chat_id, id);
    CREATE INDEX IF NOT EXISTS idx_chat_members_player ON chat_members(discord_id);
`);

// Base créée avant les points GPS
if (!db.prepare("PRAGMA table_info(chat_messages)").all().some((c) => c.name === "spot")) {
    db.exec("ALTER TABLE chat_messages ADD COLUMN spot TEXT");
}

const q = {
    chat: db.prepare("SELECT * FROM chats WHERE id = ?"),
    member: db.prepare("SELECT * FROM chat_members WHERE chat_id = ? AND discord_id = ?"),
    members: db.prepare(`
        SELECT m.*, p.phone_number FROM chat_members m
        JOIN players p ON p.discord_id = m.discord_id
        WHERE m.chat_id = ? ORDER BY m.joined_at`),
    myChats: db.prepare(`
        SELECT c.* FROM chats c JOIN chat_members m ON m.chat_id = c.id
        WHERE m.discord_id = ? AND m.hidden = 0 ORDER BY c.updated_at DESC`),
    messages: db.prepare(`
        SELECT * FROM (
            SELECT msg.*, p.phone_number AS sender_number FROM chat_messages msg
            LEFT JOIN players p ON p.discord_id = msg.sender_id
            WHERE msg.chat_id = ? AND msg.id > ? ORDER BY msg.id DESC LIMIT ${HISTORY}
        ) ORDER BY id`),
    unread: db.prepare(`
        SELECT COUNT(*) AS n FROM chat_messages
        WHERE chat_id = ? AND id > ? AND (sender_id IS NULL OR sender_id != ?)`),
    directByKey: db.prepare("SELECT * FROM chats WHERE direct_key = ?"),
    insertChat: db.prepare("INSERT INTO chats (type, name, direct_key, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)"),
    insertMember: db.prepare("INSERT OR IGNORE INTO chat_members (chat_id, discord_id, joined_at) VALUES (?, ?, ?)"),
    insertMessage: db.prepare("INSERT INTO chat_messages (chat_id, sender_id, body, event, spot, at) VALUES (?, ?, ?, ?, ?, ?)"),
    touch: db.prepare("UPDATE chats SET updated_at = ? WHERE id = ?"),
    unhide: db.prepare("UPDATE chat_members SET hidden = 0 WHERE chat_id = ?"),
    read: db.prepare("UPDATE chat_members SET last_read = MAX(last_read, ?) WHERE chat_id = ? AND discord_id = ?"),
    lastId: db.prepare("SELECT MAX(id) AS id FROM chat_messages WHERE chat_id = ?")
};

const numberOf = (discordId) =>
    db.prepare("SELECT phone_number FROM players WHERE discord_id = ?").get(discordId)?.phone_number || "";

// ---------- Mise en forme envoyée au téléphone ----------

const serviceOf = (chat) => (chat.type === "service" ? services.byId(String(chat.direct_key).split(":")[1]) : null);

// L'équipe d'une discussion de service suit les embauches et les départs
function syncTeam(chat) {
    const service = serviceOf(chat);
    if (!service) return;
    const team = services.workers(service).filter((id) => id !== chat.created_by && db.prepare("SELECT 1 FROM players WHERE discord_id = ?").get(id));
    for (const id of team) q.insertMember.run(chat.id, id, Date.now());
    for (const id of memberIds(chat.id)) {
        if (id !== chat.created_by && !team.includes(id)) db.prepare("DELETE FROM chat_members WHERE chat_id = ? AND discord_id = ?").run(chat.id, id);
    }
}

function serviceChatOut(chat, me, mine, members) {
    const service = serviceOf(chat);
    if (!service) return null;
    const citizen = chat.created_by === me.discord_id;
    const caller = members.find((m) => m.discord_id === chat.created_by);
    if (!caller) return null;
    const team = members.filter((m) => m.discord_id !== chat.created_by);
    // Vu : par l'habitant pour l'équipe, par un premier agent pour l'habitant
    const read = citizen ? Math.max(0, ...team.map((m) => m.last_read)) : caller.last_read;
    return {
        id: String(chat.id), type: "service", side: citizen ? "citizen" : "team",
        service: { id: service.id, number: service.number, name: services.nameOf(service) },
        number: citizen ? service.number : caller.phone_number,
        pictures: citizen ? {} : Object.fromEntries([[caller.phone_number, pictureUrl(caller.discord_id)]].filter(([, url]) => url)),
        createdBy: caller.phone_number,
        messages: q.messages.all(chat.id, 0).map((m) => ({
            id: String(m.id),
            from: m.event ? "system" : citizen && m.sender_id !== me.discord_id ? service.number : m.sender_number,
            text: m.body,
            event: m.event ? JSON.parse(m.event) : undefined,
            spot: m.spot ? JSON.parse(m.spot) : undefined,
            at: m.at,
            status: m.sender_id === me.discord_id ? (read >= m.id ? "read" : "delivered") : undefined
        })),
        unread: q.unread.get(chat.id, mine.last_read, me.discord_id).n,
        createdAt: chat.created_at,
        updatedAt: chat.updated_at
    };
}

function chatOut(chat, me) {
    const members = q.members.all(chat.id);
    const mine = members.find((m) => m.discord_id === me.discord_id);
    if (!mine) return null;
    if (chat.type === "service") return serviceChatOut(chat, me, mine, members);
    const others = members.filter((m) => m.discord_id !== me.discord_id);
    // Discussion à deux dont l'autre joueur n'existe plus : on la cache
    if (chat.type === "direct" && !others.length) return null;
    const othersRead = Math.min(...others.map((m) => m.last_read), Infinity);
    // Un joueur ajouté à un groupe ne voit pas les messages d'avant
    const since = chat.type === "group" ? firstVisibleId(chat.id, mine.joined_at) : 0;

    return {
        id: String(chat.id),
        type: chat.type,
        number: chat.type === "direct" ? others[0].phone_number : undefined,
        name: chat.type === "group" ? chat.name : undefined,
        members: chat.type === "group" ? others.map((m) => m.phone_number) : undefined,
        // Photo de profil ou Memoji des autres membres : { "555-1234": "/api/pictures/…" }
        pictures: Object.fromEntries(others.map((m) => [m.phone_number, pictureUrl(m.discord_id)]).filter(([, url]) => url)),
        createdBy: chat.created_by ? numberOf(chat.created_by) : "",
        messages: q.messages.all(chat.id, since).map((m) => ({
            id: String(m.id),
            from: m.event ? "system" : m.sender_number,
            text: m.body,
            event: m.event ? JSON.parse(m.event) : undefined,
            spot: m.spot ? JSON.parse(m.spot) : undefined,
            at: m.at,
            status: m.sender_id === me.discord_id ? (othersRead >= m.id ? "read" : "delivered") : undefined
        })),
        unread: q.unread.get(chat.id, mine.last_read, me.discord_id).n,
        createdAt: chat.created_at,
        updatedAt: chat.updated_at
    };
}

function firstVisibleId(chatId, joinedAt) {
    const row = db.prepare("SELECT MIN(id) AS id FROM chat_messages WHERE chat_id = ? AND at >= ?").get(chatId, joinedAt);
    return row?.id ? row.id - 1 : Number.MAX_SAFE_INTEGER;
}

function listChats(me) {
    for (const s of services.SERVICES.filter((x) => services.works(x, me.discord_id))) {
        for (const c of db.prepare("SELECT * FROM chats WHERE type = 'service' AND direct_key LIKE ?").all(`service:${s.id}:%`)) syncTeam(c);
    }
    return q.myChats.all(me.discord_id).map((c) => chatOut(c, me)).filter(Boolean);
}

function requireMember(chatId, me) {
    const chat = q.chat.get(Number(chatId));
    if (chat) syncTeam(chat);
    if (!chat || !q.member.get(chat.id, me.discord_id)) throw new PhoneError("Discussion introuvable.", 404);
    return chat;
}

const memberIds = (chatId) => q.members.all(chatId).map((m) => m.discord_id);

// Prévient les membres qu'une discussion a changé (notify = nouveau message)
function broadcast(chatId, notify) {
    emit(memberIds(chatId), "messages", { chatId: String(chatId), ...(notify || {}) });
}

function addSystem(chatId, event) {
    const now = Date.now();
    q.insertMessage.run(chatId, null, "", JSON.stringify(event), null, now);
    q.touch.run(now, chatId);
}

// ---------- Actions ----------

function openService(me, service) {
    if (!services.exists(service)) throw new PhoneError("Ce service n'existe pas encore en ville.");
    const key = `service:${service.id}:${me.discord_id}`;
    return transaction(() => {
        let chat = q.directByKey.get(key);
        if (!chat) {
            const now = Date.now();
            const id = Number(q.insertChat.run("service", "", key, me.discord_id, now, now).lastInsertRowid);
            q.insertMember.run(id, me.discord_id, now);
            chat = q.chat.get(id);
        }
        db.prepare("UPDATE chat_members SET hidden = 0 WHERE chat_id = ? AND discord_id = ?").run(chat.id, me.discord_id);
        syncTeam(chat);
        return chat;
    });
}

// Appel au service sans réponse (calls.js) : noté dans la discussion, l'équipe peut rappeler
function missedCall(me, service) {
    const chat = openService(me, service);
    addSystem(chat.id, { action: "missed_call", actor: me.phone_number });
    q.unhide.run(chat.id);
    emit(me.discord_id, "messages", { chatId: String(chat.id) });
    emit(memberIds(chat.id).filter((id) => id !== me.discord_id), "messages", {
        chatId: String(chat.id), kind: "message", from: me.phone_number, avatar: pictureUrl(me.discord_id), text: "Appel manqué", group: services.nameOf(service)
    });
}

function openDirect(me, number) {
    const service = services.byNumber(number);
    if (service) return openService(me, service);
    const other = playerByNumber(number);
    if (other.discord_id === me.discord_id) throw new PhoneError("Vous ne pouvez pas vous écrire à vous-même.");
    const key = [me.discord_id, other.discord_id].sort().join(":");
    return transaction(() => {
        let chat = q.directByKey.get(key);
        if (!chat) {
            const now = Date.now();
            const id = Number(q.insertChat.run("direct", "", key, me.discord_id, now, now).lastInsertRowid);
            q.insertMember.run(id, me.discord_id, now);
            q.insertMember.run(id, other.discord_id, now);
            chat = q.chat.get(id);
        }
        db.prepare("UPDATE chat_members SET hidden = 0 WHERE chat_id = ? AND discord_id = ?").run(chat.id, me.discord_id);
        return chat;
    });
}

function uniquePlayers(me, numbers) {
    const list = [];
    for (const n of [].concat(numbers || [])) {
        const player = playerByNumber(n);
        if (player.discord_id !== me.discord_id && !list.some((p) => p.discord_id === player.discord_id)) list.push(player);
    }
    return list;
}

function createGroup(me, name, numbers) {
    const players = uniquePlayers(me, numbers);
    if (!players.length) throw new PhoneError("Ajoutez au moins un participant.");
    if (players.length + 1 > GROUP_MAX) throw new PhoneError(`${GROUP_MAX} participants maximum.`);
    const chat = transaction(() => {
        const now = Date.now();
        const id = Number(q.insertChat.run("group", cleanText(name, NAME_MAX) || "Nouveau groupe", null, me.discord_id, now, now).lastInsertRowid);
        q.insertMember.run(id, me.discord_id, now);
        for (const p of players) q.insertMember.run(id, p.discord_id, now);
        addSystem(id, { action: "create", actor: me.phone_number });
        return q.chat.get(id);
    });
    broadcast(chat.id, { kind: "group_added", group: chat.name, from: me.phone_number, avatar: pictureUrl(me.discord_id) });
    return chat;
}

// Point GPS choisi sur la carte de Leonida
function cleanSpot(spot) {
    const place = (value) => {
        if (typeof value !== "number" || !(value >= 0 && value <= MAP_SIZE)) throw new PhoneError("Choisissez un endroit sur la carte.");
        return Math.round(value * 100) / 100;
    };
    return { x: place(spot.x), y: place(spot.y), name: cleanText(String(spot.name || "").replace(/\s+/g, " "), SPOT_NAME_MAX) || "Point GPS" };
}

// L'habitant est prévenu par le service ; l'équipe voit qui écrit. Un point GPS envoyé à la police va sur sa carte.
function announceService(me, chat, service, body, point) {
    const citizen = chat.created_by === me.discord_id;
    const name = services.nameOf(service);
    const note = { chatId: String(chat.id), kind: "message", text: body.slice(0, 140) };
    const team = memberIds(chat.id).filter((id) => id !== chat.created_by);
    if (citizen) emit(me.discord_id, "messages", { chatId: note.chatId });
    else emit(chat.created_by, "messages", { ...note, from: service.number, group: null });
    emit(team.filter((id) => id !== me.discord_id), "messages", { ...note, from: me.phone_number, avatar: pictureUrl(me.discord_id), group: name });
    if (!citizen) emit(me.discord_id, "messages", { chatId: note.chatId });
    if (citizen && point && service.id === "police") {
        require("../police/dispatch").raise({ kind: "call", ref: `call:${chat.id}:${point.x}:${point.y}`, title: "Position envoyée au 911", detail: `Envoyée par le ${me.phone_number}.`, spot: point });
    }
    return chat;
}

// spot : point GPS. Son nom sert aussi de texte (notification, liste, recherche).
function send(me, chatId, text, spot) {
    const chat = requireMember(chatId, me);
    const point = spot && typeof spot === "object" ? cleanSpot(spot) : null;
    const body = point ? `📍 ${point.name}` : cleanText(text, TEXT_MAX);
    if (!body) throw new PhoneError("Message vide.");
    const now = Date.now();
    transaction(() => {
        const id = q.insertMessage.run(chat.id, me.discord_id, body, null, point ? JSON.stringify(point) : null, now).lastInsertRowid;
        q.touch.run(now, chat.id);
        q.unhide.run(chat.id);
        q.read.run(Number(id), chat.id, me.discord_id);
    });
    const service = serviceOf(chat);
    if (service) return announceService(me, chat, service, body, point);
    broadcast(chat.id, {
        kind: "message",
        from: me.phone_number,
        avatar: pictureUrl(me.discord_id),
        text: body.slice(0, 140),
        group: chat.type === "group" ? chat.name : null
    });
    return chat;
}

function markRead(me, chatId) {
    const chat = requireMember(chatId, me);
    const last = q.lastId.get(chat.id).id || 0;
    const before = q.member.get(chat.id, me.discord_id).last_read;
    q.read.run(last, chat.id, me.discord_id);
    // Les autres voient « Lu »
    if (last > before) emit(memberIds(chat.id).filter((id) => id !== me.discord_id), "messages", { chatId: String(chat.id) });
    return chat;
}

function requireGroup(me, chatId) {
    const chat = requireMember(chatId, me);
    if (chat.type !== "group") throw new PhoneError("Ce n'est pas un groupe.");
    return chat;
}

function rename(me, chatId, name) {
    const chat = requireGroup(me, chatId);
    const clean = cleanText(name, NAME_MAX);
    if (!clean) return chat;
    db.prepare("UPDATE chats SET name = ? WHERE id = ?").run(clean, chat.id);
    addSystem(chat.id, { action: "rename", actor: me.phone_number, name: clean });
    broadcast(chat.id);
    return q.chat.get(chat.id);
}

function addMembers(me, chatId, numbers) {
    const chat = requireGroup(me, chatId);
    const current = memberIds(chat.id);
    const players = uniquePlayers(me, numbers).filter((p) => !current.includes(p.discord_id));
    if (!players.length) return chat;
    if (current.length + players.length > GROUP_MAX) throw new PhoneError(`${GROUP_MAX} participants maximum.`);
    transaction(() => {
        const now = Date.now();
        for (const p of players) {
            q.insertMember.run(chat.id, p.discord_id, now);
            addSystem(chat.id, { action: "add", actor: me.phone_number, target: p.phone_number });
        }
    });
    broadcast(chat.id, { kind: "group_added", group: chat.name, from: me.phone_number, avatar: pictureUrl(me.discord_id) });
    return chat;
}

function removeMember(me, chatId, number) {
    const chat = requireGroup(me, chatId);
    if (chat.created_by && chat.created_by !== me.discord_id && q.member.get(chat.id, chat.created_by)) {
        throw new PhoneError("Seul le créateur du groupe peut retirer quelqu'un.");
    }
    const target = playerByNumber(number);
    if (!q.member.get(chat.id, target.discord_id)) return chat;
    const before = memberIds(chat.id);
    transaction(() => {
        db.prepare("DELETE FROM chat_members WHERE chat_id = ? AND discord_id = ?").run(chat.id, target.discord_id);
        addSystem(chat.id, { action: "remove", actor: me.phone_number, target: target.phone_number });
    });
    emit(before, "messages", { chatId: String(chat.id) });
    return chat;
}

// Supprimer : discussion à deux = cachée chez moi ; groupe = je le quitte
function remove(me, chatId) {
    const chat = requireMember(chatId, me);
    if (chat.type !== "group") {
        const last = q.lastId.get(chat.id).id || 0;
        db.prepare("UPDATE chat_members SET hidden = 1, last_read = MAX(last_read, ?) WHERE chat_id = ? AND discord_id = ?")
            .run(last, chat.id, me.discord_id);
        return;
    }
    transaction(() => {
        db.prepare("DELETE FROM chat_members WHERE chat_id = ? AND discord_id = ?").run(chat.id, me.discord_id);
        if (memberIds(chat.id).length) addSystem(chat.id, { action: "leave", actor: me.phone_number });
        else db.prepare("DELETE FROM chats WHERE id = ?").run(chat.id);
    });
    if (q.chat.get(chat.id)) broadcast(chat.id);
}

// ---------- Adresses /api/messages ----------

function registerMessagesRoutes(app, { auth, handle }) {
    const out = (req, chat) => ({ conversation: chatOut(q.chat.get(chat.id), req.player) });

    app.get("/api/messages", auth, (req, res) => {
        res.json({ conversations: listChats(req.player) });
    });
    app.get("/api/messages/:id", auth, handle((req, res) => {
        res.json(out(req, requireMember(req.params.id, req.player)));
    }));
    app.post("/api/messages/direct", auth, handle((req, res) => {
        res.json(out(req, openDirect(req.player, req.body?.number)));
    }));
    app.post("/api/messages/groups", auth, handle((req, res) => {
        res.json(out(req, createGroup(req.player, req.body?.name, req.body?.numbers)));
    }));
    app.post("/api/messages/:id/send", auth, handle((req, res) => {
        res.json(out(req, send(req.player, req.params.id, req.body?.text, req.body?.spot)));
    }));
    app.post("/api/messages/:id/read", auth, handle((req, res) => {
        res.json(out(req, markRead(req.player, req.params.id)));
    }));
    app.post("/api/messages/:id/rename", auth, handle((req, res) => {
        res.json(out(req, rename(req.player, req.params.id, req.body?.name)));
    }));
    app.post("/api/messages/:id/members", auth, handle((req, res) => {
        res.json(out(req, addMembers(req.player, req.params.id, req.body?.numbers)));
    }));
    app.delete("/api/messages/:id/members/:number", auth, handle((req, res) => {
        res.json(out(req, removeMember(req.player, req.params.id, req.params.number)));
    }));
    app.delete("/api/messages/:id", auth, handle((req, res) => {
        remove(req.player, req.params.id);
        res.json({ ok: true });
    }));
}

module.exports = { registerMessagesRoutes, normalizeNumber, missedCall };
