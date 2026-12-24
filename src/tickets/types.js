// =========================================
// MOTIFS DES TICKETS
// -----------------------------------------
// Pour changer un motif ou son formulaire, tout est ici : le panneau du salon
// se met à jour tout seul au redémarrage du bot.
// scene : numéro du fond du panel (voir src/visuals/scene.js)
// form  : 5 questions au plus. label 45 caractères, help et example 100.
//         long: true = grand champ. Total des « max » d'un motif : 3 000.
// =========================================

const GROUPS = [
    { id: "aide", title: "💬 Besoin d'aide" },
    { id: "personnage", title: "🎭 Ton personnage" },
    { id: "projet", title: "🚀 Tes projets" }
];

const TYPES = [
    {
        id: "question", group: "aide", name: "Question", emoji: "❓", color: 0x4CC9F0, scene: 4,
        summary: "le serveur, le panel ou le RP",
        tagline: "On t'éclaire au plus vite.",
        form: [
            { id: "question", label: "Ta question", example: "Explique ce que tu cherches à savoir ou ce qui bloque.", long: true, max: 1500 }
        ]
    },
    {
        id: "plainte", group: "aide", name: "Plainte", emoji: "⚖️", color: 0xE5484D, scene: 3,
        summary: "signaler un joueur ou une situation",
        tagline: "Chaque signalement est étudié.",
        next: "Ajoute tes captures ou tes clips directement dans ce salon.",
        form: [
            { id: "joueurs", label: "Joueur(s) concerné(s)", example: "Nom RP ou pseudo Discord", max: 200 },
            { id: "quand", label: "Quand et où ?", example: "Hier vers 21 h, devant l'hôpital", max: 200 },
            { id: "faits", label: "Que s'est-il passé ?", example: "Raconte les faits dans l'ordre.", long: true, max: 1500 },
            { id: "preuves", label: "Liens vers des preuves", help: "Tu pourras aussi envoyer tes images dans le ticket.", max: 400, optional: true }
        ]
    },
    {
        id: "wipe", group: "personnage", name: "Wipe", emoji: "🧹", color: 0xF5A524, scene: 1,
        summary: "repartir de zéro",
        tagline: "Tourner la page, proprement.",
        form: [
            { id: "personnage", label: "Personnage concerné", example: "Prénom et nom RP", max: 100 },
            { id: "raison", label: "Pourquoi ce wipe ?", long: true, max: 1200 }
        ]
    },
    {
        id: "mort_rp", group: "personnage", name: "Mort RP", emoji: "💀", color: 0x9BA1B5, scene: 2,
        summary: "demander ou préparer une Mort RP",
        tagline: "Une fin qui compte.",
        form: [
            { id: "personnages", label: "Personnage(s) concerné(s)", example: "Noms RP", max: 200 },
            { id: "contexte", label: "Le contexte RP", example: "Ce qui mène à cette Mort RP.", long: true, max: 1500 },
            { id: "accord", label: "Les joueurs concernés sont-ils d'accord ?", example: "Oui, non, pas encore demandé…", max: 200 }
        ]
    },
    {
        id: "scene", group: "personnage", name: "Demande de scène", emoji: "🎬", color: 0xFF5FA2, scene: 6,
        summary: "une scène encadrée par le staff",
        tagline: "Moteur, action.",
        form: [
            { id: "idee", label: "Ta scène", example: "Le déroulé en quelques lignes.", long: true, max: 1500 },
            { id: "date", label: "Date et heure souhaitées", example: "Samedi soir vers 21 h", max: 100 },
            { id: "participants", label: "Participants", example: "Noms RP ou nombre de joueurs", max: 300 },
            { id: "besoins", label: "Ce que tu attends du staff", max: 400, optional: true }
        ]
    },
    {
        id: "entreprise", group: "projet", name: "Création d'entreprise", button: "Entreprise", emoji: "🏢", color: 0x4C8DFF, scene: 5,
        summary: "dossier validé **en RP par un banquier**",
        tagline: "Ton nom sur la devanture.",
        form: [
            { id: "nom", label: "Nom de l'entreprise", max: 100 },
            { id: "activite", label: "Activité", example: "Ce que ton entreprise vend ou propose", max: 200 },
            { id: "banquier", label: "Banquier qui a validé le dossier en RP", help: "Obligatoire : sans cette validation, le dossier ne peut pas être étudié.", example: "Nom RP du banquier", max: 100 },
            { id: "projet", label: "Ton projet", example: "Équipe, lieu, ce que ça apporte au RP.", long: true, max: 1500 }
        ]
    },
    {
        id: "groupe", group: "projet", name: "Création de groupe", button: "Groupe", emoji: "👥", color: 0xA45CFF, scene: 5,
        summary: "présenter ton groupe RP",
        tagline: "Une équipe, une histoire.",
        form: [
            { id: "nom", label: "Nom du groupe", max: 100 },
            { id: "membres", label: "Membres prévus", example: "Noms RP ou pseudos Discord", max: 400 },
            { id: "projet", label: "Histoire et objectifs", long: true, max: 1500 }
        ]
    },
    {
        id: "staff", group: "projet", name: "Candidature staff", button: "Rejoindre le staff", emoji: "🛡️", color: 0x3DDC97, scene: 3,
        summary: "rejoindre l'équipe",
        tagline: "Fais vivre la ville avec nous.",
        form: [
            { id: "dispo", label: "Tes disponibilités", example: "Soirs de semaine, week-ends…", max: 300 },
            { id: "experience", label: "Ton expérience", example: "Modération, RP, autres serveurs", long: true, max: 1000 },
            { id: "motivation", label: "Pourquoi toi ?", long: true, max: 1500 }
        ]
    }
];

const UNKNOWN = { id: "autre", name: "Ticket", emoji: "🎫", color: 0xA45CFF, scene: 4, tagline: "", form: [] };
const typeOf = (id) => TYPES.find((t) => t.id === id) || UNKNOWN;

module.exports = { GROUPS, TYPES, typeOf };
