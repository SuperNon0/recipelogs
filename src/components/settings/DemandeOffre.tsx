"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { CircleCheck, Send } from "lucide-react";
import { demanderOffre } from "@/app/actions/support";
import { ModalOverlay } from "@/components/ModalOverlay";
import { Help } from "@/components/ui/Help";
import type { Sujet } from "@/lib/offre";

/** « Demander » dans Mon offre : un mot si on veut, et la demande part au support de RecipeLog. */
export function DemandeOffre({ sujet, phrase, texte, principal, dejaEnvoyee }: { sujet: Sujet; phrase: string; texte: string; principal: boolean; dejaEnvoyee: boolean }) {
  const router = useRouter();
  const [ouvert, setOuvert] = useState(false);
  const [mot, setMot] = useState("");
  const [envoyee, setEnvoyee] = useState(dejaEnvoyee);
  const [erreur, setErreur] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  if (envoyee) {
    return (
      <span className="offre-envoyee">
        <CircleCheck size={15} /> Demandé
      </span>
    );
  }

  function envoyer(ev: React.FormEvent) {
    ev.preventDefault();
    setErreur(null);
    startTransition(async () => {
      const r = await demanderOffre(sujet, mot);
      if (!r.ok) return setErreur(r.error);
      setOuvert(false);
      setEnvoyee(true);
      router.refresh();
    });
  }

  return (
    <>
      <button type="button" className={`fl-btn ${principal ? "fl-btn-primary" : "fl-btn-secondary"}`} onClick={() => setOuvert(true)}>
        {texte}
      </button>
      {ouvert && (
        <ModalOverlay title="Ta demande" onClose={() => setOuvert(false)}>
          <form className="sup-form offre-demande" onSubmit={envoyer}>
            <p>{phrase}</p>
            <label>
              <span className="sup-lbl">
                Un mot à ajouter (si tu veux)
                <Help title="Un mot à ajouter" example="« À partir de janvier, pour 3 personnes. »">
                  Quand tu en as besoin, pour combien de personnes, une question sur le prix… Rien ne change et rien n&apos;est facturé tant qu&apos;on
                  n&apos;en a pas parlé ensemble.
                </Help>
              </span>
              <textarea className="fl-input" rows={3} maxLength={2000} value={mot} onChange={(e) => setMot(e.target.value)} />
            </label>
            <p className="set-note">La réponse arrive par e-mail, et dans Paramètres → Signaler un problème.</p>
            {erreur && <p className="acct-msg err">{erreur}</p>}
            <div className="acct-actions">
              <button type="submit" className="fl-btn fl-btn-primary" disabled={pending}>
                <Send size={15} /> {pending ? "Envoi…" : "Envoyer la demande"}
              </button>
              <button type="button" className="fl-btn fl-btn-secondary" onClick={() => setOuvert(false)}>
                Annuler
              </button>
            </div>
          </form>
        </ModalOverlay>
      )}
    </>
  );
}
