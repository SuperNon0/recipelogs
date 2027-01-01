"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { BookOpenCheck, CirclePause, CirclePlay, Download, Moon, Play, Power, Radio, RotateCcw, ShieldCheck, ShieldOff, Square, Wifi, WifiOff } from "lucide-react";
import { envoyerOrdre, robotsCooklog, suiviDeLOrdre, type RobotVu } from "@/app/actions/cooklog";
import { Help } from "@/components/ui/Help";
import { demander } from "@/components/ui/demander";
import { RaccourcisPerso, ReglageMachine } from "./CooklogSteps";
import { duree, machineParDefaut, programme, resumeMachine, type Machine } from "@/lib/cooklog/programmes";

/* ---------- Robots et leur état, relus toutes les 3 s tant que la page est visible ---------- */

function useRobots() {
  const [robots, setRobots] = useState<RobotVu[] | null>(null);
  const lire = useCallback(async () => {
    try {
      setRobots(await robotsCooklog());
    } catch {
      /* réseau coupé : on garde le dernier état affiché */
    }
  }, []);
  useEffect(() => {
    lire();
    let t: ReturnType<typeof setInterval> | null = null;
    const regler = () => {
      if (t) clearInterval(t);
      t = document.visibilityState === "visible" ? setInterval(lire, 3000) : null;
      if (t) lire();
    };
    regler();
    document.addEventListener("visibilitychange", regler);
    return () => {
      if (t) clearInterval(t);
      document.removeEventListener("visibilitychange", regler);
    };
  }, [lire]);
  return { robots, lire };
}

/* ---------- Suivi d'un ordre envoyé ---------- */

type Suivi = { texte: string; ton: "attente" | "ok" | "ko" } | null;

const FAIT: Record<string, string> = {
  lancer: "Lancé sur le robot.",
  ouvrir: "Recette ouverte sur le robot.",
  demander_distance: "Contrôle à distance accepté sur le robot.",
  fin_distance: "Contrôle à distance coupé.",
  redemarrer_appli: "L'appli CookLog redémarre : le robot revient en ligne dans quelques secondes.",
  redemarrer_robot: "Le robot redémarre : il revient en ligne dans une minute environ.",
  mettre_a_jour: "Le robot cherche et installe sa mise à jour : il revient en ligne tout seul.",
};

/** Gestion du robot, proposée seulement dans Paramètres → CookLog (jamais sur une recette). */
const GESTION: { type: string; nom: string; icone: typeof Power; titre: string; texte: string }[] = [
  {
    type: "redemarrer_appli",
    nom: "Relancer l'appli",
    icone: RotateCcw,
    titre: "Relancer l'appli CookLog ?",
    texte: "L'appli se ferme et se rouvre sur le robot. Rien n'est perdu : les recettes sont dans RecipeLog.",
  },
  {
    type: "redemarrer_robot",
    nom: "Redémarrer le robot",
    icone: Power,
    titre: "Redémarrer le robot ?",
    texte: "Toute la tablette du robot redémarre. Il revient en ligne dans une minute environ.",
  },
  {
    type: "mettre_a_jour",
    nom: "Mettre à jour",
    icone: Download,
    titre: "Mettre à jour CookLog ?",
    texte: "Le robot cherche la dernière version de CookLog et l'installe tout de suite. Il revient en ligne tout seul.",
  },
];

const TEXTE: Record<string, (m: string | null, type: string) => Suivi> = {
  envoi: (_m, t) => ({ texte: t === "demander_distance" ? "Demande envoyée : accepte-la sur l'écran du robot." : "Envoyé, en attente du robot…", ton: "attente" }),
  recu: () => ({ texte: "Reçu : compte à rebours de 10 s sur le robot (annulable là-bas).", ton: "attente" }),
  ok: (_m, t) => ({ texte: FAIT[t] ?? "Fait.", ton: "ok" }),
  refuse: (m) => ({ texte: `Refusé par le robot${m ? ` : ${m}` : "."}`, ton: "ko" }),
  expire: () => ({ texte: "Arrivé trop tard : le robot ne l'a pas fait.", ton: "ko" }),
  annule: (m) => ({ texte: m ?? "Annulé.", ton: "ko" }),
  sans_reponse: () => ({ texte: "Pas de réponse du robot : rien n'a été lancé. Vérifie qu'il est allumé et connecté.", ton: "ko" }),
};

