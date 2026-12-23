// =========================================
// ACTIONS RP : /me et /do
// -----------------------------------------
// Définition de Lenzo (attention, d'autres serveurs font autrement) :
//   /me = ce que le personnage PENSE
//   /do = ce que le personnage FAIT
// Avec ou sans joueur mentionné. Tous les joueurs « en jeu » les voient dans le
// chat des actions RP du panel pendant LIFE_MS (temps réel), puis ils disparaissent.
// Gardé en mémoire : rien n'est enregistré, un redémarrage du bot vide le chat.
// =========================================

const presence = require("../session/presence");
const inv = require("../inventory/inventory");
const bus = require("./panelBus");

const LIFE_MS = 45_000;
const TEXT_MAX = 240;
const GAP_MS = 1_500;       // au plus un message toutes les 1,5 s…
const MAX_LIVE = 8;         // …et 8 messages affichés en même temps par joueur
const KINDS = ["me", "do"];

class RoleplayError extends Error {}

let messages = [];
let seq = Date.now(); // repart plus haut après un redémarrage : les panels ouverts se remettent à jour
const lastAt = new Map();

const nameOf = (id) => {
    const c = inv.getCharacter(id);
    return c ? inv.fullName(c) : "";
};

function prune(now) {
    messages = messages.filter((m) => m.expiresAt > now);
}

function active(now = Date.now()) {
    prune(now);
    return messages;
}

function say({ discordId, kind, text, targetId = null, now = Date.now() }) {
    const id = String(discordId);
    if (!KINDS.includes(kind)) throw new RoleplayError("Choisis /me ou /do.");
    const clean = String(text ?? "").replace(/\s+/g, " ").trim();
    if (clean.length < 2) throw new RoleplayError(kind === "me" ? "Écris ce que ton personnage pense." : "Écris ce que ton personnage fait.");
    if (clean.length > TEXT_MAX) throw new RoleplayError(`${TEXT_MAX} caractères maximum.`);
    const name = nameOf(id);
    if (!name) throw new RoleplayError("Crée d'abord ton personnage.");
    let target = null;
    if (targetId) {
        const t = String(targetId);
        if (t === id) throw new RoleplayError("Tu ne peux pas te mentionner toi-même.");
        const targetName = nameOf(t);
        if (!targetName) throw new RoleplayError("Ce joueur n'existe pas.");
        if (!presence.isActive(t, now)) throw new RoleplayError(`${targetName} n'est pas en jeu en ce moment.`);
        target = { id: t, name: targetName };
    }
    prune(now);
    if (now - (lastAt.get(id) || 0) < GAP_MS) throw new RoleplayError("Doucement : attends une seconde entre deux actions.");
    if (messages.filter((m) => m.authorId === id).length >= MAX_LIVE) throw new RoleplayError("Trop d'actions affichées en même temps : attends que les premières disparaissent.");
    lastAt.set(id, now);
    seq += 1;
    const message = { id: seq, kind, text: clean, authorId: id, author: name, target, at: now, expiresAt: now + LIFE_MS };
    messages.push(message);
    bus.wake("rp");
    return message;
}

// Joueurs en jeu qu'on peut mentionner (nom RP)
function people(discordId) {
    return presence.activeIds()
        .filter((id) => id !== String(discordId) && presence.isActive(id))
        .map((id) => ({ id, name: nameOf(id) }))
        .filter((p) => p.name)
        .sort((a, b) => a.name.localeCompare(b.name, "fr"));
}

const cursor = () => seq;

module.exports = { LIFE_MS, TEXT_MAX, GAP_MS, MAX_LIVE, RoleplayError, say, active, people, cursor };
