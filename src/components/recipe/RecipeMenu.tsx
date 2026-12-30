"use client";

import { createContext, useCallback, useContext, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  BookOpen,
  ClipboardList,
  Copy,
  ExternalLink,
  FileDown,
  FolderInput,
  FolderX,
  GitBranch,
  Library,
  Link2,
  Pencil,
  Plus,
  ShoppingBasket,
  Star,
  StarOff,
  Trash2,
  CookingPot,
} from "lucide-react";
import type { MenuEntry, MenuSpec } from "@/components/ui/Menu";
import { AddToCookbookDialog } from "@/components/AddToCookbookModal";
import { AddToShoppingListDialog } from "@/components/AddToShoppingListModal";
import { RecipePdfDialog, type PdfThemeOption } from "@/components/RecipePdfDialog";
import { LinkVariantDialog, NewVariantDialog, VariantsDialog } from "./Variants";
import type { VariantFamily } from "@/lib/variants";
import { ProductionDialog } from "@/components/ProductionDialog";
import { deleteRecipe, deleteRecipes, duplicateRecipe, recipeDeletionNote, toggleFavorite } from "@/app/actions/recipes";
import { versionCooklog } from "@/app/actions/cooklog";
import { assignRecipesToFolder } from "@/app/actions/settings";
import { formatG } from "@/lib/format";
import { useCan, useModule } from "@/components/auth/Permissions";
import { demander, prevenir } from "@/components/ui/demander";

export type FolderOption = { id: number; name: string; color: string };

type Ctx = { folders: FolderOption[]; themes: PdfThemeOption[] };
const RecipeMenuCtx = createContext<Ctx>({ folders: [], themes: [] });

/** Données partagées par tous les menus de recettes d'une page (dossiers, thèmes PDF). */
export function RecipeMenuProvider({
  folders,
  themes,
  children,
}: Ctx & { children: React.ReactNode }) {
  return <RecipeMenuCtx.Provider value={{ folders, themes }}>{children}</RecipeMenuCtx.Provider>;
}

export type RecipeMenuTarget = {
  id: number;
  name: string;
  favorite: boolean;
  folderId: number | null;
  totalMassG?: number;
  /** Couleur de la vignette dans la feuille téléphone. */
  color?: string;
  subtitle?: string;
  /** Nombre de variantes (liste des recettes), pour l'entrée « Voir les variantes ». */
  variantCount?: number;
};

export type RecipeDialog = "pdf" | "cookbook" | "shopping" | "variants" | "variant" | "link-variant" | "production" | null;
type Dialog = RecipeDialog;

/**
 * Menu d'actions d'une recette (clic droit, bouton « ⋯ », appui long) et les
 * fenêtres qu'il ouvre. `onPage` : on est sur la fiche de la recette
 * (supprimer redirige vers l'accueil, « Ouvrir » est masqué).
 */
