// =========================================
// SNAPMATIC — COMPTES PNJ (personnages non joueurs)
// -----------------------------------------
// Six comptes qui font vivre le réseau : quand un joueur publie, certains
// aiment la publication et laissent un commentaire qui colle au sujet
// (détecté avec des mots-clés dans la légende). Ils peuvent aussi suivre
// le joueur et répondre brièvement à un message privé.
// Tout est écrit ici, sans IA : pour ajouter un PNJ ou des phrases,
// il suffit de compléter les listes ci-dessous.
// =========================================

const NPCS = [
    {
        id: "npc-riley", username: "sunset.riley", displayName: "Riley Santos",
        bio: "Chasseuse de couchers de soleil 🌅 | Côte est",
        avatar: { face: "oval", skin: "#c68652", hair: "long", hairColor: "#1d1a1a", eyes: "happy", mouth: "smile", accessory: "earrings", background: "#fecaca" },
        likes: ["sunset", "beach", "city", "love", "look"], emojis: ["🌅", "😍", "✨", "🧡"], chatty: 0.7
    },
    {
        id: "npc-palmnights", username: "palmnights", displayName: "Palm Nights Club",
        bio: "Le club qui ne dort jamais 🌴🎶 Tous les soirs dès 23 h",
        avatar: { face: "square", skin: "#8d5a36", hair: "buzz", hairColor: "#1d1a1a", eyes: "dots", mouth: "grin", accessory: "sunglasses", background: "#603779" },
        likes: ["party", "friends", "look", "city"], emojis: ["🌴", "🎶", "💜", "🔥"], chatty: 0.4
    },
    {
        id: "npc-kay", username: "kaykay.drive", displayName: "Kay",
        bio: "Voitures, néons et vitesse 🏁",
        avatar: { face: "heart", skin: "#f6c9a2", hair: "side", hairColor: "#ff6fae", eyes: "big", mouth: "smile", accessory: "none", background: "#a5f3fc" },
        likes: ["car", "city", "sport", "money"], emojis: ["🏁", "🔥", "😮‍💨", "🚗"], chatty: 0.6
    },
    {
        id: "npc-marco", username: "marco.wav", displayName: "Marco",
        bio: "Beatmaker 🎧 DM pour les collabs",
        avatar: { face: "round", skin: "#e0a878", hair: "curly", hairColor: "#4a2c1a", eyes: "sleepy", mouth: "neutral", accessory: "beard", background: "#fde68a" },
        likes: ["party", "friends", "food", "money"], emojis: ["🎧", "🔥", "💯", "😂"], chatty: 0.5
    },
    {
        id: "npc-dee", username: "ocean.dee", displayName: "Dee",
        bio: "Surf le matin, plage le soir 🌊",
        avatar: { face: "round", skin: "#5b3a24", hair: "bun", hairColor: "#d9a441", eyes: "wink", mouth: "grin", accessory: "none", background: "#bbf7d0" },
        likes: ["beach", "sport", "sunset", "animal", "food"], emojis: ["🌊", "🏄", "☀️", "🤙"], chatty: 0.6
    },
    {
        id: "npc-jade", username: "jade.moreau", displayName: "Jade Moreau",
        bio: "Photographe de rue 📸 La ville la nuit",
        avatar: { face: "oval", skin: "#ffe0c7", hair: "short", hairColor: "#7b5cff", eyes: "dots", mouth: "smile", accessory: "glasses", background: "#c7d2fe" },
        likes: ["city", "look", "sunset", "animal", "love"], emojis: ["📸", "🖤", "✨", "👌"], chatty: 0.7
    }
];

// Relations entre PNJ (qui suit qui), pour que leurs profils aient l'air vivants
const NPC_FOLLOWS = {
    "npc-riley": ["npc-dee", "npc-jade", "npc-palmnights"],
    "npc-palmnights": ["npc-marco"],
    "npc-kay": ["npc-riley", "npc-marco"],
    "npc-marco": ["npc-palmnights", "npc-kay", "npc-riley"],
    "npc-dee": ["npc-riley"],
    "npc-jade": ["npc-riley", "npc-kay", "npc-dee", "npc-marco"]
};

