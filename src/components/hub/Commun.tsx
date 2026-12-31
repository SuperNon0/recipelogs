"use client";

import { useEffect } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { doitRecharger } from "@/lib/appGuard";
import { peutQuitter } from "@/components/ui/quitterSansPerdre";
import type { NavCounts } from "@/lib/navCounts";

type LienBarre = { nom: string; adresse: string; icone?: string; page?: string; pastille?: number };
type CommunHub = {
  occupe?: number;
  groupe?: (nom: string, liens: LienBarre[], options?: { vide?: string; bouton?: { attribut: string; titre: string } }) => void;
  pastille?: (page: string, nombre: number) => void;
};
type Fenetre = Window & { Commun?: CommunHub; Encre?: { nav?: { marquer?: (page?: string) => void } } };

/** Le menu à allumer pour une adresse : les mêmes noms que kit.menu({ page }) dans hub/serveur.ts. */
export function pageDuMenu(chemin: string, dossier: string | null): string {
  if (chemin === "/") return "accueil";
  if (chemin === "/recipes" && dossier) return `dossier-${dossier}`;
  if (chemin.startsWith("/fournisseurs/commandes")) return "commandes";
  if (chemin.startsWith("/settings/ingredients")) return "ingredients";
  if (chemin.startsWith("/settings") || chemin === "/produits-vendus") return "parametres";
  return chemin.split("/")[1];
}

/**
 * L'interface commune du hub (/commun/v1/commun.js) dans RecipeLog. Le hub dessine toutes les barres ; ici, on lui dit
 * quelle page est ouverte et quels dossiers montrer, et ses liens changent de page sans recharger.
 * Chargé après React, jamais dans <head> : il ajoute la barre dans la page, et React l'enlèverait (erreur 418).
 */
export function Commun({ nombres }: { nombres: NavCounts | null }) {
  const chemin = usePathname();
  const dossier = useSearchParams().get("folder");
  const routeur = useRouter();
  const page = pageDuMenu(chemin, dossier);

  useEffect(() => {
    document.body.dataset.page = page;
    (window as Fenetre).Encre?.nav?.marquer?.(page);
  }, [page]);

  useEffect(() => {
    const f = window as Fenetre;
    // Les nombres ne sont que dans le menu de gauche : sur un onglet du téléphone, le hub les annonce « en attente ».
    const large = window.matchMedia("(min-width: 1000px)");
    const compter = () => {
      for (const [page, n] of Object.entries(nombres?.menus ?? {})) f.Commun?.pastille?.(page, large.matches ? n : 0);
    };
    const poser = () => {
      if (nombres) {
        compter();
        f.Commun?.groupe?.(
          "Dossiers",
          [
            ...nombres.folders.map((d) => ({ nom: d.name, adresse: `/recipes?folder=${d.id}`, icone: "layers", page: `dossier-${d.id}`, pastille: d.count })),
            ...(nombres.noFolder > 0 ? [{ nom: "Sans dossier", adresse: "/recipes?folder=none", icone: "layers", page: "dossier-none", pastille: nombres.noFolder }] : []),
          ],
          { bouton: { attribut: "data-nouveau-dossier", titre: "Nouveau dossier" }, vide: "Aucun dossier" },
        );
      }
      f.Encre?.nav?.marquer?.(document.body.dataset.page);
    };
    large.addEventListener("change", compter);
    const fin = () => large.removeEventListener("change", compter);
    if (f.Commun) {
      poser();
      return fin;
    }
    let s = document.querySelector<HTMLScriptElement>("script[data-commun]");
    if (!s) {
      s = document.createElement("script");
      s.src = "/commun/v1/commun.js";
      s.dataset.commun = "";
      document.head.append(s);
      // Le hub recharge la page tout seul quand le site ou l'interface change, sauf si quelque chose est en cours :
      // une fenêtre ou un formulaire de RecipeLog compte aussi (sinon la saisie serait perdue).
      s.addEventListener("load", () => {
        const c = f.Commun;
        if (!c) return;
        Object.defineProperty(c, "occupe", {
          configurable: true,
          get: () => (doitRecharger(document, window.location.pathname) ? 0 : 1),
        });
      });
    }
    s.addEventListener("load", poser);
    return () => {
      fin();
      s.removeEventListener("load", poser);
    };
  }, [nombres]);

  useEffect(() => {
    const clic = (e: MouseEvent) => {
      if ((e.target as Element).closest?.("[data-nouveau-dossier]")) {
        void peutQuitter().then((oui) => oui && routeur.push("/settings/folders?nouveau=1"));
        return;
      }
      const a = (e.target as Element).closest?.<HTMLAnchorElement>(".side a.side-it, .tabbar a.tab");
      if (!a || e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || a.target) return;
      if (a.origin !== location.origin || a.pathname === "/parametres") return; // Paramètres : page du hub, vrai chargement
      e.preventDefault();
      void peutQuitter().then((oui) => oui && routeur.push(a.pathname + a.search));
    };
    document.addEventListener("click", clic);
    return () => document.removeEventListener("click", clic);
  }, [routeur]);

  return null;
}
