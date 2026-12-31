/**
 * Version du hub : une erreur de RecipeLog va dans le journal du site (kit.noterErreur, lu par le hub).
 * Elle passe par le serveur interne de la façade (hub/serveur.ts). Ne lance jamais, n'attend pas plus de 3 s.
 */
export async function signalerErreur(e: unknown, ou = "", chemin = ""): Promise<void> {
  const url = process.env.RECIPELOG_FACADE_URL;
  if (!url) return;
  const texte = e instanceof Error ? e.message : String(e);
  try {
    await fetch(`${url}/erreur`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-recipelog-front": process.env.RECIPELOG_FRONT_CLE ?? "" },
      body: JSON.stringify({
        message: `${ou ? `${ou} : ` : ""}${texte}`.trim().slice(0, 500),
        detail: (e instanceof Error ? (e.stack ?? "") : "").slice(0, 4000),
        chemin: chemin.slice(0, 200),
      }),
      signal: AbortSignal.timeout(3000),
    });
  } catch {
    /* le journal du hub n'est pas joignable : l'erreur reste dans la sortie du serveur */
  }
}
