// =========================================
// VDPD : AIDE-MÉMOIRE DES AGENTS (droits Miranda et codes radio)
// -----------------------------------------
// Modifier un texte ici suffit : la tablette et la radio l'affichent tel quel.
//   CODES.quick : true = bouton d'envoi rapide dans l'onglet Radio
// =========================================

const MIRANDA = {
    lines: [
        "Vous avez le droit de garder le silence.",
        "Si vous renoncez à ce droit, tout ce que vous direz pourra être et sera utilisé contre vous devant une cour de justice.",
        "Vous avez le droit à un avocat, et à sa présence pendant l'interrogatoire.",
        "Si vous n'en avez pas les moyens, un avocat vous sera fourni.",
        "Pendant l'interrogatoire, vous pouvez à tout moment exercer ces droits et ne plus répondre."
    ],
    question: "Avez-vous compris les droits que je viens de vous énoncer ?"
};

const CODES = [
    { code: "10-4", text: "Bien reçu", quick: true, group: "Réponses" },
    { code: "10-9", text: "Répétez", quick: true, group: "Réponses" },
    { code: "10-6", text: "Occupé", quick: true, group: "Réponses" },
    { code: "10-7", text: "Hors service", group: "Service" },
    { code: "10-8", text: "En service, disponible", quick: true, group: "Service" },
    { code: "10-20", text: "Ma position", quick: true, group: "Service" },
    { code: "10-76", text: "En route", quick: true, group: "Service" },
    { code: "10-97", text: "Arrivé sur place", quick: true, group: "Service" },
    { code: "10-10", text: "Bagarre", group: "Interventions" },
    { code: "10-11", text: "Contrôle routier", group: "Interventions" },
    { code: "10-15", text: "Suspect interpellé, en route vers le poste", quick: true, group: "Interventions" },
    { code: "10-31", text: "Vol ou cambriolage en cours", group: "Interventions" },
    { code: "10-50", text: "Accident de la route", group: "Interventions" },
    { code: "10-52", text: "Ambulance demandée", quick: true, group: "Interventions" },
    { code: "10-71", text: "Coups de feu", group: "Interventions" },
    { code: "10-80", text: "Poursuite en cours", quick: true, group: "Interventions" },
    { code: "10-90", text: "Braquage de banque", group: "Interventions" },
    { code: "10-32", text: "Renforts demandés", quick: true, group: "Urgences" },
    { code: "10-99", text: "Agent en danger", quick: true, urgent: true, group: "Urgences" },
    { code: "Code 1", text: "Sans urgence, sans sirène", group: "Urgences" },
    { code: "Code 2", text: "Urgent, gyrophares seuls", group: "Urgences" },
    { code: "Code 3", text: "Très urgent, gyrophares et sirène", group: "Urgences" },
    { code: "Code 4", text: "Situation sous contrôle", quick: true, group: "Urgences" }
];

module.exports = { MIRANDA, CODES };
