// =========================================
// SNAPMATIC — le réseau social du téléphone
// -----------------------------------------
// Profils, abonnements, publications (likes, enregistrements,
// commentaires), stories 24 h, notes 24 h, instantanés (vus une fois),
// messages privés et groupes. Les PNJ (npc.js) réagissent aux
// publications des joueurs.
//
// Le téléphone lit tout d'un coup avec GET /api/snap (ce qu'il a le droit
// de voir), puis le relit quand le serveur le prévient (live.js).
// =========================================

const crypto = require("crypto");
const { db, transaction } = require("../database/db");
const { emit, emitAll } = require("../api/live");
const { PhoneError, cleanText } = require("./common");
const { ownMedia, deleteMedia } = require("./media");
const { pictureUrl } = require("./pictures");
const npc = require("./npc");

const DAY = 24 * 3600_000;
const USERNAME_RULE = /^[a-z0-9._]{3,20}$/;
const BIO_MAX = 150;
const NOTE_MAX = 60;
const CAPTION_MAX = 500;
const COMMENT_MAX = 300;
const TEXT_MAX = 2000;
const AVATAR_MAX = 400_000;
const FEED_MAX = 200;
const HISTORY = 200;

db.exec(`
    CREATE TABLE IF NOT EXISTS snap_users (
        id            TEXT PRIMARY KEY,
        discord_id    TEXT UNIQUE REFERENCES players(discord_id) ON DELETE CASCADE,
        username      TEXT NOT NULL UNIQUE,
        display_name  TEXT NOT NULL DEFAULT '',
        bio           TEXT NOT NULL DEFAULT '',
        avatar        TEXT,                 -- image (data:) du joueur
        avatar_cfg    TEXT,                 -- avatar dessiné (PNJ)
        avatar_at     INTEGER NOT NULL DEFAULT 0,
        npc           INTEGER NOT NULL DEFAULT 0,
        created_at    INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS snap_follows (
        follower_id  TEXT NOT NULL REFERENCES snap_users(id) ON DELETE CASCADE,
        followee_id  TEXT NOT NULL REFERENCES snap_users(id) ON DELETE CASCADE,
        at           INTEGER NOT NULL,
        PRIMARY KEY (follower_id, followee_id)
    );
    CREATE TABLE IF NOT EXISTS snap_posts (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        author_id   TEXT NOT NULL REFERENCES snap_users(id) ON DELETE CASCADE,
        media_kind  TEXT NOT NULL,
        media_id    TEXT NOT NULL,
        caption     TEXT NOT NULL DEFAULT '',
        created_at  INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS snap_post_likes (
        post_id  INTEGER NOT NULL REFERENCES snap_posts(id) ON DELETE CASCADE,
        user_id  TEXT NOT NULL REFERENCES snap_users(id) ON DELETE CASCADE,
        PRIMARY KEY (post_id, user_id)
    );
    CREATE TABLE IF NOT EXISTS snap_post_saves (
        post_id  INTEGER NOT NULL REFERENCES snap_posts(id) ON DELETE CASCADE,
        user_id  TEXT NOT NULL REFERENCES snap_users(id) ON DELETE CASCADE,
        PRIMARY KEY (post_id, user_id)
    );
    CREATE TABLE IF NOT EXISTS snap_comments (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        post_id     INTEGER NOT NULL REFERENCES snap_posts(id) ON DELETE CASCADE,
        author_id   TEXT NOT NULL REFERENCES snap_users(id) ON DELETE CASCADE,
        text        TEXT NOT NULL,
        created_at  INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS snap_stories (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        author_id   TEXT NOT NULL REFERENCES snap_users(id) ON DELETE CASCADE,
        media_kind  TEXT NOT NULL,
        media_id    TEXT NOT NULL,
        caption     TEXT NOT NULL DEFAULT '',
        created_at  INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS snap_story_likes (
        story_id  INTEGER NOT NULL REFERENCES snap_stories(id) ON DELETE CASCADE,
        user_id   TEXT NOT NULL REFERENCES snap_users(id) ON DELETE CASCADE,
        PRIMARY KEY (story_id, user_id)
    );
    CREATE TABLE IF NOT EXISTS snap_story_views (
        story_id  INTEGER NOT NULL REFERENCES snap_stories(id) ON DELETE CASCADE,
        user_id   TEXT NOT NULL REFERENCES snap_users(id) ON DELETE CASCADE,
        PRIMARY KEY (story_id, user_id)
    );
    CREATE TABLE IF NOT EXISTS snap_snaps (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        from_id     TEXT NOT NULL REFERENCES snap_users(id) ON DELETE CASCADE,
        media_kind  TEXT NOT NULL,
        media_id    TEXT,                   -- effacé quand tout le monde l'a vu
        caption     TEXT NOT NULL DEFAULT '',
        created_at  INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS snap_snap_to (
        snap_id    INTEGER NOT NULL REFERENCES snap_snaps(id) ON DELETE CASCADE,
        user_id    TEXT NOT NULL REFERENCES snap_users(id) ON DELETE CASCADE,
        opened_at  INTEGER,
        PRIMARY KEY (snap_id, user_id)
    );
    CREATE TABLE IF NOT EXISTS snap_notes (
        user_id     TEXT PRIMARY KEY REFERENCES snap_users(id) ON DELETE CASCADE,
        text        TEXT NOT NULL,
        created_at  INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS snap_chats (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        type        TEXT NOT NULL,          -- direct | group
        name        TEXT NOT NULL DEFAULT '',
        direct_key  TEXT UNIQUE,
        created_at  INTEGER NOT NULL,
        updated_at  INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS snap_chat_members (
        chat_id          INTEGER NOT NULL REFERENCES snap_chats(id) ON DELETE CASCADE,
        user_id          TEXT NOT NULL REFERENCES snap_users(id) ON DELETE CASCADE,
        joined_at        INTEGER NOT NULL,
        last_read        INTEGER NOT NULL DEFAULT 0,
        wallpaper        TEXT,              -- { preset } ou { media }
        wallpaper_media  TEXT,
        PRIMARY KEY (chat_id, user_id)
    );
    CREATE TABLE IF NOT EXISTS snap_chat_messages (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        chat_id     INTEGER NOT NULL REFERENCES snap_chats(id) ON DELETE CASCADE,
        author_id   TEXT NOT NULL REFERENCES snap_users(id) ON DELETE CASCADE,
        text        TEXT NOT NULL DEFAULT '',
        media_kind  TEXT,
        media_id    TEXT,
        extra       TEXT,                   -- storyRef / postRef (JSON)
        created_at  INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_snap_msgs ON snap_chat_messages(chat_id, id);
    -- Réactions des PNJ programmées (like, commentaire, abonnement, réponse)
    CREATE TABLE IF NOT EXISTS npc_actions (
        id         INTEGER PRIMARY KEY AUTOINCREMENT,
        due_at     INTEGER NOT NULL,
        npc_id     TEXT NOT NULL,
        kind       TEXT NOT NULL,
        target     TEXT NOT NULL,
        text       TEXT NOT NULL DEFAULT ''
    );
`);

