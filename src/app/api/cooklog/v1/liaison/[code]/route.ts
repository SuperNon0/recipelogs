import { moduleActif } from "@/lib/droits";
import { erreur, idRobot, repondre } from "@/lib/cooklog/robot";
import { suiviLiaison } from "@/lib/cooklog/ordres";

export const dynamic = "force-dynamic";

/** Contrat §2 : le robot attend l'accord (en-tête X-Liaison = secret reçu avec le code). */
export async function GET(req: Request, { params }: { params: Promise<{ code: string }> }) {
  if (!(await moduleActif("cooklog"))) return erreur(403, "module", "Le module CookLog n'est pas activé sur ce site.");
  const { code } = await params;
  const secret = req.headers.get("x-liaison")?.trim();
  if (!/^[A-Z0-9]{8}$/.test(code) || !secret) return erreur(404, "inconnu", "Code de liaison inconnu.");
  const s = await suiviLiaison(code, secret);
  if (s.etat === "attente") return repondre({ etat: "attente" }, 202);
  if (s.etat === "relie") return repondre({ etat: "relie", cle: s.cle, robot: idRobot(s.robot) });
  if (s.etat === "inconnu") return erreur(404, "inconnu", "Code de liaison inconnu.");
  return erreur(410, s.etat, s.etat === "refuse" ? "La liaison a été refusée dans RecipeLog." : "Ce code a expiré : demandes-en un nouveau.");
}
