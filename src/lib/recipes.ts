import { dossierCooklog } from "@/lib/cooklog/dossier";
import { foldText } from "./textSearch";
import { Prisma } from "@prisma/client";
import { prisma } from "./prisma";
import { treeBaseMass, type TreeNode } from "./recipeTree";
import { allergensOf, costOfIngredient, loadIngredientInfo, pieceWeightOf } from "./ingredientInfo";
import { visibleRecipeWhere } from "./auth/visibility";
import { getViewer } from "./auth/viewer";
import { moduleActif } from "./droits";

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
  updatedAt: Date;
  /** Dernière ouverture de la fiche (null = jamais ouverte depuis l'historique). */
  lastViewedAt: Date | null;
};

/**
 * Les variantes sont rangées sous leur recette : la liste et les compteurs ne les montrent pas à part.
 * Sans le module « Variantes », ce sont des recettes ordinaires : sinon on ne les retrouverait plus.
 */
export async function horsVariantes(): Promise<Prisma.RecipeWhereInput> {
  return (await moduleActif("variantes")) ? { variantTargets: { none: {} } } : {};
}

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
  /** Seulement les N dernières modifiées. */
  limit?: number;
}): Promise<RecipeListItem[]> {
  const variantes = await moduleActif("variantes");
  const where: Prisma.RecipeWhereInput = !opts.withVariants && !opts.recentlyViewed && !hasSearchFilter(opts) ? await horsVariantes() : {};
  if (opts.q && opts.q.trim()) {
    const normalized = normalizeForSearch(opts.q);
    where.OR = [
      { nameNormalized: { contains: normalized, mode: "insensitive" } },
      { name: { contains: opts.q.trim(), mode: "insensitive" } },
      // Petit nom d'un essai (« moins sucré »).
      ...(variantes ? [{ variantTargets: { some: { note: { contains: opts.q.trim(), mode: "insensitive" as const } } } }] : []),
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
      _count: { select: { parentLinks: true, variantSources: true } },
    },
    orderBy: opts.recentlyViewed ? { lastViewedAt: "desc" } : { updatedAt: "desc" },
    take: opts.recentlyViewed ?? opts.limit,
  });
  // Une recette faite de sous-recettes pèse aussi ce qu'elles pèsent (sinon « — », ou les 60 g de déco).
  const masses = await massesDesRecettes(recipes.map((r) => r.id));

  const viewsByRecipe = new Map(personalViews?.map((view, index) => [view.recipeId, { ...view, index }]));
  if (personalViews) recipes.sort((a, b) => viewsByRecipe.get(a.id)!.index - viewsByRecipe.get(b.id)!.index);

  return recipes.map((r) => ({
    id: r.id,
    name: r.name,
    photoPath: r.photoPath,
    favorite: r.favorite,
    rating: r.rating,
    totalMassG: masses.get(r.id) ?? 0,
    tags: r.tags.map((t) => t.name),
    categories: r.categories.map((c) => ({
      id: c.category.id,
      name: c.category.name,
      color: c.category.color,
    })),
    folderId: r.folderId,
    subCount: r._count.parentLinks,
    variantCount: variantes ? r._count.variantSources : 0,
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
  if (!(await moduleActif("variantes"))) return 0;
  return prisma.recipe.count({
    where: {
      variantTargets: { some: {} },
      ...(await visibleRecipeWhere()),
      ...(folderId === "none" ? { folderId: null } : typeof folderId === "number" ? { folderId } : {}),
    },
  });
}

/** Lignes sérialisables (date en texte ISO) pour le tableau des recettes. */
export function toRecipeRows(list: RecipeListItem[]) {
  return list.map((r) => ({
    ...r,
    updatedAt: r.updatedAt.toISOString(),
    lastViewedAt: r.lastViewedAt ? r.lastViewedAt.toISOString() : null,
  }));
}

export async function listAllFolders() {
  // Module CookLog allumé : son dossier existe (créé la première fois).
  await dossierCooklog();
  return prisma.folder.findMany({
    orderBy: { name: "asc" },
    include: {
      // Les variantes sont rangées sous leur recette : elles ne comptent pas dans le dossier.
      // Rôle limité à certaines catégories : seulement les recettes qu'il voit.
      _count: { select: { recipes: { where: { AND: [await horsVariantes(), await visibleRecipeWhere()] } } } },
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
      cooklog: true,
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
          // Ses ingrédients et étapes viennent de l'arbre (loadRecipeTree) : inutile de les relire ici.
          child: { select: { id: true, name: true } },
        },
      },
    },
  });
}

/**
 * Charge l'arbre complet d'une recette : ses ingrédients et, récursivement, ses
 * sous-recettes à tous les niveaux.
 */
export async function loadRecipeTree(recipeId: number): Promise<TreeNode | null> {
  return (await loadRecipeTrees([recipeId])).get(recipeId) ?? null;
}

/**
 * Les arbres de plusieurs recettes d'un coup (production, courses, cahiers, produits
 * vendus…). Les recettes sont lues niveau par niveau, chacune une seule fois, puis les
 * fiches des ingrédients en une requête : le nombre de requêtes dépend de la profondeur
 * des sous-recettes, plus du nombre de recettes.
 */
