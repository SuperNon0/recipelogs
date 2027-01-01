"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Check, Copy, CookingPot, FolderOpen, Pencil, Plus, QrCode, Trash2, Unplug, Wifi, WifiOff } from "lucide-react";
import { changerDroitsRobot, couperRobot, enregistrerRaccourcisCooklog, renommerRobot, type RobotVu } from "@/app/actions/cooklog";
import { Help } from "@/components/ui/Help";
import { demander } from "@/components/ui/demander";
import { ReglageMachine } from "./CooklogSteps";
import { Telecommande } from "./Telecommande";
import { RACCOURCIS, machineParDefaut, resumeMachine, type Machine } from "@/lib/cooklog/programmes";

type Raccourci = { nom: string; machine: Machine };

const DROITS: { cle: string; nom: string; aide: string }[] = [
  { cle: "lire", nom: "Lire les recettes", aide: "Le robot voit les recettes du dossier CookLog, et seulement elles : jamais les prix, les fournisseurs ni les autres recettes." },
  { cle: "etat", nom: "Envoyer son état", aide: "Le robot dit ce qu'il fait (programme, température, temps restant, couvercle, bol). Sert à la télécommande et à voir s'il est en ligne." },
  { cle: "ecrire", nom: "Enregistrer des recettes", aide: "Le robot peut créer des recettes dans le dossier CookLog et modifier celles qui y sont. Il ne peut jamais en supprimer. Avant chaque modification venue du robot, RecipeLog garde la version d'avant, que tu peux remettre depuis la fiche." },
  { cle: "piloter", nom: "Recevoir des ordres", aide: "RecipeLog peut ouvrir une recette sur le robot, le mettre en pause, l'arrêter, le mettre en veille et, si le contrôle à distance est actif sur le robot, lancer un programme. Le robot vérifie toujours lui-même le couvercle, le bol et ses limites." },
];

/** Paramètres → CookLog : relier un robot, ses droits, la télécommande et les raccourcis. */
export function ReglagesCooklog({ adresse, robots, raccourcis, dossier, nbRecettes }: { adresse: string; robots: RobotVu[]; raccourcis: Raccourci[]; dossier: number | null; nbRecettes: number }) {
  const [copie, setCopie] = useState(false);
  return (
    <div className="ck-reglages">
      <div className="sect-title">
        <h2>Relier un robot</h2>
        <Help title="Relier un robot">
          Sur le robot, ouvre l&apos;appli CookLog → Réglages → RecipeLog. Tape une seule fois l&apos;adresse ci-dessous, puis
          touche « Relier » : le robot affiche un QR code. Scanne-le avec l&apos;appareil photo de ton téléphone (connecté à
          RecipeLog) et touche « Relier ». Le robot reçoit sa propre clé ; RecipeLog n&apos;a jamais besoin de joindre le robot,
          c&apos;est toujours lui qui appelle, en HTTPS. Rien à ouvrir sur la box.
        </Help>
      </div>
      <div className="fl-list">
        <div className="fl-row">
          <span className="ic"><QrCode size={17} /></span>
          <span className="set-tx">
            <b>Adresse à taper sur le robot</b>
            <small className="mcp-val">{adresse}</small>
          </span>
          <button
            type="button"
            className="fl-btn fl-btn-secondary"
            onClick={() => navigator.clipboard?.writeText(adresse).then(() => { setCopie(true); setTimeout(() => setCopie(false), 1500); })}
          >
            {copie ? <Check size={15} /> : <Copy size={15} />} {copie ? "Copiée" : "Copier"}
          </button>
        </div>
        <div className="fl-row">
          <span className="ic"><FolderOpen size={17} /></span>
          <span className="set-tx">
            <b>Dossier CookLog</b>
            <small>{nbRecettes} recette{nbRecettes > 1 ? "s" : ""} · seul dossier que le robot peut voir</small>
          </span>
          {dossier && <Link href={`/recipes?folder=${dossier}`} className="fl-btn fl-btn-secondary">Ouvrir</Link>}
        </div>
      </div>

      <div className="sect-title">
        <h2>Robots reliés</h2>
      </div>
      {robots.length === 0 ? (
        <p className="ck-tc-vide">Aucun robot relié pour l&apos;instant.</p>
      ) : (
        robots.map((r) => <FicheRobot key={r.id} r={r} />)
      )}

      {robots.some((r) => r.droits.includes("piloter")) && (
        <>
          <div className="sect-title">
            <h2>Télécommande</h2>
          </div>
          <Telecommande raccourcis={raccourcis} gestion />
        </>
      )}

      <Raccourcis initial={raccourcis} />
    </div>
  );
}

