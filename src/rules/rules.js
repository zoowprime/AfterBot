// =========================================
// RÈGLEMENT : lecture et vérification du dossier reglement/
// -----------------------------------------
// Un fichier N-nom.md = une catégorie du wiki du panel, avec plusieurs articles (« pages »).
// Format : reglement/LISEZMOI.md
// =========================================

const fs = require("fs");
const path = require("path");

const DIR = path.join(__dirname, "..", "..", "reglement");
const FILE_NAME = /^\d+-([a-z]+(?:-[a-z]+)*)\.md$/;
const HEAD = /^---\n([\s\S]*?)\n---$/gm;
const MAX_BUTTONS = 15;
const MAX_LABEL = 34;

function readHead(name, source) {
    const head = {};
    for (const line of source.split("\n").filter((l) => l.trim())) {
        const at = line.indexOf(":");
        if (at < 1) throw new Error(`${name} : ligne d'en-tête illisible « ${line} »`);
        head[line.slice(0, at).trim()] = line.slice(at + 1).trim();
    }
    return head;
}

function readPage(head, body) {
    const [emoji, ...label] = (head.bouton || "").split(" ");
    return {
        title: head.titre || "",
        kicker: head.etiquette || "RÈGLEMENT",
        button: head.bouton ? { emoji, label: label.join(" ") } : null,
        blocks: body.split(/^\*\*\*$/m).map((b) => b.trim()).filter(Boolean)
    };
}

function parsePost(name, source) {
    const text = source.replace(/\r\n/g, "\n");
    const heads = [...text.matchAll(HEAD)];
    if (!heads.length || heads[0].index !== 0) throw new Error(`${name} : le fichier doit commencer par un en-tête entre deux lignes « --- »`);
    const first = readHead(name, heads[0][1]);
    return {
        name,
        id: FILE_NAME.exec(name)[1],
        title: first.post || "",
        color: first.couleur || "",
        pages: heads.map((h, i) => readPage(readHead(name, h[1]), text.slice(h.index + h[0].length, heads[i + 1]?.index)))
    };
}

// Liste des erreurs (vide si tout va bien)
function problems(posts) {
    const errors = [];
    if (!posts.length) errors.push("aucun fichier dans reglement/");
    if (new Set(posts.map((p) => p.id)).size !== posts.length) errors.push("deux fichiers portent le même nom");
    for (const post of posts) {
        if (!post.title || post.title.length > 100) errors.push(`${post.name} : « post » manque ou dépasse 100 caractères`);
        if (!/^#[0-9A-Fa-f]{6}$/.test(post.color)) errors.push(`${post.name} : « couleur » doit ressembler à #A45CFF`);
        if (post.pages.filter((p) => p.button).length > MAX_BUTTONS) errors.push(`${post.name} : ${MAX_BUTTONS} boutons au plus`);
        post.pages.forEach((p, i) => {
            const wrong = (text) => errors.push(`${post.name}, message ${i + 1} : ${text}`);
            if (!p.title) wrong("« titre » manque");
            if (!p.blocks.length) wrong("le texte manque");
            if (p.button && (!p.button.label || p.button.label.length > MAX_LABEL)) wrong(`« bouton » : un emoji, un espace, puis ${MAX_LABEL} caractères au plus`);
        });
    }
    return errors;
}

function loadRules(dir = DIR) {
    const posts = fs.readdirSync(dir)
        .filter((name) => FILE_NAME.test(name))
        .sort((a, b) => parseInt(a, 10) - parseInt(b, 10))
        .map((name) => parsePost(name, fs.readFileSync(path.join(dir, name), "utf8")));
    const errors = problems(posts);
    if (errors.length) throw new Error(errors.join(" ; "));
    return posts;
}

module.exports = { loadRules, parsePost, problems };
