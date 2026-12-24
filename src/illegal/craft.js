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
// Drogue : le joueur choisit son nom au lancement (src/illegal/drugs.js).
// Un seul établi à la fois par joueur. Un établi abandonné (onglet fermé) se
// reprend ou s'annule depuis la tablette.
// Anti-triche simple : pas de fin avant MIN_MS (le mini-jeu dure plus longtemps).
// Lieux (atelier, serre, labo) : affichés, pas encore vérifiés (pas de propriétés).
// Mode test : pas de minimum de membres en jeu.
// =========================================

const { db, transaction } = require("../database/db");
const inv = require("../inventory/inventory");
const presence = require("../session/presence");
const { getItem, baseId } = require("../inventory/catalogue");
const parts = require("../weapons/parts");
const illegal = require("./illegal");
const factions = require("./factions");
const drugs = require("./drugs");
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
// Ajoutées après coup : la marque de la drogue, et ce qui a vraiment été posé sur l'établi (JSON)
for (const [column, type] of [["brand_id", "INTEGER NOT NULL DEFAULT 0"], ["taken", "TEXT NOT NULL DEFAULT ''"]]) {
    if (!db.prepare("PRAGMA table_info(illegal_crafts)").all().some((c) => c.name === column)) db.exec(`ALTER TABLE illegal_crafts ADD COLUMN ${column} ${type}`);
}

// Quel mini-jeu pour quelle recette : la classe d'arme, les munitions, la drogue
function kindOf(recipeId) {
    if (recipeId === "ammo") return "ammo";
    if (["weed", "coke_pure", "coke_cut", "crack", "ecstasy", "purple_drank"].includes(recipeId)) return recipeId;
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

// Ce que donne la fabrication, avec la marque de la drogue : « crack:12 »
const outputsOf = (row, recipe) => recipe.outputs.map(([id, q]) => [row.brand_id && drugs.isDrug(id) ? `${id}:${row.brand_id}` : id, q]);

function craftOut(row) {
    if (!row) return null;
    const r = recipeOf(row);
    return {
        id: row.id,
        recipeId: row.recipe_id,
        name: r?.name || row.recipe_id,
        kind: kindOf(row.recipe_id),
        inputs: r ? lines(r.inputs) : [],
        // itemId sans la marque : c'est aussi le nom de l'icône
        outputs: r ? lines(outputsOf(row, r)).map((o) => ({ ...o, itemId: baseId(o.itemId) })) : [],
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

function start({ discordId, recipeId, name }) {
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
        const missing = recipe.inputs.filter(([id, q]) => drugs.haveOf(discordId, id) < q);
        if (missing.length) {
            throw new IllegalError(`Il te manque : ${missing.map(([id, q]) => `${q - drugs.haveOf(discordId, id)} × ${getItem(id).name}`).join(", ")}.`);
        }
        const product = recipe.outputs.find(([id]) => drugs.isDrug(id));
        const brandId = product ? drugs.brandFor({ itemId: product[0], name, factionId: m.faction.id, discordId }) : 0;
        const taken = recipe.inputs.flatMap(([id, q]) => drugs.takeRaw(discordId, id, q));
        const id = Number(db.prepare(`INSERT INTO illegal_crafts (discord_id, faction_id, recipe_id, business, started_at, brand_id, taken)
            VALUES (?, ?, ?, ?, ?, ?, ?)`).run(String(discordId), m.faction.id, recipe.id, business.id, Date.now(), brandId, JSON.stringify(taken)).lastInsertRowid);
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
        const outputs = outputsOf(row, recipe);
        const s = Math.max(0, Math.min(100, Math.round(Number(score) || 0)));
        wrapInv(() => {
            for (const [id, q] of outputs) {
                inv.addRaw(discordId, id, q);
                inv.logHistory(discordId, "illegal_craft", id, q);
            }
        });
        db.prepare("UPDATE illegal_crafts SET status = 'done', score = ?, ended_at = ? WHERE id = ?").run(s, Date.now(), row.id);
        const out = outputs.map(([id, q]) => `${q} × ${getItem(id).name}`).join(", ");
        illegal.log("craft", { actorId: discordId, quantity: recipe.outputs[0][1], note: `${out} · qualité ${qualityOf(s).toLowerCase()} (${s})` });
        return craftOut(db.prepare("SELECT * FROM illegal_crafts WHERE id = ?").get(row.id));
    });
}

function cancel({ discordId, craftId }) {
    return transaction(() => {
        const { row, recipe } = ownRunning(discordId, craftId);
        wrapInv(() => {
            for (const [id, q] of row.taken ? JSON.parse(row.taken) : recipe.inputs) inv.addRaw(discordId, id, q);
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
            .map((id) => [id, drugs.haveOf(discordId, id)])),
        // Noms de drogue déjà utilisés par la faction, proposés au lancement
        brands: drugs.namesOf(faction.id),
        brandMax: drugs.NAME_MAX
    };
}

module.exports = { MIN_MS, kindOf, qualityOf, start, finish, cancel, view };
