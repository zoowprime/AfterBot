// =========================================
// PNJ DE LEONIDA — la distribution : entreprises, métiers, personnalités, identités
// -----------------------------------------
// person() fabrique une identité complète et cohérente. Au premier démarrage, npcs.js en crée
// 250 et les garde en base : ce fichier ne change donc plus rien aux PNJ déjà créés.
//   COMPANIES  entreprises des PNJ. Jamais un secteur jouable (src/company/sectors.js).
//              jobs : [métier au masculin, au féminin, salaire en $ par jour]
//              living : part des dépenses courantes des habitants (loyer, énergie…) qu'elle reçoit
//              port   : part des achats des joueurs au « Grossiste du port » qu'elle reçoit
//   HOBBIES    un loisir amène le PNJ dans certains secteurs de joueurs
// Un PNJ fréquente 2 à 4 secteurs, jamais tous.
// =========================================

const COMPANIES = [
    { key: "cleaning", name: "Sunbright Services", trade: "Nettoyage", living: 1, port: 0, jobs: [["Agent d'entretien", "Femme de ménage", 85], ["Laveur de vitres", "Laveuse de vitres", 90], ["Chef d'équipe", "Cheffe d'équipe", 130]] },
    { key: "plastic", name: "Leonida Polymers", trade: "Plastique", living: 0, port: 1, jobs: [["Opérateur de presse", "Opératrice de presse", 110], ["Technicien qualité", "Technicienne qualité", 145]] },
    { key: "quarry", name: "Kalaga Aggregates", trade: "Carrières et graviers", living: 0, port: 1, jobs: [["Conducteur d'engins", "Conductrice d'engins", 150], ["Ouvrier de carrière", "Ouvrière de carrière", 115]] },
    { key: "freight", name: "Gellhorn Freight", trade: "Transport de marchandises", living: 0, port: 3, jobs: [["Routier", "Routière", 140], ["Magasinier", "Magasinière", 100], ["Affréteur", "Affréteuse", 155]] },
    { key: "port", name: "Entrepôts du Port", trade: "Import et entreposage", living: 0, port: 4, jobs: [["Docker", "Dockeuse", 135], ["Cariste", "Cariste", 110], ["Agent de douane privé", "Agente de douane privée", 165]] },
    { key: "textile", name: "Palmetto Textiles", trade: "Textile", living: 1, port: 1, jobs: [["Couturier", "Couturière", 95], ["Modéliste", "Modéliste", 150]] },
    { key: "packaging", name: "Gulfside Packaging", trade: "Emballage", living: 0, port: 2, jobs: [["Agent de conditionnement", "Agente de conditionnement", 90], ["Régleur de machines", "Régleuse de machines", 130]] },
    { key: "waste", name: "Grassrivers Recycling", trade: "Déchets et recyclage", living: 2, port: 0, jobs: [["Éboueur", "Éboueuse", 110], ["Trieur", "Trieuse", 85], ["Chef de centre", "Cheffe de centre", 170]] },
    { key: "energy", name: "Leonida Power & Water", trade: "Eau et électricité", living: 5, port: 0, jobs: [["Électricien de réseau", "Électricienne de réseau", 165], ["Releveur de compteurs", "Releveuse de compteurs", 95], ["Ingénieur", "Ingénieure", 240]] },
    { key: "telecom", name: "Pelican Telecom", trade: "Téléphone et internet", living: 4, port: 0, jobs: [["Technicien fibre", "Technicienne fibre", 140], ["Conseiller client", "Conseillère client", 95], ["Développeur", "Développeuse", 230]] },
    { key: "building", name: "Keystone Bay Builders", trade: "Bâtiment", living: 3, port: 1, jobs: [["Maçon", "Maçonne", 130], ["Charpentier", "Charpentière", 140], ["Chef de chantier", "Cheffe de chantier", 210]] },
    { key: "laundry", name: "Flamingo Laundry", trade: "Blanchisserie", living: 2, port: 0, jobs: [["Repasseur", "Repasseuse", 80], ["Livreur de linge", "Livreuse de linge", 90]] },
    { key: "timber", name: "Southern Pine Timber", trade: "Scierie", living: 0, port: 1, jobs: [["Bûcheron", "Bûcheronne", 135], ["Scieur", "Scieuse", 115]] },
    { key: "gardens", name: "Blue Heron Landscaping", trade: "Espaces verts", living: 2, port: 0, jobs: [["Jardinier", "Jardinière", 100], ["Élagueur", "Élagueuse", 125], ["Pisciniste", "Pisciniste", 120]] },
    { key: "print", name: "Sunset Print & Paper", trade: "Imprimerie", living: 1, port: 1, jobs: [["Imprimeur", "Imprimeuse", 115], ["Graphiste", "Graphiste", 150], ["Commercial", "Commerciale", 180]] }
];

