# Lancer et héberger AfterBot + AfterPhone

## En local (sur ton PC)

1. Dans `.env` d'AfterBot, ajoute (modèle complet : `.env.example`) :
   - `CLIENT_SECRET=` → Portail Discord > ton application > **OAuth2** > *Client Secret*
   - `PHONE_URL=http://localhost:5173`
2. Portail Discord > **OAuth2** > *Redirects* : ajoute
   `http://localhost:5173/api/auth/callback`
3. Lance le bot : `npm start` (dans `C:\AfterBot`). Il démarre aussi le serveur du téléphone (port 3001).
4. Lance le téléphone : `npm run dev` (dans `C:\AfterPhone`), puis ouvre http://localhost:5173

Tests de la banque : `npm test` (dans `C:\AfterBot`).

## Qui peut utiliser les commandes

Aucune vérification de rôle dans le code : la visibilité de `/telephone` et `/banque`
se règle dans Discord > Paramètres du serveur > **Intégrations** > AfterBot.
(Par exemple `/telephone` pour le rôle Whitelist, `/banque` pour le rôle Banquier.)

## Parcours d'un joueur

1. Le joueur tape `/telephone prenom:… nom:…` → numéro 555-XXXX + numéro de compte (définitifs).
2. Il ouvre le téléphone et clique **Se connecter avec Discord**.
3. Buckme reste verrouillé jusqu'à `/banque ouvrir-compte @joueur`.
4. L'épargne s'ouvre avec `/banque epargne-ouvrir @joueur`.
5. Argent : `/banque crediter` / `/banque debiter` (joueur ou numéro de compte).
6. Entreprise : `/banque pro-creer nom:… patron:@…` → le patron reçoit le code en MP.
   Code perdu : `/banque pro-code compte:…`.

## Sur Render (en ligne 24h/24)

Deux services :

| Service | Type | Prix |
|---|---|---|
| `afterbot` (bot + serveur) | Web Service **Starter** + disque 1 Go | ~7 $ + 0,25 $ / mois |
| `afterphone` (téléphone) | Static Site | gratuit |

1. Pousse les deux projets sur GitHub (dépôts privés).
2. Render > **New > Blueprint** > choisis le dépôt AfterBot (`render.yaml`), puis la même chose pour AfterPhone.
3. Dans le service `afterbot`, remplis les variables (les mêmes que `.env`) avec
   `PHONE_URL=https://<ton-site-afterphone>.onrender.com`.
4. Si l'adresse du bot n'est pas `https://afterbot.onrender.com`, corrige-la dans `render.yaml` d'AfterPhone.
5. Portail Discord > OAuth2 > Redirects : ajoute `https://<ton-site-afterphone>.onrender.com/api/auth/callback`.
6. Important : n'allume pas le bot en même temps sur ton PC et sur Render (il répondrait deux fois).

La base de données (`/var/data/afterbot.db`) est sur le disque Render : elle survit aux redémarrages.

## Apps entre joueurs (Messages, appels, AirDrop, Snapmatic)

Tout passe par le même serveur, rien à configurer en plus :

- **Temps réel** : chaque téléphone ouvert garde une requête `/api/live` en attente ;
  le serveur y répond dès qu'un message, un appel, un AirDrop ou une activité Snapmatic arrive.
- **Messages** : discussions à deux et groupes, par numéro 555-XXXX (seul le créateur d'un groupe retire quelqu'un).
- **Appels** : la voix passe directement d'un navigateur à l'autre (WebRTC). Le joueur appelé doit avoir
  son téléphone ouvert (sinon « Injoignable » + appel manqué). Le navigateur demande l'accès au micro.
  Sur certains réseaux 4G stricts, la voix peut ne pas passer sans serveur TURN : variables
  `TURN_URLS`, `TURN_USERNAME`, `TURN_CREDENTIAL` (facultatives, service payant ou auto-hébergé).
- **AirDrop** : envoie une fiche contact à un numéro.
- **Snapmatic** : photos/vidéos rangées sur le disque Render (`/var/data/media`, photo max 6 Mo,
  vidéo max 60 Mo / 30 s). Stories et notes effacées après 24 h, instantanés effacés une fois vus.
  Six comptes PNJ (`src/phone/npc.js`) aiment, commentent (selon le sujet de la légende) et suivent les joueurs.
  Pour ajouter des phrases ou un PNJ : compléter les listes de `npc.js`.
- `/reset-telephone` efface aussi les messages, appels, AirDrop et le compte Snapmatic du joueur.

## Patch notes automatiques

Le bot publie les fiches de `patchnotes/` (AfterBot et AfterPhone) dans le salon des patch notes,
au démarrage puis toutes les 5 minutes. Mode d'emploi : `patchnotes/LISEZMOI.md`.
Dans ce salon, le bot a besoin de : voir le salon, lire l'historique, envoyer des messages,
intégrer des liens et joindre des fichiers.
