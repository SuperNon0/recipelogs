# RecipeLog, version du hub : décisions et idées

Cette branche (`hub`) est une version de RecipeLog branchée à la Passerelle de super-nono.cc (le hub de Noë),
à côté de la plateforme multi-clients, qui ne bouge pas (`beta-instance`, `instance`, `plateforme`).

## Décidé avec Noë

- 30/12/2026 : la plateforme reste telle quelle ; une version à part, sur sa propre branche `hub`, partie de
  V3.3 (`beta-instance`), vit dans le hub avec les fonctions du hub. But : héberger le site de Noë lui-même,
  il n'y a pas encore de client qui ait besoin de la plateforme.
- Qui l'utilise : **Noë seul** (`identite: "seul"`). Pas de comptes ni de rôles dans le site : c'est le hub
  (Authentik) qui dit qui entre.
- Claude : RecipeLog garde **son connecteur à lui** (une centaine d'outils), avec son propre guichet OAuth,
  sur `/api/mcp`. Seule une personne admin du hub peut cliquer « Autoriser ».
- Données : copie une fois des recettes, fournisseurs et factures du site noe, quand l'appli sera prête.
- IA des factures et mercuriales : par le hub (`kit.ia`, `src/lib/ia/hub.ts`) : PDF numérique en texte, scan en photos, document trop long gardé pour Claude.
- Adresse : **`recipelog.super-nono.cc`** (choisie par Noë le 30/12). Ne pas toucher à
  `recipe.super-nono.cc` tant que Noë n'a rien dit.

## Comment c'est fait

- `hub/serveur.ts` : la façade (Express + kit Node du hub). Elle lance Next.js sur 127.0.0.1 et lui passe
  tout, avec la personne vérifiée (`src/lib/auth/hub.ts`, mode `RECIPELOG_AUTH_MODE=hub`).
- `hub/passerelle-kit.ts`, `hub/passerelle-auth.ts` : copies du kit du hub, remplacées par l'agent à chaque
  mise à jour. Ne jamais les modifier ici.
- `passerelle.json` : installation (`hub/installer.sh`), santé, sauvegarde (base copiée par
  `hub/sauver-base.sh` dans `data/base/`, photos dans `data/uploads/`).
- `nouveautes.json` : versions X.Y.Z du hub (3.4.0 pour ce passage, à la suite de V3.3). `src/lib/changelog.ts` reste
  pour la plateforme.

## Étapes

1. ✓ Connexion par le hub, façade, installation par l'agent, statut, Quoi de neuf. (3.4.0)
2. ✓ Barre et Paramètres dessinés par le hub sur toutes les pages (charte 24 et 3).
3. ✓ IA du hub pour les factures, Mes données. Pas fait : l'outil Claude commun « site » (RecipeLog garde `etat_du_site`).
4. ✓ Installation en une commande dans le shell de Proxmox (`deploy/hub/proxmox.sh`), copie des données de noe comprise.
5. Vérification complète, relecture du script par le projet Hub, puis installation par Noë.

## Idées pour plus tard

- Alertes du robot CookLog, par le hub et BotPanel : le détail vient du projet Hub, à coder quand Noë a confirmé.
- Outil Claude commun « site » (état, journal, vérifier).
