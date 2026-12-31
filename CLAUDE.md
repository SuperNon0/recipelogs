# RecipeLog

## Journal des versions

Numéro de version : `V<majeur>.<mineur>.<PR>`, par exemple V2.3.88. Le dernier nombre est celui de
la dernière PR fusionnée, ajouté tout seul au build (`src/lib/version.ts`) : rien à écrire.

La page « Version et nouveautés » (Réglages) lit `src/lib/changelog.ts`, qui est écrit à la main.
Chaque PR qui change quelque chose de visible pour l'utilisateur doit y ajouter une ligne. Règle de Noë :

- **ajout** (une nouvelle fonction, même petite) = **mise à jour** : nouvelle entrée en tête de
  `CHANGELOG` avec la version mineure suivante (ex. V2.4 → V2.5), la date du jour, un titre, un
  `summary` (une ou deux phrases qui résument ce qui a été ajouté) et les `features`. Plusieurs PR
  d'ajout livrées ensemble partagent la même entrée ;
- **correction** d'un problème = PR classique : une ligne dans `fixes` de l'entrée en tête, sans
  changer de version (seul le dernier nombre, celui de la PR, bouge) ;
- le premier chiffre (V3) ne change que si Noë le demande ;
- en français simple, du point de vue de l'utilisateur (`summary`, `features`, `fixes`, `migrations`).

La même page affiche aussi automatiquement les dernières PR fusionnées : `next.config.ts` les lit
dans `git log` au build (`src/lib/pr-log.ts`). Un titre de PR clair en français y apparaît tel quel.

## Branches

- `beta-instance` : l'appli des clients de la plateforme, en bêta (le site de Noë). Toute PR sur l'appli
  part de là. Quand Noë dit « passe la bêta en stable », elle est fusionnée dans `instance`.
- `instance` : l'appli des clients (canal Standard). Chaque client est ensuite mis à jour depuis le panel.
- `plateforme` : la machine (panel admin, passerelle, connexion, sauvegardes, scripts). Une
  fonction qui touche aux deux (ex. modules, IA) = une PR sur `beta-instance` + une sur `plateforme`.
- `site-vitrine` : le site vitrine (recipelog.cc).
- `hub` : la version de RecipeLog branchée au hub de Noë (recipelog.super-nono.cc, section « Version du hub »). Elle ne
  dépend jamais de la plateforme, et rien n'en repart vers les autres branches sans que Noë le demande.
- `main` et `stable` : les anciens sites installés dans des conteneurs LXC (section suivante).

Règles d'interface (appli et panel) : une fenêtre ne se ferme qu'avec sa croix (jamais par un clic à
côté ni par Échap) ; chaque nouvelle fonction a son aide « ? » ; une confirmation passe par
`demander()` (`src/components/ui/demander.tsx`), jamais par `confirm()` ou `alert()` du navigateur.

## Version du hub (branche `hub`)

Elle suit la charte des sites de Noë : dépôt SuperNon0/site, `passerelle/charte/` (`CLAUDE-charte.md` pour les règles,
`VERIFICATION.md` à passer avant de livrer). Ce qui est décidé et comment c'est fait : `docs/IDEES.md`.

- `hub/passerelle-kit.ts` et `hub/passerelle-auth.ts` sont des copies du kit, remplacées par l'agent : ne jamais les
  modifier. Une chose commune se change dans le hub.
- La barre, le menu, les couleurs, les animations et la page Paramètres viennent du hub (`/commun/v1/`). RecipeLog n'écrit
  que le contenu de ses pages : jamais une règle CSS sur une classe du hub seule (`.tabbar`, `.btn`, `.feuille`…), jamais un
  de ses jetons redéfini, aucun `backdrop-filter`, aucune animation maison, jamais de vert.
- Les pages prennent toute la largeur de l'écran : pas de largeur maximale.
- Pages et réglages se déclarent dans `hub/serveur.ts` (`kit.menu`, `SECTIONS`). Ce qui touche à Claude ou à
  l'administration est réservé aux admins du hub, côté serveur aussi (`src/lib/auth/viewer.ts`).
- Next.js n'écoute que la façade (`hub/serveur.ts`), qui vérifie la Passerelle : jamais affaiblir ce contrôle, ni ajouter un
  chemin public sans raison. Pas de compte ni de mot de passe dans le site.
- Aucune clé d'IA dans le site : l'IA passe par `kit.ia`. Une panne va dans le journal du hub par `signalerErreur()`.
- Un changement visible : une entrée en tête de `nouveautes.json` (X.Y.Z : +0.1.0 pour un ajout, +0.0.1 pour une
  correction, avec `corrections`), en plus de `src/lib/changelog.ts`.

## Mise à jour du serveur (sites LXC, branches main et stable)

Le bouton « Mettre à jour le site » (`deploy/proxmox/deploy.sh`) télécharge le site déjà construit par
GitHub Actions (`.github/workflows/server-build.yml`, release `server-builds`) au lieu de le construire
sur le serveur, très lent. Ce workflow doit donc rester vert sur `main` : s'il échoue, le serveur
reconstruit tout lui-même (15 min et plus).

## Modules (options d'un site)

Tout ce qui concerne un module est écrit une seule fois, dans sa fiche (`src/lib/fiches.ts`) : nom, aide,
pages, droits, outils de Claude, limites, et de quoi il a besoin. Les menus, les serrures et le panel en
découlent.

- nouvelle page, action, fichier ou outil Claude d'un module : l'ajouter à sa fiche, et donner le module à la
  garde (`requireAccess("…", "module")`, `apiDenied`, `requireModule`) ;
- l'accueil ne connaît aucun module : chacun y ajoute sa case et son bouton dans
  `src/components/accueil/cases.tsx`. Les recettes sont un module comme un autre, donc rien ne doit supposer
  qu'elles sont là ;
- après un changement des fiches : `pnpm fiches` (écrit `plateforme/panel/fiches.json`, la copie lue par le panel) ;
- `pnpm build` puis `pnpm robot` éteint chaque module à son tour, ouvre toutes les pages et essaie ce qui est
  interdit (base jetable sur la machine). GitHub le fait à chaque PR : si quelque chose fuit, l'image n'est pas publiée.
