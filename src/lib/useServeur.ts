"use client";

import { useEffect, useRef, useState } from "react";

/**
 * Lit sur le serveur ce dont une fenêtre a besoin, à son ouverture seulement.
 * `version` : une donnée de la page, qui change après un enregistrement (router.refresh) : on relit.
 * Pendant la relecture, l'ancienne donnée reste affichée.
 */
export function useServeur<T>(charger: () => Promise<T>, version: unknown): { data: T | null; erreur: boolean } {
  const [data, setData] = useState<T | null>(null);
  const [erreur, setErreur] = useState(false);
  const fn = useRef(charger);
  fn.current = charger;
  useEffect(() => {
    let fini = false;
    fn.current().then(
      (d) => {
        if (fini) return;
        setData(d);
        setErreur(false);
      },
      () => !fini && setErreur(true),
    );
    return () => {
      fini = true;
    };
  }, [version]);
  return { data, erreur };
}
