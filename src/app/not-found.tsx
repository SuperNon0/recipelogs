import Link from "next/link";
import { SearchX } from "lucide-react";

/**
 * Page introuvable : adresse fausse, élément supprimé, ou caché pour ce rôle
 * (requireVisibleRecipe et compagnie répondent « introuvable » exprès, sans dire pourquoi).
 */
export default function NotFound() {
  return (
    <div className="access-card" style={{ margin: "40px auto" }}>
      <div className="access-icon">
        <SearchX size={28} strokeWidth={1.6} />
      </div>
      <h1>Page introuvable</h1>
      <p className="access-text">
        Cette page n&apos;existe pas ou plus. Elle a peut-être été supprimée, ou elle n&apos;est pas ouverte à ton compte.
      </p>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", justifyContent: "center" }}>
        <Link href="/" className="fl-btn fl-btn-primary">
          Retour à l&apos;accueil
        </Link>
      </div>
    </div>
  );
}
