// =========================================
// RÈGLEMENT : lecture et vérification du dossier reglement/
// -----------------------------------------
// Un fichier NN-nom.md = un message. Format : reglement/LISEZMOI.md
// =========================================

const fs = require("fs");
const path = require("path");
const { SCENES } = require("../visuals/scene");

const DIR = path.join(__dirname, "..", "..", "reglement");
const IMAGES = path.join(DIR, "images");
const FILE_NAME = /^\d+-([a-z]+(?:-[a-z]+)*)\.md$/;
const MAX_TEXT = 3800; // Discord accepte 4 000 caractères par message
const MAX_BUTTONS = 15;

function parsePage(name, source) {
    const parts = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(source.replace(/\r\n/g, "\n"));
    if (!parts) throw new Error(`${name} : l'en-tête entre deux lignes « --- » manque`);
    const head = {};
    for (const line of parts[1].split("\n").filter((l) => l.trim())) {
        const at = line.indexOf(":");
        if (at < 1) throw new Error(`${name} : ligne d'en-tête illisible « ${line} »`);
        head[line.slice(0, at).trim()] = line.slice(at + 1).trim();
    }
    const [emoji, ...label] = (head.bouton || "").split(" ");
    return {
        name,
        id: FILE_NAME.exec(name)[1],
        color: head.couleur || "",
        title: head.titre || "",
        image: head.image || null,
        scene: Number(head.fond) || null,
        kicker: head.etiquette || "RÈGLEMENT",
        button: head.bouton ? { emoji, label: label.join(" ") } : null,
        summary: head.sommaire === "oui",
        back: head.retour === "oui",
        blocks: parts[2].split(/^\*\*\*$/m).map((b) => b.trim()).filter(Boolean)
    };
}

// Liste des erreurs (vide si tout va bien)
function problems(pages) {
    const errors = [];
    if (!pages.length) errors.push("aucun fichier dans reglement/");
    const ids = new Set();
    for (const p of pages) {
        const wrong = (text) => errors.push(`${p.name} : ${text}`);
        if (ids.has(p.id)) wrong("ce nom est déjà pris par un autre fichier");
        ids.add(p.id);
        if (!/^#[0-9A-Fa-f]{6}$/.test(p.color)) wrong("« couleur » doit ressembler à #A45CFF");
        if (!p.title) wrong("« titre » manque");
        if (p.image ? !fs.existsSync(path.join(IMAGES, p.image)) : !SCENES[p.scene]) wrong("il faut une « image » du dossier images/ ou un « fond » de 1 à 6");
        if (!p.blocks.length) wrong("le texte manque");
        if (p.blocks.join("").length > MAX_TEXT) wrong(`plus de ${MAX_TEXT} caractères`);
        if (p.button && (!p.button.label || p.button.label.length > 34)) wrong("« bouton » : un emoji, un espace, puis 34 caractères au plus");
    }
    let buttons = 0;
    for (const p of pages) {
        if (p.button) buttons += 1;
        if (buttons > MAX_BUTTONS) errors.push(`${p.name} : ${MAX_BUTTONS} boutons au plus par sommaire`);
        if (p.summary) buttons = 0;
    }
    return errors;
}

function loadRules(dir = DIR) {
    const pages = fs.readdirSync(dir)
        .filter((name) => FILE_NAME.test(name))
        .sort((a, b) => parseInt(a, 10) - parseInt(b, 10))
        .map((name) => parsePage(name, fs.readFileSync(path.join(dir, name), "utf8")));
    const errors = problems(pages);
    if (errors.length) throw new Error(errors.join(" ; "));
    return pages;
}

module.exports = { IMAGES, loadRules, parsePage, problems };
