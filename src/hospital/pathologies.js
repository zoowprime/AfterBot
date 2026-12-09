// =========================================
// PATHOLOGIES ET BLESSURES — ce que le médecin doit diagnostiquer
// -----------------------------------------
// À l'ouverture du dossier, on note les circonstances (chute, balle, malaise…).
// Le jeu tire une pathologie cohérente avec elles. Elle reste cachée :
// le médecin la retrouve avec le kit de diagnostic (constantes, scanner,
// interrogatoire), puis conclut. Un mauvais diagnostic mène à un mauvais traitement.
//
// severity :
//   minor  : ne dépasse pas « Instable » sans soins
//   major  : peut aller jusqu'à « Critique »
//   fatal  : peut aller jusqu'au décès
// vitals : valeurs de base (stable) ; elles empirent avec l'état du patient.
//   sys/dia = tension (mmHg), temp = température (°C), spo2 = saturation (%), hr = pouls (/min)
// treatment : médicaments (étape 3) et chirurgie (étape 6), affichés une fois le bon diagnostic posé.
// =========================================

const PATHOLOGIES = [
    {
        id: "gastro", name: "Gastro-entérite", group: "Maladie", severity: "minor", start: "stable",
        vitals: { sys: 112, dia: 72, temp: 38.4, spo2: 98, hr: 96 },
        complaints: ["Nausées et vomissements depuis la veille", "Crampes au ventre", "Diarrhée, se sent vidé", "Un peu de fièvre"],
        scan: "Abdomen : intestins distendus, pas de lésion. Signes de déshydratation légère.",
        treatment: [{ med: "serum", qty: 1 }, { med: "sirop_febrifuge", qty: 1 }]
    },
    {
        id: "pneumonia", name: "Pneumonie", group: "Maladie", severity: "fatal", start: "unstable",
        vitals: { sys: 118, dia: 76, temp: 39.6, spo2: 90, hr: 112 },
        complaints: ["Tousse beaucoup, crache épais", "Douleur dans la poitrine en respirant", "Essoufflé au moindre effort", "Frissons depuis deux jours"],
        scan: "Thorax : opacité dense au poumon droit (foyer infectieux).",
        treatment: [{ med: "antibiotique", qty: 2 }, { med: "sirop_febrifuge", qty: 1 }, { med: "serum", qty: 1 }]
    },
    {
        id: "sepsis", name: "Septicémie", group: "Maladie", severity: "fatal", start: "unstable",
        vitals: { sys: 88, dia: 54, temp: 39.9, spo2: 93, hr: 128 },
        complaints: ["Une plaie mal soignée qui a gonflé", "Se sent très faible, confus", "Frissons violents", "Ne tient plus debout"],
        scan: "Pas de lésion interne. Plaie infectée à l'origine, inflammation généralisée.",
        treatment: [{ med: "antibiotique", qty: 3 }, { med: "serum", qty: 2 }, { med: "adrenaline", qty: 1, note: "si état de choc" }]
    },
    {
        id: "heart_attack", name: "Crise cardiaque", group: "Maladie", severity: "fatal", start: "critical",
        vitals: { sys: 92, dia: 60, temp: 36.6, spo2: 91, hr: 132 },
        complaints: ["Douleur écrasante dans la poitrine", "La douleur descend dans le bras gauche", "Sueurs froides", "Impression de mourir"],
        scan: "Cœur : zone du muscle cardiaque mal irriguée. Poumons dégagés.",
        treatment: [{ med: "adrenaline", qty: 1 }, { med: "morphine", qty: 1 }, { med: "serum", qty: 1 }, { act: "Réanimation" }]
    },
    {
        id: "sprain", name: "Entorse / contusion", group: "Accident", severity: "minor", start: "stable",
        vitals: { sys: 124, dia: 80, temp: 36.9, spo2: 99, hr: 88 },
        complaints: ["Cheville tordue en tombant", "Gonflement et bleu", "Peut poser le pied mais ça fait mal"],
        scan: "Os intacts. Ligaments étirés, œdème des tissus mous.",
        treatment: [{ med: "antalgique", qty: 1 }]
    },
    {
        id: "open_fracture", name: "Fracture ouverte", group: "Accident", severity: "major", start: "unstable",
        vitals: { sys: 106, dia: 68, temp: 37.2, spo2: 97, hr: 118 },
        complaints: ["L'os traverse la peau", "Douleur insupportable", "Ne peut plus bouger le membre"],
        scan: "Os cassé en deux fragments, plaie ouverte : risque d'infection.",
        treatment: [{ med: "anesthesiant", qty: 1 }, { act: "Chirurgie" }, { med: "antibiotique", qty: 1 }, { med: "morphine", qty: 1 }]
    },
    {
        id: "internal_bleeding", name: "Hémorragie interne", group: "Accident", severity: "fatal", start: "unstable",
        vitals: { sys: 84, dia: 50, temp: 36.1, spo2: 94, hr: 136 },
        complaints: ["Choc violent au ventre", "Ventre dur et douloureux", "Pâle, a soif", "Vertiges en se levant"],
        scan: "Abdomen : épanchement de sang, rate abîmée.",
        treatment: [{ med: "hemostatique", qty: 2 }, { med: "serum", qty: 2 }, { med: "anesthesiant", qty: 1 }, { act: "Chirurgie" }]
    },
    {
        id: "gunshot", name: "Blessure par balle", group: "Accident", severity: "fatal", start: "critical",
        vitals: { sys: 90, dia: 56, temp: 36.4, spo2: 93, hr: 130 },
        complaints: ["Touché par balle", "Saigne beaucoup", "Douleur brûlante"],
        scan: "Projectile logé dans les tissus, vaisseau touché.",
        treatment: [{ med: "hemostatique", qty: 1 }, { med: "morphine", qty: 1 }, { med: "anesthesiant", qty: 1 }, { med: "antibiotique", qty: 1 }, { act: "Chirurgie" }]
    },
    {
        id: "overdose", name: "Overdose", group: "Addiction", severity: "fatal", start: "critical",
        vitals: { sys: 94, dia: 58, temp: 35.8, spo2: 85, hr: 48 },
        complaints: ["Retrouvé inconscient", "Pupilles toutes petites", "Respire très lentement", "Seringue trouvée à côté"],
        scan: "Aucune lésion. Respiration très ralentie.",
        treatment: [{ med: "adrenaline", qty: 1 }, { med: "serum", qty: 1 }, { med: "substitut", qty: 1 }, { act: "Suivi infirmier" }]
    }
];

