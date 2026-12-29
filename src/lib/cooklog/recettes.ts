import type { Prisma } from "@prisma/client";
import { ErreurAffichable } from "@/lib/actionResult";
import { moduleActif } from "@/lib/droits";
import { lireBlocs, texteDesEtapes, type Bloc } from "./programmes";

/**
 * Étapes en blocs envoyées par le formulaire d'une recette CookLog (champ « cooklogSteps », JSON).
 * Absent : recette ordinaire, rien à faire. Présent : vérifié comme sur le robot ; renvoie les
 * blocs et leur texte (gardé dans steps_block pour la fiche, le labo, le PDF et la recherche).
 */
export async function blocsDuFormulaire(
  formData: FormData,
  ingredients: { name: string; unit?: string }[],
): Promise<{ blocs: Bloc[]; texte: string } | null> {
  const brut = formData.get("cooklogSteps");
  if (typeof brut !== "string") return null;
  if (!(await moduleActif("cooklog"))) throw new ErreurAffichable("Le module CookLog n'est pas compris dans ton offre.");
  let json: unknown;
  try {
    json = JSON.parse(brut);
  } catch {
    throw new ErreurAffichable("Étapes illisibles : recharge la page.");
  }
  const noms = ingredients.filter((i) => i.unit !== "titre").map((i) => i.name);
  const r = lireBlocs(json, noms);
  if (!r.ok) throw new ErreurAffichable(r.erreurs.slice(0, 4).join(" · ") + (r.erreurs.length > 4 ? ` (et ${r.erreurs.length - 4} autres)` : ""));
  return { blocs: r.blocs, texte: texteDesEtapes(r.blocs) };
}

/** Enregistre les blocs d'une recette ; chaque enregistrement fait monter sa version. */
export async function enregistrerBlocs(tx: Prisma.TransactionClient, recipeId: number, blocs: Bloc[]) {
  await tx.cooklogRecipe.upsert({
    where: { recipeId },
    update: { steps: blocs as unknown as Prisma.InputJsonValue, version: { increment: 1 } },
    create: { recipeId, steps: blocs as unknown as Prisma.InputJsonValue },
  });
}

/** Blocs gardés en base (lus tels quels : ils ont été vérifiés à l'enregistrement). */
export function blocsEnregistres(steps: Prisma.JsonValue | null | undefined): Bloc[] {
  return Array.isArray(steps) ? (steps as unknown as Bloc[]) : [];
}
