import { prisma } from "./prisma";
import { adjustToTarget, scaleQty, recipeMass, type AdjIngredient } from "./massAdjust";
import { resolveLink, treeCoefficientForMass, type TreeNode } from "./recipeTree";
import { collectAllergens } from "./allergens";
import { loadRecipeTrees } from "./recipes";
import { hiddenCookbookIds } from "./auth/visibility";

export async function listCookbooks() {
  // Rôle limité à certaines catégories : un cahier avec une recette cachée est caché.
  const hidden = await hiddenCookbookIds();
  return prisma.cookbook.findMany({
    where: hidden.size ? { id: { notIn: [...hidden] } } : undefined,
    orderBy: { updatedAt: "desc" },
    include: {
      template: true,
      _count: { select: { entries: true } },
    },
  });
}

export async function getCookbookDetail(id: number) {
  return prisma.cookbook.findUnique({
    where: { id },
    include: {
      template: true,
      entries: {
        orderBy: { position: "asc" },
        include: {
          recipe: {
            select: {
              id: true,
              name: true,
              updatedAt: true,
              categories: {
                include: { category: { select: { name: true, color: true } } },
              },
            },
          },
        },
      },
      chapters: {
        orderBy: { position: "asc" },
      },
    },
  });
}

/**
 * Nom d'une recette du cahier : celui de la recette, ou celui de la copie figée quand
 * la recette d'origine a été supprimée.
 */
export function entryName(e: { recipe: { name: string } | null; snapshotData: unknown }): string {
  const copie = e.snapshotData as { name?: unknown } | null;
  return e.recipe?.name ?? (typeof copie?.name === "string" && copie.name ? copie.name : "Recette supprimée");
}

/**
 * Snapshot complet d'une recette (une passe, sans récursion profonde),
 * utilisé pour les entrées 📌 figées dans les cahiers.
 *
 * @param multiplier coefficient appliqué à toutes les quantités (1 = inchangé).
 *                   Permet de figer une version multipliée de la recette.
 */
export async function buildRecipeSnapshot(recipeId: number, multiplier = 1, massTarget?: { target: number; exact?: boolean }) {
  const source = (await loadSnapshotSources([recipeId])).get(recipeId);
  return source ? snapshotFrom(source, multiplier, massTarget) : null;
}

/**
 * Ce qu'il faut lire en base pour calculer les snapshots de plusieurs recettes, en une
 * seule fois (cahier de 60 recettes, liste de courses, produits vendus…).
 */
export async function loadSnapshotSources(ids: readonly number[]) {
  const [recipes, trees] = await Promise.all([
    prisma.recipe.findMany({
      where: { id: { in: [...new Set(ids)] } },
      include: {
        tags: { orderBy: { name: "asc" } },
        categories: { include: { category: true } },
      },
    }),
    // Arbres complets (sous-recettes imbriquées, poids des pièces…).
    loadRecipeTrees(ids),
  ]);
  const out = new Map<number, { r: (typeof recipes)[number]; tree: TreeNode }>();
  for (const r of recipes) {
    const tree = trees.get(r.id);
    if (tree) out.set(r.id, { r, tree });
  }
  return out;
}

export type SnapshotSource = NonNullable<ReturnType<Awaited<ReturnType<typeof loadSnapshotSources>>["get"]>>;