// ---------- Comptes PNJ (créés / mis à jour au démarrage) ----------

function ensureNpcs() {
    const upsert = db.prepare(`
        INSERT INTO snap_users (id, username, display_name, bio, avatar_cfg, npc, created_at)
        VALUES (?, ?, ?, ?, ?, 1, ?)
        ON CONFLICT(id) DO UPDATE SET display_name = excluded.display_name, bio = excluded.bio, avatar_cfg = excluded.avatar_cfg`);
    transaction(() => {
        for (const n of npc.NPCS) {
            // Si un joueur a pris ce pseudo avant, le PNJ n'est pas créé
            const taken = db.prepare("SELECT id FROM snap_users WHERE username = ? AND id != ?").get(n.username, n.id);
            if (taken) continue;
            upsert.run(n.id, n.username, n.displayName, n.bio, JSON.stringify(n.avatar), Date.now() - 30 * DAY);
        }
        const follow = db.prepare("INSERT OR IGNORE INTO snap_follows (follower_id, followee_id, at) VALUES (?, ?, ?)");
        const exists = db.prepare("SELECT 1 FROM snap_users WHERE id = ?");
        for (const [from, list] of Object.entries(npc.NPC_FOLLOWS)) {
            for (const to of list) if (exists.get(from) && exists.get(to)) follow.run(from, to, Date.now());
        }
    });
}
ensureNpcs();

// ---------- Lecture ----------

const q = {
    userByPlayer: db.prepare("SELECT * FROM snap_users WHERE discord_id = ?"),
    user: db.prepare("SELECT * FROM snap_users WHERE id = ?"),
    users: db.prepare("SELECT id, discord_id, username, display_name, bio, avatar IS NOT NULL AS has_avatar, avatar_cfg, avatar_at, npc, created_at FROM snap_users"),
    follows: db.prepare("SELECT follower_id, followee_id FROM snap_follows"),
    posts: db.prepare(`SELECT * FROM snap_posts ORDER BY created_at DESC LIMIT ${FEED_MAX}`),
    post: db.prepare("SELECT * FROM snap_posts WHERE id = ?"),
    likes: db.prepare("SELECT post_id, user_id FROM snap_post_likes"),
    mySaves: db.prepare("SELECT post_id FROM snap_post_saves WHERE user_id = ?"),
    comments: db.prepare("SELECT * FROM snap_comments ORDER BY created_at"),
    stories: db.prepare("SELECT * FROM snap_stories WHERE created_at > ? ORDER BY created_at"),
    story: db.prepare("SELECT * FROM snap_stories WHERE id = ?"),
    storyLikes: db.prepare("SELECT story_id, user_id FROM snap_story_likes"),
    storyViews: db.prepare("SELECT story_id, user_id FROM snap_story_views"),
    notes: db.prepare("SELECT * FROM snap_notes WHERE created_at > ?"),
    mySnaps: db.prepare(`
        SELECT DISTINCT s.* FROM snap_snaps s LEFT JOIN snap_snap_to t ON t.snap_id = s.id
        WHERE s.from_id = ? OR t.user_id = ? ORDER BY s.created_at DESC LIMIT 100`),
    snapTo: db.prepare("SELECT * FROM snap_snap_to WHERE snap_id = ?"),
    myChats: db.prepare(`
        SELECT c.*, m.last_read, m.wallpaper, m.joined_at FROM snap_chats c
        JOIN snap_chat_members m ON m.chat_id = c.id
        WHERE m.user_id = ? ORDER BY c.updated_at DESC`),
    chat: db.prepare("SELECT * FROM snap_chats WHERE id = ?"),
    chatMembers: db.prepare("SELECT user_id FROM snap_chat_members WHERE chat_id = ? ORDER BY joined_at"),
    chatMember: db.prepare("SELECT * FROM snap_chat_members WHERE chat_id = ? AND user_id = ?"),
    chatMessages: db.prepare(`
        SELECT * FROM (SELECT * FROM snap_chat_messages WHERE chat_id = ? ORDER BY id DESC LIMIT ${HISTORY})
        ORDER BY id`),
    unread: db.prepare("SELECT COUNT(*) AS n FROM snap_chat_messages WHERE chat_id = ? AND id > ? AND author_id != ?"),
    lastMsg: db.prepare("SELECT MAX(id) AS id FROM snap_chat_messages WHERE chat_id = ?")
};

