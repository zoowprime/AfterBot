# Règlement du serveur

Chaque fichier `N-nom.md` de ce dossier est **un post** du forum, dans l'ordre des numéros.
Au démarrage, le bot crée les posts qui manquent et tient les autres à jour.

## Changer le texte

Modifie le fichier, puis fusionne. Au redémarrage, le bot **corrige les messages déjà en place** : pas de doublon.
Ajouter ou retirer un message dans un post est possible aussi. Ne renomme pas un fichier : le bot créerait un nouveau post.

Le texte s'écrit comme sur Discord (`**gras**`, `### titre`, `- liste`, `> citation`). En plus :

- `!! phrase` : la phrase s'affiche **en rouge** dans un cadre. Discord ne montre la couleur que sur ordinateur ;
  sur téléphone, le cadre reste.
- `***` seul sur une ligne : un trait de séparation.

## Les messages d'un post

Un post contient plusieurs messages. Chacun commence par un en-tête entre deux lignes `---` :

- `post` et `couleur` (premier en-tête seulement) : le nom du post et la barre sur le côté.
- `titre` : écrit en grand sur le bandeau (ou description de l'image).
- `etiquette` : le petit texte du bandeau, ex. `POLICE 1`. `fond` (facultatif) : 1 à 6, sinon les fonds du panel alternent.
- `image` : une image du dossier `images/`, à la place du bandeau dessiné par le bot.
- `bouton` : un emoji, un espace, puis le texte du bouton dans le sommaire (34 caractères au plus).
- `sommaire: oui` : ce message porte les boutons vers les messages du post (15 au plus).
- `retour: oui` : ajoute « Retour au sommaire » et un bouton vers les tickets (`ticket` change son texte).
- `posts: oui` : ajoute un bouton vers chacun des autres posts.

3 800 caractères au plus par message. `npm test` vérifie tous les fichiers. L'image animée se refabrique avec
`node scripts/bannieres-animees.js reglement`. Le forum se change avec `CHANNEL_RULES_ID`.