/** Le snapshot d'une recette déjà lue (voir `buildRecipeSnapshot`). Ne lit rien en base. */
export function snapshotFrom({ r, tree }: SnapshotSource, multiplier = 1, massTarget?: { target: number; exact?: boolean }) {
  const k = massTarget ? treeCoefficientForMass(tree, massTarget.target) : multiplier > 0 && Number.isFinite(multiplier) ? multiplier : 1;

  const ingredients: AdjIngredient[] = tree.ingredients.map((i) => {
    const scaled = scaleQty(i.quantityG, i.unit, k);
    const scaledMax = i.quantityGMax != null ? scaleQty(i.quantityGMax, i.unit, k) : null;
    return {
      name: i.name,
      quantityG: scaled.quantityG,
      quantityGMax: scaledMax?.quantityG ?? null,
      unit: scaled.unit,
      pieceG: i.pieceG ?? null,
      cost: i.cost ?? null,
    };
  });

  // Chaque sous-recette est résolue sur son arbre complet (sous-recettes
  // imbriquées comprises) : plus rien n'est oublié au-delà du 1er niveau.
  const memo = new Map();
  const subFixed: boolean[][] = [];
  const subRecipes = tree.subLinks.map((link) => {
    const res = resolveLink(link, k, memo);
    subFixed.push(res.fixed.map((fixed) => fixed || link.isLocked));
    return {
      label: link.label,
      childName: link.childName,
      calcMode: link.calcMode,
      calcValue: link.calcValue,
      isLocked: link.isLocked,
      isExact: link.isExact,
      ingredients: res.ingredients,
      fixedIngredients: res.fixed.map((fixed) => fixed || link.isLocked),
      totalMassG: (res.min + res.max) / 2,
      totalMassGMin: res.min,
      totalMassGMax: res.max,
      steps: link.child.steps,
      allergens: collectAllergens(link.child).map((a) => a.label),
      coef: res.effectiveCoef,
    };
  });

  if (massTarget?.exact) {
    // Ajuste toutes les préparations ensemble, en épargnant même les éléments
    // verrouillés au deuxième niveau. Les totaux stockés restent propres à chaque préparation.
    const groups = [ingredients, ...subRecipes.map((sr) => sr.ingredients)];
    const flags = [ingredients.map(() => false), ...subFixed];
    const free: AdjIngredient[] = [];
    let fixedMass = 0;
    groups.forEach((group, g) => group.forEach((ing, i) => {
      if (flags[g][i]) fixedMass += recipeMass([ing]).avg;
      else free.push(ing);
    }));
    const target = Math.max(0, massTarget.target - fixedMass);
    const adjusted = target === 0
      ? free.map((i) => ({ ...i, quantityG: 0, quantityGMax: i.quantityGMax == null ? null : 0 }))
      : adjustToTarget(free, target).ingredients;
    let idx = 0;
    groups.forEach((group, g) => group.forEach((_, i) => {
      if (!flags[g][i]) group[i] = adjusted[idx++];
    }));
    for (const sr of subRecipes) {
      const mass = recipeMass(sr.ingredients);
      sr.totalMassG = mass.avg;
      sr.totalMassGMin = mass.min;
      sr.totalMassGMax = mass.max;
    }
  }
  const { min: totalMassGMin, max: totalMassGMax, avg: totalMassG } = recipeMass(ingredients);
  if (massTarget?.exact && Math.abs(totalMassG + subRecipes.reduce((sum, sr) => sum + sr.totalMassG, 0) - massTarget.target) > 0.5) {
    throw new Error("Masse exacte impossible avec les unités et les ingrédients verrouillés actuels.");
  }

  return {
    recipeId: r.id,
    name: r.name,
    source: r.source,
    notesTips: r.notesTips,
    rating: r.rating,
    photoPath: r.photoPath,
    tags: r.tags.map((t) => t.name),
    categories: r.categories.map((rc) => rc.category.name),
    ingredients,
    steps: tree.steps,
    totalMassG,
    totalMassGMin,
    totalMassGMax,
    subRecipes,
    multiplier: k,
    yield: yieldOf(r.yieldCount, r.yieldLabel, k),
    /** Allergènes de la recette entière (sous-recettes comprises). */
    allergens: collectAllergens(tree).map((a) => a.label),
  };
}

/** Rendement mis à l'échelle (« 60 financiers »), ou null s'il n'est pas renseigné. */
export function yieldOf(count: number | null, label: string | null, coef = 1): { count: number; label: string } | null {
  if (!count || count <= 0) return null;
  return { count: Math.round(count * coef * 10) / 10, label: label?.trim() || "pièces" };
}

export type RecipeSnapshot = ReturnType<typeof snapshotFrom> | null;
