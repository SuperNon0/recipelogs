"use client";

import { useEffect } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { doitRecharger } from "@/lib/appGuard";
import { peutQuitter } from "@/components/ui/quitterSansPerdre";
import type { NavCounts } from "@/lib/navCounts";

type LienBarre = { nom: string; adresse: string; icone?: string; page?: string; pastille?: number };
type CommunHub = {
  occupe?: number;
  groupe?: (nom: string, liens: LienBarre[], options?: { vide?: string }) => void;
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
export function Commun({ dossiers }: { dossiers: Pick<NavCounts, "folders" | "noFolder"> }) {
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
    const poser = () => {
      f.Commun?.groupe?.("Dossiers", [
        ...dossiers.folders.map((d) => ({ nom: d.name, adresse: `/recipes?folder=${d.id}`, icone: "layers", page: `dossier-${d.id}` })),
        ...(dossiers.noFolder > 0 ? [{ nom: "Sans dossier", adresse: "/recipes?folder=none", icone: "layers", page: "dossier-none" }] : []),
      ]);
      f.Encre?.nav?.marquer?.(document.body.dataset.page);
    };
    if (f.Commun) return poser();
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
    return () => s.removeEventListener("load", poser);
  }, [dossiers]);

  useEffect(() => {
    const clic = (e: MouseEvent) => {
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