const media = (kind, id) => (id ? { kind, id } : null);
const groupBy = (rows, key, value) => {
    const map = new Map();
    for (const r of rows) {
        if (!map.has(r[key])) map.set(r[key], []);
        map.get(r[key]).push(value(r));
    }
    return map;
};

function userOut(u) {
    return {
        id: u.id,
        username: u.username,
        displayName: u.display_name,
        bio: u.bio,
        avatar: u.has_avatar ? `/api/snap/avatar/${u.id}?v=${u.avatar_at}` : null,
        avatarCfg: u.avatar_cfg ? JSON.parse(u.avatar_cfg) : null,
        createdAt: u.created_at
    };
}

// Tout ce que ce joueur peut voir sur Snapmatic
function stateFor(player) {
    const me = q.userByPlayer.get(player.discord_id) || null;
    const meId = me?.id || null;

    const users = {};
    for (const u of q.users.all()) users[u.id] = userOut(u);

    const following = {};
    for (const f of q.follows.all()) (following[f.follower_id] ||= []).push(f.followee_id);

    const likes = groupBy(q.likes.all(), "post_id", (r) => r.user_id);
    const saves = new Set(meId ? q.mySaves.all(meId).map((r) => r.post_id) : []);
    const comments = groupBy(q.comments.all(), "post_id", (c) => ({
        id: String(c.id), authorId: c.author_id, text: c.text, createdAt: c.created_at
    }));
    const posts = q.posts.all().map((p) => ({
        id: String(p.id),
        authorId: p.author_id,
        media: media(p.media_kind, p.media_id),
        caption: p.caption,
        createdAt: p.created_at,
        likes: likes.get(p.id) || [],
        saves: saves.has(p.id) && meId ? [meId] : [],
        comments: comments.get(p.id) || []
    }));

    const storyLikes = groupBy(q.storyLikes.all(), "story_id", (r) => r.user_id);
    const storyViews = groupBy(q.storyViews.all(), "story_id", (r) => r.user_id);
    const stories = q.stories.all(Date.now() - DAY).map((s) => {
        const mine = s.author_id === meId;
        const onlyMe = (list) => (mine ? list : list.filter((id) => id === meId));
        return {
            id: String(s.id),
            authorId: s.author_id,
            media: media(s.media_kind, s.media_id),
            caption: s.caption,
            createdAt: s.created_at,
            likes: onlyMe(storyLikes.get(s.id) || []),
            viewers: onlyMe(storyViews.get(s.id) || [])
        };
    });

    const notes = {};
    for (const n of q.notes.all(Date.now() - DAY)) notes[n.user_id] = { text: n.text, createdAt: n.created_at };

    const snaps = meId ? q.mySnaps.all(meId, meId).map((s) => {
        const to = q.snapTo.all(s.id);
        const mineSent = s.from_id === meId;
        const myOpen = to.find((t) => t.user_id === meId)?.opened_at;
        return {
            id: String(s.id),
            fromId: s.from_id,
            toIds: mineSent ? to.map((t) => t.user_id) : [meId],
            // Une fois ouvert par moi, je ne peux plus le revoir
            media: mineSent || myOpen ? null : media(s.media_kind, s.media_id),
            caption: s.caption,
            createdAt: s.created_at,
            openedBy: to.filter((t) => t.opened_at && (mineSent || t.user_id === meId)).map((t) => t.user_id)
        };
    }) : [];

    const conversations = meId ? q.myChats.all(meId).map((c) => ({
        id: String(c.id),
        type: c.type,
        members: q.chatMembers.all(c.id).map((m) => m.user_id),
        name: c.name,
        wallpaper: c.wallpaper ? JSON.parse(c.wallpaper) : null,
        messages: q.chatMessages.all(c.id)
            .filter((m) => c.type === "direct" || m.created_at >= c.joined_at)
            .map((m) => ({
                id: String(m.id),
                authorId: m.author_id,
                text: m.text,
                media: media(m.media_kind, m.media_id),
                ...(m.extra ? JSON.parse(m.extra) : {}),
                createdAt: m.created_at
            })),
        unread: q.unread.get(c.id, c.last_read, meId).n,
        createdAt: c.created_at,
        updatedAt: c.updated_at
    // Discussion à deux dont l'autre compte n'existe plus : cachée
    })).filter((c) => c.type === "group" || c.members.length === 2) : [];

    return { me: meId, users, following, posts, stories, snaps, notes, conversations };
}

