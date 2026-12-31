/**
 * Version du hub (RECIPELOG_AUTH_MODE=hub) : qui est connecté, d'après la façade hub/serveur.ts.
 *
 * La façade reçoit chaque requête de la Passerelle, vérifie X-Passerelle-Cle avec le kit du hub
 * (passerelle-auth.ts), puis la passe à Next.js, qui n'écoute que sur 127.0.0.1. Elle retire tout en-tête
 * x-recipelog-* venu de dehors et ajoute :
 *   x-recipelog-front : la clé tirée au hasard par la façade à son démarrage (RECIPELOG_FRONT_CLE de Next) ;
 *   x-recipelog-email, x-recipelog-nom, x-recipelog-admin : la personne vérifiée (vides sur un chemin public).
 * Next ne croit ces en-têtes que si x-recipelog-front est la bonne clé.
 */

export const FRONT_HEADER = "x-recipelog-front";
export const HUB_EMAIL_HEADER = "x-recipelog-email";
export const HUB_NOM_HEADER = "x-recipelog-nom";
export const HUB_ADMIN_HEADER = "x-recipelog-admin";
/** « 1 » : demande faite par la façade elle-même (Mes données), jamais par un visiteur. */
export const INTERNE_HEADER = "x-recipelog-interne";

type Entetes = { get(nom: string): string | null };

export function hubMode(env: NodeJS.ProcessEnv = process.env): boolean {
  return (env.RECIPELOG_AUTH_MODE ?? "").trim().toLowerCase() === "hub";
}

/** Comparaison à temps constant, sans node:crypto (le middleware tourne aussi hors de Node). */
export function memeCle(recu: string | null | undefined, attendu: string | null | undefined): boolean {
  const a = recu ?? "";
  const b = attendu ?? "";
  if (b.length < 32 || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < b.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** La requête vient bien de la façade. */
export function vientDeLaFacade(h: Entetes, env: NodeJS.ProcessEnv = process.env): boolean {
  return memeCle(h.get(FRONT_HEADER), env.RECIPELOG_FRONT_CLE);
}

export type PersonneHub = { email: string; nom: string; admin: boolean };

/** La personne connectée par la Passerelle, ou null (chemin public, ou pas la façade). */
export function personneHub(h: Entetes, env: NodeJS.ProcessEnv = process.env): PersonneHub | null {
  if (!vientDeLaFacade(h, env)) return null;
  const email = (h.get(HUB_EMAIL_HEADER) ?? "").trim().toLowerCase();
  if (!email || email.length > 320 || !email.includes("@")) return null;
  let nom = h.get(HUB_NOM_HEADER) ?? "";
  try {
    nom = decodeURIComponent(nom);
  } catch {
    nom = "";
  }
  return { email, nom: nom.slice(0, 200), admin: h.get(HUB_ADMIN_HEADER) === "1" };
}
