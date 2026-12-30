// =========================================
// CANDIDATURE ET DOSSIERS : questions et déroulé
// -----------------------------------------
// Le panel affiche ces formulaires tels quels : pour changer une question, tout est ici.
// Trois sortes : candidature (arrivant), entreprise et groupe (projets).
// type : text | long | number | choice | background (texte OU lien Google Docs) | agree (case à cocher)
// optional: true = facultatif. max : nombre de caractères (ou valeur la plus haute).
// Les limites des groupes suivent reglement/6-groupes.md, le dossier d'entreprise reglement/7-entreprise.md.
// =========================================

const MIN_AGE = 17;

const text = (id, label, more = {}) => ({ id, label, type: "text", max: 120, ...more });
const long = (id, label, more = {}) => ({ id, label, type: "long", min: 20, max: 2000, ...more });
const choice = (id, label, choices, more = {}) => ({ id, label, type: "choice", choices, ...more });

const GROUPS = [
    { name: "Set", count: 2, max: 8, text: "8 membres maximum, en deux Cliques de 4 avec chacune son leader." },
    { name: "Organisation criminelle", count: 2, max: 10, text: "10 membres, une hiérarchie et un fonctionnement propres." },
    { name: "Motorcycle Club", count: 1, max: 6, text: "6 joueurs, la culture motarde, ses codes et ses traditions." }
];

