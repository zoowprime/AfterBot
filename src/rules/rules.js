// =========================================
// RÈGLEMENT : lecture et vérification du dossier reglement/
// -----------------------------------------
// Un fichier N-nom.md = un post du forum, avec plusieurs messages (« pages »).
// Format : reglement/LISEZMOI.md
// =========================================

const fs = require("fs");
const path = require("path");
const { SCENES } = require("../visuals/scene");

const DIR = path.join(__dirname, "..", "..", "reglement");
const IMAGES = path.join(DIR, "images");
const FILE_NAME = /^\d+-([a-z]+(?:-[a-z]+)*)\.md$/;
const HEAD = /^---\n([\s\S]*?)\n---$/gm;
const SCENE_ORDER = [4, 6, 2, 3, 5, 1]; // fonds utilisés tour à tour
const MAX_TEXT = 3800;   // Discord accepte 4 000 caractères par message
const MAX_BUTTONS = 15;
const MAX_LABEL = 34;

// « !! phrase » : en rouge. Discord n'a pas de texte rouge, sauf dans un bloc « diff »
// (couleur visible sur ordinateur ; sur téléphone, le cadre et la phrase restent lisibles).
const withRed = (text) => text.replace(/(?:^!! .+$\n?)+/gm, (lines) => `\`\`\`diff\n${lines.trim().replace(/^!! /gm, "- ")}\n\`\`\`\n`);

function readHead(name, source) {
    const head = {};
    for (const line of source.split("\n").filter((l) => l.trim())) {
        const at = line.indexOf(":");
        if (at < 1) throw new Error(`${name} : ligne d'en-tête illisible « ${line} »`);
        head[line.slice(0, at).trim()] = line.slice(at + 1).trim();
    }
    return head;
}

function readPage(head, body, index) {
    const [emoji, ...label] = (head.bouton || "").split(" ");
    return {
        title: head.titre || "",
        image: head.image || null,
        scene: Number(head.fond || SCENE_ORDER[index % SCENE_ORDER.length]),
        kicker: head.etiquette || "RÈGLEMENT",
        button: head.bouton ? { emoji, label: label.join(" ") } : null,
        summary: head.sommaire === "oui",
        back: head.retour === "oui",
        ticket: head.ticket || "Une question ?",
        others: head.posts === "oui",
        blocks: body.split(/^\*\*\*$/m).map((b) => withRed(b.trim()).trim()).filter(Boolean)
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
        pages: heads.map((h, i) => readPage(readHead(name, h[1]), text.slice(h.index + h[0].length, heads[i + 1]?.index), i))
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
            if (p.image ? !fs.existsSync(path.join(IMAGES, p.image)) : !SCENES[p.scene]) wrong("image introuvable, ou « fond » hors de 1 à 6");
            if (!p.blocks.length) wrong("le texte manque");
            if (p.blocks.join("").length > MAX_TEXT) wrong(`plus de ${MAX_TEXT} caractères`);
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

module.exports = { IMAGES, loadRules, parsePost, problems };
