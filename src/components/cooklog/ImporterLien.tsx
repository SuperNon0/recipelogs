"use client";

import { useState, useTransition } from "react";
import { Link2 } from "lucide-react";
import { importerLienCooklog } from "@/app/actions/cooklog";
import { Help } from "@/components/ui/Help";

/** « Partir d'un lien » sur la page Nouvelle recette CookLog (idée s1). */
export function ImporterLien() {
  const [lien, setLien] = useState("");
  const [erreur, setErreur] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <form
      className="ck-lien"
      onSubmit={(e) => {
        e.preventDefault();
        setErreur(null);
        start(async () => {
          const r = await importerLienCooklog(lien);
          if (r && !r.ok) setErreur(r.error);
        });
      }}
    >
      <label className="ck-champ">
        <span>
          Partir d&apos;un lien
          <Help title="Partir d'un lien">
            Colle l&apos;adresse d&apos;une recette Cookomix, Yummix, Marmiton ou d&apos;un blog. RecipeLog lit la recette publiée
            par la page (titre, ingrédients, étapes) et la range dans le dossier CookLog. Les réglages écrits façon Thermomix
            (« 5 min / 90 °C / vitesse 2 », « Varoma 20 min ») deviennent des programmes du Monsieur Cuisine, ramenés à
            ses limites (par exemple vitesse 3 au plus à chaud). Tu arrives ensuite sur la recette pour tout vérifier.
          </Help>
        </span>
        <span className="ck-lien-ligne">
          <input className="fl-input" type="url" inputMode="url" placeholder="https://www.cookomix.com/recettes/…" value={lien} onChange={(e) => setLien(e.target.value)} />
          <button type="submit" className="fl-btn fl-btn-secondary" disabled={pending || !lien.trim()}>
            <Link2 size={15} /> {pending ? "Lecture…" : "Importer"}
          </button>
        </span>
      </label>
      {erreur && <p className="ck-ko">{erreur}</p>}
    </form>
  );
}
