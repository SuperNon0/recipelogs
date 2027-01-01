import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { corpsJson, erreur, repondre, robotDeLaRequete } from "@/lib/cooklog/robot";
import { etatPropre, ordrePourRobot, ordresEnAttente } from "@/lib/cooklog/ordres";

export const dynamic = "force-dynamic";

/** Contrat §7 : état du robot. Répond avec les ordres en attente s'il y en a (le robot a « piloter »). */
export async function POST(req: Request) {
  const robot = await robotDeLaRequete(req, "etat");
  if (robot instanceof Response) return robot;
  const corps = await corpsJson(req, 8000);
  if (corps instanceof Response) return corps;
  const etat = etatPropre(corps);
  if (!etat) return erreur(400, "champ", "État illisible.");
  await prisma.cooklogRobot.update({
    where: { id: robot.id },
    data: {
      status: etat as unknown as Prisma.InputJsonValue,
      statusAt: new Date(),
      lastSeenAt: new Date(),
      // Après une mise à jour, la carte du robot montre sa nouvelle version.
      ...(etat.appli?.version ? { appVersion: etat.appli.version } : {}),
    },
  });
  if (!robot.rights.includes("piloter")) return repondre(null, 204);
  const liste = await ordresEnAttente(robot.id);
  return liste.length ? repondre({ commandes: liste.map(ordrePourRobot) }) : repondre(null, 204);
}