// Emplois chez les joueurs, par secteur. Pas de police ni de banque : ce sont des postes de joueurs
const SHOP_JOBS = {
    farm: ["Ouvrier agricole", "Ouvrière agricole", 95], metallurgy: ["Manœuvre à la fonderie", "Manœuvre à la fonderie", 115], garage: ["Laveur de voitures", "Laveuse de voitures", 90],
    fastfood: ["Équipier", "Équipière", 85], store247: ["Caissier", "Caissière", 85], liquor: ["Caissier", "Caissière", 85], gunshop: ["Magasinier", "Magasinière", 95],
    dealership: ["Préparateur de véhicules", "Préparatrice de véhicules", 100], lawfirm: ["Secrétaire juridique", "Secrétaire juridique", 105], realestate: ["Agent d'entretien", "Agente d'entretien", 85], taxi: ["Standardiste", "Standardiste", 90],
    hospital: ["Agent d'accueil", "Agente d'accueil", 95], government: ["Agent administratif", "Agente administrative", 105]
};

// Services demandés aux joueurs en jeu (requests.js) : un habitant n'en utilise que certains, toujours les mêmes.
// La police, l'hôpital et le gouvernement s'occupent de tout le monde.
const SERVICES = ["garage", "taxi", "realestate", "dealership", "metallurgy", "gunshop", "lawfirm"];
const PUBLIC = ["police", "hospital", "government"];
const servicesOf = (p) => SERVICES.filter((s, i) => ((p.id * 7 + i * 13) % 20) < (s === "garage" || s === "taxi" ? 13 : 6));

const HOBBIES = {
    "Cuisine maison": ["farm"], "Barbecue": ["farm", "liquor"], "Jardinage": ["farm"], "Pêche": ["store247"], "Plage": ["store247"], "Randonnée": ["store247"],
    "Bricolage": ["garage", "metallurgy"], "Mécanique": ["garage"], "Tir sportif": ["gunshop"], "Football américain": ["fastfood", "liquor"], "Jeux vidéo": ["fastfood"],
    "Séries": ["fastfood"], "Danse": ["liquor"], "Poker entre amis": ["liquor"], "Surf": ["store247"], "Musique": [], "Photo": [], "Lecture": [], "Église du quartier": [], "Chiens": ["store247"]
};

// spend : part de son argent qu'il est prêt à dépenser par sortie ; living : part du salaire pour vivre ;
// tolerance : hausse de prix acceptée par rapport au prix conseillé
const PERSONALITIES = {
    thrifty: { m: "Économe", f: "Économe", spend: 0.05, living: 0.7, tolerance: 0 },
    careful: { m: "Prudent", f: "Prudente", spend: 0.07, living: 0.72, tolerance: 0.05 },
    steady: { m: "Routinier", f: "Routinière", spend: 0.09, living: 0.7, tolerance: 0.1 },
    warm: { m: "Chaleureux", f: "Chaleureuse", spend: 0.11, living: 0.68, tolerance: 0.15 },
    curious: { m: "Curieux", f: "Curieuse", spend: 0.12, living: 0.65, tolerance: 0.15 },
    grumpy: { m: "Râleur", f: "Râleuse", spend: 0.08, living: 0.7, tolerance: 0 },
    impulsive: { m: "Impulsif", f: "Impulsive", spend: 0.18, living: 0.65, tolerance: 0.2 },
    bigspender: { m: "Dépensier", f: "Dépensière", spend: 0.22, living: 0.62, tolerance: 0.25 }
};

