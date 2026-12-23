// =========================================
// CASES — la place de chaque objet dans l'inventaire et dans le sac
// -----------------------------------------
// Chaque ligne de inventory_items et de bag_items garde son numéro de case
// (colonne « cell », à partir de 0) : un objet reste là où le joueur l'a mis.
// - Nouvel objet : la case demandée si elle est libre, sinon la première libre
// - Déplacé sur une case occupée : les deux objets échangent leur place
// La place ne change ni le poids ni le nombre de cases : ces règles restent
// dans inventory.js et equipment.js.
// =========================================

const { db } = require("../database/db");

const TABLES = ["inventory_items", "bag_items"];

// Ajoute la colonne au premier lancement, puis place les objets qui n'ont pas de case
function setup() {
    for (const table of TABLES) {
        const columns = db.prepare(`PRAGMA table_info(${table})`).all();
        if (!columns.some((c) => c.name === "cell")) db.exec(`ALTER TABLE ${table} ADD COLUMN cell INTEGER`);
        const save = db.prepare(`UPDATE ${table} SET cell = ? WHERE id = ?`);
        for (const row of db.prepare(`SELECT id, discord_id FROM ${table} WHERE cell IS NULL ORDER BY id`).all()) {
            save.run(freeCell(table, row.discord_id), row.id);
        }
    }
}

// Case libre : celle demandée (wanted) si possible, sinon la première
function freeCell(table, discordId, wanted = null, maxCells = Infinity) {
    const used = new Set(db.prepare(`SELECT cell FROM ${table} WHERE discord_id = ? AND cell IS NOT NULL`)
        .all(String(discordId)).map((r) => r.cell));
    if (Number.isInteger(wanted) && wanted >= 0 && wanted < maxCells && !used.has(wanted)) return wanted;
    let cell = 0;
    while (used.has(cell)) cell++;
    return cell;
}

// Déplace une ligne vers une case ; l'objet qui s'y trouve prend l'ancienne place
function moveRow(table, row, to) {
    if (row.cell === to) return;
    db.prepare(`UPDATE ${table} SET cell = ? WHERE discord_id = ? AND cell = ?`).run(row.cell, row.discord_id, to);
    db.prepare(`UPDATE ${table} SET cell = ? WHERE id = ?`).run(to, row.id);
}

module.exports = { setup, freeCell, moveRow };
