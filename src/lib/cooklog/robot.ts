import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { CooklogRobot } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { moduleActif } from "@/lib/droits";
import { authMode } from "@/lib/auth/config";
import { getAnnonces } from "@/lib/auth/passerelle";

/**
 * Accès du robot CookLog à RecipeLog (contrat : /api/cooklog/v1, §1).
 * Chaque robot a sa clé « clk_… » ; seule son empreinte SHA-256 est gardée.
 */

export const DROITS = ["lire", "ecrire", "etat", "piloter"] as const;
export type Droit = (typeof DROITS)[number];
/** Donnés à la liaison. « ecrire » et « piloter » se cochent ensuite dans Paramètres → CookLog. */
export const DROITS_DE_BASE: Droit[] = ["lire", "etat"];

export const empreinte = (s: string) => createHash("sha256").update(s).digest("hex");

/** Clé d'un robot : « clk_ » + 43 caractères (32 octets en base64url). */
export const nouvelleCle = () => `clk_${randomBytes(32).toString("base64url")}`;

export function memeEmpreinte(a: string, b: string): boolean {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

const PAS_DE_CACHE = { "Cache-Control": "no-store" };

export function repondre(corps: unknown, status = 200, entetes: Record<string, string> = {}): Response {
  if (status === 204 || status === 304) return new Response(null, { status, headers: { ...PAS_DE_CACHE, ...entetes } });
  return Response.json(corps, { status, headers: { ...PAS_DE_CACHE, ...entetes } });
}

export const erreur = (status: number, code: string, message: string, plus: Record<string, unknown> = {}) =>
  repondre({ erreur: code, message, ...plus }, status);

/* 120 requêtes par minute et par clé (fenêtre glissante simple, en mémoire). */
const LIMITE = 120;
const appels = new Map<string, number[]>();
function tropDAppels(cle: string): number | null {
  const maintenant = Date.now();
  const liste = (appels.get(cle) ?? []).filter((t) => maintenant - t < 60_000);
  if (liste.length >= LIMITE) {
    appels.set(cle, liste);
    return Math.ceil((60_000 - (maintenant - liste[0])) / 1000);
  }
  liste.push(maintenant);
  appels.set(cle, liste);
  if (appels.size > 500) for (const [k, v] of appels) if (!v.some((t) => maintenant - t < 60_000)) appels.delete(k);
  return null;
}

/** Garde de chaque route du robot : module, maintenance, clé, droit, débit. */
export async function robotDeLaRequete(req: Request, droit: Droit | null): Promise<CooklogRobot | Response> {
  if (!(await moduleActif("cooklog"))) return erreur(403, "module", "Le module CookLog n'est pas activé sur ce site.");
  if (authMode() === "oidc" && (await getAnnonces()).maintenance) {
    return repondre({ erreur: "maintenance", message: "RecipeLog est en maintenance. Réessaie dans quelques minutes." }, 503, { "Retry-After": "120" });
  }
  const cle = req.headers.get("authorization")?.match(/^Bearer\s+(clk_[A-Za-z0-9_-]{43})\s*$/)?.[1];
  if (!cle) return erreur(401, "cle", "Clé du robot absente ou mal écrite.");
  const hash = empreinte(cle);
  const attente = tropDAppels(hash);
  if (attente) return repondre({ erreur: "debit", message: "Trop de demandes : attends un peu." }, 429, { "Retry-After": String(attente) });
  const robot = await prisma.cooklogRobot.findUnique({ where: { keyHash: hash } });
  if (!robot || robot.revokedAt) return erreur(401, "cle", "Cette clé n'est plus valable : relie le robot de nouveau.");
  if (droit && !robot.rights.includes(droit)) {
    return erreur(403, "droit", `Ce robot n'a pas le droit « ${droit} » (à cocher dans Paramètres → CookLog).`, { droit });
  }
  // Dernier contact : écrit au plus une fois par minute.
  if (!robot.lastSeenAt || Date.now() - robot.lastSeenAt.getTime() > 60_000) {
    await prisma.cooklogRobot.update({ where: { id: robot.id }, data: { lastSeenAt: new Date() } });
  }
  return robot;
}

/** Corps JSON d’une requête du robot (250 Ko au plus par défaut), ou une réponse d'erreur. */
export async function corpsJson(req: Request, max = 256_000): Promise<unknown | Response> {
  const texte = await req.text();
  if (texte.length > max) return erreur(413, "trop_gros", "Envoi trop gros.");
  try {
    return JSON.parse(texte || "{}");
  } catch {
    return erreur(400, "json", "Corps illisible (JSON attendu).");
  }
}

export const idRobot = (id: number) => `rbt_${id}`;
export const idCommande = (id: number) => `cmd_${id}`;
export const numeroCommande = (s: string) => {
  const m = s.match(/^cmd_(\d+)$/);
  return m ? Number(m[1]) : null;
};

/** Adresse publique du site (https://…) vue par la requête, sans jamais suivre un autre hôte. */
export function adresseDuSite(req: Request): string {
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
  const proto = req.headers.get("x-forwarded-proto")?.split(",")[0]?.trim() || "https";
  if (!host) return new URL(req.url).origin;
  return `${host.startsWith("localhost") || host.startsWith("127.") ? "http" : proto}://${host}`;
}
