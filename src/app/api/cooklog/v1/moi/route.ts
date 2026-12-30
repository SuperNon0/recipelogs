import { adresseDuSite, idRobot, repondre, robotDeLaRequete } from "@/lib/cooklog/robot";
import { dossierCooklog } from "@/lib/cooklog/dossier";
import { prisma } from "@/lib/prisma";
import { fullVersion } from "@/lib/version";

export const dynamic = "force-dynamic";

/** Contrat §3. */
export async function GET(req: Request) {
  const robot = await robotDeLaRequete(req, null);
  if (robot instanceof Response) return robot;
  const id = await dossierCooklog();
  const dossier = id ? await prisma.folder.findUnique({ where: { id }, select: { id: true, name: true } }) : null;
  return repondre({
    robot: { id: idRobot(robot.id), nom: robot.name },
    site: { nom: `RecipeLog (${new URL(adresseDuSite(req)).host})`, version: fullVersion() },
    droits: robot.rights,
    dossier: dossier ? { id: dossier.id, nom: dossier.name } : null,
  });
}
