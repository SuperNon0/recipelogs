import { repondre, robotDeLaRequete } from "@/lib/cooklog/robot";
import { ordrePourRobot, ordresEnAttente } from "@/lib/cooklog/ordres";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Contrat §6 : attente longue, réponse dès qu'il y a un ordre, sinon après `attente` secondes (25 au plus). */
export async function GET(req: Request) {
  const robot = await robotDeLaRequete(req, "piloter");
  if (robot instanceof Response) return robot;
  const attente = Math.min(25, Math.max(0, Number(new URL(req.url).searchParams.get("attente") ?? 25) || 0));
  const fin = Date.now() + attente * 1000;
  for (;;) {
    const liste = await ordresEnAttente(robot.id);
    if (liste.length || Date.now() >= fin || req.signal.aborted) return repondre({ commandes: liste.map(ordrePourRobot) });
    await new Promise((ok) => setTimeout(ok, 1000));
  }
}
