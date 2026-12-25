"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { demander } from "./demander";

/**
 * Prévient avant de quitter une page dont la saisie n'est pas enregistrée.
 *
 * Le navigateur sait le faire tout seul quand on ferme l'onglet ou qu'on recharge
 * (« beforeunload »), mais pas quand on change de page à l'intérieur du site : lien du
 * menu, recherche, bouton retour. On demande alors avec la fenêtre RecipeLog.
 *
 *   useQuitterSansPerdre(modifie && !enregistrement, "Cette recette n'est pas enregistrée.");
 *
 * Un `router.push` déclenché par un clic (recherche, menus) passe par `peutQuitter()`.
 */

let garde: string | null = null;

/** Rien à perdre, ou la personne accepte de perdre sa saisie. */
export async function peutQuitter(): Promise<boolean> {
  if (!garde) return true;
  const oui = await demander(`${garde}\n\nSi tu quittes la page maintenant, ce que tu as écrit sera perdu.`, {
    titre: "Quitter sans enregistrer ?",
    ok: "Quitter sans enregistrer",
    annuler: "Rester ici",
    danger: true,
  });
  if (oui) garde = null;
  return oui;
}

/** Lien interne qu'un clic normal ouvrirait dans cette page (sinon null). */
function lienInterne(e: MouseEvent): string | null {
  if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return null;
  const a = (e.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
  if (!a || (a.target && a.target !== "_self") || a.hasAttribute("download")) return null;
  const url = new URL(a.href, window.location.href);
  if (url.origin !== window.location.origin) return null;
  const ici = window.location;
  if (url.pathname === ici.pathname && url.search === ici.search) return null; // ancre de la même page
  return url.pathname + url.search + url.hash;
}

const MARQUE = "rlSaisie";

export function useQuitterSansPerdre(actif: boolean, message: string): void {
  const router = useRouter();

  useEffect(() => {
    if (!actif) return;
    garde = message;
    // Lu par AppGuard : pas de rechargement automatique après une mise à jour du site.
    document.documentElement.dataset.saisie = "1";

    const fermeture = (e: BeforeUnloadEvent) => {
      if (garde) e.preventDefault();
    };

    const clic = (e: MouseEvent) => {
      if (!garde) return;
      const href = lienInterne(e);
      if (!href) return;
      e.preventDefault();
      e.stopPropagation();
      void peutQuitter().then((oui) => {
        if (oui) router.push(href);
      });
    };

    // Bouton retour (ou glissé vers la droite sur téléphone) : une étape en plus dans
    // l'historique, à la même adresse, permet de demander avant de partir vraiment.
    const poser = () => window.history.pushState({ ...window.history.state, [MARQUE]: true }, "");
    if (!window.history.state?.[MARQUE]) poser();
    let demande = false;
    const retour = (e: PopStateEvent) => {
      if (!garde || e.state?.[MARQUE]) return;
      // La page n'a pas changé : Next n'a rien à faire.
      e.stopImmediatePropagation();
      if (demande) return;
      demande = true;
      poser();
      void peutQuitter().then((oui) => {
        demande = false;
        if (oui) window.history.go(-2);
      });
    };

    window.addEventListener("beforeunload", fermeture);
    document.addEventListener("click", clic, true);
    window.addEventListener("popstate", retour, true);
    return () => {
      garde = null;
      delete document.documentElement.dataset.saisie;
      window.removeEventListener("beforeunload", fermeture);
      document.removeEventListener("click", clic, true);
      window.removeEventListener("popstate", retour, true);
    };
  }, [actif, message, router]);
}
