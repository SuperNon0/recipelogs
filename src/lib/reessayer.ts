/**
 * Coupure de réseau pendant un enregistrement (cave, laboratoire, 4G faible) ou site qui redémarre.
 *
 * Sans ça, une action qui ne part pas remplace toute la page par « Action impossible » et ce qui
 * était écrit est perdu. Ici, l'envoi est gardé de côté : la page reste comme elle est, et l'envoi
 * repart tout seul quand le réseau revient (s'il n'était jamais parti) ou avec « Réessayer ».
 * Ne concerne que les actions du site (en-tête Next-Action), jamais la lecture des pages.
 */
type Garde = { envoyer: () => void; abandonner: () => void; jamaisParti: boolean };

/** Le serveur n'a pas répondu lui-même : c'est la passerelle qui parle à sa place. */
const INJOIGNABLE = new Set([502, 503, 504]);

export function garderLesEnvois(fetchDorigine: typeof fetch, enLigne: () => boolean, prevenir: (nombre: number) => void) {
  const gardes = new Set<Garde>();

  const estUneAction = (init?: RequestInit) => init?.method === "POST" && new Headers(init.headers).has("next-action");

  const fetchSur: typeof fetch = (input, init) => {
    if (!estUneAction(init)) return fetchDorigine(input, init);
    return new Promise<Response>((ok, non) => {
      const mettreDeCote = (raison: unknown, jamaisParti: boolean) => {
        const g: Garde = {
          jamaisParti,
          envoyer: () => (retirer(g), void essayer()),
          abandonner: () => (retirer(g), raison instanceof Response ? ok(raison) : non(raison)),
        };
        gardes.add(g);
        prevenir(gardes.size);
      };
      const essayer = async () => {
        const parti = enLigne();
        try {
          const r = await fetchDorigine(input, init);
          if (INJOIGNABLE.has(r.status) && !r.headers.get("content-type")?.startsWith("text/x-component")) return mettreDeCote(r, false);
          ok(r);
        } catch (e) {
          if ((e as Error)?.name === "AbortError") return non(e);
          mettreDeCote(e, !parti);
        }
      };
      void essayer();
    });
  };
  const retirer = (g: Garde) => {
    gardes.delete(g);
    prevenir(gardes.size);
  };
  return {
    fetch: fetchSur,
    /** Le réseau revient : ce qui n'est jamais parti repart. Le reste attend « Réessayer » (il est peut-être déjà enregistré). */
    reseauRevenu: () => [...gardes].filter((g) => g.jamaisParti).forEach((g) => g.envoyer()),
    reessayer: () => [...gardes].forEach((g) => g.envoyer()),
    abandonner: () => [...gardes].forEach((g) => g.abandonner()),
  };
}
