# Règlement du serveur

Chaque fichier `NN-nom.md` de ce dossier est **un message** dans le salon du règlement, dans l'ordre des numéros.
Au démarrage, le bot publie tout, puis tient les messages à jour.

## Changer le texte

Modifie le fichier, puis fusionne. Au redémarrage, le bot **corrige les messages déjà en place** : pas de doublon,
pas de notification. Si un fichier est ajouté, retiré ou déplacé, tout le règlement est republié dans le bon ordre.

Le texte s'écrit comme sur Discord (`**gras**`, `### titre`, `- liste`, `> citation`).
Une ligne `***` trace un trait de séparation. 3 800 caractères au plus par fichier.

## L'en-tête (entre les deux `---`)

- `couleur` : la barre sur le côté, ex. `#4BE31B`.
- `titre` : écrit en grand sur le bandeau (ou description de l'image).
- `image` : une image du dossier `images/`. **Ou bien** `fond` (1 à 6, les fonds du panel) et `etiquette` : le bot dessine le bandeau.
- `bouton` (facultatif) : un emoji, un espace, puis le texte du bouton dans le sommaire (34 caractères au plus).
- `sommaire: oui` : ce message porte les boutons vers les messages qui le suivent, jusqu'au sommaire suivant (15 au plus).
- `retour: oui` : ce message porte les boutons « Retour au sommaire » (le dernier au-dessus) et « Une question ? ».

`npm test` vérifie tous les fichiers. L'image animée de la vision se refabrique avec
`node scripts/bannieres-animees.js reglement`. Le salon se change avec `CHANNEL_RULES_ID`.