// ---------- Outils ----------

function requireMe(player) {
    const me = q.userByPlayer.get(player.discord_id);
    if (!me) throw new PhoneError("Crée d'abord ton profil Snapmatic.");
    return me;
}

const requireUser = (id) => {
    const user = q.user.get(String(id || ""));
    if (!user) throw new PhoneError("Compte introuvable.", 404);
    return user;
};

const playerOf = (userId) => q.user.get(userId)?.discord_id || null;
const isNpc = (userId) => Boolean(q.user.get(userId)?.npc);

// Notification « de » quelqu'un, avec sa photo : celle de Snapmatic, sinon son image de profil
function notice(user, body, title = user.username) {
    return {
        title,
        body,
        avatar: user.avatar ? `/api/snap/avatar/${user.id}?v=${user.avatar_at}` : user.discord_id ? pictureUrl(user.discord_id) : null,
        avatarCfg: user.avatar_cfg ? JSON.parse(user.avatar_cfg) : undefined
    };
}

// Prévient tout le monde que le réseau a changé, et notifie une personne
function changed(notifyUserId = null, notification = null, exceptPlayer = null) {
    emitAll("snap", {}, exceptPlayer);
    const target = notifyUserId && playerOf(notifyUserId);
    if (target && notification) emit(target, "snap", { notify: notification });
}

// Changement qui ne concerne que quelques comptes (messages privés, instantanés)
function changedFor(userIds, notification = null, exceptUserId = null) {
    for (const id of userIds) {
        const player = playerOf(id);
        if (!player) continue;
        emit(player, "snap", id === exceptUserId || !notification ? {} : { notify: notification });
    }
}

// ---------- Profil ----------