function FicheRobot({ r }: { r: RobotVu }) {
  const router = useRouter();
  const [droits, setDroits] = useState<string[]>(r.droits);
  const [nom, setNom] = useState(r.nom);
  const [edition, setEdition] = useState(false);
  const [erreur, setErreur] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const basculer = (cle: string) => {
    const avant = droits;
    const apres = droits.includes(cle) ? droits.filter((d) => d !== cle) : [...droits, cle];
    setDroits(apres);
    start(async () => {
      const res = await changerDroitsRobot(r.id, apres);
      if (!res.ok) { setDroits(avant); setErreur(res.error); } else { setErreur(null); router.refresh(); }
    });
  };

  return (
    <div className="fl-card ck-robot">
      <div className="ck-robot-tete">
        <span className={`ck-robot-ic${r.enLigne ? " en-ligne" : ""}`}><CookingPot size={18} /></span>
        {edition ? (
          <form
            className="ck-robot-nom"
            onSubmit={(e) => {
              e.preventDefault();
              start(async () => {
                const res = await renommerRobot(r.id, nom);
                if (res.ok) { setEdition(false); router.refresh(); } else setErreur(res.error);
              });
            }}
          >
            <input className="fl-input" value={nom} maxLength={80} autoFocus onChange={(e) => setNom(e.target.value)} aria-label="Nom du robot" />
            <button type="submit" className="fl-btn fl-btn-primary" disabled={pending}>OK</button>
          </form>
        ) : (
          <span className="ck-robot-nom">
            <b>{r.nom}</b>
            <button type="button" className="ck-icone" aria-label="Renommer" onClick={() => setEdition(true)}><Pencil size={14} /></button>
          </span>
        )}
        <small className="ck-robot-vu">
          {r.enLigne ? <Wifi size={13} /> : <WifiOff size={13} />}
          {r.enLigne ? "En ligne" : r.vu ? `Vu le ${new Date(r.vu).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" })}` : "Pas encore connecté"}
          {r.modele ? ` · ${r.modele}` : ""}
          {r.version ? ` · CookLog ${r.version}` : ""}
        </small>
      </div>
      <div className="ck-droits">
        {DROITS.map((d) => (
          <label key={d.cle} className="ck-case">
            <input type="checkbox" checked={droits.includes(d.cle)} disabled={pending} onChange={() => basculer(d.cle)} />
            <span>{d.nom}</span>
            <Help title={d.nom}>{d.aide}</Help>
          </label>
        ))}
      </div>
      {erreur && <p className="ck-ko">{erreur}</p>}
      <div className="ck-robot-pied">
        <button
          type="button"
          className="fl-btn fl-btn-danger"
          disabled={pending}
          onClick={async () => {
            if (!(await demander(`Le robot « ${r.nom} » ne pourra plus rien lire ni envoyer. Pour le reprendre, il faudra le relier de nouveau avec un QR code. Ses recettes restent dans RecipeLog.`, { titre: "Couper ce robot ?", ok: "Couper", danger: true }))) return;
            start(async () => { await couperRobot(r.id); router.refresh(); });
          }}
        >
          <Unplug size={15} /> Couper
        </button>
      </div>
    </div>
  );
}

function Raccourcis({ initial }: { initial: Raccourci[] }) {
  const [base, setBase] = useState<Raccourci[]>(initial);
  const [liste, setListe] = useState<Raccourci[]>(initial);
  const [ouvert, setOuvert] = useState<number | null>(null);
  const [etat, setEtat] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const modifie = JSON.stringify(liste) !== JSON.stringify(base);

  return (
    <>
      <div className="sect-title">
        <h2>Raccourcis</h2>
        <Help title="Raccourcis">
          Des réglages tout prêts de la cuisson manuelle (« Mélanger », « Cuire en remuant »…). Les 4 de base sont toujours
          là ; ajoute les tiens (par exemple « Crème pâtissière » : 90 °C, vitesse 3, 7 min). Ils apparaissent dans
          l&apos;éditeur des étapes CookLog, en un clic, et sur le robot dans sa cuisson manuelle.
        </Help>
      </div>
      <div className="fl-list">
        {RACCOURCIS.map((r) => (
          <div className="fl-row" key={r.nom}>
            <span className="set-tx">
              <b>{r.nom}</b>
              <small>{resumeMachine({ ...machineParDefaut("manuel"), ...r.machine })} · de base</small>
            </span>
          </div>
        ))}
        {liste.map((r, k) => (
          <div className="fl-row ck-racc" key={k}>
            {ouvert === k ? (
              <div className="ck-racc-edit">
                <label className="ck-champ">
                  <span>Nom</span>
                  <input className="fl-input" value={r.nom} maxLength={40} onChange={(e) => setListe(liste.map((x, j) => (j === k ? { ...x, nom: e.target.value } : x)))} />
                </label>
                <ReglageMachine m={r.machine} poser={(m) => setListe(liste.map((x, j) => (j === k ? { ...x, machine: { ...m, program: "manuel" } } : x)))} manuelSeul />
                <button type="button" className="fl-btn fl-btn-secondary" onClick={() => setOuvert(null)}>Fermer</button>
              </div>
            ) : (
              <>
                <span className="set-tx">
                  <b>{r.nom || "Sans nom"}</b>
                  <small>{resumeMachine(r.machine)}</small>
                </span>
                <button type="button" className="ck-icone" aria-label="Modifier" onClick={() => setOuvert(k)}><Pencil size={14} /></button>
                <button
                  type="button"
                  className="ck-icone"
                  aria-label="Supprimer"
                  onClick={async () => { if (await demander(`Supprimer le raccourci « ${r.nom} » ?`)) setListe(liste.filter((_, j) => j !== k)); }}
                >
                  <Trash2 size={14} />
                </button>
              </>
            )}
          </div>
        ))}
      </div>
      <div className="ck-ajout ck-racc-pied">
        <button
          type="button"
          className="fl-btn fl-btn-secondary"
          disabled={liste.length >= 12}
          onClick={() => { setListe([...liste, { nom: "", machine: machineParDefaut("manuel") }]); setOuvert(liste.length); }}
        >
          <Plus size={15} /> Raccourci
        </button>
        {(modifie || etat) && (
          <>
            {etat && <span className={etat === "Enregistré" ? "ck-ok" : "ck-ko"}>{etat}</span>}
            {modifie && (
              <button
                type="button"
                className="fl-btn fl-btn-primary"
                disabled={pending}
                onClick={() => start(async () => {
                  const r = await enregistrerRaccourcisCooklog(liste);
                  setEtat(r.ok ? "Enregistré" : r.error);
                  if (r.ok) { setOuvert(null); setBase(liste); }
                })}
              >
                Enregistrer
              </button>
            )}
          </>
        )}
      </div>
    </>
  );
}