const DISTRICTS = ["Downtown", "Ocean Beach", "Washington Beach", "Starfish Island", "Little Cuba", "La Perle", "Southside", "Stockyard", "Balsero", "Crosstown"];

const FIRST = {
    m: ["Aaron", "Alberto", "Andre", "Ben", "Brandon", "Calvin", "Carlos", "Cedric", "Curtis", "Damian", "Darnell", "Derek", "Diego", "Dwayne", "Eddie", "Emilio", "Ernesto", "Felix", "Frank", "Gerald", "Hector", "Ivan", "Jamal", "Javier", "Jerome", "Joel", "Kenny", "Leon", "Luis", "Malik", "Marvin", "Mateo", "Nelson", "Omar", "Oscar", "Patrick", "Rafael", "Ray", "Rodney", "Ruben", "Scott", "Tomas", "Travis", "Vernon", "Wesley"],
    f: ["Aaliyah", "Alma", "Amber", "Beatriz", "Bianca", "Brenda", "Camila", "Carmen", "Cheryl", "Claudia", "Daisy", "Denise", "Diana", "Elena", "Esther", "Fiona", "Gloria", "Grace", "Hazel", "Imani", "Irene", "Jada", "Janelle", "Joanna", "Keisha", "Kendra", "Lorena", "Luz", "Marisol", "Megan", "Mercedes", "Mona", "Nadia", "Naomi", "Olga", "Paula", "Renee", "Rosa", "Sabrina", "Sheila", "Tamika", "Teresa", "Valeria", "Wanda", "Yolanda"]
};
const LAST = ["Abbott", "Acosta", "Alvarado", "Ashford", "Baptiste", "Barrera", "Bellamy", "Boone", "Bravo", "Briggs", "Cabrera", "Caldwell", "Calloway", "Cardenas", "Casey", "Chavez", "Coleman", "Conrad", "Cordero", "Crane", "Dawson", "Delgado", "Desmond", "Dorsey", "Duarte", "Easton", "Escobedo", "Fairley", "Ferrer", "Fontaine", "Fuentes", "Gaines", "Galloway", "Garrido", "Gentry", "Goodwin", "Guerra", "Hadley", "Harmon", "Hollis", "Ibarra", "Ingram", "Jeffers", "Kirkland", "Lamar", "Landry", "Lozano", "Mackey", "Maldonado", "Marrow", "Mejia", "Merritt", "Montes", "Navarro", "Norwood", "Ochoa", "Osborne", "Padilla", "Paxton", "Pierre", "Quintana", "Ramsey", "Redmond", "Rivas", "Robles", "Rollins", "Salazar", "Sawyer", "Serrano", "Shelton", "Solis", "Sutton", "Tatum", "Thibault", "Trujillo", "Valentin", "Vickers", "Whitfield", "Yates", "Zamora"];

// Produits de rue (mêmes identifiants que src/illegal/street.js)
const STREET_ITEMS = ["pochon_weed", "cocaine_pure", "cocaine_coupee", "crack", "ecstasy", "purple_drank"];

const pick = (rng, list) => list[Math.min(list.length - 1, Math.floor(rng() * list.length))];
const between = (rng, min, max) => min + Math.floor(rng() * (max - min + 1));
function some(rng, list, n) {
    const left = [...list];
    const out = [];
    while (out.length < n && left.length) out.push(left.splice(Math.floor(rng() * left.length), 1)[0]);
    return out;
}

