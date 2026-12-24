// =========================================
// ILLÉGAL — fabrication (assemblage d'armes, drogue)
// -----------------------------------------
// Tout membre d'une faction fabrique les recettes du business de SA faction,
// depuis sa tablette, avec un mini-jeu (animations côté panel) :
//   1. start   vérifie la recette, les membres en jeu, et RETIRE les matières
//              de l'inventaire (elles sont « sur l'établi »)
//   2. finish  après le mini-jeu : l'objet fabriqué arrive dans l'inventaire.
//              Le score (0-100) donne la qualité, gardée au journal (servira aux prix)
//   3. cancel  abandonner : les matières reviennent dans l'inventaire
// Un seul établi à la fois par joueur. Un établi abandonné (onglet fermé) se
// reprend ou s'annule depuis la tablette.
// Anti-triche simple : pas de fin avant MIN_MS (le mini-jeu dure plus longtemps).
// Lieux (atelier, serre, labo) : affichés, pas encore vérifiés (pas de propriétés).
// Mode test : pas de minimum de membres en jeu.
// =========================================

const { db, transaction } = require("../database/db");
const inv = require("../inventory/inventory");
const presence = require("../session/presence");
const { getItem } = require("../inventory/catalogue");
const parts = require("../weapons/parts");
const illegal = require("./illegal");
const factions = require("./factions");
const { BUSINESSES, getBusiness } = require("./businesses");

const { IllegalError, nameOf } = illegal;
const MIN_MS = 6_000;

db.exec(`
    CREATE TABLE IF NOT EXISTS illegal_crafts (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        discord_id  TEXT NOT NULL,
        faction_id  INTEGER NOT NULL,
        recipe_id   TEXT NOT NULL,
        business    TEXT NOT NULL,
        status      TEXT NOT NULL DEFAULT 'running',   -- running | done | cancelled
        score       INTEGER NOT NULL DEFAULT 0,
        started_at  INTEGER NOT NULL,
        ended_at    INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS idx_illegal_crafts_p ON illegal_crafts(discord_id, status);
    CREATE INDEX IF NOT EXISTS idx_illegal_crafts_f ON illegal_crafts(faction_id, id DESC);
`);

// Quel mini-jeu pour quelle recette : la classe d'arme, les munitions, la drogue
function kindOf(recipeId) {
    if (recipeId === "ammo") return "ammo";
    if (["weed", "coke_pure", "coke_cut"].includes(recipeId)) return recipeId;
    return parts.gameOf(parts.classOf(recipeId));
}

const QUALITY = [[90, "Excellente"], [70, "Bonne"], [45, "Correcte"], [0, "Médiocre"]];
const qualityOf = (score) => QUALITY.find(([min]) => score >= min)[1];

const wrapInv = (fn) => {
    try {
        return fn();
    } catch (error) {
        if (error instanceof inv.InventoryError) throw new IllegalError(error.message);
        throw error;
    }
};

const runningRow = (discordId) => db.prepare("SELECT * FROM illegal_crafts WHERE discord_id = ? AND status = 'running'").get(String(discordId));

function recipeFor(m, recipeId) {
    const b = getBusiness(m.faction.business);
    if (!b) throw new IllegalError("Ta faction n'a pas de business.");
    const r = b.recipes.find((x) => x.id === recipeId);
    if (!r) throw new IllegalError("Cette recette ne fait pas partie de ton business.");
    return { business: b, recipe: r };
}

const lines = (list) => list.map(([id, q]) => ({ itemId: id, name: getItem(id)?.name || id, quantity: q }));

// Recette d'une fabrication déjà lancée (l'arme a pu changer de business depuis)
const recipeOf = (row) => [getBusiness(row.business), ...BUSINESSES].flatMap((b) => b?.recipes || []).find((x) => x.id === row.recipe_id);

function craftOut(row) {
    if (!row) return null;
    const r = recipeOf(row);
    return {
        id: row.id,
        recipeId: row.recipe_id,
        name: r?.name || row.recipe_id,
        kind: kindOf(row.recipe_id),
        inputs: r ? lines(r.inputs) : [],
        outputs: r ? lines(r.outputs) : [],
        startedAt: row.started_at,
        status: row.status,
        score: row.score,
        quality: row.status === "done" ? qualityOf(row.score) : ""
    };
}

