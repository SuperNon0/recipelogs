/**
 * Ce que RecipeLog ajoute à la barre du hub, comme dans l'ancien menu de gauche (beta-instance) :
 * les dossiers avec leur couleur et leur nombre de recettes, et la recherche (Ctrl K, « Rechercher… »).
 *
 * Utilisé par les pages de RecipeLog (components/hub/Commun.tsx) et par la page Paramètres, dessinée par le hub
 * (hub/serveur.ts), qui lit /api/hub/barre. Rien ici ne touche à la base : on reçoit les nombres déjà lus.
 */
import type { NavCounts } from "@/lib/navCounts";

/** Un lien de Commun.groupe() (interface commune du hub). */
export type LienBarre = { nom: string; adresse: string; icone?: string; page?: string; pastille?: number };

/** Un résultat de la recherche du hub (Encre.recherche.chercher). */
export type TrouveHub = { groupe: string; iconeGroupe?: string; titre: string; sous?: string; icone?: string; href: string };

/** Un raccourci de la recherche du hub (Encre.recherche.raccourcis) : les « Actions » de l'ancienne recherche. */
export type RaccourciHub = { titre: string; sous?: string; icone: string; mots?: string; href: string };

export const GROUPE_DOSSIERS = "Dossiers";
export const OPTIONS_DOSSIERS = { bouton: { attribut: "data-nouveau-dossier", titre: "Nouveau dossier" }, vide: "Aucun dossier" };
/** Où mène le « + » des dossiers : la fenêtre « Nouveau dossier » s'ouvre toute seule. */
export const ADRESSE_NOUVEAU_DOSSIER = "/settings/folders?nouveau=1";

/** Les dossiers du menu de gauche, puis « Sans dossier » s'il en reste. */
export function liensDossiers(n: Pick<NavCounts, "folders" | "noFolder">): LienBarre[] {
  return [
    ...n.folders.map((d) => ({ nom: d.name, adresse: `/recipes?folder=${d.id}`, icone: "dot", page: `dossier-${d.id}`, pastille: d.count })),
    ...(n.noFolder > 0 ? [{ nom: "Sans dossier", adresse: "/recipes?folder=none", icone: "dot", page: "dossier-none", pastille: n.noFolder }] : []),
  ];
}

/** Une couleur sûre à écrire dans une feuille de style (#rgb, #rrggbb, #rrggbbaa), sinon rien. */
const couleurSure = (c: string) => (/^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(c.trim()) ? c.trim() : null);

/**
 * La pastille de couleur de chaque dossier, comme l'ancien menu (un rond de 9 px) : dans le menu de gauche, et dans la
 * feuille « Plus » du téléphone. Le hub dessine l'icône « dot » ; on lui donne la couleur du dossier.
 */
export function styleCouleursDossiers(folders: Pick<NavCounts["folders"][number], "id" | "color">[]): string {
  const regles = [
    // Le rond de l'icône « dot » est petit (rayon 3 sur 24) : agrandi à la taille de l'ancien.
    `.side .side-it[data-page^="dossier-"]>svg.i:first-child{transform:scale(2)}`,
    `.side .side-it[data-page="dossier-none"]>svg.i:first-child,.side .side-it.on[data-page="dossier-none"]>svg.i:first-child{color:var(--line2)}`,
  ];
  for (const f of folders) {
    const c = couleurSure(f.color);
    if (!c || !Number.isInteger(f.id)) continue;
    regles.push(
      `.side .side-it[data-page="dossier-${f.id}"]>svg.i:first-child,.side .side-it.on[data-page="dossier-${f.id}"]>svg.i:first-child,` +
        `a.li[href="/recipes?folder=${f.id}"] .li-ic svg.i{color:${c}}`,
    );
  }
  return regles.join("\n");
}

