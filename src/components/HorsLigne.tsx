"use client";

import { useEffect, useRef, useState } from "react";
import { WifiOff } from "lucide-react";
import { garderLesEnvois } from "@/lib/reessayer";

/** Bandeau « Pas de connexion » : un enregistrement attend le réseau, rien n'est perdu (src/lib/reessayer.ts). */
export function HorsLigne() {
  const [enAttente, setEnAttente] = useState(0);
  const envois = useRef<ReturnType<typeof garderLesEnvois> | null>(null);

  useEffect(() => {
    const dorigine = window.fetch;
    const g = garderLesEnvois(dorigine.bind(window), () => navigator.onLine, setEnAttente);
    envois.current = g;
    window.fetch = g.fetch;
    const revenu = () => window.setTimeout(g.reseauRevenu, 800); // le wifi « revient » un peu avant de marcher
    window.addEventListener("online", revenu);
    return () => {
      window.removeEventListener("online", revenu);
      window.fetch = dorigine;
      g.abandonner();
    };
  }, []);

  if (!enAttente) return null;
  return (
    <div className="maj-dispo hors-ligne" role="alert">
      <WifiOff size={16} style={{ flex: "none" }} />
      <span>Pas encore enregistré : le site ne répond pas. Rien n&apos;est perdu, reste sur cette page.</span>
      <button type="button" className="fl-btn fl-btn-primary" onClick={() => envois.current?.reessayer()}>
        Réessayer
      </button>
      <button type="button" className="fl-btn fl-btn-ghost" onClick={() => envois.current?.abandonner()}>
        Abandonner
      </button>
    </div>
  );
}
