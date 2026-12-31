import { prisma } from "@/lib/prisma";
import { normalizeTeam } from "./cloudflare";
import { isDemo } from "@/lib/demo";

/**
 * Réglages des comptes, rangés dans la table settings (clé « auth »).
 * enabled = false : le site marche comme avant les comptes (Cloudflare seul
 * filtre l'entrée, tout le monde a tous les droits).
 *
 * Secours : RECIPELOG_AUTH_OFF=1 dans le .env du serveur coupe les comptes
 * sans toucher à la base (si Cloudflare change de clé ou d'équipe et que plus
 * personne ne peut entrer). Ignoré sur la plateforme (mode oidc) : là, rien
 * d'autre ne filtre l'entrée, couper les comptes ouvrirait le site à tout internet.
 */
export type AuthSettings = { enabled: boolean; team: string; aud: string };

const KEY = "auth";

/**
 * Comment les visiteurs prouvent qui ils sont :
 * - cloudflare (installations LXC) : jeton de Cloudflare Access ;
 * - oidc (plateforme, RECIPELOG_AUTH_MODE=oidc) : connexion par Authentik,
 *   puis cookie de session signé (plateforme/connexion.md).
 */
export type AuthMode = "cloudflare" | "oidc" | "hub";

/**
 * - hub (version du hub, RECIPELOG_AUTH_MODE=hub, branche « hub ») : le site est derrière la Passerelle de
 *   super-nono.cc. Authentik connecte avant, la façade (hub/serveur.ts) vérifie la clé de la Passerelle et
 *   seule elle atteint Next.js (127.0.0.1). Un seul utilisateur : pas de comptes ni de rôles dans le site.
 */
export function authMode(): AuthMode {
  const m = process.env.RECIPELOG_AUTH_MODE?.trim().toLowerCase();
  return m === "oidc" ? "oidc" : m === "hub" ? "hub" : "cloudflare";
}

export async function getAuthSettings(): Promise<AuthSettings> {
  const row = await prisma.setting.findUnique({ where: { key: KEY } });
  const v = (row?.value ?? {}) as Partial<AuthSettings>;
  // Plateforme : les comptes sont toujours activés (Authentik filtre l'entrée).
  // Hub : jamais de comptes dans le site (Authentik et le hub disent qui entre).
  if (authMode() === "hub") return { enabled: false, team: "", aud: "" };
  const on = authMode() === "oidc" || v.enabled === true;
  return {
    enabled: on && !authForcedOff() && !isDemo(),
    team: typeof v.team === "string" ? v.team : "",
    aud: typeof v.aud === "string" ? v.aud : "",
  };
}

export async function saveAuthSettings(next: AuthSettings): Promise<void> {
  const value = { enabled: next.enabled, team: normalizeTeam(next.team), aud: next.aud.trim() };
  await prisma.setting.upsert({ where: { key: KEY }, update: { value }, create: { key: KEY, value } });
}

export function authForcedOff(): boolean {
  return authMode() === "cloudflare" && process.env.RECIPELOG_AUTH_OFF === "1";
}
