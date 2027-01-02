// =========================================
// NOMS DONNÉS PAR LES JOUEURS — « Batte de Tony » au lieu de « Batte de baseball »
// -----------------------------------------
// Le nom est écrit sur la ligne de l'objet (colonne « label », vide = pas de nom) et le suit
// quand il est donné, pris, jeté, porté ou rangé (sac, coffre, logement, casier, saisies).
// - L'objet ne change pas : item_id reste le même, donc toutes les règles du jeu aussi
// - Le vrai nom reste toujours écrit à côté : « Batte de Tony (Batte de baseball) »
// - Deux piles de noms différents ne se mélangent pas. Sauf l'argent, qui reste en une seule
//   pile : plusieurs piles ne pèseraient rien (voir CASH_FREE dans inventory.js)
// - Le stockage d'une entreprise mélange les objets identiques : le nom s'y perd
// =========================================

const { db } = require("../database/db");
const { getItem } = require("./catalogue");

const LABEL_MIN = 2;
const LABEL_MAX = 24;

// Ajoute la colonne à une table d'objets qui ne l'a pas encore
function addColumn(table) {
    const columns = db.prepare(`PRAGMA table_info(${table})`).all();
    if (!columns.some((c) => c.name === "label")) db.exec(`ALTER TABLE ${table} ADD COLUMN label TEXT NOT NULL DEFAULT ''`);
}

// L'objet d'une ligne, avec son nom : { ...objet, name: « Nom (vrai nom) », label, realName }
function itemOf(row) {
    const item = getItem(row.item_id);
    return item && row.label ? { ...item, name: `${row.label} (${item.name})`, label: row.label, realName: item.name } : item;
}

// La pile où ranger cet objet, parmi des lignes { item_id, label } (undefined : nouvelle case)
function stackIn(rows, itemId, label = "") {
    const item = getItem(itemId);
    return item.stackable ? rows.find((r) => r.item_id === itemId && (item.cash || r.label === label)) : undefined;
}

// Nom tapé par le joueur, nettoyé ("" = remettre le nom d'origine). fail : fabrique l'erreur
function cleanLabel(value, fail) {
    const label = String(value ?? "").normalize("NFC").replace(/\s+/g, " ").trim();
    if (!label) return "";
    if (label.length < LABEL_MIN || label.length > LABEL_MAX) throw fail(`Le nom doit faire entre ${LABEL_MIN} et ${LABEL_MAX} caractères.`);
    // Pas de parenthèses : elles servent à écrire le vrai nom de l'objet
    if (!/^[\p{L}\p{N} '’.,&!?#°+-]+$/u.test(label) || !/[\p{L}\p{N}]/u.test(label)) {
        throw fail("Le nom ne peut contenir que des lettres, des chiffres, des espaces et ' . , & ! ? # ° + -");
    }
    return label;
}

module.exports = { LABEL_MAX, addColumn, itemOf, stackIn, cleanLabel };
