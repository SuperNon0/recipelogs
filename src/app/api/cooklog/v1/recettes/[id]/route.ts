import { revalidatePath } from "next/cache";
import { corpsJson, erreur, repondre, robotDeLaRequete } from "@/lib/cooklog/robot";
import { EcritureRefusee, modifierDepuisRobot, recettePourRobot } from "@/lib/cooklog/donnees";
import { recetteDuRobot } from "@/lib/cooklog/format";
import { lectureSeule } from "@/lib/droits";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

const numero = (s: string) => (/^\d{1,9}$/.test(s) ? Number(s) : null);
const version = (h: string | null) => {
  const m = h?.match(/^\s*(?:W\/)?"?(\d+)"?\s*$/);
  return m ? Number(m[1]) : null;
};

/** Contrat §4 : une recette, quantités à ×1. ETag = version. */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const robot = await robotDeLaRequete(req, "lire");
  if (robot instanceof Response) return robot;
  const id = numero((await params).id);
  const r = id ? await recettePourRobot(id) : null;
  if (!r) return erreur(404, "introuvable", "Cette recette n'est pas dans le dossier CookLog.");
  const etag = `"${r.version}"`;
  if (version(req.headers.get("if-none-match")) === r.version) return repondre(null, 304, { ETag: etag });
  return repondre(r, 200, { ETag: etag });
}

/** Contrat §5 : remplace nom, ingrédients et étapes envoyés (If-Match obligatoire). */
export async function PUT(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const robot = await robotDeLaRequete(req, "ecrire");
  if (robot instanceof Response) return robot;
  if (await lectureSeule()) return erreur(403, "lecture_seule", "Le site est en lecture seule : rien ne peut être modifié.");
  const id = numero((await params).id);
  if (!id) return erreur(404, "introuvable", "Cette recette n'est pas dans le dossier CookLog.");
  const corps = await corpsJson(req);
  if (corps instanceof Response) return corps;
  const actuels = await prisma.ingredient.findMany({ where: { recipeId: id, unit: { not: "titre" } }, orderBy: { position: "asc" }, select: { name: true } });
  const lu = recetteDuRobot(corps, actuels.map((i) => i.name ?? ""));
  if (!lu.ok) return repondre(lu.refus, lu.refus.erreur === "json" ? 400 : 422);
  try {
    await modifierDepuisRobot(robot.name, id, lu.recette, version(req.headers.get("if-match")));
  } catch (e) {
    if (e instanceof EcritureRefusee) return erreur(e.status, e.code, e.message, e.plus);
    throw e;
  }
  revalidatePath(`/recipes/${id}`);
  revalidatePath("/recipes");
  const r = await recettePourRobot(id);
  return repondre(r, 200, r ? { ETag: `"${r.version}"` } : {});
}
