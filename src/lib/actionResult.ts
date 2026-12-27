/** Résultat standard d'une Server Action : succès, ou message d'erreur affichable. */
export type ActionResult = { ok: true } | { ok: false; error: string };

/** Une erreur dont le texte s'adresse à l'utilisateur (saisie, droits, limite de l'offre). */
export class ErreurAffichable extends Error {}

/**
 * En production, Next remplace le texte d'une erreur lancée par une Server Action par un message
 * anglais sans rapport. Une action qui lance des `ErreurAffichable` passe donc par ici : elles
 * reviennent en résultat, lisibles. Le reste (redirection, page introuvable, vraie panne) suit son cours.
 */
export async function enClair<T>(fn: () => Promise<T>): Promise<T | { ok: false; error: string }> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof ErreurAffichable) return { ok: false, error: e.message };
    throw e;
  }
}
