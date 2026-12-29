"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { History } from "lucide-react";
import { restaurerVersionAvantRobot } from "@/app/actions/cooklog";
import { Help } from "@/components/ui/Help";
import { demander } from "@/components/ui/demander";
import { useCan } from "@/components/auth/Permissions";

/** Bandeau « Modifiée sur le robot » avec retour à la version d'avant (contrat §5). */
export function AvantRobot({ recipeId, par, avant }: { recipeId: number; par: string; avant: string | null }) {
  const can = useCan();
  const router = useRouter();
  const [erreur, setErreur] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <p className="ck-avant">
      <History size={15} />
      <span>
        Modifiée sur le robot <b>{par}</b>
        {avant ? ` le ${new Date(avant).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" })}` : ""}.
        {erreur && <em className="ck-ko"> {erreur}</em>}
      </span>
      {avant && can("recipes.edit") && (
        <button
          type="button"
          className="fl-btn fl-btn-secondary"
          disabled={pending}
          onClick={async () => {
            if (!(await demander("Le nom, les ingrédients et les étapes reviennent comme avant cette modification. La version actuelle est gardée : tu pourras y revenir de la même façon.", { titre: "Revenir à la version d'avant ?", ok: "Revenir", danger: false }))) return;
            start(async () => {
              const r = await restaurerVersionAvantRobot(recipeId);
              if (r.ok) router.refresh();
              else setErreur(r.error);
            });
          }}
        >
          Revenir à la version d&apos;avant
        </button>
      )}
      <Help title="Modifiée sur le robot">
        Cette recette a été changée depuis l&apos;appli CookLog du robot. RecipeLog garde la version d&apos;avant : « Revenir à
        la version d&apos;avant » la remet (nom, ingrédients, étapes) et garde l&apos;actuelle à sa place, pour pouvoir changer d&apos;avis.
      </Help>
    </p>
  );
}
