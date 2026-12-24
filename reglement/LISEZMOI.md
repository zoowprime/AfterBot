# Règlement du serveur

Tout le texte est dans `reglement.json`. Au démarrage, le bot le publie dans le salon du règlement
(`CHANNEL_RULES_ID`) : un message d'accueil avec le sommaire, puis un message par chapitre.

## Changer une règle

Modifie `reglement.json`, puis fusionne. Au redémarrage, le bot **corrige les messages déjà en place** :
pas de doublon, pas de notification. Seuls les chapitres modifiés sont touchés. Si un chapitre est ajouté,
retiré ou déplacé, tout le règlement est republié dans le bon ordre.

- Les numéros (1.1, 1.2…) sont ajoutés tout seuls.
- `id` : un mot en minuscules, différent pour chaque chapitre.
- `fond` : numéro du fond du panel, de 1 à 6. `couleur` : couleur de la barre et du néon.
- `**mot**` met en gras, `\n` va à la ligne.
- 10 chapitres au plus, 3 500 caractères au plus par chapitre.

`npm test` vérifie le fichier. L'image animée de l'accueil se refabrique avec
`node scripts/bannieres-animees.js reglement` (à relancer si `titre` ou `phrase` de l'accueil change).