// Circonstances choisies à l'ouverture du dossier → pathologies possibles (poids)
const CIRCUMSTANCES = [
    { id: "road", label: "Accident de la route", pool: { sprain: 4, open_fracture: 3, internal_bleeding: 2 } },
    { id: "fall", label: "Chute, coup, bagarre", pool: { sprain: 5, open_fracture: 3, internal_bleeding: 1 } },
    { id: "gunshot", label: "Arme à feu", pool: { gunshot: 1 } },
    { id: "chest", label: "Malaise, douleur à la poitrine", pool: { heart_attack: 4, pneumonia: 1 } },
    { id: "fever", label: "Fièvre, toux, fatigue", pool: { pneumonia: 3, gastro: 2, sepsis: 1 } },
    { id: "belly", label: "Maux de ventre, vomissements", pool: { gastro: 5, internal_bleeding: 1 } },
    { id: "wound", label: "Plaie infectée, état qui se dégrade", pool: { sepsis: 3, open_fracture: 1 } },
    { id: "drugs", label: "Drogue, alcool, inconscient", pool: { overdose: 4, heart_attack: 1 } },
    { id: "unknown", label: "Inconnu / autre", pool: Object.fromEntries(PATHOLOGIES.map((p) => [p.id, 1])) }
];

// Noms des médicaments cités dans les protocoles (le catalogue complet arrive avec la pharmacie)
const MED_NAMES = {
    antalgique: "Antalgique léger", sirop_febrifuge: "Sirop fébrifuge", serum: "Sérum physiologique",
    antibiotique: "Antibiotique", hemostatique: "Hémostatique", morphine: "Morphine",
    anesthesiant: "Anesthésiant", substitut: "Substitut de sevrage", adrenaline: "Adrénaline"
};

const BY_ID = new Map(PATHOLOGIES.map((p) => [p.id, p]));
const CIRC_BY_ID = new Map(CIRCUMSTANCES.map((c) => [c.id, c]));

function getPathology(id) {
    return BY_ID.get(String(id)) || null;
}

function getCircumstance(id) {
    return CIRC_BY_ID.get(String(id)) || null;
}

// Tire une pathologie selon les circonstances (random() pour les tests)
function draw(circumstanceId, random = Math.random) {
    const c = getCircumstance(circumstanceId) || CIRC_BY_ID.get("unknown");
    const entries = Object.entries(c.pool);
    const total = entries.reduce((s, [, w]) => s + w, 0);
    let roll = random() * total;
    for (const [id, w] of entries) {
        roll -= w;
        if (roll < 0) return BY_ID.get(id);
    }
    return BY_ID.get(entries[entries.length - 1][0]);
}

// Protocole lisible : [{ label: "2× Antibiotique", note }]
function protocolOf(pathology) {
    return (pathology?.treatment || []).map((t) => ({
        med: t.med || null,
        label: t.act || `${t.qty > 1 ? `${t.qty}× ` : ""}${MED_NAMES[t.med] || t.med}`,
        note: t.note || ""
    }));
}

module.exports = { PATHOLOGIES, CIRCUMSTANCES, MED_NAMES, getPathology, getCircumstance, draw, protocolOf };
