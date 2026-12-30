import "./globals.css";

/**
 * Seulement pour l'ordre des feuilles de style : celle du hub (commun.css, posée par layout.tsx) doit passer AVANT
 * celle de RecipeLog, qui s'y ajoute. Importée dans layout.tsx, globals.css serait trouvée, donc écrite, la première.
 */
export default function Template({ children }: { children: React.ReactNode }) {
  return children;
}
