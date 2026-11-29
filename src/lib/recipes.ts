import { foldText } from "./textSearch";
import { Prisma } from "@prisma/client";
import { prisma } from "./prisma";
import { recipeMass } from "./massAdjust";
import type { TreeNode } from "./recipeTree";
import { allergensOf, costOfIngredient, loadIngredientInfo, pieceWeightOf } from "./ingredientInfo";
import { visibleRecipeWhere } from "./auth/visibility";
import { getViewer } from "./auth/viewer";

/** Nom replié pour la recherche (sans accents, « œ » → « oe »), rangé dans `nameNormalized`. */
export function normalizeForSearch(s: string): string {
  return foldText(s).trim();
}

export type RecipeListItem = {
  id: number;
  name: string;
  photoPath: string | null;
  favorite: boolean;
  rating: number | null;
  totalMassG: number;
  tags: string[];
  categories: { id: number; name: string; color: string }[];
  folderId: number | null;
  /** Nombre de sous-recettes utilisées par cette recette. */
  subCount: number;
  /** Nombre de variantes rangées sous cette recette. */
  variantCount: number;
  /** Variante : id de sa recette d'origine (null sinon). */
  variantOf: number | null;
  /** Variante : son petit nom (« moins sucré »). */
  variantNote: string | null;
  /** Variante : ordre de création dans sa famille (pour les ranger sous l'origine). */
  variantOrder: number | null;
  updatedAt: Date;
  /** Dernière ouverture de la fiche (null = jamais ouverte depuis l'historique). */
  lastViewedAt: Date | null;
};

export async function listRecipes(opts: {
  q?: string;
  tag?: string;
  categoryId?: number;
  favoritesOnly?: boolean;
  /** Filtre par dossier : number = ce dossier, "none" = sans dossier, undefined = tous. */
  folderId?: number | "none";
  /** Montrer aussi les variantes (sinon rangées sous leur recette, sauf en recherche). */
  withVariants?: boolean;
  /** Historique : les N dernières recettes ouvertes, de la plus récente à la plus ancienne (variantes comprises). */
  recentlyViewed?: number;
  /**
   * Seulement des variantes : celles du dossier demandé et celles des recettes d'origine
   * `rootIds` (même rangées ailleurs), pour les montrer sous leur recette.
   */
  variantsFor?: { rootIds: number[] };
}): Promise<RecipeListItem[]> {
  const where: Prisma.RecipeWhereInput = {};
  if (opts.variantsFor) where.variantTargets = { some: {} };
  else if (!opts.withVariants && !opts.recentlyViewed && !hasSearchFilter(opts)) where.variantTargets = { none: {} };


  if (opts.q && opts.q.trim()) {
    const normalized = normalizeForSearch(opts.q);
    where.OR = [
      { nameNormalized: { contains: normalized, mode: "insensitive" } },
      { name: { contains: opts.q.trim(), mode: "insensitive" } },
      // Petit nom d'un essai (« moins sucré »).
      { variantTargets: { some: { note: { contains: opts.q.trim(), mode: "insensitive" } } } },
    ];
  }
  if (opts.favoritesOnly) where.favorite = true;
  if (opts.tag) where.tags = { some: { name: opts.tag } };
  if (opts.categoryId) {
    where.categories = { some: { categoryId: opts.categoryId } };
  }
  if (opts.folderId === "none") {
    where.folderId = null;
  } else if (typeof opts.folderId === "number") {
    where.folderId = opts.folderId;
  }
  if (opts.variantsFor && opts.folderId !== undefined) {
    const inFolder: Prisma.RecipeWhereInput = { folderId: where.folderId };
    delete where.folderId;
    where.OR = [inFolder, { variantTargets: { some: { sourceRecipeId: { in: opts.variantsFor.rootIds } } } }];
  }

  // Rôle limité à certaines catégories (apprenti…) : seulement ses recettes.
  Object.assign(where, await visibleRecipeWhere());
  const viewer = opts.recentlyViewed ? await getViewer() : null;
  const personalViews = viewer?.kind === "account" ? await prisma.accountRecipeView.findMany({
    where: { accountId: viewer.account.id, recipe: where },
    orderBy: { viewedAt: "desc" },
    take: opts.recentlyViewed,
    select: { recipeId: true, viewedAt: true },
  }) : null;
  if (personalViews) where.id = { in: personalViews.map((view) => view.recipeId) };
  else if (opts.recentlyViewed) where.lastViewedAt = { not: null };
  const recipes = await prisma.recipe.findMany({
    where,
    include: {
      tags: true,
      categories: { include: { category: true } },
      ingredients: { select: { name: true, quantityG: true, quantityGMax: true, unit: true } },
      _count: { select: { parentLinks: true, variantSources: true } },
      variantTargets: { select: { id: true, sourceRecipeId: true, note: true }, take: 1 },
    },
    orderBy: opts.recentlyViewed ? { lastViewedAt: "desc" } : { updatedAt: "desc" },
    ...(opts.recentlyViewed ? { take: opts.recentlyViewed } : {}),
  });
  const info = await loadIngredientInfo(
    recipes.flatMap((r) => r.ingredients.filter((i) => i.unit === "pièce").map((i) => i.name ?? "")),
  );

  const viewsByRecipe = new Map(personalViews?.map((view, index) => [view.recipeId, { ...view, index }]));
  if (personalViews) recipes.sort((a, b) => viewsByRecipe.get(a.id)!.index - viewsByRecipe.get(b.id)!.index);

  return recipes.map((r) => ({
    id: r.id,
    name: r.name,
    photoPath: r.photoPath,
    favorite: r.favorite,
    rating: r.rating,
    totalMassG: recipeMass(
      r.ingredients.map((i) => ({ ...i, pieceG: pieceWeightOf(info, i.name ?? "") })),
    ).avg,
    tags: r.tags.map((t) => t.name),
    categories: r.categories.map((c) => ({
      id: c.category.id,
      name: c.category.name,
      color: c.category.color,
    })),
    folderId: r.folderId,
    subCount: r._count.parentLinks,
    variantCount: r._count.variantSources,
    variantOf: r.variantTargets[0]?.sourceRecipeId ?? null,
    variantNote: r.variantTargets[0]?.note ?? null,
    variantOrder: r.variantTargets[0]?.id ?? null,
    updatedAt: r.updatedAt,
    lastViewedAt: personalViews ? viewsByRecipe.get(r.id)!.viewedAt : r.lastViewedAt,
  }));
}