export async function loadRecipeTrees(ids: readonly number[]): Promise<Map<number, TreeNode>> {
  const lues = new Map<number, RecetteLue>();
  let aLire = [...new Set(ids)];
  while (aLire.length) {
    const rows = await lireRecettes(aLire);
    for (const r of rows) lues.set(r.id, r);
    aLire = [...new Set(rows.flatMap((r) => r.parentLinks.map((l) => l.childId)))].filter((id) => !lues.has(id));
  }
  const trees = new Map<number, TreeNode>();
  for (const id of new Set(ids)) {
    const tree = construireArbre(id, lues, new Set());
    if (tree) trees.set(id, tree);
  }
  await attachIngredientInfo([...trees.values()]);
  return trees;
}

/**
 * Masse totale de plusieurs recettes, sous-recettes comprises (celle affichée en haut de la fiche).
 * Pour les listes : ne lit que les quantités, sans les étapes ni les prix.
 */
export async function massesDesRecettes(ids: readonly number[]): Promise<Map<number, number>> {
  const lues = new Map<number, RecetteLue>();
  let aLire = [...new Set(ids)];
  while (aLire.length) {
    const [rows, liens] = await Promise.all([
      prisma.ingredient.findMany({
        where: { recipeId: { in: aLire } },
        select: { id: true, recipeId: true, name: true, quantityG: true, quantityGMax: true, unit: true, ingredientBase: { select: { name: true } } },
      }),
      prisma.subRecipe.findMany({ where: { parentId: { in: aLire } } }),
    ]);
    for (const id of aLire) lues.set(id, { id, name: "", stepsBlock: null, ingredients: [], parentLinks: [] });
    for (const { recipeId, ...i } of rows) lues.get(recipeId)?.ingredients.push(i);
    for (const l of liens) lues.get(l.parentId)?.parentLinks.push(l);
    aLire = [...new Set(liens.map((l) => l.childId))].filter((id) => !lues.has(id));
  }
  const info = await loadIngredientInfo(
    [...lues.values()].flatMap((r) => r.ingredients.filter((i) => i.unit === "pièce").map((i) => i.name ?? i.ingredientBase?.name ?? "")),
  );
  const masses = new Map<number, number>();
  for (const id of ids) {
    const tree = construireArbre(id, lues, new Set());
    if (!tree) continue;
    for (const n of treeNodes(tree)) for (const i of n.ingredients) if (i.unit === "pièce") i.pieceG = pieceWeightOf(info, i.name);
    masses.set(id, treeBaseMass(tree).avg);
  }
  return masses;
}

/** Tous les nœuds d'un arbre (la racine puis ses sous-recettes, à tous les niveaux). */
export function treeNodes(node: TreeNode): TreeNode[] {
  return [node, ...node.subLinks.flatMap((l) => treeNodes(l.child))];
}

/** Complète les ingrédients des arbres avec leur fiche (poids par pièce, allergènes, prix). 1 requête. */
async function attachIngredientInfo(trees: TreeNode[]) {
  const nodes = trees.flatMap(treeNodes);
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

function lireRecettes(ids: number[]) {
  return prisma.recipe.findMany({
    where: { id: { in: ids } },
    select: {
      id: true,
      name: true,
      ingredients: {
        orderBy: { position: "asc" },
        select: { id: true, name: true, quantityG: true, quantityGMax: true, unit: true, ingredientBase: { select: { name: true } } },
      },
      stepsBlock: { select: { content: true } },
      parentLinks: { orderBy: { position: "asc" } },
    },
  });
}
type RecetteLue = Awaited<ReturnType<typeof lireRecettes>>[number];

/** `chemin` casse les cycles éventuels (une recette qui se contiendrait indirectement elle-même). */
function construireArbre(recipeId: number, lues: ReadonlyMap<number, RecetteLue>, chemin: ReadonlySet<number>): TreeNode | null {
  const r = lues.get(recipeId);
  if (!r || chemin.has(recipeId)) return null;
  const suite = new Set(chemin).add(recipeId);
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
    subLinks: r.parentLinks.flatMap((link) => {
      const child = construireArbre(link.childId, lues, suite);
      if (!child) return []; // cycle ou enfant introuvable → ignoré
      return [
        {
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
        },
      ];
    }),
  };
}

export async function listAllIngredientBases() {
  const bases = await prisma.ingredientBase.findMany({
    orderBy: { name: "asc" },
    select: { id: true, name: true, category: true, createdAt: true, updatedAt: true },
  });

  // Compte les recettes distinctes par base : lien direct OU même nom (sans majuscules).
  // Deux lectures réunies plutôt qu'un « OU » : la base comparait sinon chaque ingrédient à chaque fiche.
  const rows: { id: number; recipe_count: bigint }[] = await prisma.$queryRaw`
    SELECT u.id, COUNT(*) AS recipe_count
    FROM (
      SELECT ingredient_base_id AS id, recipe_id FROM ingredients WHERE ingredient_base_id IS NOT NULL
      UNION
      SELECT ib.id, i.recipe_id FROM ingredients_base ib JOIN ingredients i ON LOWER(i.name) = LOWER(ib.name)
    ) u
    GROUP BY u.id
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
    where: { recipe: await visibleRecipeWhere() },
    distinct: ["name"],
    select: { name: true },
    orderBy: { name: "asc" },
  });
  return rows.map((r) => r.name);
}

export async function listAllCategories() {
  return prisma.category.findMany({ orderBy: { name: "asc" } });
}
