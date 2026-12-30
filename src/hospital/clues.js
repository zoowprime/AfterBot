// =========================================
// COMA : CAUSES ET INDICES POUR LES MÉDECINS
// -----------------------------------------
// Le joueur qui met quelqu'un dans le coma choisit une cause, l'endroit touché et peut écrire des précisions.
// Les médecins ne lisent JAMAIS la cause ni les précisions : au réveil, ils reçoivent des indices tirés d'ici.
//   body   ce que le médecin voit sur le corps      scene   ce qui se trouve autour
//   says   ce que le patient ressent (il a tout oublié : jamais qui, ni comment)
// {z} est remplacé par l'endroit touché (« à la jambe »), ou retiré s'il n'est pas connu.
// Une précision reconnue dans le texte (DETAILS) ajoute un indice plus fin, sans recopier le texte.
// =========================================

const ZONES = [
    { id: "head", label: "Tête", at: "à la tête", words: /\b(tete|crane|visage|front|nuque|tempe|machoire)\b/ },
    { id: "chest", label: "Torse", at: "au torse", words: /\b(torse|poitrine|thorax|cotes|poumons?|coeur)\b/ },
    { id: "belly", label: "Ventre", at: "au ventre", words: /\b(ventre|abdomen|estomac|foie)\b/ },
    { id: "back", label: "Dos", at: "dans le dos", words: /\b(dos|omoplates?|reins?)\b/ },
    { id: "arm", label: "Bras", at: "au bras", words: /\b(bras|mains?|epaules?|coudes?|poignets?)\b/ },
    { id: "leg", label: "Jambe", at: "à la jambe", words: /\b(jambes?|cuisses?|genoux?|pieds?|chevilles?|mollets?)\b/ }
];