/** Recherche ou filtre actif : les variantes sont alors montrées comme les autres recettes. */
function hasSearchFilter(opts: { q?: string; tag?: string; categoryId?: number; favoritesOnly?: boolean }): boolean {
  return !!(opts.q?.trim() || opts.tag || opts.categoryId || opts.favoritesOnly);
}

/** Nombre de variantes rangées sous leur recette (donc absentes de la liste), dans un dossier ou partout. */
export async function countHiddenVariants(folderId?: number | "none"): Promise<number> {
  return prisma.recipe.count({
    where: {
      variantTargets: { some: {} },
      ...(await visibleRecipeWhere()),
      ...(folderId === "none" ? { folderId: null } : typeof folderId === "number" ? { folderId } : {}),
    },
  });
}

export type NestedRecipe = RecipeListItem & { variants: RecipeListItem[] };

/**
 * Liste d'un dossier (ou de toutes les recettes) avec les variantes rangées sous
 * leur recette d'origine. Une variante dont l'origine n'est pas dans la liste
 * (rangée dans un autre dossier, ou cachée à un rôle limité) reste seule à sa place.
 */
export async function listRecipesWithVariants(opts: { folderId?: number | "none" }): Promise<NestedRecipe[]> {
  const roots = await listRecipes({ folderId: opts.folderId });
  const rootIds = roots.filter((r) => r.variantCount > 0).map((r) => r.id);
  const variants = await listRecipes({ folderId: opts.folderId, variantsFor: { rootIds } });
  const shown = new Set(roots.map((r) => r.id));
  const byRoot = new Map<number, RecipeListItem[]>();
  const alone: NestedRecipe[] = [];
  for (const v of variants) {
    if (v.variantOf != null && shown.has(v.variantOf)) {
      const list = byRoot.get(v.variantOf) ?? [];
      list.push(v);
      byRoot.set(v.variantOf, list);
    } else {
      alone.push({ ...v, variants: [] });
    }
  }
  const nested: NestedRecipe[] = roots.map((r) => ({
    ...r,
    variants: (byRoot.get(r.id) ?? []).sort((a, b) => (a.variantOrder ?? 0) - (b.variantOrder ?? 0)),
  }));
  return [...nested, ...alone].sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime());
}

/** Lignes sérialisables (date en texte ISO) pour le tableau des recettes. */
export function toRecipeRows(list: (RecipeListItem & { variants?: RecipeListItem[] })[]) {
  const row = (r: RecipeListItem) => ({
    ...r,
    updatedAt: r.updatedAt.toISOString(),
    lastViewedAt: r.lastViewedAt ? r.lastViewedAt.toISOString() : null,
  });
  return list.map((r) => ({ ...row(r), variants: r.variants?.map(row) }));
}