const FORMS = {
    candidature: {
        id: "candidature", name: "Candidature", title: "Ta candidature",
        intro: "Présente-toi, puis présente ton personnage. Ton texte est gardé sur cet appareil pendant que tu écris.",
        flow: [
            { title: "Lis le règlement", text: "La mentalité, le règlement général, le civil, la police et l'illégal sont dans le wiki." },
            { title: "Remplis ta candidature", text: `Toi, puis ton personnage. Il faut avoir ${MIN_AGE} ans minimum.` },
            { title: "Le staff te répond", text: "Accepté ou refusé, tu reçois la réponse et son commentaire en message privé Discord." },
            { title: "Passe ton entretien", text: "Candidature acceptée : rejoins le vocal d'attente, un membre du staff vient te chercher." }
        ],
        steps: [
            {
                id: "irl", title: "Informations IRL", fields: [
                    { id: "age", label: "Âge", type: "number", min: MIN_AGE, max: 99, help: `${MIN_AGE} ans minimum.`, tooLow: `After Story est réservé aux joueurs de ${MIN_AGE} ans et plus.` },
                    text("disponibilite", "Disponibilité", { example: "Soirs de semaine après 20 h, week-ends", max: 300 }),
                    choice("micro", "Qualité du micro", ["Très bonne", "Bonne", "Moyenne", "Mauvaise"]),
                    choice("type_rp", "Type de RP désiré", ["Civil", "Entreprise", "Police", "Médical", "Illégal", "Je ne sais pas encore"])
                ]
            },
            {
                id: "rp", title: "Informations RP", fields: [
                    text("nom", "Nom du personnage", { max: 40 }),
                    text("prenom", "Prénom du personnage", { max: 40 }),
                    long("court_terme", "Projets à court terme", { example: "Ses premières semaines en ville." }),
                    long("moyen_terme", "Projets à moyen terme", { example: "Ce qu'il veut construire ensuite." }),
                    long("long_terme", "Projets à long terme", { example: "Où il se voit à la fin de son histoire." }),
                    long("experience", "Expérience RP", { help: "Projets RP effectués, types de personnages déjà joués. Une première expérience est demandée.", min: 5 })
                ]
            },
            {
                id: "histoire", title: "Background", fields: [
                    { id: "background", label: "Background du personnage", type: "background", min: 200, max: 12000, help: "Obligatoire. Écris-le ici, ou donne un lien Google Docs ouvert en lecture." }
                ]
            }
        ]
    },
    entreprise: {
        id: "entreprise", name: "Dossier d'entreprise", title: "Créer une entreprise",
        intro: "Une entreprise a une identité, une utilité et une vraie place dans l'économie de Leonida.",
        rules: "entreprise", whitelistOnly: true,
        flow: [
            { title: "Fais valider ton projet en RP", text: "Un banquier étudie ton projet en jeu et le valide." },
            { title: "Dépose ton dossier ici", text: "Il reprend les parties du dossier officiel. Le staff l'étudie et te répond en message privé." },
            { title: "Demande ta licence", text: "Si un gouvernement est en place, demande la licence en jeu dans Actions, Gouvernement." },
            { title: "Le staff crée l'entreprise", text: "Elle apparaît dans Métiers et tu en deviens le patron." }
        ],
        steps: [
            {
                id: "identite", title: "Identité", fields: [
                    text("nom", "Nom de l'entreprise"),
                    text("enseigne", "Nom commercial / Enseigne", { optional: true }),
                    choice("secteur", "Secteur d'activité", ["Restauration / Bar", "Automobile / Garage", "Concessionnaire", "Immobilier", "Transport / Logistique", "Sécurité privée", "Commerce de proximité", "Divertissement / Événementiel", "Bâtiment / Construction", "Autre"]),
                    text("fondateur", "Nom du fondateur"),
                    text("dirigeant", "Nom du futur dirigeant"),
                    text("banquier", "Banquier qui a validé le projet en RP", { example: "Nom RP du banquier" }),
                    text("date", "Date de création souhaitée", { optional: true }),
                    text("slogan", "Devise ou slogan commercial", { optional: true, max: 200 })
                ]
            },
            {
                id: "concept", title: "Concept", fields: [
                    long("presentation", "Présentation générale", { help: "Ton entreprise, son concept et ses services." }),
                    long("histoire", "Histoire de l'entreprise", { help: "Comment est née l'idée, son origine, pourquoi Vice City ?" }),
                    long("positionnement", "Identité et positionnement", { help: "Image, public visé, ce qui la différencie, sa place dans l'économie." }),
                    long("services", "Services proposés", { help: "Prestations, produits ou services vendus." })
                ]
            },
            {
                id: "equipe", title: "Organisation", fields: [
                    long("direction", "Direction", { help: "Fondateur, directeur, directeur adjoint, responsables.", min: 3 }),
                    { id: "effectif", label: "Salariés au lancement", type: "number", min: 0, max: 100 },
                    long("hierarchie", "Hiérarchie", { help: "Les postes et leurs responsabilités.", optional: true }),
                    long("recrutement", "Recrutement", { help: "Critères, formation, départs et licenciements.", optional: true }),
                    long("quotidien", "Gestion quotidienne", { help: "Horaires, permanences, répartition des tâches, clients." })
                ]
            },
            {
                id: "economie", title: "Modèle économique", fields: [
                    long("revenus", "Sources de revenus"),
                    long("tarifs", "Tarification", { help: "Première estimation de tes prix." }),
                    long("depenses", "Dépenses", { help: "Salaires, stocks, entretien, véhicules…" }),
                    long("finances", "Gestion financière et objectifs", { help: "Qui tient la trésorerie, comment les employés sont payés, objectifs à court, moyen et long terme." })
                ]
            },
            {
                id: "local", title: "Local et image", fields: [
                    text("lieu", "Localisation souhaitée", { max: 200 }),
                    text("batiment", "Type de bâtiment", { max: 200 }),
                    long("amenagements", "Aménagements et espaces", { help: "Accueil, bureaux, entrepôt, atelier, parking…", optional: true }),
                    long("outils", "Besoins techniques et scripts", { help: "Classe-les : indispensable, important, secondaire. Ils sont étudiés à part.", optional: true }),
                    long("identite_visuelle", "Communication et identité visuelle", { help: "Logo, couleurs, tenues, véhicules, publicité. Tu peux mettre des liens.", optional: true })
                ]
            },
            {
                id: "ambitions", title: "Ambitions", fields: [
                    long("court_terme", "Objectifs à court terme"),
                    long("moyen_terme", "Objectifs à moyen terme"),
                    long("long_terme", "Objectifs à long terme"),
                    long("partenariats", "Partenariats", { optional: true }),
                    long("apport", "Apport au serveur", { help: "Les interactions que ton entreprise crée avec les autres joueurs." }),
                    long("complements", "Informations complémentaires", { help: "Ton expérience d'entreprise RP, ton équipe, tes moyens.", optional: true }),
                    { id: "engagement", type: "agree", label: "Je m'engage à respecter le règlement et les décisions du staff, et à gérer mon entreprise sérieusement." }
                ]
            }
        ]
    },
    groupe: {
        id: "groupe", name: "Dossier de groupe", title: "Créer un groupe illégal",
        intro: "Cinq structures criminelles au plus se partagent la ville. Le nombre peut évoluer selon les sessions.",
        rules: "groupes", places: GROUPS,
        flow: [
            { title: "Choisis ta structure", text: "Un Set, une organisation criminelle ou un Motorcycle Club." },
            { title: "Réunis ton équipe", text: "Un Lead Projet, un Co-Lead Projet et des membres, dans la limite de ta structure." },
            { title: "Dépose ton dossier ici", text: "Identité, histoire, territoire et projets. Le staff l'étudie et te répond en message privé." },
            { title: "Installe-toi en ville", text: "Dossier accepté : le staff te contacte pour mettre le groupe en place." }
        ],
        steps: [
            {
                id: "structure", title: "Structure", fields: [
                    choice("structure", "Type de structure", GROUPS.map((g) => g.name)),
                    text("nom", "Nom du groupe"),
                    text("cliques", "Noms des deux Cliques", { help: "Pour un Set seulement.", optional: true, max: 200 }),
                    text("lead", "Lead Projet", { help: "Nom RP et pseudo Discord." }),
                    text("colead", "Co-Lead Projet", { help: "Nom RP et pseudo Discord.", optional: true }),
                    { id: "effectif", label: "Nombre de membres", type: "number", min: 2, max: 10 },
                    long("membres", "Membres prévus", { help: "Noms RP ou pseudos Discord.", min: 3 })
                ]
            },
            {
                id: "identite", title: "Identité", fields: [
                    long("histoire", "Histoire du groupe"),
                    long("codes", "Codes, valeurs et apparence", { help: "Couleurs, langage, signes, traditions." }),
                    text("territoire", "Territoire souhaité", { max: 300 }),
                    long("hierarchie", "Hiérarchie et rôles")
                ]
            },
            {
                id: "projets", title: "Projets", fields: [
                    long("activites", "Activités envisagées"),
                    long("relations", "Relations avec les autres groupes", { help: "Alliances, rivalités, police, civils.", optional: true }),
                    long("objectifs", "Objectifs à court, moyen et long terme"),
                    long("apport", "Ce que le groupe apporte au serveur"),
                    { id: "engagement", type: "agree", label: "Nous avons lu le règlement illégal et celui des groupes, et nous nous engageons à les respecter." }
                ]
            }
        ],
        check(answers) {
            const g = GROUPS.find((x) => x.name === answers.structure);
            if (g && answers.effectif > g.max) return { field: "effectif", error: `${g.name} : ${g.max} membres au plus.` };
            if (g?.name === "Set" && !answers.cliques) return { field: "cliques", error: "Donne le nom des deux Cliques du Set." };
            return null;
        }
    }
};

