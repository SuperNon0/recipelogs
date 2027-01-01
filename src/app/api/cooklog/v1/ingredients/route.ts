import { repondre, robotDeLaRequete } from "@/lib/cooklog/robot";
import { ingredientsPourRobot } from "@/lib/cooklog/ingredients";

export const dynamic = "force-dynamic";

/**
 * Contrat §5 bis : les ingrédients connus de RecipeLog, pour les proposer pendant la frappe sur le
 * robot, et les unités. Sans `q` : toute la liste. Avec `q` (2 lettres au moins) : les 10 meilleurs.
 * Jamais de prix, de fournisseur ni d'allergène.
 */
export async function GET(req: Request) {
  const robot = await robotDeLaRequete(req, "lire");
  if (robot instanceof Response) return robot;
  return repondre(await ingredientsPourRobot(new URL(req.url).searchParams.get("q")));
}