export async function listAllFolders() {
  return prisma.folder.findMany({
    orderBy: { name: "asc" },
    include: {
      // Les variantes sont rangées sous leur recette : elles ne comptent pas à part dans le dossier.
      _count: { select: { recipes: { where: { variantTargets: { none: {} } } } } },
    },
  });
}

export type FolderWithCount = Awaited<ReturnType<typeof listAllFolders>>[number];

export async function getRecipeDetail(id: number) {
  return prisma.recipe.findUnique({
    where: { id },
    include: {
      ingredients: {
        orderBy: { position: "asc" },
        include: { ingredientBase: true },
      },
      stepsBlock: true,
      tags: true,
      folder: true,
      categories: { include: { category: true } },
      comments: { orderBy: { createdAt: "desc" } },
      // Recettes qui utilisent celle-ci comme sous-recette.
      childLinks: {
        orderBy: { parent: { name: "asc" } },
        select: { id: true, label: true, parent: { select: { id: true, name: true } } },
      },
      parentLinks: {
        orderBy: { position: "asc" },
        include: {
          child: {
            include: {
              ingredients: {
                orderBy: { position: "asc" },
                include: { ingredientBase: true },
              },
              stepsBlock: true,
            },
          },
        },
      },
    },
  });
}

/**
 * Charge l'arbre complet d'une recette : ses ingrédients et, récursivement, ses
 * sous-recettes à tous les niveaux. `visited` casse les cycles éventuels
 * (une recette qui se contiendrait indirectement elle-même).
 */
export async function loadRecipeTree(recipeId: number): Promise<TreeNode | null> {
  const tree = await loadTreeNode(recipeId, new Set());
  if (tree) await attachIngredientInfo(tree);
  return tree;
}

/** Tous les nœuds d'un arbre (la racine puis ses sous-recettes, à tous les niveaux). */
export function treeNodes(node: TreeNode): TreeNode[] {
  return [node, ...node.subLinks.flatMap((l) => treeNodes(l.child))];
}

/** Complète les ingrédients de l'arbre avec leur fiche (poids par pièce, allergènes, prix). 1 requête. */
async function attachIngredientInfo(tree: TreeNode) {
  const nodes = treeNodes(tree);
  const info = await loadIngredientInfo(nodes.flatMap((n) => n.ingredients.map((i) => i.name)));
  for (const n of nodes) {
    for (const ing of n.ingredients) {
      if (ing.unit === "titre") continue; // intertitre : pas un ingrédient
      ing.pieceG = pieceWeightOf(info, ing.name);
      ing.allergens = allergensOf(info, ing.name);
      ing.cost = costOfIngredient(info, ing.name);
    }
  }
}

async function loadTreeNode(recipeId: number, visited: Set<number>): Promise<TreeNode | null> {
  if (visited.has(recipeId)) return null;
  const next = new Set(visited);
  next.add(recipeId);

  const r = await prisma.recipe.findUnique({
    where: { id: recipeId },
    include: {
      ingredients: { orderBy: { position: "asc" }, include: { ingredientBase: true } },
      stepsBlock: true,
      parentLinks: { orderBy: { position: "asc" } },
    },
  });
  if (!r) return null;

  const subLinks = [];
  for (const link of r.parentLinks) {
    const child = await loadTreeNode(link.childId, next);
    if (!child) continue; // cycle ou enfant introuvable → ignoré
    subLinks.push({
      id: link.id,
      label: link.label,
      childId: link.childId,
      childName: child.name,
      calcMode: link.calcMode,
      calcValue: Number(link.calcValue),
      pivotIngredientId: link.pivotIngredientId,
      isLocked: link.isLocked,
      isExact: link.isExact,
      child,
    });
  }

  return {
    id: r.id,
    name: r.name,
    steps: r.stepsBlock?.content ?? null,
    ingredients: r.ingredients.map((i) => ({
      id: i.id,
      name: i.name ?? i.ingredientBase?.name ?? "—",
      quantityG: Number(i.quantityG),
      quantityGMax: i.quantityGMax != null ? Number(i.quantityGMax) : null,
      unit: i.unit ?? "g",
    })),
    subLinks,
  };
}

