// =========================================
// PANEL : PAPIERS MONTRÉS À UN AUTRE JOUEUR
// -----------------------------------------
// « Montrer » dans le panel (comme « Utiliser > Montrer » sur Discord) :
// le document attend ici que le joueur visé ouvre son panel (10 minutes
// au plus). Son panel vérifie toutes les quelques secondes et l'affiche
// en grand dès qu'il arrive. Gardé en mémoire : un redémarrage du bot
// efface les documents pas encore vus.
// =========================================

const crypto = require("crypto");

const KEEP_MS = 10 * 60_000;
const MAX_PER_PLAYER = 10;

const shows = new Map(); // discordId visé -> [{ id, docId, ownerId, ownerName, at, expiresAt }]

function clean(targetId) {
    const now = Date.now();
    const list = (shows.get(String(targetId)) || []).filter((s) => s.expiresAt > now);
    if (list.length) shows.set(String(targetId), list);
    else shows.delete(String(targetId));
    return list;
}

function add({ targetId, docId, ownerId, ownerName }) {
    const list = clean(targetId).filter((s) => !(s.docId === docId && s.ownerId === String(ownerId)));
    const now = Date.now();
    const show = {
        id: crypto.randomBytes(6).toString("hex"),
        docId,
        ownerId: String(ownerId),
        ownerName,
        at: now,
        expiresAt: now + KEEP_MS
    };
    list.push(show);
    shows.set(String(targetId), list.slice(-MAX_PER_PLAYER));
    return show;
}

const pending = (targetId) => clean(targetId);
const find = (targetId, id) => clean(targetId).find((s) => s.id === String(id)) || null;

function dismiss(targetId, id) {
    const list = clean(targetId).filter((s) => s.id !== String(id));
    if (list.length) shows.set(String(targetId), list);
    else shows.delete(String(targetId));
}

module.exports = { add, pending, find, dismiss, KEEP_MS };
