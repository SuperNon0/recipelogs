import Link from "next/link";
import { ChevronLeft, Plus } from "lucide-react";
import { RecipeFilters } from "@/components/RecipeFilters";
import { AddRecipesToFolderButton } from "@/components/AddRecipesToFolderButton";
import {
  RecipeSelectionProvider,
  RecipeSelectionToggle,
} from "@/components/RecipeSelection";
import { EmptyState } from "@/components/EmptyState";
import { FolderTiles } from "@/components/recipe/FolderTiles";
import { RecipeTable } from "@/components/recipe/RecipeTable";
import { RecipeMenuProvider } from "@/components/recipe/RecipeMenu";
import { Help } from "@/components/ui/Help";
import {
  listAllCategories,
  listAllFolders,
  listAllTags,
  listRecipes,
  listRecipesWithVariants,
  toRecipeRows,
  type RecipeListItem,
} from "@/lib/recipes";
import { listPdfThemes } from "@/lib/pdfThemes";
import { requirePage } from "@/lib/auth/guard";
import { viewerCan } from "@/lib/auth/viewer";
import { moduleActif } from "@/lib/modules";
import { rappelsCommandes } from "@/lib/orderReminders";
import { OrderReminder } from "@/components/suppliers/OrderReminder";

export const dynamic = "force-dynamic";