// Tirage pondéré : list = [{ w, … }]
function weighted(list, rng) {
    let r = rng() * list.reduce((s, x) => s + x.w, 0);
    return list.find((x) => (r -= x.w) < 0) || list[list.length - 1];
}

// Mêmes choix que l'avatar du téléphone (AfterPhone src/apps/Settings/avatar.js)
function face(rng, sex, age) {
    const color = age >= 58 ? "#9aa0a6" : pick(rng, ["#1d1a1a", "#1d1a1a", "#4a2c1a", "#4a2c1a", "#8a5a2b", "#d9a441", "#b8432f"]);
    return {
        face: pick(rng, ["round", "oval", "square", "heart"]), skin: pick(rng, ["#ffe0c7", "#f6c9a2", "#e0a878", "#c68652", "#8d5a36", "#5b3a24"]),
        hair: pick(rng, sex === "f" ? ["long", "bun", "curly", "side", "long"] : ["short", "buzz", "side", "curly", "none"]), hairColor: color,
        eyes: pick(rng, ["dots", "dots", "happy", "big", "sleepy"]), mouth: pick(rng, ["smile", "smile", "neutral", "grin"]),
        accessory: pick(rng, sex === "f" ? ["none", "none", "glasses", "earrings", "sunglasses"] : ["none", "none", "glasses", "beard", "cap", "sunglasses"]),
        background: pick(rng, ["#c7d2fe", "#a5f3fc", "#bbf7d0", "#fde68a", "#fecaca", "#f5d0fe", "#603779", "#1f2937"])
    };
}

// Un métier dans une entreprise de PNJ, avec son salaire en $ par jour
function jobIn(rng, companyKey, sex) {
    const [m, f, wage] = pick(rng, (COMPANIES.find((c) => c.key === companyKey) || COMPANIES[0]).jobs);
    return { job: sex === "f" ? f : m, salary: Math.round(wage * (0.9 + rng() * 0.2)) };
}

function habit(rng) {
    return { district: pick(rng, DISTRICTS), item: pick(rng, STREET_ITEMS), perWeek: between(rng, 4, 14) };
}

// kind : « resident » ou « street » (réservé à la vente de drogue). taken : noms déjà pris.
function person(rng, kind, taken, companyKeys = COMPANIES.map((c) => c.key)) {
    const sex = rng() < 0.5 ? "m" : "f";
    let first, last;
    do {
        first = pick(rng, FIRST[sex]);
        last = pick(rng, LAST);
    } while (taken.has(`${first} ${last}`));
    taken.add(`${first} ${last}`);
    const age = kind === "street" ? between(rng, 21, 52) : between(rng, 21, 72);
    const companyKey = pick(rng, companyKeys);
    const hobbies = some(rng, Object.keys(HOBBIES), 2);
    // Tout le monde mange : une base, puis les loisirs
    const sectors = new Set(some(rng, ["store247", "farm", "fastfood"], 1));
    for (const s of hobbies.flatMap((h) => HOBBIES[h])) if (sectors.size < 4) sectors.add(s);
    while (sectors.size < 2) sectors.add(pick(rng, ["store247", "fastfood", "farm", "liquor"]));
    return {
        kind, first, last, sex, age, district: pick(rng, DISTRICTS), companyKey, ...jobIn(rng, companyKey, sex),
        personality: pick(rng, Object.keys(PERSONALITIES)), hobbies, sectors: [...sectors],
        habit: kind === "street" || rng() < 0.2 ? habit(rng) : null, avatar: face(rng, sex, age)
    };
}

// Hasard reproductible : la première distribution est la même partout
function seeded(seed) {
    let a = seed >>> 0;
    return () => {
        a = (a + 0x6d2b79f5) >>> 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

module.exports = { COMPANIES, SHOP_JOBS, SERVICES, PUBLIC, servicesOf, HOBBIES, PERSONALITIES, DISTRICTS, person, jobIn, seeded, pick, between, some, weighted };
