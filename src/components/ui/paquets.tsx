"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";

/** Lignes déjà dépliées par page : au retour sur la liste, on retrouve sa place. */
const deplie = new Map<string, number>();

/**
 * Longue liste affichée par paquets : la suite arrive toute seule en approchant du bas.
 * Quelques centaines de lignes d'un coup ralentissent un téléphone.
 */
export function usePaquets(total: number, taille = 100, nom = "") {
  const cle = `${usePathname()}|${nom}`;
  const [vues, setVues] = useState(() => deplie.get(cle) ?? taille);
  const reste = Math.max(0, total - vues);
  const plus = () =>
    setVues((n) => {
      deplie.set(cle, n + taille);
      return n + taille;
    });
  return { vues, suite: reste > 0 ? <Suite key={vues} reste={reste} plus={plus} /> : null };
}

function Suite({ reste, plus }: { reste: number; plus: () => void }) {
  const ref = useRef<HTMLButtonElement>(null);
  const suivant = useRef(plus);
  suivant.current = plus;
  useEffect(() => {
    if (!ref.current || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver((e) => e.some((x) => x.isIntersecting) && suivant.current(), { rootMargin: "800px" });
    io.observe(ref.current);
    return () => io.disconnect();
  }, []);
  return (
    <button ref={ref} type="button" className="fl-btn fl-btn-ghost" style={{ marginTop: 8 }} onClick={plus}>
      Afficher la suite ({reste})
    </button>
  );
}
