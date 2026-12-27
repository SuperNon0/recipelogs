"use client";

import { useState, useTransition } from "react";
import { unstable_rethrow } from "next/navigation";

type Reponse = void | { ok: boolean; error?: string };

/**
 * Envoie un formulaire sans perdre ce qui est écrit. (Avec `<form action={…}>`, React vide les
 * champs dès que l'action rend la main, même quand elle a refusé.)
 */
export function useEnvoi(action: (formData: FormData) => Promise<Reponse>, apres?: () => void) {
  const [erreur, setErreur] = useState<string | null>(null);
  const [envoi, start] = useTransition();
  const envoyer = (formData: FormData) =>
    start(async () => {
      setErreur(null);
      let r: Reponse;
      try {
        r = await action(formData);
      } catch (e) {
        unstable_rethrow(e); // redirection après l'enregistrement
        setErreur("Rien n'a été enregistré : la connexion a coupé ou le site ne répond pas. Ce que tu as écrit est toujours là, réessaie.");
        return;
      }
      if (r && !r.ok) setErreur(r.error ?? "Rien n'a été enregistré.");
      else apres?.();
    });
  return { envoyer, envoi, erreur, setErreur };
}

/** Formulaire simple (nom d'un cahier, d'une liste…) : garde la saisie et montre l'erreur. */
export function Formulaire({ action, children, ...props }: { action: (formData: FormData) => Promise<Reponse>; children: React.ReactNode } & Omit<React.ComponentProps<"form">, "action" | "onSubmit">) {
  const { envoyer, envoi, erreur } = useEnvoi(action);
  return (
    <form
      {...props}
      aria-busy={envoi}
      onSubmit={(e) => {
        e.preventDefault();
        if (!envoi) envoyer(new FormData(e.currentTarget));
      }}
    >
      {children}
      {erreur && <p className="ing-fact-msg" data-err="true" role="alert">{erreur}</p>}
    </form>
  );
}