/** Les « Actions » de l'ancienne recherche (Ctrl K), dans la recherche du hub. */
export const RACCOURCIS_RECHERCHE: RaccourciHub[] = [
  { titre: "Nouvelle recette", icone: "plus", href: "/recipes/new", mots: "créer ajouter" },
  { titre: "Toutes les recettes", icone: "bookmark", href: "/recipes" },
  { titre: "Favoris", icone: "star", href: "/favorites" },
  { titre: "Historique", sous: "Recettes ouvertes", icone: "clock", href: "/history" },
  { titre: "Nouveau cahier", icone: "layers", href: "/cookbooks/new", mots: "créer" },
  { titre: "Nouvelle liste de courses", icone: "listplus", href: "/shopping/new", mots: "créer courses" },
  { titre: "Fiche de production", icone: "checks", href: "/production" },
  { titre: "Prix fournisseurs", icone: "chart", href: "/fournisseurs" },
  { titre: "Factures", icone: "ticket", href: "/factures" },
  { titre: "Commandes fournisseurs", icone: "mail", href: "/fournisseurs/commandes" },
  { titre: "Thèmes PDF", icone: "palette", href: "/settings/themes" },
];

/** Ce que renvoie /api/search (la recherche globale de RecipeLog). */
export type ResultatsRecherche = {
  recipes: { id: number; name: string; folder: string | null; color: string | null }[];
  folders: { id: number; name: string; color: string; count: number }[];
  ingredients: { id: number; name: string; uses: number }[];
  cookbooks: { id: number; name: string }[];
  lists: { id: number; name: string }[];
  suppliers: { id: number; name: string }[];
  products: { id: number; name: string; supplierId: number; supplier: string }[];
  withIngredient: { id: number; name: string; detail: string }[];
  inText: { id: number; name: string; where: string; before: string; match: string; after: string }[];
};

const recettes = (n: number) => `${n} recette${n > 1 ? "s" : ""}`;

/** Les résultats de RecipeLog, dans l'ordre de l'ancienne recherche, au format de la recherche du hub. */
export function resultatsPourLeHub(r: ResultatsRecherche, q: string): TrouveHub[] {
  return [
    ...r.recipes.map((x) => ({ groupe: "Recettes", iconeGroupe: "bookmark", titre: x.name, sous: x.folder ?? undefined, icone: "bookmark", href: `/recipes/${x.id}` })),
    ...r.withIngredient.map((x) => ({
      groupe: q.includes("+") ? "Recettes avec tous ces ingrédients" : "Recettes avec cet ingrédient",
      iconeGroupe: "grid", titre: x.name, sous: x.detail, icone: "grid", href: `/recipes/${x.id}`,
    })),
    ...r.inText.map((x) => ({
      groupe: "Trouvé dans le texte", iconeGroupe: "list", titre: x.name, sous: `${x.where} · ${x.before}${x.match}${x.after}`, icone: "list", href: `/recipes/${x.id}`,
    })),
    ...r.folders.map((x) => ({ groupe: "Dossiers", iconeGroupe: "layers", titre: x.name, sous: recettes(x.count), icone: "layers", href: `/recipes?folder=${x.id}` })),
    ...r.ingredients.map((x) => ({ groupe: "Ingrédients", iconeGroupe: "grid", titre: x.name, sous: recettes(x.uses), icone: "grid", href: `/settings/ingredients/${x.id}` })),
    ...r.cookbooks.map((x) => ({ groupe: "Cahiers", iconeGroupe: "layers", titre: x.name, icone: "layers", href: `/cookbooks/${x.id}` })),
    ...r.lists.map((x) => ({ groupe: "Courses", iconeGroupe: "listplus", titre: x.name, icone: "listplus", href: `/shopping/${x.id}` })),
    ...r.suppliers.map((x) => ({ groupe: "Fournisseurs", iconeGroupe: "chart", titre: x.name, icone: "chart", href: `/fournisseurs/${x.id}` })),
    ...r.products.map((x) => ({ groupe: "Produits achetés", iconeGroupe: "ticket", titre: x.name, sous: x.supplier, icone: "ticket", href: `/fournisseurs/${x.supplierId}` })),
  ];
}