function saveProfile(player, body) {
    const username = String(body?.username || "").trim().toLowerCase();
    if (!USERNAME_RULE.test(username)) throw new PhoneError("3 à 20 caractères : lettres minuscules, chiffres, point ou _");
    const existing = q.userByPlayer.get(player.discord_id);
    const taken = db.prepare("SELECT id FROM snap_users WHERE username = ?").get(username);
    if (taken && taken.id !== existing?.id) throw new PhoneError("Ce nom d’utilisateur est déjà pris");

    let avatar = existing?.avatar ?? null;
    let avatarAt = existing?.avatar_at || 0;
    if (body?.avatar !== undefined && body.avatar !== `/api/snap/avatar/${existing?.id}?v=${existing?.avatar_at}`) {
        const a = body.avatar;
        if (a && !(typeof a === "string" && /^data:image\/(png|jpeg|webp);base64,/.test(a) && a.length <= AVATAR_MAX)) {
            throw new PhoneError("Photo de profil trop lourde.");
        }
        avatar = a || null;
        avatarAt = Date.now();
    }
    const displayName = cleanText(body?.displayName, 40);
    const bio = cleanText(body?.bio, BIO_MAX);

    if (existing) {
        db.prepare("UPDATE snap_users SET username = ?, display_name = ?, bio = ?, avatar = ?, avatar_at = ? WHERE id = ?")
            .run(username, displayName, bio, avatar, avatarAt, existing.id);
    } else {
        const id = `u${crypto.randomBytes(5).toString("hex")}`;
        db.prepare(`INSERT INTO snap_users (id, discord_id, username, display_name, bio, avatar, avatar_at, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(id, player.discord_id, username, displayName, bio, avatar, avatarAt, Date.now());
        // Un PNJ accueille chaque nouveau compte
        const welcome = npc.NPCS[Math.floor(Math.random() * npc.NPCS.length)];
        schedule(welcome.id, "follow", id, "", 20_000 + Math.random() * 60_000);
    }
    changed();
}

function toggleFollow(player, userId) {
    const me = requireMe(player);
    const target = requireUser(userId);
    if (target.id === me.id) return;
    const del = db.prepare("DELETE FROM snap_follows WHERE follower_id = ? AND followee_id = ?").run(me.id, target.id);
    if (!del.changes) {
        db.prepare("INSERT INTO snap_follows (follower_id, followee_id, at) VALUES (?, ?, ?)").run(me.id, target.id, Date.now());
        changed(target.id, notice(me, "A commencé à vous suivre"));
    } else changed();
}

// ---------- Publications ----------

function requirePost(id) {
    const post = q.post.get(Number(id));
    if (!post) throw new PhoneError("Cette publication n'existe plus.", 404);
    return post;
}

function createPost(player, body) {
    const me = requireMe(player);
    const m = ownMedia(player.discord_id, body?.media);
    const caption = cleanText(body?.caption, CAPTION_MAX);
    const id = Number(db.prepare("INSERT INTO snap_posts (author_id, media_kind, media_id, caption, created_at) VALUES (?, ?, ?, ?, ?)")
        .run(me.id, m.kind, m.id, caption, Date.now()).lastInsertRowid);

    // Réactions des PNJ, étalées sur les minutes qui suivent
    const alreadyFollowing = db.prepare("SELECT follower_id FROM snap_follows WHERE followee_id = ?").all(me.id).map((r) => r.follower_id);
    for (const a of npc.reactionsToPost({ caption, kind: m.kind, authorUsername: me.username, alreadyFollowing })) {
        schedule(a.npcId, a.kind, a.kind === "follow" ? me.id : String(id), a.text || "", a.delayMs);
    }
    changed();
    return id;
}

function deletePost(player, postId) {
    const me = requireMe(player);
    const post = requirePost(postId);
    if (post.author_id !== me.id) throw new PhoneError("Ce n'est pas ta publication.");
    db.prepare("DELETE FROM snap_posts WHERE id = ?").run(post.id);
    deleteMedia(post.media_id);
    changed();
}

function likePost(userId, postId, on) {
    const post = requirePost(postId);
    const has = db.prepare("SELECT 1 FROM snap_post_likes WHERE post_id = ? AND user_id = ?").get(post.id, userId);
    if (on === undefined) on = !has;
    if (on && !has) {
        db.prepare("INSERT INTO snap_post_likes (post_id, user_id) VALUES (?, ?)").run(post.id, userId);
        if (post.author_id !== userId) {
            return changed(post.author_id, notice(q.user.get(userId), "A aimé votre publication"));
        }
    }
    if (!on && has) db.prepare("DELETE FROM snap_post_likes WHERE post_id = ? AND user_id = ?").run(post.id, userId);
    changed();
}

function toggleSave(player, postId) {
    const me = requireMe(player);
    const post = requirePost(postId);
    const del = db.prepare("DELETE FROM snap_post_saves WHERE post_id = ? AND user_id = ?").run(post.id, me.id);
    if (!del.changes) db.prepare("INSERT INTO snap_post_saves (post_id, user_id) VALUES (?, ?)").run(post.id, me.id);
}

function addComment(userId, postId, text) {
    const post = requirePost(postId);
    const clean = cleanText(text, COMMENT_MAX);
    if (!clean) return;
    db.prepare("INSERT INTO snap_comments (post_id, author_id, text, created_at) VALUES (?, ?, ?, ?)")
        .run(post.id, userId, clean, Date.now());
    if (post.author_id !== userId) {
        changed(post.author_id, notice(q.user.get(userId), `A commenté : ${clean.slice(0, 80)}`));
    } else changed();
}

function deleteComment(player, commentId) {
    const me = requireMe(player);
    const c = db.prepare("SELECT c.*, p.author_id AS post_author FROM snap_comments c JOIN snap_posts p ON p.id = c.post_id WHERE c.id = ?")
        .get(Number(commentId));
    if (!c) return;
    // Mon commentaire, ou n'importe quel commentaire sous ma publication
    if (c.author_id !== me.id && c.post_author !== me.id) throw new PhoneError("Tu ne peux pas supprimer ce commentaire.");
    db.prepare("DELETE FROM snap_comments WHERE id = ?").run(c.id);
    changed();
}

// ---------- Stories ----------

function requireStory(id) {
    const story = q.story.get(Number(id));
    if (!story || story.created_at < Date.now() - DAY) throw new PhoneError("Cette story a expiré.", 404);
    return story;
}

function createStory(player, body) {
    const me = requireMe(player);
    const m = ownMedia(player.discord_id, body?.media);
    db.prepare("INSERT INTO snap_stories (author_id, media_kind, media_id, caption, created_at) VALUES (?, ?, ?, ?, ?)")
        .run(me.id, m.kind, m.id, cleanText(body?.caption, CAPTION_MAX), Date.now());
    changed();
}

function deleteStory(player, storyId) {
    const me = requireMe(player);
    const story = q.story.get(Number(storyId));
    if (!story) return;
    if (story.author_id !== me.id) throw new PhoneError("Ce n'est pas ta story.");
    db.prepare("DELETE FROM snap_stories WHERE id = ?").run(story.id);
    deleteMedia(story.media_id);
    changed();
}

function seeStory(player, storyId) {
    const me = requireMe(player);
    const story = requireStory(storyId);
    const res = db.prepare("INSERT OR IGNORE INTO snap_story_views (story_id, user_id) VALUES (?, ?)").run(story.id, me.id);
    if (res.changes) changedFor([story.author_id]);
}

function likeStory(player, storyId) {
    const me = requireMe(player);
    const story = requireStory(storyId);
    const del = db.prepare("DELETE FROM snap_story_likes WHERE story_id = ? AND user_id = ?").run(story.id, me.id);
    if (!del.changes) {
        db.prepare("INSERT INTO snap_story_likes (story_id, user_id) VALUES (?, ?)").run(story.id, me.id);
        if (story.author_id !== me.id) return changedFor([story.author_id, me.id], notice(me, "A aimé votre story"), me.id);
    }
    changedFor([story.author_id, me.id]);
}

// ---------- Notes ----------

function setNote(player, text) {
    const me = requireMe(player);
    const clean = cleanText(text, NOTE_MAX);
    if (clean) {
        db.prepare(`INSERT INTO snap_notes (user_id, text, created_at) VALUES (?, ?, ?)
            ON CONFLICT(user_id) DO UPDATE SET text = excluded.text, created_at = excluded.created_at`).run(me.id, clean, Date.now());
    } else db.prepare("DELETE FROM snap_notes WHERE user_id = ?").run(me.id);
    changed();
}

// ---------- Instantanés ----------

function sendSnap(player, body) {
    const me = requireMe(player);
    const toIds = [...new Set([].concat(body?.toIds || []).map(String))].filter((id) => id !== me.id);
    if (!toIds.length) throw new PhoneError("Choisis au moins une personne");
    toIds.forEach(requireUser);
    const m = ownMedia(player.discord_id, body?.media);
    transaction(() => {
        const id = Number(db.prepare("INSERT INTO snap_snaps (from_id, media_kind, media_id, caption, created_at) VALUES (?, ?, ?, ?, ?)")
            .run(me.id, m.kind, m.id, cleanText(body?.caption, CAPTION_MAX), Date.now()).lastInsertRowid);
        for (const to of toIds) {
            db.prepare("INSERT INTO snap_snap_to (snap_id, user_id) VALUES (?, ?)").run(id, to);
            // Un PNJ « ouvre » l'instantané au bout d'un moment
            if (isNpc(to)) schedule(to, "open_snap", String(id), "", 30_000 + Math.random() * 5 * 60_000);
        }
    });
    changedFor([me.id, ...toIds], notice(me, "Vous a envoyé un instantané"), me.id);
}

function openSnap(userId, snapId) {
    const snap = db.prepare("SELECT * FROM snap_snaps WHERE id = ?").get(Number(snapId));
    if (!snap) return;
    const res = db.prepare("UPDATE snap_snap_to SET opened_at = ? WHERE snap_id = ? AND user_id = ? AND opened_at IS NULL")
        .run(Date.now(), snap.id, userId);
    if (!res.changes) return;
    const waiting = db.prepare("SELECT COUNT(*) AS n FROM snap_snap_to WHERE snap_id = ? AND opened_at IS NULL").get(snap.id).n;
    // Tout le monde l'a vu : la photo / vidéo est effacée pour de bon
    if (!waiting && snap.media_id) {
        db.prepare("UPDATE snap_snaps SET media_id = NULL WHERE id = ?").run(snap.id);
        deleteMedia(snap.media_id);
    }
    changedFor([snap.from_id, userId]);
}

// ---------- Messages privés et groupes ----------

function requireChat(me, chatId) {
    const chat = q.chat.get(Number(chatId));
    if (!chat || !q.chatMember.get(chat.id, me.id)) throw new PhoneError("Discussion introuvable.", 404);
    return chat;
}

const chatMemberIds = (chatId) => q.chatMembers.all(chatId).map((m) => m.user_id);

function openDirect(player, userId) {
    const me = requireMe(player);
    const other = requireUser(userId);
    if (other.id === me.id) throw new PhoneError("C'est ton propre compte.");
    const key = [me.id, other.id].sort().join(":");
    return transaction(() => {
        const found = db.prepare("SELECT * FROM snap_chats WHERE direct_key = ?").get(key);
        if (found) {
            db.prepare("INSERT OR IGNORE INTO snap_chat_members (chat_id, user_id, joined_at) VALUES (?, ?, ?)").run(found.id, me.id, found.created_at);
            return found.id;
        }
        const now = Date.now();
        const id = Number(db.prepare("INSERT INTO snap_chats (type, name, direct_key, created_at, updated_at) VALUES ('direct', '', ?, ?, ?)")
            .run(key, now, now).lastInsertRowid);
        for (const uid of [me.id, other.id]) {
            db.prepare("INSERT INTO snap_chat_members (chat_id, user_id, joined_at) VALUES (?, ?, ?)").run(id, uid, now);
        }
        return id;
    });
}

function createGroup(player, body) {
    const me = requireMe(player);
    const ids = [...new Set([].concat(body?.memberIds || []).map(String))].filter((id) => id !== me.id);
    if (ids.length < 2) throw new PhoneError("Un groupe, c’est au moins 2 personnes");
    if (ids.length > 30) throw new PhoneError("30 personnes maximum.");
    ids.forEach(requireUser);
    const id = transaction(() => {
        const now = Date.now();
        const chatId = Number(db.prepare("INSERT INTO snap_chats (type, name, created_at, updated_at) VALUES ('group', ?, ?, ?)")
            .run(cleanText(body?.name, 40) || "Nouveau groupe", now, now).lastInsertRowid);
        for (const uid of [me.id, ...ids]) {
            db.prepare("INSERT INTO snap_chat_members (chat_id, user_id, joined_at) VALUES (?, ?, ?)").run(chatId, uid, now);
        }
        return chatId;
    });
    changedFor([me.id, ...ids]);
    return id;
}

function postMessage(authorId, chat, { text = "", m = null, extra = null }) {
    const now = Date.now();
    const id = Number(db.prepare(`INSERT INTO snap_chat_messages (chat_id, author_id, text, media_kind, media_id, extra, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)`).run(chat.id, authorId, text, m?.kind || null, m?.id || null, extra ? JSON.stringify(extra) : null, now).lastInsertRowid);
    db.prepare("UPDATE snap_chats SET updated_at = ? WHERE id = ?").run(now, chat.id);
    db.prepare("UPDATE snap_chat_members SET last_read = ? WHERE chat_id = ? AND user_id = ?").run(id, chat.id, authorId);
    const author = q.user.get(authorId);
    const body = text ? text.slice(0, 120) : m ? "Photo ou vidéo" : extra?.postRef ? "A partagé une publication" : "A répondu à votre story";
    changedFor(chatMemberIds(chat.id), chat.type === "group" ? notice(author, `${author.username} : ${body}`, chat.name) : notice(author, body), authorId);

    // Un PNJ répond parfois (au plus une fois toutes les 30 min par discussion)
    if (!isNpc(authorId)) {
        for (const uid of chatMemberIds(chat.id).filter(isNpc)) {
            const recent = db.prepare("SELECT 1 FROM snap_chat_messages WHERE chat_id = ? AND author_id = ? AND created_at > ?")
                .get(chat.id, uid, now - 30 * 60_000);
            const queued = db.prepare("SELECT 1 FROM npc_actions WHERE npc_id = ? AND kind = 'reply' AND target = ?").get(uid, String(chat.id));
            if (!recent && !queued && Math.random() < 0.8) schedule(uid, "reply", String(chat.id), npc.dmReply(uid), 20_000 + Math.random() * 90_000);
        }
    }
}

function sendMessage(player, chatId, body) {
    const me = requireMe(player);
    const chat = requireChat(me, chatId);
    const text = cleanText(body?.text, TEXT_MAX);
    const m = body?.media ? ownMedia(player.discord_id, body.media) : null;
    let extra = null;
    if (body?.postRef?.postId) extra = { postRef: { postId: String(requirePost(body.postRef.postId).id) } };
    if (body?.storyRef?.storyId) {
        const story = requireStory(body.storyRef.storyId);
        extra = { storyRef: { storyId: String(story.id), authorId: story.author_id, media: media(story.media_kind, story.media_id) } };
    }
    if (!text && !m && !extra) throw new PhoneError("Message vide.");
    postMessage(me.id, chat, { text, m, extra });
}

function markChatRead(player, chatId) {
    const me = requireMe(player);
    const chat = requireChat(me, chatId);
    db.prepare("UPDATE snap_chat_members SET last_read = ? WHERE chat_id = ? AND user_id = ?")
        .run(q.lastMsg.get(chat.id).id || 0, chat.id, me.id);
}

function renameChat(player, chatId, name) {
    const me = requireMe(player);
    const chat = requireChat(me, chatId);
    const clean = cleanText(name, 40);
    if (chat.type !== "group" || !clean) return;
    db.prepare("UPDATE snap_chats SET name = ? WHERE id = ?").run(clean, chat.id);
    changedFor(chatMemberIds(chat.id));
}

function addChatMembers(player, chatId, userIds) {
    const me = requireMe(player);
    const chat = requireChat(me, chatId);
    if (chat.type !== "group") throw new PhoneError("Ce n'est pas un groupe.");
    const ids = [...new Set([].concat(userIds || []).map(String))];
    ids.forEach(requireUser);
    const now = Date.now();
    for (const uid of ids) {
        db.prepare("INSERT OR IGNORE INTO snap_chat_members (chat_id, user_id, joined_at) VALUES (?, ?, ?)").run(chat.id, uid, now);
    }
    changedFor(chatMemberIds(chat.id));
}

function setWallpaper(player, chatId, body) {
    const me = requireMe(player);
    const chat = requireChat(me, chatId);
    const old = q.chatMember.get(chat.id, me.id);
    let value = null;
    let mediaId = null;
    if (body?.media) {
        const m = ownMedia(player.discord_id, body.media);
        value = { media: m };
        mediaId = m.id;
    } else if (body?.preset) value = { preset: cleanText(body.preset, 20) };
    db.prepare("UPDATE snap_chat_members SET wallpaper = ?, wallpaper_media = ? WHERE chat_id = ? AND user_id = ?")
        .run(value ? JSON.stringify(value) : null, mediaId, chat.id, me.id);
    if (old.wallpaper_media && old.wallpaper_media !== mediaId) deleteMedia(old.wallpaper_media);
}

function leaveChat(player, chatId) {
    const me = requireMe(player);
    const chat = requireChat(me, chatId);
    const others = chatMemberIds(chat.id).filter((id) => id !== me.id);
    if (chat.type === "direct" || !others.some((id) => !isNpc(id))) {
        // Discussion à deux (ou groupe sans autre joueur) : supprimée pour tout le monde
        db.prepare("DELETE FROM snap_chats WHERE id = ?").run(chat.id);
    } else {
        db.prepare("DELETE FROM snap_chat_members WHERE chat_id = ? AND user_id = ?").run(chat.id, me.id);
    }
    changedFor([me.id, ...others]);
}

// ---------- Réactions des PNJ (file d'attente) ----------

function schedule(npcId, kind, target, text, delayMs) {
    db.prepare("INSERT INTO npc_actions (due_at, npc_id, kind, target, text) VALUES (?, ?, ?, ?, ?)")
        .run(Date.now() + Math.round(delayMs), npcId, kind, String(target), text || "");
}

function runNpcActions() {
    const due = db.prepare("SELECT * FROM npc_actions WHERE due_at <= ? ORDER BY due_at LIMIT 50").all(Date.now());
    for (const a of due) {
        db.prepare("DELETE FROM npc_actions WHERE id = ?").run(a.id);
        try {
            if (!q.user.get(a.npc_id)) continue;
            if (a.kind === "like") likePost(a.npc_id, a.target, true);
            if (a.kind === "comment") addComment(a.npc_id, a.target, a.text);
            if (a.kind === "follow" && q.user.get(a.target)) {
                const res = db.prepare("INSERT OR IGNORE INTO snap_follows (follower_id, followee_id, at) VALUES (?, ?, ?)").run(a.npc_id, a.target, Date.now());
                if (res.changes) changed(a.target, notice(q.user.get(a.npc_id), "A commencé à vous suivre"));
            }
            if (a.kind === "open_snap") openSnap(a.npc_id, a.target);
            if (a.kind === "reply") {
                const chat = q.chat.get(Number(a.target));
                if (chat && q.chatMember.get(chat.id, a.npc_id)) postMessage(a.npc_id, chat, { text: a.text });
            }
        } catch (error) {
            // Publication supprimée entre-temps, etc. : on oublie cette réaction
            if (!(error instanceof PhoneError)) console.error("❌ Réaction PNJ :", error.message);
        }
    }
}

// Ménage : stories de plus de 24 h (leurs fichiers partent au ménage des médias)
function cleanup() {
    const old = db.prepare("SELECT id, media_id FROM snap_stories WHERE created_at < ?").all(Date.now() - DAY);
    for (const s of old) {
        db.prepare("DELETE FROM snap_stories WHERE id = ?").run(s.id);
        deleteMedia(s.media_id);
    }
    db.prepare("DELETE FROM snap_notes WHERE created_at < ?").run(Date.now() - DAY);
}

// ---------- Adresses /api/snap ----------

function registerSnapRoutes(app, { auth, handle }) {
    const ok = (fn) => handle((req, res) => {
        const result = fn(req);
        res.json({ ok: true, ...(result && typeof result === "object" ? result : {}) });
    });
    const meOf = (req) => requireMe(req.player).id;

    app.get("/api/snap", auth, (req, res) => res.json(stateFor(req.player)));

    app.get("/api/snap/avatar/:id", auth, (req, res) => {
        const row = db.prepare("SELECT avatar FROM snap_users WHERE id = ?").get(req.params.id);
        const match = /^data:(image\/[a-z]+);base64,(.*)$/.exec(row?.avatar || "");
        if (!match) return res.status(404).json({ error: "Pas de photo." });
        res.setHeader("Cache-Control", "private, max-age=604800, immutable");
        res.type(match[1]).send(Buffer.from(match[2], "base64"));
    });

    app.post("/api/snap/profile", auth, ok((req) => saveProfile(req.player, req.body)));
    app.post("/api/snap/follow/:id", auth, ok((req) => toggleFollow(req.player, req.params.id)));

    app.post("/api/snap/posts", auth, ok((req) => ({ id: String(createPost(req.player, req.body)) })));
    app.delete("/api/snap/posts/:id", auth, ok((req) => deletePost(req.player, req.params.id)));
    app.post("/api/snap/posts/:id/like", auth, ok((req) => likePost(meOf(req), req.params.id)));
    app.post("/api/snap/posts/:id/save", auth, ok((req) => toggleSave(req.player, req.params.id)));
    app.post("/api/snap/posts/:id/comments", auth, ok((req) => addComment(meOf(req), req.params.id, req.body?.text)));
    app.delete("/api/snap/comments/:id", auth, ok((req) => deleteComment(req.player, req.params.id)));

    app.post("/api/snap/stories", auth, ok((req) => createStory(req.player, req.body)));
    app.delete("/api/snap/stories/:id", auth, ok((req) => deleteStory(req.player, req.params.id)));
    app.post("/api/snap/stories/:id/seen", auth, ok((req) => seeStory(req.player, req.params.id)));
    app.post("/api/snap/stories/:id/like", auth, ok((req) => likeStory(req.player, req.params.id)));

    app.post("/api/snap/note", auth, ok((req) => setNote(req.player, req.body?.text)));

    app.post("/api/snap/snaps", auth, ok((req) => sendSnap(req.player, req.body)));
    app.post("/api/snap/snaps/:id/open", auth, ok((req) => openSnap(meOf(req), req.params.id)));

    app.post("/api/snap/chats/direct", auth, ok((req) => ({ id: String(openDirect(req.player, req.body?.userId)) })));
    app.post("/api/snap/chats/groups", auth, ok((req) => ({ id: String(createGroup(req.player, req.body)) })));
    app.post("/api/snap/chats/:id/messages", auth, ok((req) => sendMessage(req.player, req.params.id, req.body)));
    app.post("/api/snap/chats/:id/read", auth, ok((req) => markChatRead(req.player, req.params.id)));
    app.post("/api/snap/chats/:id/rename", auth, ok((req) => renameChat(req.player, req.params.id, req.body?.name)));
    app.post("/api/snap/chats/:id/members", auth, ok((req) => addChatMembers(req.player, req.params.id, req.body?.userIds)));
    app.post("/api/snap/chats/:id/wallpaper", auth, ok((req) => setWallpaper(req.player, req.params.id, req.body)));
    app.delete("/api/snap/chats/:id", auth, ok((req) => leaveChat(req.player, req.params.id)));

    setInterval(runNpcActions, 10_000).unref();
    setInterval(cleanup, 3600_000).unref();
}

module.exports = { registerSnapRoutes, runNpcActions, stateFor };