// zone : l'endroit touché a un sens pour cette cause
// words : pour « Autre », la cause est retrouvée dans le texte quand c'est possible
const CAUSES = [
    {
        id: "gun", label: "Arme à feu", zone: true, words: /\b(balles?|tire|tirs?|coups? de feu|fusillade|pistolet|revolver|fusil|sniper|pompe|flingue)\b/,
        body: ["Un petit trou rond aux bords noircis{z}.", "Du sang a traversé les vêtements{z}, et le tissu est percé net.", "Une plaie profonde et étroite{z}. Quelque chose de dur roule sous la peau."],
        scene: ["Une odeur de poudre reste dans l’air.", "Quelque chose de métallique brille au sol, à quelques pas.", "Un impact récent marque le mur ou le sol, tout près."],
        says: ["Ses oreilles sifflent encore, le patient entend mal.", "Le patient se plaint d’une brûlure intense{z}."]
    },
    {
        id: "blade", label: "Arme blanche", zone: true, words: /\b(couteau|lame|poignarde|machette|hache|cutter|coupe|plante|egorge)\b/,
        body: ["Une entaille droite et nette{z}.", "Des coupures fines sur les paumes, comme si le patient s’était protégé.", "Les vêtements sont fendus proprement{z}, sans brûlure."],
        scene: ["Des gouttes de sang forment une ligne qui s’éloigne.", "Des traces de lutte au sol, et personne d’autre autour.", "Un chiffon taché a été abandonné à côté."],
        says: ["Le patient ressent un froid et des picotements{z}.", "Son premier réflexe est de se protéger le corps avec les bras."]
    },
    {
        id: "blunt", label: "Objet contondant", zone: true, words: /\b(batte|marteau|matraque|barre|brique|bouteille|pied de biche|cle anglaise)\b/,
        body: ["Un hématome allongé{z}, bien plus long qu’un poing.", "La peau est éclatée{z}, sans coupure nette.", "L’os est douloureux au toucher{z} : le choc a été lourd."],
        scene: ["Des éclats sont restés dans les vêtements.", "Un objet a été traîné au sol, la marque s’arrête d’un coup.", "Le sang a éclaboussé d’un seul côté."],
        says: ["Le patient dit avoir le crâne « comme une cloche ».", "Le patient voit double pendant quelques secondes."]
    },
    {
        id: "fight", label: "Coups, bagarre", zone: true, words: /\b(poings?|frappe|tabasse|bagarre|coups?|gifle|roue de coups)\b/,
        body: ["Plusieurs bleus ronds, de la taille d’un poing{z}.", "La lèvre est fendue et une pommette a gonflé.", "Les phalanges sont écorchées : le patient s’est défendu."],
        scene: ["Un bouton arraché traîne par terre.", "Le sol est piétiné, il y avait plus d’une personne.", "Une manche est déchirée, comme si on l’avait agrippée."],
        says: ["Respirer fort lui fait mal, comme après des coups répétés.", "Le patient sursaute quand on approche la main."]
    },
    {
        id: "road", label: "Accident de la route", zone: true, words: /\b(voiture|moto|camion|vehicule|renverse|ecrase|accident|percute|roule)\b/,
        body: ["De larges éraflures{z}, avec des gravillons sous la peau.", "Une marque en bande barre l’épaule et le torse.", "Un choc violent d’un seul côté du corps{z}."],
        scene: ["Des traces de pneus s’arrêtent brusquement.", "Des éclats de verre et de plastique coloré sont éparpillés.", "Une odeur d’essence ou de caoutchouc brûlé flotte."],
        says: ["Le patient a la nuque raide et n’arrive pas à tourner la tête.", "Le patient demande où sont passés les phares."]
    },
    {
        id: "fall", label: "Chute", zone: true, words: /\b(chute|tombe|pousse|toit|escaliers?|balcon|falaise)\b/,
        body: ["Les paumes sont râpées, comme pour amortir un choc.", "Un gonflement important{z}, sans plaie nette.", "De la poussière et des griffures sur tout un côté du corps."],
        scene: ["Le regard remonte vers un point en hauteur, juste au-dessus.", "Une chaussure est restée plus loin.", "La position du corps n’est pas naturelle : l’arrivée au sol a été brutale."],
        says: ["Le patient a l’impression de tomber dès qu’il ferme les yeux.", "Le patient a le vertige au moindre mouvement."]
    },
    {
        id: "fire", label: "Brûlure, explosion", zone: true, words: /\b(feu|brule|incendie|explosion|explose|grenade|bombe|essence|molotov)\b/,
        body: ["La peau est rouge et cloquée{z}.", "Les sourcils et les cheveux sont roussis.", "De la suie autour du nez et de la bouche."],
        scene: ["Une odeur de brûlé imprègne les vêtements.", "Le sol est noirci en cercle.", "Des débris encore tièdes sont éparpillés."],
        says: ["Sa voix est rauque et le patient tousse noir.", "Le patient réclame de l’eau sans arrêt."]
    },
    {
        id: "drown", label: "Noyade", zone: false, words: /\b(noye|noyade|eau|piscine|mer|ocean|plage|riviere|marais)\b/,
        body: ["Les lèvres sont bleues et la peau est glacée.", "Le bout des doigts est fripé.", "De l’eau s’écoule de la bouche quand on tourne la tête."],
        scene: ["Les vêtements sont trempés, une flaque s’étend dessous.", "Des traces mouillées mènent jusqu’ici.", "Du sable ou de la vase est resté dans les cheveux."],
        says: ["Le patient tousse longtemps avant de pouvoir parler.", "Le patient grelotte et cherche son air."]
    },
    {
        id: "choke", label: "Étranglement, étouffement", zone: false, words: /\b(etrangle|etouffe|etranglement|cou|gorge|coussin)\b/,
        body: ["Une marque rouge fait le tour du cou.", "De petits points rouges dans le blanc des yeux.", "Des griffures sur la gorge, faites par le patient lui-même."],
        scene: ["Le col est tordu et une chaîne a cassé.", "Le sol porte des traces de talons, comme si le patient s’était débattu.", "Aucune goutte de sang autour."],
        says: ["Avaler lui fait très mal, sa voix est presque éteinte.", "Le patient porte la main à son cou sans savoir pourquoi."]
    },
    {
        id: "drugs", label: "Drogue, alcool, poison", zone: false, words: /\b(drogue|overdose|alcool|ivre|bourre|poison|empoisonne|coke|weed|meth|crack|somnifere|ghb)\b/,
        body: ["Les pupilles ne réagissent presque pas à la lumière.", "La respiration est lente et irrégulière.", "La peau est moite, sans aucune blessure visible."],
        scene: ["Un gobelet renversé a laissé une odeur étrange.", "Un petit sachet vide dépasse d’une poche.", "Le patient a vomi un peu plus loin."],
        says: ["Ses phrases sont pâteuses et sans suite.", "Le patient trouve la lumière insupportable."]
    },
    {
        id: "shock", label: "Électrocution, taser", zone: false, words: /\b(taser|electrocute|electrocution|electrique|courant|decharge|foudre)\b/,
        body: ["Deux petites brûlures côte à côte sur la peau.", "Les muscles tressautent encore tout seuls.", "Le pouls est irrégulier, sans plaie apparente."],
        scene: ["Une odeur de brûlé très légère, sans aucune flamme.", "Un fil fin est resté accroché au vêtement.", "Sa montre s’est arrêtée."],
        says: ["Le patient a un goût de métal dans la bouche.", "Ses mains n’arrivent pas à se desserrer."]
    },
    {
        id: "illness", label: "Malaise, maladie", zone: false, words: /\b(malaise|maladie|malade|coeur|crise|fatigue|evanoui|faim|soif)\b/,
        body: ["Le visage est très pâle, couvert de sueurs froides.", "Le pouls est faible et rapide.", "Aucune trace de coup, juste une bosse due à la chute."],
        scene: ["Rien n’a été dérangé autour, aucune trace de lutte.", "Ses affaires sont intactes, à côté de sa main.", "Le patient s’est visiblement assis avant de s’effondrer."],
        says: ["Le patient décrit des points noirs devant les yeux.", "Une main reste crispée sur la poitrine."]
    },
    {
        id: "other", label: "Autre", zone: true, words: null,
        body: ["Le corps porte une marque récente{z}, difficile à expliquer.", "Le pouls est faible mais régulier.", "Les vêtements sont froissés et salis d’un côté."],
        scene: ["Quelqu’un est passé ici il y a peu, les traces sont fraîches.", "Un objet personnel est tombé un peu plus loin.", "L’endroit est étrangement calme."],
        says: ["Le patient ne sait plus quel jour on est.", "Le patient répète qu’il « manque un morceau » de sa journée."]
    }
];

