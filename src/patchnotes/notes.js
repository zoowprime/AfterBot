// =========================================
// PATCH NOTES — lecture et vérification des fiches
// -----------------------------------------
// Une fiche = un fichier JSON nommé « AAAA-MM-JJ-sujet.json ».
// Mode d'emploi pour en écrire une : patchnotes/LISEZMOI.md
// =========================================

const fs = require("fs");
const path = require("path");

const NOTES_DIR = path.join(__dirname, "..", "..", "patchnotes");

// Rubriques, dans l'ordre d'affichage. badge : mot de la bannière (singulier, pluriel)
const SECTIONS = [
    { key: "ajouts", title: "✨ Nouveautés", badge: ["nouveauté", "nouveautés"], color: "#C77DFF" },
    { key: "ameliorations", title: "🔧 Améliorations", badge: ["amélioration", "améliorations"], color: "#5CC8FF" },
    { key: "corrections", title: "🩹 Corrections", badge: ["correction", "corrections"], color: "#6BE6A8" },
    { key: "suppressions", title: "🗑️ Retiré du jeu", badge: ["retrait", "retraits"], color: "#FF8FA3" }
];

const ID_FORMAT = /^\d{4}-\d{2}-\d{2}-[a-z0-9-]{1,60}$/;
const MAX_TITLE = 60;
const MAX_INTRO = 300;
const MAX_LINE = 250;
const MAX_TEXT = 4000;   // Discord refuse un embed de plus de 4096 caractères

// Texte de l'embed : l'intro, puis chaque rubrique remplie
function noteText(note) {
    const parts = note.intro ? [`*${note.intro}*`] : [];
    for (const { key, title } of SECTIONS) {
        if (note[key].length) parts.push(`### ${title}\n${note[key].map((line) => `- ${line}`).join("\n")}`);
    }
    return parts.join("\n");
}

const isText = (value, max) => typeof value === "string" && value.trim() !== "" && value.length <= max;

// Renvoie la fiche nettoyée, ou lance une erreur qui dit quoi corriger
function parseNote(id, raw) {
    const fail = (reason) => { throw new Error(`Patch note « ${id} » : ${reason}`); };
    if (typeof id !== "string" || !ID_FORMAT.test(id) || Number.isNaN(Date.parse(id.slice(0, 10)))) {
        fail("le nom du fichier doit être AAAA-MM-JJ-sujet.json (minuscules, chiffres, tirets).");
    }
    if (!raw || typeof raw !== "object") fail("le contenu doit être un objet JSON.");
    if (!isText(raw.titre, MAX_TITLE)) fail(`« titre » obligatoire, ${MAX_TITLE} caractères au plus.`);
    if (raw.intro !== undefined && !isText(raw.intro, MAX_INTRO)) fail(`« intro » : ${MAX_INTRO} caractères au plus.`);

    const note = { id, date: id.slice(0, 10), title: raw.titre.trim(), intro: raw.intro?.trim() || "" };
    for (const { key } of SECTIONS) {
        const lines = raw[key] ?? [];
        if (!Array.isArray(lines) || !lines.every((line) => isText(line, MAX_LINE))) {
            fail(`« ${key} » doit être une liste de phrases de ${MAX_LINE} caractères au plus.`);
        }
        note[key] = lines.map((line) => line.trim());
    }
    if (!SECTIONS.some(({ key }) => note[key].length)) fail("il faut au moins une ligne dans une rubrique.");
    if (noteText(note).length > MAX_TEXT) fail(`trop long (${MAX_TEXT} caractères au plus en tout).`);
    return note;
}

// Lit une liste de { id, note } : une fiche invalide est signalée, sans bloquer les autres
function parseAll(entries) {
    const notes = [];
    for (const entry of entries) {
        try {
            notes.push(parseNote(entry?.id, entry?.note));
        } catch (error) {
            console.error(`⚠️ ${error.message}`);
        }
    }
    return notes;
}

// Fiches rangées dans ce dépôt
function readLocalNotes(dir = NOTES_DIR) {
    if (!fs.existsSync(dir)) return [];
    const entries = [];
    for (const file of fs.readdirSync(dir).filter((name) => name.endsWith(".json"))) {
        try {
            entries.push({ id: path.basename(file, ".json"), note: JSON.parse(fs.readFileSync(path.join(dir, file), "utf8")) });
        } catch (error) {
            console.error(`⚠️ Patch note illisible (${file}) : ${error.message}`);
        }
    }
    return parseAll(entries);
}

// Fiches du panel : AfterPhone les publie avec le site, dans /patchnotes.json.
// Une nouveauté du panel n'est donc annoncée qu'une fois vraiment en ligne.
async function fetchPanelNotes(phoneUrl) {
    try {
        const res = await fetch(`${phoneUrl}/patchnotes.json`, { signal: AbortSignal.timeout(10_000), cache: "no-store" });
        // Tant que le fichier n'existe pas, le site répond par sa page d'accueil
        if (!res.ok || !res.headers.get("content-type")?.includes("json")) return [];
        const list = await res.json();
        return Array.isArray(list) ? parseAll(list) : [];
    } catch {
        return [];   // site injoignable : nouvel essai au prochain passage
    }
}

module.exports = { NOTES_DIR, SECTIONS, noteText, parseNote, readLocalNotes, fetchPanelNotes };
