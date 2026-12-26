// =========================================
// VDPD : LOCALISER UN TÉLÉPHONE
// -----------------------------------------
// Le suivi se voit sur la carte de GTA 6, pas sur le panel : le panel ne connaît pas la position des joueurs.
//   1. l'agent entre un numéro : le traçage part vers celui qui a CE téléphone sur lui (volé compris)
//   2. son panel lui demande de partager sa position dans GTA 6 (consigne hors RP, son personnage n'en sait rien)
//   3. il confirme : l'agent voit « signal trouvé » avec le nom à suivre sur sa carte, pendant TRACE_MS
//   Sans réponse au bout d'ASK_MS, le signal est perdu, et le staff le voit dans ses logs.
// Gardé en mémoire : un redémarrage du bot arrête les traçages.
// =========================================

const { db } = require("../database/db");
const bank = require("../economy/bank");
const company = require("../company/company");
const { itemIdOf } = require("../phone/handsets");
const { normalizeNumber } = require("../phone/common");
const presence = require("../session/presence");
const bus = require("../actions/panelBus");
const police = require("./police");

const { CompanyError } = company;
const ASK_MS = 90_000;
const TRACE_MS = 10 * 60_000;
const WAIT_MS = 5 * 60_000;         // entre deux traçages du même numéro par le même agent
const KEEP_MS = 60_000;             // un traçage perdu reste affiché un moment

const traces = new Map(); // id → { id, agentId, number, holderId, status: asked|active|lost|ended, at, expiresAt }
let seq = Date.now();

const nameOf = (id) => company.nameOf(id) || "Inconnu";

// Qui a ce téléphone sur lui en ce moment (poches ou sac) ?
function holderOf(ownerId) {
    const phone = db.prepare("SELECT id FROM phone_handsets WHERE owner_id = ? AND status = 'active'").get(String(ownerId));
    if (!phone) return "";
    const item = itemIdOf(phone.id);
    return (db.prepare("SELECT discord_id AS id FROM inventory_items WHERE item_id = ? UNION ALL SELECT discord_id FROM bag_items WHERE item_id = ? LIMIT 1").get(item, item) || {}).id || "";
}

function sweep(now = Date.now()) {
    for (const t of traces.values()) {
        if (["asked", "active"].includes(t.status) && (now >= t.expiresAt || !presence.isActive(t.holderId, now))) {
            t.status = t.status === "active" ? "ended" : "lost";
            t.expiresAt = now + KEEP_MS;
            bus.notify(t.agentId, t.holderId);
        } else if (["lost", "ended"].includes(t.status) && now >= t.expiresAt + WAIT_MS) traces.delete(t.id);
    }
}

function start({ actorId, number, now = Date.now() }) {
    police.requireAgent(actorId, "trace");
    sweep(now);
    const clean = normalizeNumber(number);
    const owner = clean ? bank.getPlayerByPhone(clean) : null;
    if (!owner) throw new CompanyError("Ce numéro n'est attribué à personne.");
    const mine = [...traces.values()].filter((t) => t.agentId === String(actorId));
    if (mine.some((t) => ["asked", "active"].includes(t.status))) throw new CompanyError("Tu as déjà un traçage en cours.");
    if (mine.some((t) => t.number === clean && now < t.at + WAIT_MS)) throw new CompanyError("Tu viens de tracer ce numéro : attends 5 minutes.");
    const holderId = holderOf(owner.discord_id);
    if (!holderId || !presence.isActive(holderId, now)) throw new CompanyError("Téléphone éteint : aucun signal.");
    if (holderId === String(actorId)) throw new CompanyError("Ce téléphone est sur toi.");
    const t = { id: ++seq, agentId: String(actorId), number: clean, holderId, status: "asked", at: now, expiresAt: now + ASK_MS };
    traces.set(t.id, t);
    bus.notify(t.agentId, t.holderId);
    return t;
}

function answer({ discordId, id, now = Date.now() }) {
    sweep(now);
    const t = traces.get(Number(id));
    if (!t || t.holderId !== String(discordId) || t.status !== "asked") throw new CompanyError("Ce traçage est terminé.");
    t.status = "active";
    t.expiresAt = now + TRACE_MS;
    bus.notify(t.agentId, t.holderId);
    return t;
}

function stop({ actorId, id }) {
    const t = traces.get(Number(id));
    if (!t || t.agentId !== String(actorId)) throw new CompanyError("Ce traçage est terminé.");
    t.status = "ended";
    t.expiresAt = Date.now();
    bus.notify(t.agentId, t.holderId);
    return t;
}

// L'agent ne voit pas à qui est le téléphone ; quand le signal est trouvé, il voit qui suivre sur sa carte
function mine(actorId, now = Date.now()) {
    sweep(now);
    return [...traces.values()].filter((t) => t.agentId === String(actorId) && now < t.expiresAt).sort((a, b) => b.id - a.id)
        .map((t) => ({ id: t.id, number: t.number, status: t.status, at: t.at, expiresAt: t.expiresAt, follow: t.status === "active" ? nameOf(t.holderId) : "", followId: t.status === "active" ? t.holderId : "" }));
}
function targeting(discordId, now = Date.now()) {
    sweep(now);
    const t = [...traces.values()].find((x) => x.holderId === String(discordId) && ["asked", "active"].includes(x.status));
    return t ? { id: t.id, status: t.status, expiresAt: t.expiresAt, agent: nameOf(t.agentId), agentId: t.agentId, minutes: TRACE_MS / 60_000 } : null;
}

const reset = () => traces.clear();

module.exports = { ASK_MS, TRACE_MS, WAIT_MS, start, answer, stop, mine, targeting, reset };