function useOrdre(apres: () => void) {
  const [suivi, setSuivi] = useState<Suivi>(null);
  const [enCours, setEnCours] = useState(false);
  const minuteur = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (minuteur.current) clearTimeout(minuteur.current); }, []);

  const envoyer = useCallback(
    async (robotId: number, type: string, charge: Parameters<typeof envoyerOrdre>[2] = {}) => {
      if (minuteur.current) clearTimeout(minuteur.current);
      setEnCours(true);
      setSuivi({ texte: "Envoi…", ton: "attente" });
      const r = await envoyerOrdre(robotId, type, charge);
      if (!r.ok) {
        setEnCours(false);
        setSuivi({ texte: r.error, ton: "ko" });
        return;
      }
      const suivre = async () => {
        const s = await suiviDeLOrdre(r.id).catch(() => null);
        const vu = s ? TEXTE[s.etat]?.(s.message, type) : null;
        if (vu) setSuivi(vu);
        if (!s || s.etat === "envoi" || s.etat === "recu") minuteur.current = setTimeout(suivre, 1500);
        else {
          setEnCours(false);
          apres();
        }
      };
      suivre();
    },
    [apres],
  );
  return { suivi, enCours, envoyer };
}

/* ---------- Ce qui est partagé avec les étapes de la fiche (bouton « Lancer » de chaque étape) ---------- */

type Zone = { lancerEtape: (repere: string) => void; blocage: string | null; actif: boolean };
const ZoneRobot = createContext<Zone | null>(null);
export const useZoneRobot = () => useContext(ZoneRobot);

const ETAT: Record<string, string> = { repos: "Au repos", pesee: "Pesée", cuisson: "En cuisson", pause: "En pause", alerte: "Alerte" };

function enClair(r: RobotVu): string {
  const e = r.etat;
  if (!r.enLigne) return r.vu ? `Hors ligne · vu le ${new Date(r.vu).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" })}` : "Jamais connecté";
  if (!e) return "En ligne";
  const bouts = [ETAT[e.etat ?? "repos"] ?? "En ligne"];
  if (e.programme) bouts.push(programme(e.programme)?.nom ?? e.programme);
  if (e.tempC != null || e.consigneC) bouts.push(`${e.tempC != null ? Math.round(e.tempC) : "<37"}${e.consigneC ? ` / ${e.consigneC}` : ""} °C`);
  if (e.vitesse) bouts.push(`vit. ${e.vitesse}`);
  if (e.resteS) bouts.push(`reste ${duree(e.resteS)}`);
  if (e.etat === "pesee" && e.poidsG != null) bouts.push(`${Math.round(e.poidsG)} g`);
  if (e.recette?.etape) bouts.push(`étape ${e.recette.etape}${e.recette.total ? ` sur ${e.recette.total}` : ""}`);
  return bouts.join(" · ");
}

function resteSession(r: RobotVu): string | null {
  const d = r.etat?.distance;
  if (!r.enLigne || !d?.actif) return null;
  const fin = d.jusqua ? Date.parse(d.jusqua) : NaN;
  if (!Number.isFinite(fin)) return "actif";
  const min = Math.max(0, Math.round((fin - Date.now()) / 60000));
  return `reste ${min} min`;
}

/**
 * Télécommande du robot : état en direct, pause / reprendre / arrêter / veille, contrôle à distance,
 * lancer un programme, et sur une fiche : ouvrir la recette sur le robot ou lancer une étape.
 * Le robot revérifie toujours ses sécurités (couvercle, bol, contrôle à distance actif).
 */