const DOC_LINK = /^https:\/\/(docs|drive)\.google\.com\/\S+$/;
const fieldsOf = (form) => form.steps.flatMap((s) => s.fields);

// Nettoie et vérifie une réponse. Renvoie { value } ou { error }
function readField(f, raw) {
    if (f.type === "agree") return raw === true ? { value: true } : { error: "Coche la case pour envoyer ton dossier." };
    if (f.type === "number") {
        if (raw === "" || raw === null || raw === undefined) return f.optional ? { value: null } : { error: "Réponse obligatoire." };
        const n = Number(raw);
        if (!Number.isInteger(n)) return { error: "Écris un nombre entier." };
        if (n < f.min) return { error: f.tooLow || `${f.min} au minimum.` };
        if (n > f.max) return { error: `${f.max} au maximum.` };
        return { value: n };
    }
    const value = (typeof raw === "string" ? raw : "").replace(/\r/g, "").trim();
    if (!value) return f.optional ? { value: "" } : { error: "Réponse obligatoire." };
    if (f.type === "choice") return f.choices.includes(value) ? { value } : { error: "Choisis une des réponses." };
    if (f.type === "background" && /^https?:\/\/\S+$/.test(value)) {
        return DOC_LINK.test(value) && value.length <= 500 ? { value } : { error: "Le lien doit être un document Google Docs (https://docs.google.com/…)." };
    }
    if (f.min && value.length < f.min) return { error: `Développe un peu : ${f.min} caractères au minimum.` };
    if (value.length > f.max) return { error: `${f.max} caractères au maximum.` };
    return { value };
}

// { answers } si tout est bon, sinon { errors: { champ: message } }
function readAnswers(form, raw = {}) {
    const answers = {};
    const errors = {};
    for (const f of fieldsOf(form)) {
        const out = readField(f, raw?.[f.id]);
        if (out.error) errors[f.id] = out.error;
        else answers[f.id] = out.value;
    }
    const more = !Object.keys(errors).length && form.check?.(answers);
    if (more) errors[more.field] = more.error;
    return Object.keys(errors).length ? { errors } : { answers };
}

module.exports = { MIN_AGE, FORMS, fieldsOf, readAnswers };
