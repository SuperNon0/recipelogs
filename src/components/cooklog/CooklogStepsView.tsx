"use client";

import { CookingPot, Play, Scale, Timer } from "lucide-react";
import { duree, peseeTropLourde, reperesDesEtapes, resumeMachine, tempsTotal, type Bloc } from "@/lib/cooklog/programmes";
import { useZoneRobot } from "./Telecommande";

const g = (v: number) => `${v.toLocaleString("fr-FR", { maximumFractionDigits: v < 100 ? 1 : 0 })} g`;

/**
 * Étapes d'une recette CookLog sur la fiche : la consigne, et en dessous la pastille de ce que fera
 * le robot. Les pesées suivent le multiplicateur ; durées, températures et vitesses jamais.
 */
export function CooklogStepsView({ blocs, coef = 1 }: { blocs: Bloc[]; coef?: number }) {
  const t = tempsTotal(blocs);
  const reperes = reperesDesEtapes(blocs);
  const zone = useZoneRobot();
  let no = 0;
  return (
    <div className="ck-vue">
      <p className="ck-vue-total">
        <CookingPot size={15} />
        {t.robot ? `${duree(t.robot)} de programmes` : "Sans programme"}
        {t.minuteurs ? ` · ${duree(t.minuteurs)} de minuteurs` : ""}
        {t.sansDuree ? ` · ${t.sansDuree} étape${t.sansDuree > 1 ? "s" : ""} sans durée` : ""}
      </p>
      {blocs.map((b, i) => {
        if (b.type === "partie") return b.name ? <h3 className="step-title" key={i}>{b.name}</h3> : null;
        no++;
        return (
          <div className="ck-vue-etape" key={i}>
            <b className="no">{no}</b>
            <div>
              {b.text && <p>{b.text}</p>}
              {b.machine && (
                <span className={`ck-pastille fixe ${b.machine.program}`}>
                  <span className="ck-pt" aria-hidden />
                  <span>{resumeMachine(b.machine)}</span>
                </span>
              )}
              {b.machine && zone && reperes[i] && (
                <button
                  type="button"
                  className="ck-lancer"
                  disabled={!zone.actif || !!zone.blocage}
                  title={zone.blocage ?? `Lancer l'étape ${reperes[i]} sur le robot`}
                  onClick={() => zone.lancerEtape(reperes[i]!)}
                >
                  <Play size={13} /> Lancer
                </button>
              )}
              {b.weigh && (
                <span className="ck-pastille fixe pesee">
                  <Scale size={14} />
                  <span>
                    Peser <b className="step-qty">{g(b.weigh.grams * coef)}</b> · {b.weigh.label}
                    {peseeTropLourde(b.weigh.grams, coef) && <em className="ck-ko"> en deux fois (plus de 5 kg)</em>}
                  </span>
                </span>
              )}
              {b.timer && (
                <span className="ck-pastille fixe minuteur">
                  <Timer size={14} />
                  <span>Minuteur {duree(b.timer.seconds)}</span>
                </span>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}
