import type { Permission } from "@/lib/auth/permissions";

/**
 * Une fiche par module en option : le seul endroit qui dit tout d'un module. Les pages, les
 * droits, les outils Claude, les limites et la liste du panel sont fabriqués à partir de là
 * (src/lib/modules.ts, plateforme/panel/fiches.json).
 *
 * Ajouter un module :
 *   1. une fiche ici (elle reste éteinte chez tout le monde tant qu'aucune formule ne la contient) ;
 *   2. son nom dans la garde de ses actions et de ses fichiers : requireAccess("…", "ma-cle") ;
 *   3. « pnpm fiches » pour la liste du panel.
 * tests/serrures.test.ts et scripts/robot-modules.mjs vérifient le reste.
 *
 * Une page ou un outil écrit dans deux fiches marche tant que l'une des deux est allumée.
 */
export type FicheLimite = {
  cle: string;
  nom: string;
  /** « nombre » : entier, absent = pas de limite ; « case » : oui ou non. */
  type: "nombre" | "case";
  unite?: string;
  max?: number;
  /** Absente = le nombre par défaut réglé dans le panel (et non « pas de limite »), 0 = rien du tout. */
  defaut?: true;
  aide: string;
};

export type Fiche = {
  cle: string;
  nom: string;
  groupe: string;
  /** Ce que c'est, dit au client dans sa page « Mon offre ». */
  phrase: string;
  /** Texte du « ? » dans le panel. */
  aide: string;
  /** Modules nécessaires : si l'un d'eux est éteint, celui-ci l'est aussi. */
  besoins?: readonly string[];
  /** Au moins un de ces modules doit être allumé. */
  unSuffit?: readonly string[];
  /**
   * Module détaché d'un autre (« * » : du site entier, il était toujours là). Ceux qui avaient
   * l'autre le gardent : ce n'est pas une nouveauté, juste un morceau qui a maintenant son bouton.
   */
  avant?: string;
  /** Débuts d'adresse (pages et fichiers) ; « * » remplace un morceau d'adresse. */
  pages?: readonly string[];
  /** Permissions qui n'ont plus de sens sans lui : personne ne les a quand il est éteint. */
  permissions?: readonly Permission[];
  /** Outils Claude (MCP). */
  outils?: readonly string[];
  limites?: readonly FicheLimite[];
};

