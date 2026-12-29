import { moduleActif } from "@/lib/droits";
import { adresseDuSite, corpsJson, erreur, repondre } from "@/lib/cooklog/robot";
import { nouvelleLiaison } from "@/lib/cooklog/ordres";

export const dynamic = "force-dynamic";

/** Contrat §2 : le robot demande un code à afficher en QR (sans clé). */
export async function POST(req: Request) {
  if (!(await moduleActif("cooklog"))) return erreur(403, "module", "Le module CookLog n'est pas activé sur ce site.");
  const corps = await corpsJson(req, 4000);
  if (corps instanceof Response) return corps;
  const o = (corps ?? {}) as Record<string, unknown>;
  const t = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");
  const ip = req.headers.get("cf-connecting-ip") ?? req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null;
  const l = await nouvelleLiaison(t(o.nom, 80) || "Robot CookLog", t(o.modele, 80) || null, t(o.version, 40) || null, ip);
  if (!l) return repondre({ erreur: "debit", message: "5 demandes de liaison par heure au plus : réessaie plus tard." }, 429, { "Retry-After": "900" });
  return repondre(
    { code: l.code, secret: l.secret, url: `${adresseDuSite(req)}/cooklog/relier?code=${l.code}`, expire: l.expire.toISOString() },
    201,
  );
}