// ---------- Sujets reconnus dans la légende ----------

const THEMES = {
    sunset: ["coucher", "soleil", "sunset", "ciel", "golden", "aube", "lever du", "crépuscule", "nuages"],
    beach: ["plage", " mer ", "océan", "ocean", "surf", "vague", "sable", "piscine", "beach", "baignade", "bateau", "jet ski"],
    car: ["voiture", "caisse", " auto", "moto", "route", "drive", "rouler", "garage", "circuit", "tuning", "bolide", "moteur", "pneu", "drift", "permis"],
    party: ["soirée", "soiree", "fête", "fete", "club", "boîte", "boite", "danse", "dj", "musique", "concert", "mix", "beat", "festival", " son ", "studio", " rap ", "chanson"],
    food: ["resto", "manger", "bouffe", "burger", "pizza", "dîner", "diner", "déjeuner", "dejeuner", "café", "cafe", "cuisine", "sushi", "tacos", "petit-déj", "brunch", "gâteau", "gateau"],
    money: ["argent", "business", "boulot", "travail", "entreprise", "bureau", "deal", "cash", "buckme", "banque", "patron", "salaire", "affaires", "taf"],
    look: ["tenue", "outfit", "look", "style", "selfie", "coiffure", "fringues", "coupe", "maquillage", "lunettes", "costume", "robe"],
    city: ["ville", "rue", "downtown", "nuit", "néon", "neon", "quartier", "centre", "toit", "immeuble", "avenue", "boulevard", "skyline"],
    sport: ["sport", "salle", "gym", "muscu", "foot", "basket", "running", "entraînement", "entrainement", "match", "boxe", "vélo", "velo", "tennis"],
    friends: ["potes", "amis", "team", "équipe", "equipe", "famille", "crew", "gang", "soeur", "sœur", "frère", "frere", "les gars", "copine", "copain"],
    love: ["amour", "couple", "chéri", "cheri", "bae", "❤", "💕", "love", "mariage", "anniversaire"],
    animal: ["chien", " chat", "animal", "toutou", "chiot", "chaton", "cheval", "oiseau"]
};

const LINES = {
    sunset: ["Ce ciel est irréel {e}", "Les couleurs de fou !", "Golden hour parfaite", "Tu as eu la meilleure lumière de la journée", "Ça donne envie d'être là-bas", "Le ciel a sorti le grand jeu ce soir"],
    beach: ["Trop envie d'y être {e}", "L'eau a l'air parfaite", "Ça sent les vacances ça", "La prochaine fois tu m'appelles !", "Rien de mieux que la plage", "Ambiance parfaite"],
    car: ["Elle est magnifique cette caisse {e}", "Ça doit envoyer du lourd", "Tu me fais faire un tour quand ?", "Propre la bête", "Le son du moteur doit être fou", "Belle machine !"],
    party: ["Ça avait l'air d'être une soirée de fou {e}", "Pourquoi on m'a pas invité ?", "L'ambiance !", "La prochaine je viens", "Ça bouge bien là-dedans", "Envoie le nom du son !"],
    food: ["Ça donne trop faim {e}", "C'est où ça ? J'y vais demain", "Ça a l'air trop bon", "Mets-en un de côté pour moi", "J'ai faim maintenant merci 😂"],
    money: ["Les affaires tournent {e}", "On voit que ça bosse dur", "Respect, ça avance bien", "Le grind paye", "Big boss"],
    look: ["Trop stylé {e}", "Le look est validé", "T'es au top", "Ça te va trop bien", "La classe", "Le style 🔥"],
    city: ["La ville la nuit, toujours aussi belle {e}", "Superbe cadrage", "Cette vue !", "Downtown n'a jamais été aussi beau", "Trop belle ambiance"],
    sport: ["Ça charbonne {e}", "La motivation !", "Respect pour la discipline", "Je devrais m'y remettre moi aussi", "Machine 💪"],
    friends: ["La meilleure équipe {e}", "Trop beau groupe", "Ça fait plaisir de vous voir réunis", "Big up à toute la team", "Les vrais"],
    love: ["Trop mignons {e}", "Ça fait plaisir à voir", "Tout l'amour du monde", "Adorables 🥹"],
    animal: ["Trop mignon {e}", "Je fonds", "Il a une bouille incroyable", "Câlins de ma part !"],
    video: ["Trop bien filmé {e}", "J'ai regardé en boucle", "Le montage !", "Énorme cette vidéo"],
    generic: ["Trop bien {e}", "J'adore !", "Magnifique", "Superbe photo", "Grave stylé", "Énorme {e}", "Belle publication", "Ça fait plaisir de te voir ici", "Top !", "Wow {e}"]
};