export const FICHES = [
  {
    cle: "recettes",
    nom: "Recettes",
    groupe: "Recettes",
    phrase: "Tes recettes, sous-recettes, dossiers et ingrédients, avec les allergènes et le PDF.",
    aide: "Les recettes, sous-recettes, dossiers, catégories, ingrédients, favoris, allergènes et le PDF d'une recette. Éteint : tout ce qui part des recettes s'éteint aussi (cahiers, courses, production, coût de revient…). Rien n'est effacé, et le responsable peut toujours exporter ses recettes.",
    avant: "*",
    pages: ["/recipes", "/favorites", "/settings/folders", "/settings/categories", "/settings/ingredients", "/api/recipes", "/api/ingredient-bases"],
    permissions: ["recipes.edit", "recipes.delete", "organize.edit", "pdf.export"],
    outils: [
      "chercher_recettes",
      "recherche_complete",
      "lire_recette",
      "creer_recette",
      "modifier_recette",
      "supprimer_recette",
      "dupliquer_recette",
      "mettre_en_favori",
      "ajouter_commentaire",
      "ajouter_ingredients",
      "ajuster_quantites_recette",
      "adapter_au_moule",
      "ajouter_sous_recette",
      "retirer_sous_recette",
      "exporter_recettes_json",
      "lister_ingredients",
      "recettes_d_un_ingredient",
      "renommer_ingredient",
      "fusionner_ingredients",
      "classer_ingredients",
      "ingredients_a_ranger",
      "regler_fiches_ingredients",
      "supprimer_ingredient_inutilise",
      "lister_dossiers_et_categories",
      "enregistrer_dossier_ou_categorie",
      "supprimer_dossier_ou_categorie",
      "ranger_recettes_dans_dossier",
      "categoriser_recettes",
    ],
    limites: [
      { cle: "recettes", type: "nombre", nom: "Recettes au plus", unite: "recettes", max: 1_000_000, aide: "Nombre de recettes (variantes et sous-recettes comprises). Atteint : il ne peut plus en créer, mais garde et modifie les siennes." },
    ],
  },
  {
    cle: "variantes",
    nom: "Variantes et comparaison",
    groupe: "Recettes",
    phrase: "Plusieurs versions d'une même recette, et deux recettes comparées côte à côte.",
    aide: "Plusieurs versions d'une même recette, rangées sous elle, et la comparaison de deux recettes côte à côte. Éteint : les variantes déjà faites restent, comme des recettes ordinaires.",
    avant: "recettes",
    besoins: ["recettes"],
    pages: ["/recipes/*/compare"],
    outils: ["voir_variantes", "creer_variante", "relier_variante", "gerer_variante", "comparer_recettes"],
  },
  {
    cle: "labo",
    nom: "Mode labo",
    groupe: "Recettes",
    phrase: "La recette en grand sur le plan de travail, avec les pesées à cocher et les minuteurs.",
    aide: "La recette en grand sur la table de travail : écran qui reste allumé, pesées à cocher et minuteurs. Éteint : le bouton « Mode labo » disparaît de la recette.",
    avant: "recettes",
    besoins: ["recettes"],
  },
  {
    cle: "historique",
    nom: "Historique",
    groupe: "Recettes",
    phrase: "Les dernières recettes que tu as ouvertes.",
    aide: "Les dernières recettes ouvertes, pour retrouver celle dont on a oublié le nom. Éteint : l'accueil montre les dernières recettes modifiées à la place.",
    avant: "recettes",
    besoins: ["recettes"],
    pages: ["/history"],
  },
  {
    cle: "imports",
    nom: "Imports",
    groupe: "Recettes",
    phrase: "Des recettes venues de Recipe Keeper, d'un fichier, d'une vidéo ou d'une page web.",
    aide: "Faire entrer des recettes venues d'ailleurs : Recipe Keeper, fichier JSON, vidéos et pages web lues par Claude. L'export n'est pas une option : le responsable peut toujours sortir ses recettes.",
    besoins: ["recettes"],
    pages: ["/settings/import-recipekeeper", "/settings/import-json", "/settings/import-video"],
    permissions: ["import.run"],
    outils: ["importer_recettes_json", "lire_video"],
    limites: [
      { cle: "videosMois", type: "nombre", nom: "Liens lus par mois", unite: "liens", max: 100_000, aide: "Nombre de vidéos et de pages de recette que Claude peut lire par mois pour ce client." },
    ],
  },
  {
    cle: "cooklog",
    nom: "CookLog (robot cuiseur)",
    groupe: "Recettes",
    phrase: "Les recettes du robot Monsieur Cuisine, avec un programme dans chaque étape, et sa télécommande.",
    aide: "Pour un robot Monsieur Cuisine Smart équipé de l'appli CookLog. Allumé : un dossier « CookLog » apparaît dans les recettes ; ses recettes ont un éditeur d'étapes en blocs, avec les programmes du robot et leurs limites, et une page Paramètres → CookLog. Éteint : le dossier et ses recettes restent, comme des recettes ordinaires, et le robot ne reçoit plus rien.",
    besoins: ["recettes"],
    pages: ["/settings/cooklog", "/cooklog", "/api/cooklog"],
    permissions: ["cooklog.manage"],
    outils: ["lire_etapes_cooklog", "ecrire_etapes_cooklog"],
  },
  {
    cle: "cahiers",
    nom: "Cahiers de recettes",
    groupe: "Organisation",
    phrase: "Plusieurs recettes réunies dans un beau PDF à imprimer.",
    aide: "Plusieurs recettes rassemblées dans un beau PDF à imprimer.",
    besoins: ["recettes"],
    pages: ["/cookbooks", "/api/cookbooks"],
    permissions: ["cookbooks.edit"],
    outils: ["lister_cahiers", "voir_cahier", "creer_cahier", "ajouter_recettes_cahier", "ajouter_chapitre_cahier", "retirer_recette_cahier", "supprimer_cahier"],
    limites: [{ cle: "cahiers", type: "nombre", nom: "Cahiers au plus", unite: "cahiers", max: 100_000, aide: "Nombre de cahiers de recettes." }],
  },
  {
    cle: "themes",
    nom: "Thèmes PDF personnalisés",
    groupe: "Organisation",
    phrase: "Tes couleurs, tes polices et ta mise en page pour les PDF.",
    aide: "Créer ses propres thèmes (couleurs, polices, mise en page) pour les PDF. Éteint : la page Thèmes PDF disparaît, les PDF gardent les thèmes déjà faits.",
    besoins: ["recettes"],
    pages: ["/settings/themes", "/api/pdf-preview"],
    limites: [
      { cle: "themes", type: "nombre", nom: "Thèmes au plus", unite: "thèmes", max: 1000, aide: "Nombre de thèmes PDF qu'il peut créer, en plus du thème de base." },
      { cle: "marquePdf", type: "case", nom: "« Fait avec RecipeLog » en bas des PDF", aide: "Ajoute une petite ligne « Fait avec RecipeLog » en bas de chaque page des PDF. Utile pour un essai ou une petite formule." },
    ],
  },
  {
    cle: "courses",
    nom: "Listes de courses",
    groupe: "Organisation",
    phrase: "Les courses calculées à partir de tes recettes et de tes cahiers.",
    aide: "Les listes de courses faites à partir des recettes et des cahiers.",
    besoins: ["recettes"],
    pages: ["/shopping"],
    permissions: ["shopping.edit"],
    outils: [
      "lister_listes_courses",
      "voir_liste_courses",
      "creer_liste_courses",
      "ajouter_recette_a_liste",
      "retirer_recette_de_liste",
      "ajouter_article_liste",
      "cocher_articles",
      "ranger_liste_courses",
      "supprimer_liste_courses",
    ],
  },
  {
    cle: "production",
    nom: "Production",
    groupe: "Organisation",
    phrase: "Ce qu'il y a à produire, les quantités et la fiche à imprimer.",
    aide: "La page Production : ce qu'il y a à faire, les quantités et la fiche de production à imprimer.",
    besoins: ["recettes"],
    pages: ["/production", "/recipes/*/production"],
    permissions: ["production.edit"],
    outils: ["voir_fiche_production", "ajouter_a_production", "modifier_production", "retirer_de_production"],
  },
  {
    cle: "cout",
    nom: "Coût de revient",
    groupe: "Prix et marges",
    phrase: "Ce que coûte chaque recette, et le prix de vente conseillé.",
    aide: "Le prix d'achat des ingrédients, le coût de chaque recette et le prix de vente conseillé. Avec Fournisseurs, les prix suivent les factures ; sans, le client les tape à la main.",
    avant: "fournisseurs",
    besoins: ["recettes"],
    pages: ["/settings/ingredients/prix"],
    permissions: ["costs.view", "costs.edit"],
  },
  {
    cle: "ventes",
    nom: "Produits vendus et marges",
    groupe: "Prix et marges",
    phrase: "Le prix de vente, la TVA et la marge de chaque produit.",
    aide: "Le prix de vente, la TVA et la marge de chaque recette, et la page Produits vendus.",
    besoins: ["cout"],
    pages: ["/produits-vendus"],
    outils: ["produits_vendus"],
  },
  {
    cle: "fournisseurs",
    nom: "Fournisseurs",
    groupe: "Achats",
    phrase: "Tes fournisseurs, leurs produits et l'historique des prix.",
    aide: "Les fournisseurs, leurs produits et l'historique des prix. Éteint : Factures, Mercuriales et Commandes s'éteignent aussi, et les prix des ingrédients se tapent à la main.",
    pages: ["/fournisseurs"],
    permissions: ["costs.view", "costs.edit"],
    outils: [
      "comparer_prix_fournisseurs",
      "voir_fournisseur",
      "historique_prix",
      "ranger_produits",
      "relier_produit_ingredient",
      "creer_fournisseur",
      "modifier_fournisseur",
      "supprimer_fournisseur",
      "ajouter_produit_fournisseur",
      "modifier_produit_fournisseur",
      "supprimer_produit_fournisseur",
      "ajouter_prix",
      "corriger_prix",
      "supprimer_prix",
      "regrouper_produits",
      "fusionner_produits",
    ],
  },
  {
    cle: "factures",
    nom: "Factures",
    groupe: "Achats",
    phrase: "Les factures en photo, en PDF ou à la main, et les prix payés suivis tout seuls.",
    aide: "Enregistrer les factures (photo, PDF ou à la main) et suivre les prix payés.",
    besoins: ["fournisseurs"],
    pages: ["/factures", "/api/factures", "/api/factures/a-traiter", "/settings/ia"],
    outils: [
      "enregistrer_facture",
      "lister_factures_a_traiter",
      "voir_facture_a_traiter",
      "supprimer_facture_a_traiter",
      "joindre_fichier_facture",
      "lister_factures",
      "voir_facture",
      "supprimer_facture",
      "modifier_facture",
    ],
    limites: [
      { cle: "facturesAttente", type: "nombre", nom: "Documents en attente", unite: "documents", max: 10_000, defaut: true, aide: "Factures et mercuriales prises en photo qui peuvent attendre d'être lues en même temps." },
      { cle: "facturesPages", type: "nombre", nom: "Pages par facture", unite: "pages", max: 20, defaut: true, aide: "Nombre de photos par facture, 20 au plus." },
    ],
  },
  {
    cle: "mercuriales",
    nom: "Mercuriales",
    groupe: "Achats",
    phrase: "Les listes de prix de tes fournisseurs, lues et rangées.",
    aide: "Importer les mercuriales (listes de prix) des fournisseurs.",
    besoins: ["fournisseurs"],
    pages: ["/api/factures/a-traiter", "/settings/ia"],
    outils: ["enregistrer_mercuriale", "lister_factures_a_traiter", "voir_facture_a_traiter", "supprimer_facture_a_traiter"],
    limites: [{ cle: "mercurialePages", type: "nombre", nom: "Pages par mercuriale", unite: "pages", max: 50, aide: "Nombre de photos (pages) d'une mercuriale scannée. 50 au plus." }],
  },
  {
    cle: "commandes",
    nom: "Commandes fournisseurs",
    groupe: "Achats",
    phrase: "Une commande en quelques touches, l'historique et les rappels du jour.",
    aide: "Préparer un bon de commande, avec l'historique et les rappels « À commander aujourd'hui ».",
    besoins: ["fournisseurs"],
    pages: ["/fournisseurs/commandes", "/fournisseurs/*/commande", "/api/commandes"],
    outils: ["passer_commande", "lister_commandes", "a_commander_aujourd_hui", "voir_commande", "supprimer_commande"],
  },
  {
    cle: "utilisateurs",
    nom: "Équipe",
    groupe: "En plus",
    phrase: "Un compte pour chaque personne de ton équipe.",
    aide: "Plusieurs comptes : le responsable invite son équipe. Éteint : seul le responsable se connecte (les comptes déjà là restent, mais ne peuvent plus être gérés).",
    pages: ["/settings/comptes"],
    permissions: ["accounts.manage"],
    limites: [{ cle: "comptes", type: "nombre", nom: "Comptes au plus", unite: "comptes", max: 10_000, aide: "Combien de personnes peuvent se connecter, le responsable compris. Baisser ce nombre ne retire personne : il ne pourra juste plus inviter." }],
  },
  {
    cle: "roles",
    nom: "Rôles personnalisés",
    groupe: "En plus",
    phrase: "Tes propres rôles (Apprenti, Chef…), et ce que chacun peut voir et faire.",
    aide: "Créer ses propres rôles (Apprenti, Chef…) en cochant ce que chacun peut faire et voir. Éteint : il ne reste qu'Administrateur et Membre.",
    besoins: ["utilisateurs"],
    limites: [{ cle: "roles", type: "nombre", nom: "Rôles au plus", unite: "rôles", max: 1000, aide: "Nombre de rôles qu'il peut créer, en plus d'Administrateur." }],
  },
  {
    cle: "ia",
    nom: "Lecture par IA",
    groupe: "En plus",
    phrase: "Tes factures et tes mercuriales lues toutes seules par l'IA de RecipeLog.",
    aide: "Les factures et les mercuriales sont lues toutes seules par l'IA de la plateforme. Chaque lecture te coûte un peu. Éteint : il les remplit à la main, ou avec Claude s'il l'a.",
    unSuffit: ["factures", "mercuriales"],
    limites: [{ cle: "lectures", type: "nombre", nom: "Lectures par mois", unite: "lectures", max: 100_000, defaut: true, aide: "Factures et mercuriales lues par l'IA de la plateforme chaque mois." }],
  },
  {
    cle: "mcp",
    nom: "Claude",
    groupe: "En plus",
    phrase: "Claude branché sur ton RecipeLog, avec ton propre abonnement Claude.",
    aide: "Le client branche Claude sur son RecipeLog avec son propre abonnement. Claude ne voit que les modules allumés.",
    pages: ["/settings/mcp", "/api/mcp"],
    permissions: ["mcp.manage"],
    limites: [{ cle: "mcpCle", type: "case", nom: "Clé secrète", aide: "Ancienne façon de brancher Claude : une clé à copier (utile pour Claude Code). Décoché : Claude se branche seulement avec un compte du client." }],
  },
] as const satisfies readonly Fiche[];

/** Limites du site entier, qui ne dépendent d'aucun module. */
export const LIMITES_SITE = [
  { cle: "fichiersMo", type: "nombre", nom: "Place pour les fichiers", unite: "Mo", max: 10_000_000, aide: "Place pour les factures, mercuriales et photos (1 024 Mo = 1 Go). Pleine : il ne peut plus en envoyer, sans rien perdre." },
] as const satisfies readonly FicheLimite[];

/** Ordre des groupes dans le panel. */
export const GROUPES = ["Recettes", "Organisation", "Prix et marges", "Achats", "En plus"] as const;
