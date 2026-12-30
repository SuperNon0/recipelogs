import { corpsJson, erreur, numeroCommande, repondre, robotDeLaRequete } from "@/lib/cooklog/robot";
import { RESULTATS, noterResultat } from "@/lib/cooklog/ordres";

export const dynamic = "force-dynamic";

/** Contrat §6 : résultat d'un ordre (« recu » d'abord pour lancer et reprendre, puis ok, refuse ou expire). */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const robot = await robotDeLaRequete(req, "piloter");
  if (robot instanceof Response) return robot;
  const id = numeroCommande((await params).id);
  const corps = await corpsJson(req, 4000);
  if (corps instanceof Response) return corps;
  const o = (corps ?? {}) as Record<string, unknown>;
  const resultat = RESULTATS.find((r) => r === o.resultat);
  if (!id || !resultat) return erreur(400, "champ", "Résultat attendu : recu, ok, refuse ou expire.");
  const message = typeof o.message === "string" ? o.message.replace(/\s+/g, " ").trim().slice(0, 300) || null : null;
  if (!(await noterResultat(robot.id, id, resultat, message))) return erreur(404, "introuvable", "Ordre inconnu.");
  return repondre(null, 204);
}
