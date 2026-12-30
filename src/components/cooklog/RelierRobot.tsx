"use client";

import Link from "next/link";
import { useEffect, useState, useTransition } from "react";
import { CheckCircle2, CookingPot, Link2, TimerOff, X } from "lucide-react";
import { accepterRobot, refuserRobot } from "@/app/actions/cooklog";
import { Help } from "@/components/ui/Help";

type Liaison = { nom: string; modele: string | null; version: string | null; expire: string };

/** « Relier ce robot ? » : accepter donne au robot une clé (lecture et état seulement au début). */
export function RelierRobot({ code, liaison }: { code: string; liaison: Liaison | null }) {
  const [nom, setNom] = useState(liaison?.nom ?? "");
  const [fin, setFin] = useState<"relie" | "refuse" | null>(null);
  const [erreur, setErreur] = useState<string | null>(null);
  const [reste, setReste] = useState(() => (liaison ? Math.max(0, Date.parse(liaison.expire) - Date.now()) : 0));
  const [pending, start] = useTransition();

  useEffect(() => {
    if (!liaison || fin) return;
    const t = setInterval(() => setReste(Math.max(0, Date.parse(liaison.expire) - Date.now())), 1000);
    return () => clearInterval(t);
  }, [liaison, fin]);

  if (fin === "relie") {
    return (
      <div className="ck-relier ok">
        <CheckCircle2 size={28} />
        <h2>Robot relié</h2>
        <p>
          Dans quelques secondes, le robot reçoit sa clé et affiche « Relié ». Il peut déjà <b>lire</b> le dossier
          CookLog et <b>envoyer son état</b>. Pour qu&apos;il puisse aussi enregistrer des recettes ou recevoir des
          ordres, coche ces droits dans Paramètres → CookLog.
        </p>
        <Link href="/settings/cooklog" className="fl-btn fl-btn-primary">Réglages CookLog</Link>
      </div>
    );
  }
  if (fin === "refuse") {
    return (
      <div className="ck-relier">
        <X size={28} />
        <h2>Liaison refusée</h2>
        <p>Le robot affiche « Refusé » et ne reçoit aucune clé.</p>
      </div>
    );
  }
  if (!liaison || reste <= 0) {
    return (
      <div className="ck-relier">
        <TimerOff size={28} />
        <h2>Code expiré ou déjà utilisé</h2>
        <p>
          Un code ne sert qu&apos;une fois et dure 5 minutes. Sur le robot, demande un nouveau QR code
          {code ? <> (celui-ci : <code>{code}</code>)</> : null}, puis scanne-le de nouveau.
        </p>
      </div>
    );
  }

  const mm = Math.floor(reste / 60000), ss = Math.floor((reste % 60000) / 1000);
  return (
    <div className="ck-relier">
      <CookingPot size={28} />
      <h2>
        Relier ce robot ?
        <Help title="Relier un robot">
          Le robot (appli CookLog) a demandé à se relier à ce RecipeLog et affiche le code <b>{code}</b>. Vérifie
          que c&apos;est bien le même code sur son écran. Relier lui donne une clé à lui : il pourra lire les recettes
          du dossier CookLog, et seulement elles. Rien d&apos;autre (prix, fournisseurs, autres recettes) ne lui est
          jamais montré. Tu pourras couper sa clé à tout moment dans Paramètres → CookLog.
        </Help>
      </h2>
      <p className="ck-relier-code">
        Code <b>{code}</b> · {liaison.modele ?? "Robot"} {liaison.version ? `· CookLog ${liaison.version}` : ""} · encore {mm}:{String(ss).padStart(2, "0")}
      </p>
      <label className="ck-champ ck-relier-nom">
        <span>Nom du robot</span>
        <input className="fl-input" value={nom} maxLength={80} onChange={(e) => setNom(e.target.value)} placeholder="Monsieur Cuisine" />
      </label>
      {erreur && <p className="ck-ko">{erreur}</p>}
      <div className="ck-relier-boutons">
        <button
          type="button"
          className="fl-btn fl-btn-secondary"
          disabled={pending}
          onClick={() => start(async () => { await refuserRobot(code); setFin("refuse"); })}
        >
          Refuser
        </button>
        <button
          type="button"
          className="fl-btn fl-btn-primary"
          disabled={pending || !nom.trim()}
          onClick={() =>
            start(async () => {
              const r = await accepterRobot(code, nom);
              if (r.ok) setFin("relie");
              else setErreur(r.error);
            })
          }
        >
          <Link2 size={15} /> {pending ? "Liaison…" : "Relier"}
        </button>
      </div>
    </div>
  );
}