// Précisions reconnues dans le texte. causes : seulement pour ces causes (absent : toutes)
const DETAILS = [
    { words: /\b(pompe|shotgun)\b/, causes: ["gun"], clue: "Plusieurs petits impacts groupés : le tir s’est dispersé." },
    { words: /\b(sniper|loin|distance)\b/, causes: ["gun"], clue: "Aucune trace de poudre sur les vêtements : le tir vient de loin." },
    { words: /\b(bout portant|de pres|a cote)\b/, causes: ["gun"], clue: "Le tissu est brûlé autour du trou : le tir vient de tout près." },
    { words: /\b(pistolet|revolver)\b/, causes: ["gun"], clue: "L’ouverture est petite : sans doute une arme de poing." },
    { words: /\b(fusil|carabine|mitraillette|rafale|assaut)\b/, causes: ["gun"], clue: "La blessure est très profonde : une arme puissante." },
    { words: /\b(machette|hache)\b/, causes: ["blade"], clue: "L’entaille est large et lourde : pas un simple couteau." },
    { words: /\bbatte\b/, causes: ["blunt", "fight"], clue: "De fines échardes de bois sont prises dans les cheveux." },
    { words: /\bbouteille\b/, causes: ["blunt", "fight"], clue: "Des éclats de verre et une odeur d’alcool sur le col." },
    { words: /\b(marteau|barre|cle anglaise|pied de biche)\b/, causes: ["blunt", "fight"], clue: "Une trace de rouille ou de graisse marque la peau autour du choc." },
    { words: /\bmoto\b/, causes: ["road", "fall"], clue: "L’intérieur d’une jambe est brûlé, comme par un pot d’échappement." },
    { words: /\b(renverse|ecrase|pieton)\b/, causes: ["road"], clue: "Les blessures commencent à hauteur de pare-chocs." },
    { words: /\b(ligote|attache|menotte|corde|sequestre)e?s?\b/, clue: "Des marques de liens entourent les poignets." },
    { words: /\b(fuite|fuyait|courait|poursuite|poursuivi)e?\b/, clue: "Ses chaussures sont couvertes de terre et le patient est en sueur : il y a eu une course." },
    { words: /\b(vole|vol|braquage|racket|depouille)e?\b/, clue: "Les poches ont été retournées." },
    { words: /\b(plusieurs|groupe|gang|bande)\b/, clue: "Des traces de pas différentes entourent l’endroit." }
];

const plain = (text) => String(text || "").toLowerCase().replace(/œ/g, "oe").replace(/[’']/g, " ").normalize("NFD").replace(/[\u0300-\u036f]/g, "");
const causeOf = (id) => CAUSES.find((c) => c.id === id) || null;
const zoneOf = (id) => ZONES.find((z) => z.id === id) || null;

const causesOut = () => CAUSES.map(({ id, label, zone }) => ({ id, label, zone }));
const zonesOut = () => ZONES.map(({ id, label }) => ({ id, label }));

// Quatre indices (cinq si une précision est reconnue), dans l'ordre : corps, autour, patient
function make({ cause, zone = "", detail = "", random = Math.random }) {
    const text = plain(detail);
    const chosen = causeOf(cause) || causeOf("other");
    const real = chosen.id === "other" ? CAUSES.find((c) => c.words?.test(text)) || chosen : chosen;
    const place = real.zone ? zoneOf(zone) || ZONES.find((z) => z.words.test(text)) || null : null;
    const pick = (list, n) => {
        const left = [...list];
        const out = [];
        while (out.length < n && left.length) out.push(...left.splice(Math.floor(random() * left.length), 1));
        return out;
    };
    const fill = (s) => s.replace("{z}", place ? ` ${place.at}` : "");
    const fine = DETAILS.find((d) => (!d.causes || d.causes.includes(real.id)) && d.words.test(text));
    // L'endroit touché doit toujours se lire dans au moins un indice
    const zoned = place ? pick(real.body.filter((s) => s.includes("{z}")), 1) : [];
    const body = [...zoned, ...pick(real.body.filter((s) => !zoned.includes(s)), 2 - zoned.length)];
    return [
        ...body.map((s) => ({ kind: "body", text: fill(s) })),
        ...(fine ? [{ kind: "detail", text: fine.clue }] : []),
        ...pick(real.scene, 1).map((s) => ({ kind: "scene", text: fill(s) })),
        ...pick(real.says, 1).map((s) => ({ kind: "says", text: fill(s) }))
    ];
}

module.exports = { CAUSES, ZONES, DETAILS, causeOf, zoneOf, causesOut, zonesOut, make };
