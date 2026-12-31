"use client";

import { Search } from "lucide-react";
import { openSearch } from "./CommandPalette";

/** Recherche dans tout RecipeLog (recettes, ingrédients, étapes, fournisseurs…). Dans la page : la barre est au hub. */
export function SearchField() {
  return (
    <button type="button" className="champ recherche-tout" onClick={openSearch}>
      <Search size={17} />
      <span>Rechercher partout dans RecipeLog…</span>
    </button>
  );
}