const DM_REPLIES = [
    "Hey ! Je suis un peu occupé(e) là, je te réponds dès que possible {e}",
    "Merci pour le message {e}",
    "Haha carrément !",
    "On se capte bientôt {e}",
    "Je regarde ça et je te redis",
    "Trop cool que tu m'écrives {e}"
];

const pick = (list) => list[Math.floor(Math.random() * list.length)];

function detectThemes(caption) {
    const text = ` ${String(caption || "").toLowerCase()} `;
    return Object.entries(THEMES)
        .filter(([, words]) => words.some((w) => text.includes(w)))
        .map(([theme]) => theme);
}

function decorate(npc, line, author) {
    let text = line.replace("{e}", pick(npc.emojis)).trim();
    // De temps en temps, on interpelle l'auteur
    if (author && Math.random() < 0.2) text = `@${author} ${text}`;
    return text;
}

// Prépare les réactions des PNJ à une nouvelle publication.
// Renvoie une liste d'actions { npcId, kind: like|comment|follow, text, delayMs }
function reactionsToPost({ caption, kind, authorUsername, alreadyFollowing = [] }) {
    const themes = detectThemes(caption);
    if (kind === "video") themes.push("video");
    // Les PNJ qui aiment ces sujets passent en premier
    const score = (npc) => themes.filter((t) => npc.likes.includes(t)).length + Math.random() * 1.5;
    const ranked = [...NPCS].sort((a, b) => score(b) - score(a));

    const actions = [];
    const likers = ranked.slice(0, 2 + Math.floor(Math.random() * 4));
    for (const npc of likers) {
        actions.push({ npcId: npc.id, kind: "like", delayMs: 15_000 + Math.random() * 6 * 60_000 });
    }

    const used = new Set();
    const commenters = ranked.slice(0, 1 + Math.floor(Math.random() * 3)).filter((npc, i) => i === 0 || Math.random() < npc.chatty);
    for (const npc of commenters) {
        const own = themes.filter((t) => npc.likes.includes(t) || t === "video");
        const pool = (own.length ? own : themes.length ? themes : ["generic"]).flatMap((t) => LINES[t] || []);
        const choices = pool.filter((l) => !used.has(l));
        const line = pick(choices.length ? choices : LINES.generic);
        used.add(line);
        actions.push({
            npcId: npc.id,
            kind: "comment",
            text: decorate(npc, line, authorUsername),
            delayMs: 40_000 + Math.random() * 9 * 60_000
        });
    }

    for (const npc of likers) {
        if (!alreadyFollowing.includes(npc.id) && Math.random() < 0.25) {
            actions.push({ npcId: npc.id, kind: "follow", delayMs: 60_000 + Math.random() * 10 * 60_000 });
        }
    }
    return actions;
}

function dmReply(npcId) {
    const npc = NPCS.find((n) => n.id === npcId) || NPCS[0];
    return decorate(npc, pick(DM_REPLIES), null);
}

module.exports = { NPCS, NPC_FOLLOWS, reactionsToPost, dmReply, detectThemes };