// Membres de la faction en session (« En session » du panel)
function inGame(factionId) {
    return factions.members(factionId).filter((m) => presence.isActive(m.id)).length;
}

function start({ discordId, recipeId }) {
    const m = factions.requireMember(discordId);
    const { business, recipe } = recipeFor(m, String(recipeId || ""));
    const test = illegal.isTest(discordId);
    // Avant la transaction : la présence se met à jour elle-même en base
    const n = test ? recipe.members : inGame(m.faction.id);
    return transaction(() => {
        if (runningRow(discordId)) throw new IllegalError("Tu as déjà une fabrication en cours : termine-la ou annule-la.");
        {
            if (n < recipe.members) throw new IllegalError(`Il faut ${recipe.members} membre(s) de la faction en jeu (${n} actuellement).`);
        }
        const missing = recipe.inputs.filter(([id, q]) => inv.countOf(discordId, id) < q);
        if (missing.length) {
            throw new IllegalError(`Il te manque : ${missing.map(([id, q]) => `${q - inv.countOf(discordId, id)} × ${getItem(id).name}`).join(", ")}.`);
        }
        for (const [id, q] of recipe.inputs) inv.removeByItem(discordId, id, q);
        const id = Number(db.prepare(`INSERT INTO illegal_crafts (discord_id, faction_id, recipe_id, business, started_at)
            VALUES (?, ?, ?, ?, ?)`).run(String(discordId), m.faction.id, recipe.id, business.id, Date.now()).lastInsertRowid);
        return craftOut(db.prepare("SELECT * FROM illegal_crafts WHERE id = ?").get(id));
    });
}

function ownRunning(discordId, craftId) {
    const row = runningRow(discordId);
    if (!row || (craftId && row.id !== Number(craftId))) throw new IllegalError("Aucune fabrication en cours.");
    const r = recipeOf(row);
    if (!r) throw new IllegalError("Recette introuvable.");
    return { row, recipe: r };
}

function finish({ discordId, craftId, score }) {
    return transaction(() => {
        const { row, recipe } = ownRunning(discordId, craftId);
        if (Date.now() - row.started_at < MIN_MS) throw new IllegalError("Pas si vite : termine l'assemblage.");
        const s = Math.max(0, Math.min(100, Math.round(Number(score) || 0)));
        wrapInv(() => {
            for (const [id, q] of recipe.outputs) {
                inv.addRaw(discordId, id, q);
                inv.logHistory(discordId, "illegal_craft", id, q);
            }
        });
        db.prepare("UPDATE illegal_crafts SET status = 'done', score = ?, ended_at = ? WHERE id = ?").run(s, Date.now(), row.id);
        const out = recipe.outputs.map(([id, q]) => `${q} × ${getItem(id).name}`).join(", ");
        illegal.log("craft", { actorId: discordId, quantity: recipe.outputs[0][1], note: `${out} · qualité ${qualityOf(s).toLowerCase()} (${s})` });
        return craftOut(db.prepare("SELECT * FROM illegal_crafts WHERE id = ?").get(row.id));
    });
}

function cancel({ discordId, craftId }) {
    return transaction(() => {
        const { row, recipe } = ownRunning(discordId, craftId);
        wrapInv(() => {
            for (const [id, q] of recipe.inputs) inv.addRaw(discordId, id, q);
        });
        db.prepare("UPDATE illegal_crafts SET status = 'cancelled', ended_at = ? WHERE id = ?").run(Date.now(), row.id);
        return craftOut({ ...row, status: "cancelled" });
    });
}

// Ce que la tablette affiche : l'établi en cours et les dernières fabrications de la faction
function view(discordId, faction) {
    return {
        craft: craftOut(runningRow(discordId)),
        crafts: db.prepare("SELECT * FROM illegal_crafts WHERE faction_id = ? AND status = 'done' ORDER BY id DESC LIMIT 20").all(faction.id)
            .map((r) => ({ ...craftOut(r), by: nameOf(r.discord_id), endedAt: r.ended_at })),
        inGame: inGame(faction.id),
        // Ce que le joueur a sur lui, pour chaque matière du business
        have: Object.fromEntries([...new Set((getBusiness(faction.business)?.recipes || []).flatMap((r) => r.inputs.map(([id]) => id)))]
            .map((id) => [id, inv.countOf(discordId, id)]))
    };
}

module.exports = { MIN_MS, kindOf, qualityOf, start, finish, cancel, view };
