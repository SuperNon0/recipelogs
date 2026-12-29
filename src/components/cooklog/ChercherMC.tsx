"use client";

import { useState, useTransition } from "react";
import { Copy, Search, Star } from "lucide-react";
import { chercherMonsieurCuisine, copierMonsieurCuisine } from "@/app/actions/cooklog";
import { Help } from "@/components/ui/Help";

type Trouvee = { id: number; nom: string; note: number; avis: number };

/** « Partir d'une recette Monsieur Cuisine » (idée s2) : chercher, puis copier dans le dossier CookLog. */
export function ChercherMC() {
  const [q, setQ] = useState("");
  const [liste, setListe] = useState<Trouvee[] | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [copie, setCopie] = useState<number | null>(null);
  const [pending, start] = useTransition();
  return (
    <div className="ck-lien">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          setErreur(null);
          start(async () => {
            const r = await chercherMonsieurCuisine(q);
            if (r.ok) setListe(r.recettes);
            else setErreur(r.error);
          });
        }}
      >
        <label className="ck-champ">
          <span>
            Partir d&apos;une recette Monsieur Cuisine
            <Help title="Recettes Monsieur Cuisine">
              Cherche parmi les recettes officielles du Monsieur Cuisine Smart publiées sur le site monsieur-cuisine.com (les
              mêmes que sur le robot). « Copier » en fait ta recette dans le dossier CookLog, avec ses programmes ramenés aux
              limites du robot : à toi de l&apos;adapter. La copie reste dans ton RecipeLog, pour toi seul. La première
              recherche lit la liste du site et peut prendre quelques secondes.
            </Help>
          </span>
          <span className="ck-lien-ligne">
            <input className="fl-input" type="search" placeholder="Risotto, crème pâtissière…" value={q} onChange={(e) => setQ(e.target.value)} />
            <button type="submit" className="fl-btn fl-btn-secondary" disabled={pending || q.trim().length < 2}>
              <Search size={15} /> {pending && copie == null ? "Recherche…" : "Chercher"}
            </button>
          </span>
        </label>
      </form>
      {erreur && <p className="ck-ko">{erreur}</p>}
      {liste && (
        liste.length === 0 ? (
          <p className="ck-tc-note ck-mc-vide">Aucune recette de ce nom.</p>
        ) : (
          <ul className="ck-mc">
            {liste.map((r) => (
              <li key={r.id}>
                <span className="ck-mc-nom">{r.nom}</span>
                {r.avis > 0 && (
                  <small>
                    <Star size={12} /> {r.note.toLocaleString("fr-FR", { maximumFractionDigits: 1 })} ({r.avis})
                  </small>
                )}
                <button
                  type="button"
                  className="fl-btn fl-btn-secondary"
                  disabled={pending}
                  onClick={() => {
                    setCopie(r.id);
                    setErreur(null);
                    start(async () => {
                      const res = await copierMonsieurCuisine(r.id);
                      if (res && !res.ok) setErreur(res.error);
                      setCopie(null);
                    });
                  }}
                >
                  <Copy size={14} /> {copie === r.id ? "Copie…" : "Copier"}
                </button>
              </li>
            ))}
          </ul>
        )
      )}
    </div>
  );
}
