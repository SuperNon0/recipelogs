import { prisma } from "@/lib/prisma";
import { visibleRecipeWhere } from "@/lib/auth/visibility";
import { DEMO_RECIPES } from "@/lib/demoExamples/data";
import { creerIngredients, creerRangement, creerRecettes, ingredientsDe } from "@/lib/demoExamples/recettes";
import { droits } from "@/lib/droits";
import { placesRecettes } from "@/lib/limites";

/**
 * Pack de départ d'un nouveau client, choisi dans le panel à la création de son site : des dossiers
 * et des catégories prêts, et si on veut quelques recettes d'exemple. Rangé une seule fois, à la
 * première visite, et seulement si le site est encore vide.
 */
const CLE = "packDepart";
/** Étiquette des recettes d'exemple. Celle qui l'a perdue n'est plus un exemple : elle est gardée. */
export const ETIQUETTE_EXEMPLE = "exemple";
/** Une tartelette avec ses trois sous-recettes, et deux recettes toutes simples. */
export const RECETTES_DU_PACK = ["pate-sucree", "creme-citron", "meringue-italienne", "tarte-citron", "financiers", "cookies"];

type Pack = { recettes: number[]; ingredients: number[] };

/** Fait (ou inutile) : on ne regarde plus jusqu'au prochain démarrage. */
let fini = false;
let enCours: Promise<void> | null = null;

/** Appelé par le menu et par l'accueil, qui s'affichent en même temps : les deux attendent le même rangement. */
export function preparerDepart(): Promise<void> {
  if (fini) return Promise.resolve();
  enCours ??= preparer().finally(() => {
    enCours = null;
  });
  return enCours;
}

async function preparer(): Promise<void> {
  const { depart, off, lecture } = await droits();
  if (!depart || off.has("recettes") || lecture) return;
  try {
    if (!(await prisma.setting.findUnique({ where: { key: CLE }, select: { key: true } }))) await ranger(depart === "exemples");
    fini = true;
  } catch (e) {
    // Deux pages ouvertes ensemble : l'autre vient de ranger le pack (la clé du réglage est unique).
    if ((e as { code?: string }).code === "P2002") fini = true;
    else console.error("Pack de départ pas rangé :", e instanceof Error ? e.message : e);
  }
}

async function ranger(exemples: boolean): Promise<void> {
  const recettes = exemples && (await placesRecettes()) >= RECETTES_DU_PACK.length ? DEMO_RECIPES.filter((r) => RECETTES_DU_PACK.includes(r.key)) : [];
  await prisma.$transaction(
    async (db) => {
      // Écrit en premier : une deuxième visite au même moment attend, puis s'arrête ici.
      await db.setting.create({ data: { key: CLE, value: { recettes: [], ingredients: [] } satisfies Pack } });
      const deja = (await db.recipe.count()) + (await db.folder.count()) + (await db.category.count());
      if (deja) return;
      const rangement = await creerRangement(db);
      const avant = new Set((await db.ingredientBase.findMany({ select: { id: true } })).map((i) => i.id));
      const ingredients = await creerIngredients(db, ingredientsDe(recettes));
      const ids = await creerRecettes(db, recettes, { ...rangement, ingredients, source: "Exemple RecipeLog", etiquette: ETIQUETTE_EXEMPLE });
      const pack: Pack = { recettes: [...ids.values()], ingredients: [...ingredients.values()].filter((id) => !avant.has(id)) };
      await db.setting.update({ where: { key: CLE }, data: { value: pack } });
    },
    { timeout: 30_000, maxWait: 10_000 },
  );
}

async function pack(): Promise<Pack> {
  const v = (await prisma.setting.findUnique({ where: { key: CLE } }))?.value as Partial<Pack> | null | undefined;
  const nombres = (x: unknown) => (Array.isArray(x) ? x.filter((n): n is number => typeof n === "number") : []);
  return { recettes: nombres(v?.recettes), ingredients: nombres(v?.ingredients) };
}

/** Les recettes d'exemple encore là (et vues par ce rôle). */
export async function recettesExemple(): Promise<{ id: number; name: string }[]> {
  const { recettes } = await pack();
  if (!recettes.length) return [];
  return prisma.recipe.findMany({
    where: { AND: [{ id: { in: recettes }, tags: { some: { name: ETIQUETTE_EXEMPLE } } }, await visibleRecipeWhere()] },
    select: { id: true, name: true },
    orderBy: { name: "asc" },
  });
}

/**
 * Celles qu'on peut effacer sans abîmer une recette du client : un exemple qui sert de sous-recette
 * à l'une des siennes reste, avec ses propres sous-recettes.
 */
export async function exemplesEffacables(): Promise<{ effacer: { id: number; name: string }[]; gardees: { id: number; name: string }[] }> {
  let effacer = await recettesExemple();
  const gardees: typeof effacer = [];
  for (;;) {
    const ids = effacer.map((r) => r.id);
    const utiles = new Set((await prisma.subRecipe.findMany({ where: { childId: { in: ids }, parentId: { notIn: ids } }, select: { childId: true } })).map((u) => u.childId));
    if (!utiles.size) return { effacer, gardees };
    gardees.push(...effacer.filter((r) => utiles.has(r.id)));
    effacer = effacer.filter((r) => !utiles.has(r.id));
  }
}

/** Fiches d'ingrédients venues avec le pack et qui ne servent plus à rien : ni recette, ni produit, ni prix. */
export async function effacerIngredientsDuPack(): Promise<void> {
  const { ingredients } = await pack();
  await prisma.ingredientBase.deleteMany({ where: { id: { in: ingredients }, usages: { none: {} }, products: { none: {} }, prices: { none: {} }, price: null } });
}

/** « Les garder » : ce sont maintenant des recettes comme les autres. */
export async function garderExemples(ids: number[]): Promise<void> {
  await prisma.tag.deleteMany({ where: { recipeId: { in: ids }, name: ETIQUETTE_EXEMPLE } });
}
