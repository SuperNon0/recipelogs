import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { visibleShoppingListWhere } from "@/lib/shopping";
import { normalizeForSearch } from "@/lib/recipes";
import { searchByIngredient, searchInText } from "@/lib/fullSearch";
import { foldText } from "@/lib/textSearch";
import { apiDenied } from "@/lib/auth/guard";
import { getViewer, viewerCan } from "@/lib/auth/viewer";
import { modulesCoupes } from "@/lib/droits";
import type { ModuleCle } from "@/lib/modules";
import { hiddenCookbookIds, visibleRecipeIds } from "@/lib/auth/visibility";
import { resultatsPourLeHub, type ResultatsRecherche } from "@/lib/hub/barre";

const RIEN = { recipes: [], folders: [], ingredients: [], cookbooks: [], lists: [], withIngredient: [], inText: [], suppliers: [], products: [] };

/**
 * Recherche globale (fenêtre Ctrl K) : recettes, dossiers, ingrédients, cahiers et
 * listes de courses dont le nom contient le texte saisi ; recettes qui utilisent
 * l'ingrédient cherché (sous-recettes comprises, « jaunes + crème » pour
 * plusieurs) ; recettes dont les étapes, les notes ou les commentaires le
 * contiennent (avec un extrait) ; fournisseurs et produits achetés, pour qui voit les prix.
 *
 * Module coupé dans le panel : ce qu'il range ne ressort pas ici non plus.
 */
export async function GET(req: Request) {
  const denied = await apiDenied("read");
  if (denied) return denied;
  const url = new URL(req.url);
  const q = (url.searchParams.get("q") ?? "").trim();
  // ?format=hub : la recherche du hub (Ctrl K, « Rechercher… » de la barre), voir lib/hub/barre.ts.
  const pourLeHub = url.searchParams.get("format") === "hub";
  if (!q) return NextResponse.json(pourLeHub ? [] : RIEN);
  const off = await modulesCoupes();
  const [recettes, achats] = await Promise.all([
    off.has("recettes") ? null : chercherRecettes(q, off),
    off.has("fournisseurs") || !viewerCan(await getViewer(), "costs.view") ? null : chercherAchats(q),
  ]);
  const tout = { ...RIEN, ...recettes, ...achats } as ResultatsRecherche;
  return NextResponse.json(pourLeHub ? resultatsPourLeHub(tout, q) : tout);
}

/** Sans accents ni majuscules (« creme » trouve « Crème », « oeufs » trouve « Œufs »). */
const contient = (q: string) => {
  const cherche = normalizeForSearch(q);
  return (name: string) => foldText(name).includes(cherche);
};

async function chercherAchats(q: string) {
  const has = contient(q);
  const [suppliers, products] = await Promise.all([
    prisma.supplier.findMany({ select: { id: true, name: true }, orderBy: { name: "asc" } }),
    prisma.supplierProduct.findMany({ select: { id: true, name: true, supplier: { select: { id: true, name: true } } }, orderBy: { name: "asc" } }),
  ]);
  return {
    suppliers: suppliers.filter((s) => has(s.name)).slice(0, 4),
    products: products.filter((p) => has(p.name)).slice(0, 6).map((p) => ({ id: p.id, name: p.name, supplierId: p.supplier.id, supplier: p.supplier.name })),
  };
}

async function chercherRecettes(q: string, off: ReadonlySet<ModuleCle>) {
  const normalized = normalizeForSearch(q);
  const contains = { contains: q, mode: "insensitive" as const };
  // Ces listes sont petites : on les filtre ici plutôt qu'en base.
  const has = contient(q);

  // Rôle limité à certaines catégories (apprenti…) : seulement ses recettes et cahiers.
  const visible = await visibleRecipeIds();
  const vis = visible ? { id: { in: [...visible] } } : {};
  const hiddenBooks = await hiddenCookbookIds();
  const canSee = (id: number) => !visible || visible.has(id);

  const [byName, essays, folders, ingredients, cookbooks, lists] = await Promise.all([
    prisma.recipe.findMany({
      where: {
        ...vis,
        OR: [
          { nameNormalized: { contains: normalized, mode: "insensitive" } },
          { name: contains },
        ],
      },
      select: { id: true, name: true, updatedAt: true, folder: { select: { name: true, color: true } } },
      orderBy: { updatedAt: "desc" },
      take: 8,
    }),
    // Petit nom d'un essai (« moins sucré »).
    off.has("variantes") ? [] : prisma.variant.findMany({
      where: { note: { not: null } },
      select: { note: true, variant: { select: { id: true, name: true, updatedAt: true, folder: { select: { name: true, color: true } } } } },
    }),
    prisma.folder.findMany({ select: { id: true, name: true, color: true, _count: { select: { recipes: true } } }, orderBy: { name: "asc" } }),
    prisma.ingredientBase.findMany({ select: { id: true, name: true, _count: { select: { usages: true } } }, orderBy: { name: "asc" } }),
    off.has("cahiers") ? [] : prisma.cookbook.findMany({ select: { id: true, name: true } }),
    off.has("courses") ? [] : prisma.shoppingList.findMany({ where: await visibleShoppingListWhere(), select: { id: true, name: true } }),
  ]);
  const recipes = [
    ...byName,
    ...essays.filter((e) => canSee(e.variant.id) && has(e.note ?? "") && !byName.some((r) => r.id === e.variant.id)).map((e) => e.variant),
  ].slice(0, 8);

  const [withIngredient, inText] = await Promise.all([searchByIngredient(q), searchInText(q)]);
  // Une recette déjà trouvée par son nom n'est pas répétée plus bas.
  const shown = new Set(recipes.map((r) => r.id));

  return {
    recipes: recipes.map((r) => ({ id: r.id, name: r.name, folder: r.folder?.name ?? null, color: r.folder?.color ?? null })),
    folders: folders.filter((f) => has(f.name)).slice(0, 4).map((f) => ({ id: f.id, name: f.name, color: f.color, count: f._count.recipes })),
    ingredients: ingredients.filter((i) => has(i.name)).slice(0, 5).map((i) => ({ id: i.id, name: i.name, uses: i._count.usages })),
    cookbooks: cookbooks.filter((c) => !hiddenBooks.has(c.id) && has(c.name)).slice(0, 4),
    lists: lists.filter((l) => has(l.name)).slice(0, 4),
    withIngredient: withIngredient.filter((r) => canSee(r.id) && !shown.has(r.id)).slice(0, 8),
    inText: inText.filter((r) => canSee(r.id) && !shown.has(r.id) && !withIngredient.some((w) => w.id === r.id)).slice(0, 8),
  };
}