export function useRecipeMenu(r: RecipeMenuTarget, opts: { onPage?: boolean; variants?: VariantFamily | null } = {}) {
  const { folders, themes } = useContext(RecipeMenuCtx);
  const router = useRouter();
  const [dialog, setDialog] = useState<Dialog>(null);
  const [, startTransition] = useTransition();
  const can = useCan();
  const mod = useModule();

  const getSpec = useCallback((): MenuSpec => {
    const moveTo: MenuEntry[] = [
      ...folders.map((f) => ({
        label: f.name,
        checked: f.id === r.folderId,
        dot: f.color,
        onSelect: () =>
          startTransition(async () => {
            await assignRecipesToFolder(f.id, [r.id]);
            router.refresh();
          }),
      })),
      { separator: true as const },
      {
        label: "Sans dossier",
        icon: FolderX,
        checked: r.folderId === null,
        onSelect: () =>
          startTransition(async () => {
            await assignRecipesToFolder(null, [r.id]);
            router.refresh();
          }),
      },
    ];

    const remove = async () => {
      const nv = opts.variants ? opts.variants.members.length - 1 : (r.variantCount ?? 0);
      const isRoot = opts.variants ? opts.variants.rootId === r.id : true;
      const variantNote = nv > 0 && isRoot ? "\n\nSes variantes restent reliées : la plus ancienne devient la version principale." : "";
      // Sans réponse (réseau), la fenêtre s'ouvre quand même, sans ce détail.
      const note = await recipeDeletionNote([r.id]).catch(() => "");
      if (!await demander(`Supprimer définitivement « ${r.name} » ?${variantNote}${note ? `\n\n${note}` : ""}\n\nCette action est irréversible.`)) return;
      startTransition(async () => {
        const res = opts.onPage ? await deleteRecipe(r.id) : await deleteRecipes([r.id]);
        if (res && !res.ok) return prevenir(res.error);
        if (!opts.onPage) router.refresh();
      });
    };

    // Sur la fiche : la famille est connue ; dans la liste : seulement le nombre (la fiche ouvre la fenêtre).
    const nVariants = opts.variants ? opts.variants.members.length - 1 : (r.variantCount ?? 0);
    const variantsLabel = nVariants > 0 ? `Variantes · ${nVariants}` : "Variantes";
    const variantsMenu: MenuEntry[] = [
      ...(nVariants > 0
        ? [
            opts.variants
              ? { label: "Voir les variantes", icon: GitBranch, onSelect: () => setDialog("variants") }
              : { label: "Voir les variantes", icon: GitBranch, href: `/recipes/${r.id}?variantes=1` },
            { separator: true as const },
          ]
        : []),
      { label: "Nouvelle variante…", icon: Plus, onSelect: () => setDialog("variant") },
      { label: "Relier une recette existante…", icon: Link2, onSelect: () => setDialog("link-variant") },
    ];

    return {
      title: r.name,
      icon: BookOpen,
      head: (
        <>
          <span style={{ width: 44, height: 44, borderRadius: 11, flex: "none", background: `linear-gradient(140deg, ${r.color ?? "#3b475e"}55, ${r.color ?? "#3b475e"}bb)` }} />
          <div style={{ minWidth: 0 }}>
            <b style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{r.name}</b>
            <small>{r.subtitle ?? (r.totalMassG ? formatG(r.totalMassG) : "")}</small>
          </div>
        </>
      ),
      // Le menu ne propose que ce que le rôle du visiteur permet (comptes, Paramètres → Comptes).
      quick: [
        ...(can("recipes.edit") ? [{ label: "Modifier", icon: Pencil, href: `/recipes/${r.id}/edit` }] : []),
        ...(can("cookbooks.edit") ? [{ label: "Cahier", icon: Library, onSelect: () => setDialog("cookbook") }] : []),
        ...(can("shopping.edit") ? [{ label: "Courses", icon: ShoppingBasket, onSelect: () => setDialog("shopping") }] : []),
        ...(can("pdf.export") ? [{ label: "PDF", icon: FileDown, onSelect: () => setDialog("pdf") }] : []),
      ],
      items: tidySeparators([
        ...(!opts.onPage ? [{ label: "Ouvrir", icon: ExternalLink, href: `/recipes/${r.id}`, hint: "Entrée" }] : []),
        ...(can("recipes.edit")
          ? [
              { label: "Modifier", icon: Pencil, href: `/recipes/${r.id}/edit` },
              {
                label: "Dupliquer",
                icon: Copy,
                onSelect: () =>
                  startTransition(async () => {
                    const res = await duplicateRecipe(r.id);
                    if (res && !res.ok) prevenir(res.error);
                  }),
              },
              ...(mod("variantes") ? [{ label: variantsLabel, icon: GitBranch, submenu: variantsMenu }] : []),
              ...(mod("cooklog")
                ? [{
                    label: "Faire une version CookLog",
                    icon: CookingPot,
                    onSelect: () =>
                      startTransition(async () => {
                        const res = await versionCooklog(r.id);
                        if (res && !res.ok) prevenir(res.error);
                      }),
                  }]
                : []),
            ]
          : nVariants > 0
            ? [{ label: variantsLabel, icon: GitBranch, submenu: variantsMenu.slice(0, 1) }]
            : []),
        { separator: true },
        ...(can("cookbooks.edit") ? [{ label: "Ajouter à un cahier…", icon: Library, onSelect: () => setDialog("cookbook") }] : []),
        ...(can("shopping.edit") ? [{ label: "Ajouter aux courses…", icon: ShoppingBasket, onSelect: () => setDialog("shopping") }] : []),
        ...(can("pdf.export") ? [{ label: "Télécharger le PDF…", icon: FileDown, onSelect: () => setDialog("pdf") }] : []),
        ...(can("pdf.export") && mod("production") ? [{ label: "Fiche de production…", icon: ClipboardList, onSelect: () => setDialog("production") }] : []),
        { separator: true },
        ...(can("recipes.edit")
          ? [
              { label: "Déplacer vers", icon: FolderInput, submenu: moveTo },
              {
                label: r.favorite ? "Retirer des favoris" : "Ajouter aux favoris",
                icon: r.favorite ? StarOff : Star,
                onSelect: () =>
                  startTransition(async () => {
                    await toggleFavorite(r.id);
                    router.refresh();
                  }),
              },
            ]
          : []),
        { separator: true },
        ...(can("recipes.delete") ? [{ label: "Supprimer…", icon: Trash2, danger: true, onSelect: remove }] : []),
      ]),
    };
  }, [r, folders, opts.onPage, opts.variants, router, can, mod]);

  const dialogs =
    dialog === "pdf" ? (
      <RecipePdfDialog recipeId={r.id} recipeName={r.name} themes={themes} onClose={() => setDialog(null)} />
    ) : dialog === "cookbook" ? (
      <AddToCookbookDialog recipeId={r.id} recipeName={r.name} onClose={() => setDialog(null)} />
    ) : dialog === "shopping" ? (
      <AddToShoppingListDialog recipeId={r.id} recipeName={r.name} onClose={() => setDialog(null)} />
    ) : dialog === "production" ? (
      <ProductionDialog recipeId={r.id} recipeName={r.name} onClose={() => setDialog(null)} />
    ) : dialog === "variants" && opts.variants ? (
      <VariantsDialog
        family={opts.variants}
        currentId={r.id}
        onClose={() => setDialog(null)}
        onNew={() => setDialog("variant")}
        onLink={() => setDialog("link-variant")}
      />
    ) : dialog === "variant" ? (
      <NewVariantDialog recipeId={r.id} recipeName={r.name} onClose={() => setDialog(null)} />
    ) : dialog === "link-variant" ? (
      <LinkVariantDialog recipeId={r.id} recipeName={r.name} onClose={() => setDialog(null)} />
    ) : null;

  return { getSpec, dialogs, openDialog: setDialog };
}

/** Retire les séparateurs en double, en tête ou en fin (quand des entrées sont masquées). */
function tidySeparators(entries: MenuEntry[]): MenuEntry[] {
  const out: MenuEntry[] = [];
  for (const e of entries) {
    const sep = "separator" in e && e.separator;
    if (sep && (out.length === 0 || ("separator" in out[out.length - 1] && (out[out.length - 1] as { separator?: boolean }).separator))) continue;
    out.push(e);
  }
  while (out.length && "separator" in out[out.length - 1]) out.pop();
  return out;
}
