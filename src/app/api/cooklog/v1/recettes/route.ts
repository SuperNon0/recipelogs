import { revalidatePath } from "next/cache";
import { corpsJson, erreur, repondre, robotDeLaRequete } from "@/lib/cooklog/robot";
import { EcritureRefusee, creerDepuisRobot, listeDuDossier, recettePourRobot } from "@/lib/cooklog/donnees";
import { recetteDuRobot } from "@/lib/cooklog/format";
import { lectureSeule } from "@/lib/droits";

export const dynamic = "force-dynamic";

/** Contrat §4 : recettes du dossier CookLog (toutes, ou changées depuis une date). */
export async function GET(req: Request) {
  const robot = await robotDeLaRequete(req, "lire");
  if (robot instanceof Response) return robot;
  const brut = new URL(req.url).searchParams.get("depuis");
  const depuis = brut ? new Date(brut) : null;
  if (depuis && Number.isNaN(depuis.getTime())) return erreur(400, "depuis", "Date « depuis » illisible (ISO 8601 attendu).");
  const l = await listeDuDossier(depuis);
  return repondre({ maintenant: l.maintenant.toISOString(), recettes: l.recettes, ids: l.ids, total: l.total });
}

/** Contrat §5 : nouvelle recette dans le dossier CookLog. */
export async function POST(req: Request) {
  const robot = await robotDeLaRequete(req, "ecrire");
  if (robot instanceof Response) return robot;
  if (await lectureSeule()) return erreur(403, "lecture_seule", "Le site est en lecture seule : rien ne peut être ajouté.");
  const corps = await corpsJson(req);
  if (corps instanceof Response) return corps;
  const lu = recetteDuRobot(corps, []);
  if (!lu.ok) return repondre(lu.refus, lu.refus.erreur === "json" ? 400 : 422);
  try {
    const id = await creerDepuisRobot(robot.name, lu.recette);
    revalidatePath("/recipes");
    revalidatePath("/");
    return repondre(await recettePourRobot(id), 201);
  } catch (e) {
    if (e instanceof EcritureRefusee) return erreur(e.status, e.code, e.message, e.plus);
    throw e;
  }
}