export function Telecommande({
  recette,
  raccourcis = [],
  gestion = false,
  children,
}: {
  recette?: { id: number; coef: number };
  raccourcis?: { nom: string; machine: Machine }[];
  /** Montrer « Relancer l'appli », « Redémarrer le robot » et « Mettre à jour » (Paramètres → CookLog). */
  gestion?: boolean;
  children?: React.ReactNode;
}) {
  const { robots, lire } = useRobots();
  const [choisi, setChoisi] = useState<number | null>(null);
  const [machine, setMachine] = useState<Machine>(() => machineParDefaut("manuel"));
  const [libre, setLibre] = useState(false);
  const { suivi, enCours, envoyer } = useOrdre(lire);

  const robot = robots?.find((r) => r.id === choisi) ?? robots?.find((r) => r.enLigne) ?? robots?.[0] ?? null;
  const pilote = !!robot?.droits.includes("piloter");
  const blocage = !robot ? "Aucun robot relié." : robot.blocage;
  const coef = recette ? Math.round(recette.coef * 1000) / 1000 : 1;

  const lancerEtape = useCallback(
    async (repere: string) => {
      if (!robot || !recette) return;
      const ok = await demander(
        "Le robot vérifie le couvercle et le bol, puis fait 10 s de compte à rebours sonore avant de démarrer. On peut l'annuler sur le robot.",
        { titre: `Lancer l'étape ${repere} sur ${robot.nom} ?`, ok: "Lancer", danger: false },
      );
      if (ok) envoyer(robot.id, "lancer", { recette: recette.id, etape: repere, multiplier: coef });
    },
    [robot, recette, coef, envoyer],
  );

  if (robots && robots.length === 0) {
    return children ? <>{children}</> : (
      <p className="ck-tc-vide">
        Aucun robot relié pour l&apos;instant. Sur le robot : Réglages → RecipeLog → Relier, puis scanne le QR code avec ton téléphone.
      </p>
    );
  }

  const enLigne = !!robot?.enLigne;
  const session = robot ? resteSession(robot) : null;

  return (
    <ZoneRobot.Provider value={{ lancerEtape, blocage: pilote ? blocage : "Ce robot n'a pas le droit « piloter » (Paramètres → CookLog).", actif: !!robot && pilote && !enCours }}>
      {robot && (
        <div className={`ck-tc${enLigne ? " en-ligne" : ""}`}>
          <div className="ck-tc-tete">
            <span className="ck-tc-pt" aria-hidden>{enLigne ? <Wifi size={15} /> : <WifiOff size={15} />}</span>
            <span className="ck-tc-nom">
              {robots && robots.length > 1 ? (
                <select className="fl-input" value={robot.id} onChange={(e) => setChoisi(Number(e.target.value))} aria-label="Robot">
                  {robots.map((r) => <option key={r.id} value={r.id}>{r.nom}</option>)}
                </select>
              ) : (
                <b>{robot.nom}</b>
              )}
              <small aria-live="polite">{enClair(robot)}</small>
            </span>
            <Help title="Télécommande du robot">
              L&apos;état du robot se met à jour tout seul toutes les 3 secondes. <b>Pause</b>, <b>Arrêter</b> et <b>Veille</b>{" "}
              marchent toujours, mais passent par Internet : ce n&apos;est pas un arrêt d&apos;urgence, le vrai bouton est sur le
              robot. Pour <b>lancer</b> ou <b>reprendre</b> d&apos;ici, le contrôle à distance doit être actif sur le robot (activé
              sur son écran, ou demandé d&apos;ici puis accepté sur le robot). Il dure 1 heure et se prolonge à chaque usage. Le
              robot vérifie lui-même le couvercle et le bol, puis fait 10 secondes de compte à rebours sonore, annulable sur
              place. Le Turbo et les vitesses rapides à chaud ne se lancent jamais à distance.
            </Help>
          </div>

          {!pilote ? (
            <p className="ck-tc-note">Ce robot peut lire les recettes, mais pas recevoir d&apos;ordres : coche « Piloter » dans Paramètres → CookLog.</p>
          ) : (
            <>
              <div className="ck-tc-distance">
                {session ? <ShieldCheck size={15} /> : <ShieldOff size={15} />}
                <span>{session ? `Contrôle à distance actif · ${session}` : "Contrôle à distance coupé"}</span>
                {enLigne && (session ? (
                  <button type="button" className="fl-btn fl-btn-secondary" disabled={enCours} onClick={() => envoyer(robot.id, "fin_distance")}>Couper</button>
                ) : (
                  <button type="button" className="fl-btn fl-btn-secondary" disabled={enCours} onClick={() => envoyer(robot.id, "demander_distance")}>Demander</button>
                ))}
              </div>

              <div className="ck-tc-boutons">
                {recette && (
                  <button type="button" className="fl-btn fl-btn-primary" disabled={enCours} onClick={() => envoyer(robot.id, "ouvrir", { recette: recette.id, multiplier: coef })}>
                    <BookOpenCheck size={15} /> Ouvrir sur le robot{coef !== 1 ? ` (×${coef.toLocaleString("fr-FR")})` : ""}
                  </button>
                )}
                <button type="button" className="fl-btn fl-btn-secondary" disabled={enCours} onClick={() => envoyer(robot.id, "pause")}>
                  <CirclePause size={15} /> Pause
                </button>
                <button
                  type="button"
                  className="fl-btn fl-btn-secondary"
                  disabled={enCours || !!blocage || robot.etat?.etat !== "pause"}
                  title={blocage ?? (robot.etat?.etat !== "pause" ? "Le robot n'est pas en pause." : undefined)}
                  onClick={() => envoyer(robot.id, "reprendre")}
                >
                  <CirclePlay size={15} /> Reprendre
                </button>
                <button type="button" className="fl-btn fl-btn-danger" disabled={enCours} onClick={() => envoyer(robot.id, "arreter")}>
                  <Square size={14} /> Arrêter
                </button>
                <button type="button" className="fl-btn fl-btn-secondary" disabled={enCours} onClick={() => envoyer(robot.id, "veille")}>
                  <Moon size={15} /> Veille
                </button>
                <button type="button" className={`fl-btn fl-btn-secondary${libre ? " actif" : ""}`} onClick={() => setLibre((v) => !v)} aria-expanded={libre}>
                  <Radio size={15} /> Programme
                </button>
              </div>

              {libre && (
                <div className="ck-reglage ck-tc-libre">
                  <RaccourcisPerso.Provider value={raccourcis}>
                    <ReglageMachine m={machine} poser={setMachine} />
                  </RaccourcisPerso.Provider>
                  <div className="ck-tc-lancer">
                    <span>{resumeMachine(machine)}</span>
                    <button
                      type="button"
                      className="fl-btn fl-btn-primary"
                      disabled={enCours || !!blocage}
                      title={blocage ?? undefined}
                      onClick={async () => {
                        const ok = await demander(
                          `${resumeMachine(machine)}.\n\nLe robot vérifie le couvercle et le bol, puis fait 10 s de compte à rebours sonore avant de démarrer.`,
                          { titre: `Lancer sur ${robot.nom} ?`, ok: "Lancer", danger: false },
                        );
                        if (ok) envoyer(robot.id, "lancer", { machine });
                      }}
                    >
                      <Play size={15} /> Lancer
                    </button>
                  </div>
                </div>
              )}
              {blocage && enLigne && <p className="ck-tc-note">Lancer d&apos;ici : {blocage.charAt(0).toLowerCase() + blocage.slice(1)}</p>}

              {gestion && enLigne && (
                <div className="ck-tc-gestion">
                  <span className="ck-tc-gestion-titre">
                    Gestion du robot
                    <Help title="Gestion du robot">
                      Pour régler un souci sans aller jusqu&apos;au robot. <b>Relancer l&apos;appli</b> ferme et rouvre CookLog.{" "}
                      <b>Redémarrer le robot</b> redémarre toute sa tablette. <b>Mettre à jour</b> installe tout de suite la
                      dernière version de CookLog. Le robot le refuse toujours pendant une cuisson, une pause ou une pesée, et
                      RecipeLog te demande de confirmer avant d&apos;envoyer.
                    </Help>
                  </span>
                  <div className="ck-tc-boutons">
                    {GESTION.map((g) => (
                      <button
                        key={g.type}
                        type="button"
                        className="fl-btn fl-btn-secondary"
                        disabled={enCours || !!robot.gestion}
                        title={robot.gestion ?? undefined}
                        onClick={async () => {
                          if (await demander(g.texte, { titre: g.titre, ok: g.nom, danger: g.type === "redemarrer_robot" })) envoyer(robot.id, g.type);
                        }}
                      >
                        <g.icone size={15} /> {g.nom}
                      </button>
                    ))}
                  </div>
                  {robot.gestion && <p className="ck-tc-note">{robot.gestion}</p>}
                </div>
              )}
            </>
          )}
          {suivi && <p className={`ck-tc-suivi ${suivi.ton}`} role="status">{suivi.texte}</p>}
        </div>
      )}
      {children}
    </ZoneRobot.Provider>
  );
}
