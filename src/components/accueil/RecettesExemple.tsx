"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { GraduationCap, Trash2 } from "lucide-react";
import { deleteExamples, keepExamples, recipeDeletionNote } from "@/app/actions/recipes";
import { demander } from "@/components/ui/demander";
import { Help } from "@/components/ui/Help";

const pluriel = (n: number) => (n > 1 ? "s" : "");

/** Accueil d'un site tout neuf : ses recettes d'exemple, à effacer d'un coup ou à garder. */
export function RecettesExemple({ effacer, gardees, peutGarder }: { effacer: { id: number; name: string }[]; gardees: string[]; peutGarder: boolean }) {
  const router = useRouter();
  const [erreur, setErreur] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const n = effacer.length + gardees.length;

  async function toutEffacer() {
    setErreur(null);
    const note = await recipeDeletionNote(effacer.map((r) => r.id)).catch(() => "");
    const reste = gardees.length ? `\n\n${gardees.map((g) => `« ${g} »`).join(", ")} : une de tes recettes s'en sert, donc on la garde.` : "";
    if (!(await demander(`${effacer.map((r) => r.name).join(", ")}.${reste}${note ? `\n\n${note}` : ""}\n\nTes propres recettes ne bougent pas.`, { titre: "Effacer les recettes d'exemple ?", ok: "Effacer", danger: true }))) return;
    startTransition(async () => {
      const r = await deleteExamples();
      if (!r.ok) setErreur(r.error);
      router.refresh();
    });
  }

  return (
    <div className="acct-card exemples">
      <div className="exemples-tete">
        <GraduationCap size={18} />
        <b>
          {n} recette{pluriel(n)} d&apos;exemple pour essayer
          <Help title="Recettes d'exemple" example="Tu as repris « Cookies chocolat noisette » à ta façon : enlève son étiquette « exemple », puis efface les autres.">
            Ouvre-les, change-les, imprime-les : elles sont là pour découvrir RecipeLog. Elles portent l&apos;étiquette « exemple ». « Effacer »
            les enlève toutes d&apos;un coup, sauf celles dont tu as retiré l&apos;étiquette et celles qui servent dans une de tes recettes. « Les
            garder » enlève l&apos;étiquette de toutes, et elles deviennent des recettes comme les autres.
          </Help>
        </b>
      </div>
      {erreur && <p className="acct-msg err">{erreur}</p>}
      <div className="acct-actions">
        {effacer.length > 0 && (
          <button type="button" className="fl-btn fl-btn-secondary" disabled={pending} onClick={toutEffacer}>
            <Trash2 size={15} /> {pending ? "Un instant…" : "Effacer les exemples"}
          </button>
        )}
        {peutGarder && (
          <button
            type="button"
            className="fl-btn fl-btn-ghost"
            disabled={pending}
            onClick={() =>
              startTransition(async () => {
                await keepExamples();
                router.refresh();
              })
            }
          >
            Les garder
          </button>
        )}
      </div>
    </div>
  );
}
