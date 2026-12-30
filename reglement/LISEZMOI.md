# Règlement du serveur

Chaque fichier `N-nom.md` de ce dossier est **une catégorie** du wiki du panel, dans l'ordre des numéros.
Modifie le texte, puis fusionne : le wiki est à jour dès que le bot a redémarré.
Le règlement n'est plus publié sur Discord : un seul message du bot renvoie vers le wiki (`src/rules/retire.js`).

Ne renomme pas un fichier : le panel s'en sert pour l'image de la catégorie.

## Écrire le texte

Il s'écrit comme sur Discord (`**gras**`, `### titre`, `- liste`, `> citation`). En plus :

- `!! phrase` : la phrase s'affiche dans un encadré rouge.
- `***` seul sur une ligne : un trait de séparation.

## Les articles d'une catégorie

Une catégorie contient plusieurs articles. Chacun commence par un en-tête entre deux lignes `---` :

- `post` et `couleur` (premier en-tête seulement) : le nom de la catégorie (`🚔・Règlement police`) et sa couleur.
- `titre` : le titre de l'article.
- `etiquette` : le petit texte au-dessus du titre, ex. `POLICE 1`.
- `bouton` : un emoji, un espace, puis le nom court dans le sommaire (34 caractères au plus).

`fond`, `image`, `sommaire`, `retour`, `posts` et `ticket` servaient aux posts Discord : ils ne changent plus rien.
`npm test` vérifie tous les fichiers.
