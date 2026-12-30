import { repondre, robotDeLaRequete } from "@/lib/cooklog/robot";
import { tousLesRaccourcis } from "@/lib/cooklog/raccourcis";

export const dynamic = "force-dynamic";

/** Contrat §4 : raccourcis de la cuisson manuelle (les 4 de base + ceux de Paramètres → CookLog). */
export async function GET(req: Request) {
  const robot = await robotDeLaRequete(req, "lire");
  if (robot instanceof Response) return robot;
  return repondre((await tousLesRaccourcis()).map((r) => ({ name: r.nom, machine: r.machine })));
}