export async function listAllIngredientBases() {
  const bases = await prisma.ingredientBase.findMany({
    orderBy: { name: "asc" },
    select: { id: true, name: true, category: true, createdAt: true, updatedAt: true },
  });

  // Compte les recettes distinctes par base : lien direct OU correspondance de nom (insensible à la casse)
  const rows: { id: number; recipe_count: bigint }[] = await prisma.$queryRaw`
    SELECT ib.id, COUNT(DISTINCT i.recipe_id) AS recipe_count
    FROM ingredients_base ib
    LEFT JOIN ingredients i
      ON i.ingredient_base_id = ib.id
      OR LOWER(i.name) = LOWER(ib.name)
    GROUP BY ib.id
  `;
  const countMap = new Map(rows.map((r) => [r.id, Number(r.recipe_count)]));

  return bases.map((b) => ({
    ...b,
    _count: { usages: countMap.get(b.id) ?? 0 },
  }));
}

export async function getIngredientBaseDetail(id: number) {
  const base = await prisma.ingredientBase.findUnique({
    where: { id },
    select: {
      id: true,
      name: true,
      defaultUnit: true,
      pieceG: true,
      allergens: true,
      price: true,
      priceUnit: true,
      prices: { orderBy: { createdAt: "desc" }, take: 6, select: { price: true, priceUnit: true, createdAt: true } },
    },
  });
  if (!base) return null;

  // Recettes qui utilisent cet ingrédient (par ID ou par nom insensible à la casse)
  const visibility = await visibleRecipeWhere();
  const usages = await prisma.ingredient.findMany({
    where: {
      recipe: visibility,
      OR: [
        { ingredientBaseId: id },
        { name: { equals: base.name, mode: "insensitive" } },
      ],
    },
    select: {
      recipeId: true,
      name: true,
      quantityG: true,
      unit: true,
      recipe: { select: { id: true, name: true } },
    },
    distinct: ["recipeId"],
    orderBy: { recipe: { name: "asc" } },
  });

  // Recettes qui l'utilisent à travers une sous-recette (à tous les niveaux).
  const links = await prisma.subRecipe.findMany({ select: { parentId: true, childId: true, label: true } });
  const via = new Map<number, string>();
  let frontier = usages.map((u) => u.recipeId);
  const reached = new Set(frontier);
  while (frontier.length) {
    const next: number[] = [];
    for (const l of links) {
      if (frontier.includes(l.childId) && !reached.has(l.parentId)) {
        reached.add(l.parentId);
        via.set(l.parentId, l.label);
        next.push(l.parentId);
      }
    }
    frontier = next;
  }
  const viaRecipes = via.size
    ? await prisma.recipe.findMany({ where: { AND: [{ id: { in: [...via.keys()] } }, visibility] }, select: { id: true, name: true }, orderBy: { name: "asc" } })
    : [];

  return {
    base: {
      id: base.id,
      name: base.name,
      pieceG: base.pieceG != null ? Number(base.pieceG) : null,
      allergens: base.allergens,
      price: base.price != null ? Number(base.price) : null,
      priceUnit: base.priceUnit ?? (base.defaultUnit === "pièce" ? "pièce" : base.defaultUnit === "L" ? "L" : "kg"),
      priceHistory: base.prices.map((p) => ({ price: Number(p.price), unit: p.priceUnit, date: p.createdAt.toISOString() })),
    },
    recipes: usages.map((u) => ({
      id: u.recipe.id,
      name: u.recipe.name,
      ingredientName: u.name ?? base.name,
      quantityG: Number(u.quantityG),
      unit: u.unit,
    })),
    viaRecipes: viaRecipes.map((r) => ({ id: r.id, name: r.name, via: via.get(r.id) ?? "" })),
  };
}

/** Tous les ingrédients avec leur prix actuel et le précédent (page « Prix des ingrédients »). */
export async function listIngredientPrices() {
  const bases = await prisma.ingredientBase.findMany({
    orderBy: { name: "asc" },
    select: {
      id: true,
      name: true,
      defaultUnit: true,
      price: true,
      priceUnit: true,
      prices: { orderBy: { createdAt: "desc" }, take: 2, select: { price: true, priceUnit: true, createdAt: true } },
    },
  });
  return bases.map((b) => {
    const [cur, prev] = b.prices;
    return {
      id: b.id,
      name: b.name,
      price: b.price != null ? Number(b.price) : null,
      priceUnit: b.priceUnit ?? (b.defaultUnit === "pièce" ? "pièce" : b.defaultUnit === "L" ? "L" : "kg"),
      since: b.price != null && cur ? cur.createdAt.toISOString() : null,
      previous: b.price != null && prev ? { price: Number(prev.price), unit: prev.priceUnit } : null,
    };
  });
}

export async function listAllTags(): Promise<string[]> {
  const rows = await prisma.tag.findMany({
    distinct: ["name"],
    select: { name: true },
    orderBy: { name: "asc" },
  });
  return rows.map((r) => r.name);
}

export async function listAllCategories() {
  return prisma.category.findMany({ orderBy: { name: "asc" } });
}
