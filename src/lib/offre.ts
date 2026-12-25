import { roleCan, type Viewer } from "@/lib/auth/viewer";
import { authMode } from "@/lib/auth/config";
import { getEquipe, getQuotaIA } from "@/lib/auth/passerelle";
import { octetsUtilises, videosCeMois } from "@/lib/limites";
import { ficheDe, type Limites, type ModuleCle } from "@/lib/modules";
import { prisma } from "@/lib/prisma";

/** Page « Mon offre » : ce que le client a, où il en est, et ce qu'il peut demander. */

/** Voir où en est le site et demander une partie en plus : ceux qui gèrent les comptes ou le site. */
export const gereOffre = (viewer: Viewer) => roleCan(viewer, "accounts.manage") || roleCan(viewer, "site.update");

/** Ce qu'on peut demander : une partie du site, plus de place, ou continuer après un essai. */
export type Sujet = ModuleCle | "plus" | "continuer";

/** Première phrase de la demande, écrite par le site : elle sert aussi à retrouver une demande déjà envoyée. */
export function phraseDemande(sujet: Sujet): string {
  if (sujet === "continuer") return "Je voudrais continuer avec RecipeLog.";
  if (sujet === "plus") return "Je voudrais une offre plus grande.";
  return `Je voudrais ajouter « ${ficheDe(sujet).nom} » à mon offre.`;
}

export type Compteur = { nom: string; utilise: number; max: number | null; unite?: string; aide: string };

/**
 * Où en est le site : lectures IA du mois, comptes, recettes, puis les autres nombres seulement s'ils
 * sont limités. Un nombre qu'on n'arrive pas à lire (plateforme injoignable) n'est pas affiché.
 */
export async function compteurs(off: ReadonlySet<ModuleCle>, limites: Limites): Promise<Compteur[]> {
  const oidc = authMode() === "oidc";
  const [quota, equipe, recettes, cahiers, themes, roles, videos, octets] = await Promise.all([
    off.has("ia") ? null : getQuotaIA(),
    off.has("utilisateurs") || !oidc ? null : getEquipe({ timeoutMs: 4000 }),
    off.has("recettes") ? null : prisma.recipe.count(),
    limites.cahiers && !off.has("cahiers") ? prisma.cookbook.count() : null,
    limites.themes && !off.has("themes") ? prisma.pdfTheme.count({ where: { presetKey: null } }) : null,
    limites.roles && !off.has("roles") ? prisma.role.count({ where: { isAdmin: false } }) : null,
    limites.videosMois && !off.has("imports") ? videosCeMois() : null,
    limites.fichiersMo ? octetsUtilises() : null,
  ]);
  const liste: (Compteur | null)[] = [
    quota?.ok && quota.quota.disponible && quota.quota.limite > 0
      ? { nom: "Lectures par IA ce mois-ci", utilise: quota.quota.utilise, max: quota.quota.limite, aide: "Une facture ou une mercuriale lue par l'IA compte pour une lecture, quel que soit son nombre de pages. Le compteur repart à zéro le 1er de chaque mois." }
      : null,
    equipe?.ok ? { nom: "Comptes", utilise: equipe.equipe.membres.length, max: equipe.equipe.max, aide: "Les personnes qui peuvent se connecter à ton RecipeLog, toi compris." } : null,
    recettes === null ? null : { nom: "Recettes", utilise: recettes, max: limites.recettes ?? null, aide: "Toutes tes recettes, avec les variantes et les sous-recettes. Au maximum, tu gardes et tu modifies les tiennes, mais tu ne peux plus en ajouter." },
    cahiers === null ? null : { nom: "Cahiers", utilise: cahiers, max: limites.cahiers!, aide: "Le nombre de cahiers de recettes que tu peux avoir en même temps." },
    themes === null ? null : { nom: "Thèmes PDF", utilise: themes, max: limites.themes!, aide: "Les thèmes que tu as créés. Ceux fournis par RecipeLog ne comptent pas." },
    roles === null ? null : { nom: "Rôles", utilise: roles, max: limites.roles!, aide: "Les rôles que tu as créés, en plus d'Administrateur." },
    videos === null ? null : { nom: "Liens et vidéos lus ce mois-ci", utilise: videos, max: limites.videosMois!, aide: "Les vidéos et les pages de recette lues par Claude. Le compteur repart à zéro le 1er de chaque mois." },
    octets === null ? null : { nom: "Place pour les fichiers", utilise: Math.ceil(octets / 1024 / 1024), max: limites.fichiersMo!, unite: "Mo", aide: "La place prise par tes factures, tes mercuriales et tes photos (1 024 Mo font 1 Go)." },
  ];
  return liste.filter((c) => c !== null);
}

/** « 12 janvier 2027 » pour une date AAAA-MM-JJ. */
export const jourEnLettres = (jour: string) => new Date(`${jour}T12:00:00Z`).toLocaleDateString("fr-FR", { timeZone: "UTC", day: "numeric", month: "long", year: "numeric" });