export default async function HomePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const viewer = await requirePage("read");
  const sp = await searchParams;
  const q = typeof sp.q === "string" ? sp.q : undefined;
  const tag = typeof sp.tag === "string" ? sp.tag : undefined;
  const categoryId = typeof sp.category === "string" ? Number(sp.category) : undefined;
  const folderParam = typeof sp.folder === "string" ? sp.folder : undefined;

  // Dossier ouvert : "none" = sans dossier, "42" = ce dossier, sinon toutes les recettes.
  let folderFilter: number | "none" | undefined = undefined;
  if (folderParam === "none") folderFilter = "none";
  else if (folderParam && /^\d+$/.test(folderParam)) folderFilter = Number(folderParam);

  const hasFilters = !!(q || tag || categoryId);

  const showRecent = folderFilter === undefined && !hasFilters;
  // Rappel « À commander aujourd'hui » : sur l'accueil seulement, pour qui voit les prix fournisseurs.
  const voitRappels = showRecent && viewerCan(viewer, "costs.view") && (await moduleActif("commandes"));
  const [tags, categories, folders, recipesList, themes, recent, rappels] = await Promise.all([
    listAllTags(),
    listAllCategories(),
    listAllFolders(),
    // Sans filtre : chaque variante est rangée sous sa recette d'origine. En recherche : liste à plat.
    hasFilters
      ? listRecipes({ q, tag, categoryId, folderId: folderFilter })
      : listRecipesWithVariants({ folderId: folderFilter }),
    listPdfThemes(),
    showRecent ? listRecipes({ recentlyViewed: 5 }) : [],
    voitRappels ? rappelsCommandes() : null,
  ]);

  const recipes: (RecipeListItem & { variants?: RecipeListItem[] })[] = recipesList;
  const currentFolder =
    typeof folderFilter === "number" ? folders.find((f) => f.id === folderFilter) ?? null : null;
  const inFolder = folderFilter !== undefined;
  const title = folderFilter === "none" ? "Sans dossier" : currentFolder ? currentFolder.name : "Recettes";
  const folderOptions = folders.map((f) => ({ id: f.id, name: f.name, color: f.color }));
  // Sans filtre : on compte les recettes d'origine, et à part toutes les variantes montrées.
  const variantCount = hasFilters ? 0 : recipes.reduce((n, r) => n + (r.variants?.length ?? 0) + (r.variantOf != null ? 1 : 0), 0);
  const recipeCount = hasFilters ? recipes.length : recipes.filter((r) => r.variantOf == null).length;
  const noFolderCount = inFolder || hasFilters ? 0 : recipes.filter((r) => r.folderId === null && r.variantOf == null).length;
  const from = folderParam ? `/?folder=${folderParam}` : undefined;

  return (
    <RecipeMenuProvider folders={folderOptions} themes={themes}>
      <RecipeSelectionProvider>
        {inFolder && (
          <Link href="/" className="crumb">
            <ChevronLeft size={14} /> Recettes
          </Link>
        )}
        <div className="page-head">
          {currentFolder && <span className="dot" style={{ background: currentFolder.color, width: 12, height: 12 }} />}
          <h1>{title}</h1>
          <RecipeSelectionToggle />
          {currentFolder && (
            <AddRecipesToFolderButton
              folder={{ id: currentFolder.id, name: currentFolder.name, color: currentFolder.color }}
            />
          )}
          <Link href="/recipes/new" className="fl-btn fl-btn-primary desk-only" data-needs="recipes.edit">
            <Plus size={16} /> Nouvelle recette
          </Link>
          <p className="sub">
            {recipeCount} recette{recipeCount > 1 ? "s" : ""}
            {hasFilters ? " correspondant aux filtres" : ""}
            {variantCount > 0 && (
              <>
                {` · ${variantCount} variante${variantCount > 1 ? "s" : ""}`}
                <Help title="Variantes sous leur recette">
                  Chaque variante (un essai d&apos;une recette, par exemple « moins sucré ») apparaît juste
                  en dessous de sa recette d&apos;origine, un peu décalée, avec son petit nom. Touche-la
                  pour l&apos;ouvrir. Si une variante est rangée dans un autre dossier que sa recette,
                  elle est aussi montrée seule dans son propre dossier. En recherche ou avec un
                  filtre, toutes les recettes sont montrées à plat.
                </Help>
              </>
            )}
          </p>
        </div>

        <RecipeFilters allTags={tags} allCategories={categories} />

        {rappels && <OrderReminder jour={rappels.jour} rappels={rappels.rappels} peutCommander={viewerCan(viewer, "costs.edit")} />}

        {!inFolder && !hasFilters && folders.length > 0 && (
          <>
            <div className="sect-title" style={{ marginTop: 8 }}>
              <h2 style={{ display: "flex", alignItems: "center" }}>
                Dossiers
                <Help title="Dossiers">
                  Range tes recettes par famille (tartes, entremets…). Une recette est dans un seul
                  dossier, ou dans « Sans dossier ». Clic droit (ou bouton à trois points) sur un
                  dossier pour y ranger des recettes ; sur une recette, « Déplacer vers » la change de
                  dossier.
                </Help>
              </h2>
              <Link href="/settings/folders" data-needs="organize.edit">Gérer</Link>
            </div>
            <FolderTiles
              folders={folders.map((f) => ({ id: f.id, name: f.name, color: f.color, count: f._count.recipes }))}
              noFolderCount={noFolderCount}
            />
          </>
        )}

        {showRecent && recent.length > 0 && (
          <>
            <div className="sect-title">
              <h2>Ouvertes récemment</h2>
              <Link href="/history">Tout l&apos;historique</Link>
            </div>
            <RecipeTable recipes={toRecipeRows(recent)} folders={folderOptions} from="/" dates="viewed" />
          </>
        )}

        {!inFolder && !hasFilters && recipes.length > 0 && (
          <div className="sect-title">
            <h2>Récemment modifiées</h2>
          </div>
        )}

        {recipes.length === 0 ? (
          <EmptyState
            title={hasFilters ? "Aucun résultat" : inFolder ? "Dossier vide" : "Aucune recette"}
            description={
              hasFilters
                ? "Aucune recette ne correspond aux filtres actifs."
                : currentFolder
                  ? `Aucune recette dans « ${currentFolder.name} » pour le moment.`
                  : inFolder
                    ? "Toutes tes recettes sont rangées dans un dossier."
                    : "Démarre ton livre de pâtisserie en créant ta première recette."
            }
            ctaHref="/recipes/new"
            ctaLabel="Créer une recette"
          />
        ) : (
          <RecipeTable recipes={toRecipeRows(recipes)} folders={folderOptions} from={from} showFolder={!inFolder} />
        )}

        <Link href="/recipes/new" data-needs="recipes.edit" className="fab" aria-label="Créer une recette">
          <Plus size={24} />
        </Link>
      </RecipeSelectionProvider>
    </RecipeMenuProvider>
  );
}
