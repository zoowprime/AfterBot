// =========================================
// RÈGLEMENT : lecture et vérification de reglement/reglement.json
// =========================================

const fs = require("fs");
const path = require("path");
const { SCENES } = require("../visuals/scene");

const FILE = path.join(__dirname, "..", "..", "reglement", "reglement.json");
const MAX_CHAPTERS = 10;
const MAX_TEXT = 3500; // Discord accepte 4 000 caractères par message

const filled = (value) => typeof value === "string" && value.trim() !== "";
const rulesText = (chapter, number) => chapter.regles.map((r, i) => `### ${number}.${i + 1} ${r.titre}\n${r.texte}`);

// Liste des erreurs du fichier (vide si tout va bien)
function problems(rules) {
    const errors = [];
    for (const key of ["titre", "phrase", "texte", "note"]) {
        if (!filled(rules.accueil?.[key])) errors.push(`accueil : « ${key} » manque`);
    }
    const chapters = Array.isArray(rules.chapitres) ? rules.chapitres : [];
    if (!chapters.length || chapters.length > MAX_CHAPTERS) errors.push(`il faut de 1 à ${MAX_CHAPTERS} chapitres`);
    const ids = new Set(["accueil"]);
    chapters.forEach((c, i) => {
        const name = `chapitre ${i + 1}`;
        if (!/^[a-z]+$/.test(c.id || "") || ids.has(c.id)) errors.push(`${name} : « id » absent, déjà pris ou mal écrit`);
        ids.add(c.id);
        for (const key of ["titre", "phrase", "emoji"]) if (!filled(c[key])) errors.push(`${name} : « ${key} » manque`);
        if (!SCENES[c.fond]) errors.push(`${name} : « fond » doit aller de 1 à 6`);
        if (!/^#[0-9A-Fa-f]{6}$/.test(c.couleur || "")) errors.push(`${name} : « couleur » doit ressembler à #A45CFF`);
        if (!Array.isArray(c.regles) || !c.regles.length || !c.regles.every((r) => filled(r.titre) && filled(r.texte))) {
            errors.push(`${name} : chaque règle a besoin d'un titre et d'un texte`);
        } else if (rulesText(c, i + 1).join("\n").length > MAX_TEXT) errors.push(`${name} : plus de ${MAX_TEXT} caractères`);
    });
    return errors;
}

function loadRules(file = FILE) {
    const rules = JSON.parse(fs.readFileSync(file, "utf8"));
    const errors = problems(rules);
    if (errors.length) throw new Error(errors.join(" ; "));
    return rules;
}

module.exports = { loadRules, problems, rulesText };
