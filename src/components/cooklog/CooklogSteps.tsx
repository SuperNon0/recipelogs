"use client";

import { createContext, useContext, useId, useMemo, useState } from "react";
import {
  DndContext,
  KeyboardSensor,
  MouseSensor,
  TouchSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import { SortableContext, arrayMove, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { restrictToParentElement, restrictToVerticalAxis } from "@dnd-kit/modifiers";
import { ArrowDown, ArrowUp, Copy, CookingPot, GripVertical, Heading, Plus, Scale, Timer, Trash2, X } from "lucide-react";
import { Help } from "@/components/ui/Help";
import { MoreButton, type MenuSpec } from "@/components/ui/Menu";
import { demander } from "@/components/ui/demander";
import {
  PESEE_MAX,
  blocsDepuisTexte,
  PROGRAMMES,
  RACCOURCIS,
  duree,
  dureeMax,
  machineParDefaut,
  normaliser,
  problemes,
  programme,
  resumeMachine,
  tempsTotal,
  vitesseMax,
  type Bloc,
  type Machine,
  type ProgrammeCle,
} from "@/lib/cooklog/programmes";

/** Un ingrédient de la recette tel que l'éditeur le voit (pour les pesées). */
export type IngredientPesable = { name: string; grams: number | null };

type Ligne = Bloc & { key: string };
let suivant = 1;
const cle = () => `b${suivant++}`;

/** Étapes tapées d'une recette ordinaire → blocs (une ligne = une étape, « # » = une partie). */
export { blocsDepuisTexte };

/**
 * Éditeur d'étapes d'une recette CookLog : des blocs (étape ou partie) qu'on déplace en restant
 * appuyé dessus. Chaque étape a un texte et, au choix, un programme du robot, une pesée ou un
 * minuteur. Le formulaire n'offre que les réglages que le robot accepte ; le serveur revérifie.
 */
export function CooklogSteps({
  initial,
  ingredients,
  onChange,
}: {
  initial: Bloc[];
  ingredients: IngredientPesable[];
  onChange?: () => void;
}) {
  const [lignes, setLignes] = useState<Ligne[]>(() =>
    (initial.length ? initial : [{ type: "etape", text: "" } as Bloc]).map((b) => ({ ...b, key: cle() })),
  );
  const [ouverte, setOuverte] = useState<string | null>(null);
  const dndId = useId();
  const sensors = useSensors(
    // Souris : on glisse dès qu'on bouge ; doigt : rester appuyé un court instant (sans gêner le défilement).
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 280, tolerance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const maj = (next: Ligne[]) => {
    setLignes(next);
    onChange?.();
  };
  const changer = (key: string, f: (b: Ligne) => Ligne) => maj(lignes.map((l) => (l.key === key ? f(l) : l)));
  const deplacer = (i: number, d: -1 | 1) => {
    const j = i + d;
    if (j < 0 || j >= lignes.length) return;
    maj(arrayMove(lignes, i, j));
  };
  const finGlisser = (e: DragEndEvent) => {
    if (!e.over || e.active.id === e.over.id) return;
    const a = lignes.findIndex((l) => l.key === e.active.id);
    const b = lignes.findIndex((l) => l.key === e.over!.id);
    maj(arrayMove(lignes, a, b));
  };
  const ajouter = (b: Bloc, apres?: number) => {
    const l = { ...b, key: cle() } as Ligne;
    const next = [...lignes];
    next.splice(apres == null ? next.length : apres + 1, 0, l);
    maj(next);
    if (b.type === "etape") setOuverte(null);
    // Le nouveau bloc reçoit le curseur.
    requestAnimationFrame(() => document.querySelector<HTMLTextAreaElement | HTMLInputElement>(`[data-bloc="${l.key}"] .ck-texte`)?.focus());
  };
  const supprimer = async (l: Ligne) => {
    const vide = l.type === "etape" ? !l.text && !l.machine && !l.weigh && !l.timer : !l.name;
    if (!vide && !(await demander(l.type === "partie" ? "Retirer cette partie ? Ses étapes restent." : "Supprimer cette étape ?"))) return;
    maj(lignes.filter((x) => x.key !== l.key));
  };

  // Numéros des étapes (les parties ne comptent pas) et problèmes de chacune.
  const infos = useMemo(() => {
    let n = 0;
    const noms = new Set(ingredients.map((i) => i.name.trim().toLowerCase()));
    return lignes.map((l) => {
      if (l.type !== "etape") return { no: 0, pbs: [] as string[] };
      n++;
      const pbs = l.machine
        ? problemes(l.machine)
        : l.weigh
          ? [
              ...(!l.weigh.label ? ["Choisis l'ingrédient à peser"] : !noms.has(l.weigh.label.toLowerCase()) ? [`« ${l.weigh.label} » n'est plus dans les ingrédients`] : []),
              ...(l.weigh.grams < 1 || l.weigh.grams > PESEE_MAX ? [`Pesée de 1 à ${PESEE_MAX} g`] : []),
            ]
          : [];
      return { no: n, pbs };
    });
  }, [lignes, ingredients]);

  const blocs: Bloc[] = lignes.map(({ key: _k, ...b }) => b as Bloc);
  const total = tempsTotal(blocs);
  const nbEtapes = infos.filter((i) => i.no).length;
  const nbRobot = lignes.filter((l) => l.type === "etape" && (l.machine || l.weigh)).length;
  const aVerifier = infos.map((x, i) => ({ ...x, l: lignes[i] })).filter((x) => x.pbs.length);

  return (
    <div className="ck-editeur">
      {/* Ce que fera le robot (idée m6) */}
      <div className={`ck-bilan${aVerifier.length ? " ko" : ""}`} role="status">
        <CookingPot size={18} />
        <span>
          <b>
            {nbEtapes} étape{nbEtapes > 1 ? "s" : ""}, dont {nbRobot} avec le robot
          </b>
          <small>
            {total.robot ? `${duree(total.robot)} de programmes` : "Aucun programme"}
            {total.minuteurs ? ` + ${duree(total.minuteurs)} de minuteurs` : ""}
            {total.sansDuree ? ` + ${total.sansDuree} étape${total.sansDuree > 1 ? "s" : ""} sans durée` : ""}
          </small>
          {aVerifier.length > 0 && (
            <small className="ck-ko">
              À corriger :{" "}
              {aVerifier.map((x, i) => (
                <a key={x.l.key} href={`#bloc-${x.l.key}`} onClick={() => setOuverte(x.l.key)}>
                  {i ? ", " : ""}étape {x.no}
                </a>
              ))}
            </small>
          )}
        </span>
        <Help title="Ce que fera le robot">
          Le résumé de la recette telle que le robot la recevra. Une étape à corriger empêche d&apos;enregistrer : son
          réglage serait refusé par le robot. Les pesées suivent le multiplicateur de la recette ; les durées, températures
          et vitesses ne changent jamais.
        </Help>
      </div>

      <DndContext id={dndId} sensors={sensors} collisionDetection={closestCenter} onDragEnd={finGlisser} modifiers={[restrictToVerticalAxis, restrictToParentElement]}>
        <SortableContext items={lignes.map((l) => l.key)} strategy={verticalListSortingStrategy}>
          <ol className="ck-liste">
            {lignes.map((l, i) => (
              <BlocTri
                key={l.key}
                ligne={l}
                no={infos[i].no}
                pbs={infos[i].pbs}
                ouverte={ouverte === l.key}
                ouvrir={(o) => setOuverte(o ? l.key : null)}
                ingredients={ingredients}
                changer={(f) => changer(l.key, f)}
                menu={() => ({
                  title: l.type === "partie" ? "Partie" : `Étape ${infos[i].no}`,
                  items: [
                    { label: "Monter", icon: ArrowUp, disabled: i === 0, onSelect: () => deplacer(i, -1) },
                    { label: "Descendre", icon: ArrowDown, disabled: i === lignes.length - 1, onSelect: () => deplacer(i, 1) },
                    { separator: true },
                    { label: "Dupliquer", icon: Copy, onSelect: () => ajouter(structuredClone({ ...l, key: undefined }) as unknown as Bloc, i) },
                    { label: "Ajouter une étape dessous", icon: Plus, onSelect: () => ajouter({ type: "etape", text: "" }, i) },
                    { label: "Ajouter une partie dessous", icon: Heading, onSelect: () => ajouter({ type: "partie", name: "" }, i) },
                    { separator: true },
                    { label: l.type === "partie" ? "Retirer la partie" : "Supprimer l'étape", icon: Trash2, danger: true, onSelect: () => supprimer(l) },
                  ],
                })}
              />
            ))}
          </ol>
        </SortableContext>
      </DndContext>

      <div className="ck-ajout">
        <button type="button" className="fl-btn fl-btn-secondary" onClick={() => ajouter({ type: "etape", text: "" })}>
          <Plus size={16} /> Étape
        </button>
        <button type="button" className="fl-btn fl-btn-ghost" onClick={() => ajouter({ type: "partie", name: "" })}>
          <Heading size={16} /> Partie
        </button>
        <Help title="Étapes et parties">
          Une étape = une consigne, et si tu veux un programme du robot, une pesée ou un minuteur. Une partie (« Crème »,
          « Pâte ») regroupe les étapes qui la suivent. Pour déplacer un bloc, reste appuyé dessus puis glisse-le (sur
          ordinateur : attrape la poignée), ou passe par son menu « ⋯ ».
        </Help>
      </div>

      <input type="hidden" name="cooklogSteps" value={JSON.stringify(blocs)} />
    </div>
  );
}

function BlocTri({
  ligne,
  no,
  pbs,
  ouverte,
  ouvrir,
  ingredients,
  changer,
  menu,
}: {
  ligne: Ligne;
  no: number;
  pbs: string[];
  ouverte: boolean;
  ouvrir: (o: boolean) => void;
  ingredients: IngredientPesable[];
  changer: (f: (b: Ligne) => Ligne) => void;
  menu: () => MenuSpec;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: ligne.key });
  const style = { transform: CSS.Transform.toString(transform), transition };
  const poignee = (
    <button type="button" className="ck-poignee" aria-label="Déplacer (rester appuyé puis glisser)" {...attributes}>
      <GripVertical size={16} />
    </button>
  );

  if (ligne.type === "partie") {
    return (
      <li ref={setNodeRef} style={style} id={`bloc-${ligne.key}`} data-bloc={ligne.key} className={`ck-bloc ck-partie${isDragging ? " glisse" : ""}`}>
        <div className="ck-tete" {...listeners}>
          {poignee}
          <Heading size={16} className="ck-ic" />
          <input
            className="fl-input ck-texte"
            value={ligne.name}
            maxLength={120}
            placeholder="Nom de la partie (Crème, Pâte…)"
            aria-label="Nom de la partie"
            onChange={(e) => changer((b) => ({ ...b, name: e.target.value }))}
            onMouseDown={(e) => e.stopPropagation()}
            onTouchStart={(e) => e.stopPropagation()}
          />
          <MoreButton spec={menu} />
        </div>
      </li>
    );
  }

  const choix = ligne.machine ? "machine" : ligne.weigh ? "pesee" : ligne.timer ? "minuteur" : null;
  const resume = ligne.machine
    ? resumeMachine(ligne.machine)
    : ligne.weigh
      ? `Peser ${ligne.weigh.grams.toLocaleString("fr-FR")} g${ligne.weigh.label ? ` · ${ligne.weigh.label}` : ""}`
      : ligne.timer
        ? `Minuteur ${duree(ligne.timer.seconds)}`
        : "";

  const poser = (c: "machine" | "pesee" | "minuteur" | null) => {
    changer((b) => {
      const { machine: _m, weigh: _w, timer: _t, ...reste } = b as Extract<Ligne, { type: "etape" }>;
      if (c === "machine") return { ...reste, machine: machineParDefaut("manuel") } as Ligne;
      if (c === "pesee") {
        const ing = ingredients.find((x) => x.grams && x.grams <= PESEE_MAX) ?? ingredients[0];
        return { ...reste, weigh: { label: ing?.name ?? "", grams: Math.round(ing?.grams ?? 100) } } as Ligne;
      }
      if (c === "minuteur") return { ...reste, timer: { seconds: 600 } } as Ligne;
      return reste as Ligne;
    });
    ouvrir(c != null);
  };

  return (
    <li ref={setNodeRef} style={style} id={`bloc-${ligne.key}`} data-bloc={ligne.key} className={`ck-bloc${isDragging ? " glisse" : ""}${pbs.length ? " ko" : ""}`}>
      <div className="ck-tete" {...listeners}>
        {poignee}
        <b className="ck-no">{no}</b>
        <textarea
          className="fl-input ck-texte"
          rows={1}
          value={ligne.text}
          maxLength={2000}
          placeholder="Consigne : « Faire chauffer l'eau », « Ajouter le riz »…"
          aria-label={`Consigne de l'étape ${no}`}
          onChange={(e) => changer((b) => ({ ...b, text: e.target.value }))}
          onMouseDown={(e) => e.stopPropagation()}
          onTouchStart={(e) => e.stopPropagation()}
        />
        <MoreButton spec={menu} />
      </div>

      {choix && !ouverte && (
        <button type="button" className={`ck-pastille ${ligne.machine?.program ?? choix}`} onClick={() => ouvrir(true)}>
          {ligne.weigh ? <Scale size={14} aria-hidden /> : ligne.timer ? <Timer size={14} aria-hidden /> : <span className="ck-pt" aria-hidden />}
          <span>{resume}</span>
          <i>Modifier</i>
        </button>
      )}

      {choix && ouverte && (
        <div className="ck-reglage">
          {ligne.machine && <ReglageMachine m={ligne.machine} poser={(m) => changer((b) => ({ ...b, machine: m }) as Ligne)} />}
          {ligne.weigh && (
            <div className="ck-champs">
              <label className="ck-champ">
                <span>Ingrédient</span>
                <select
                  className="fl-input"
                  value={ligne.weigh.label}
                  onChange={(e) => {
                    const ing = ingredients.find((x) => x.name === e.target.value);
                    changer((b) => ({ ...b, weigh: { label: e.target.value, grams: ing?.grams ? Math.min(PESEE_MAX, Math.round(ing.grams)) : (b as { weigh: { grams: number } }).weigh.grams } }) as Ligne);
                  }}
                >
                  {!ingredients.some((x) => x.name === ligne.weigh!.label) && <option value={ligne.weigh.label}>{ligne.weigh.label || "Choisir…"}</option>}
                  {ingredients.map((x) => (
                    <option key={x.name} value={x.name}>
                      {x.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="ck-champ">
                <span>Poids à ×1</span>
                <span className="ck-unite">
                  <input
                    className="fl-input"
                    type="number"
                    inputMode="decimal"
                    min={1}
                    max={PESEE_MAX}
                    value={ligne.weigh.grams || ""}
                    onChange={(e) => changer((b) => ({ ...b, weigh: { ...(b as { weigh: { label: string } }).weigh, grams: Number(e.target.value) || 0 } }) as Ligne)}
                  />
                  <i>g</i>
                </span>
              </label>
              <p className="ck-aide">
                Le robot affiche la balance et le bol se remplit à l&apos;écran. Le poids suit le multiplicateur ; au-delà de 5 kg,
                le robot demande de peser en deux fois.
              </p>
            </div>
          )}
          {ligne.timer && (
            <div className="ck-champs">
              <Duree s={ligne.timer.seconds} min={1} max={24 * 3600} pas={1} poser={(s) => changer((b) => ({ ...b, timer: { seconds: s } }) as Ligne)} />
              <p className="ck-aide">Un minuteur sans le moteur ni la chauffe : repos, four, prise au froid. Le robot sonne à la fin.</p>
            </div>
          )}
          {pbs.length > 0 && (
            <ul className="ck-pbs">
              {pbs.map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
          )}
          <div className="ck-pied">
            <button type="button" className="fl-btn fl-btn-ghost" onClick={() => ouvrir(false)}>
              Fermer
            </button>
            <button type="button" className="fl-btn fl-btn-ghost ck-retirer" onClick={() => poser(null)}>
              <X size={15} /> Retirer {ligne.machine ? "le programme" : ligne.weigh ? "la pesée" : "le minuteur"}
            </button>
          </div>
        </div>
      )}

      {!choix && (
        <div className="ck-plus">
          <button type="button" onClick={() => poser("machine")}>
            <CookingPot size={15} /> Programme
          </button>
          <button type="button" onClick={() => poser("pesee")} disabled={ingredients.length === 0} title={ingredients.length ? undefined : "Ajoute d'abord des ingrédients"}>
            <Scale size={15} /> Peser
          </button>
          <button type="button" onClick={() => poser("minuteur")}>
            <Timer size={15} /> Minuteur
          </button>
        </div>
      )}
      {!ouverte && pbs.length > 0 && <p className="ck-pb1">{pbs[0]}</p>}
    </li>
  );
}

/** Raccourcis ajoutés dans Paramètres → CookLog, montrés après les 4 de base. */
export const RaccourcisPerso = createContext<{ nom: string; machine: Partial<Machine> }[]>([]);

export function ReglageMachine({ m, poser, manuelSeul = false }: { m: Machine; poser: (m: Machine) => void; manuelSeul?: boolean }) {
  const p = programme(m.program)!;
  const perso = useContext(RaccourcisPerso);
  const regler = (x: Partial<Machine>) => poser(normaliser({ ...m, ...x }));
  return (
    <div className="ck-champs">
      {!manuelSeul && <label className="ck-champ ck-large">
        <span>
          Programme <Help title={p.nom}>{p.aide}</Help>
        </span>
        <select className="fl-input" value={m.program} onChange={(e) => poser(machineParDefaut(e.target.value as ProgrammeCle))}>
          {PROGRAMMES.map((x) => (
            <option key={x.cle} value={x.cle}>
              {x.nom}
            </option>
          ))}
        </select>
      </label>}
      {m.program === "manuel" && !manuelSeul && (
        <div className="ck-raccourcis" role="group" aria-label="Raccourcis">
          {[...RACCOURCIS, ...perso].map((r) => (
            <button key={r.nom} type="button" onClick={() => regler(r.machine)}>
              {r.nom}
            </button>
          ))}
        </div>
      )}
      {m.program === "turbo" ? (
        <label className="ck-champ">
          <span>Impulsions</span>
          <select className="fl-input" value={m.pulses} onChange={(e) => regler({ pulses: Number(e.target.value) })}>
            {Array.from({ length: 20 }, (_, i) => i + 1).map((v) => (
              <option key={v}>{v}</option>
            ))}
          </select>
        </label>
      ) : (
        <>
          {p.min < p.max && <Duree s={m.seconds} min={p.min} max={dureeMax(m)} pas={p.pas} poser={(s) => regler({ seconds: s })} />}
          {p.temperatures.length > 1 && (
            <label className="ck-champ">
              <span>Température</span>
              <select className="fl-input" value={m.tempC} onChange={(e) => regler({ tempC: Number(e.target.value) })}>
                {p.temperatures.map((t) => (
                  <option key={t} value={t}>
                    {t ? `${t} °C` : "Sans chauffe"}
                  </option>
                ))}
              </select>
            </label>
          )}
          {p.temperatures.length === 1 && <p className="ck-fixe">{p.temperatures[0]} °C, réglé par le programme</p>}
          {m.program === "vapeur" && (
            <label className="ck-case">
              <input type="checkbox" checked={m.preheat} onChange={(e) => regler({ preheat: e.target.checked })} /> Préchauffer 10 min avant
            </label>
          )}
          {m.program === "manuel" && (
            <>
              <label className="ck-champ">
                <span>Vitesse</span>
                <select className="fl-input" value={m.speed} onChange={(e) => regler({ speed: Number(e.target.value) })}>
                  {Array.from({ length: vitesseMax(m) }, (_, i) => i + 1).map((v) => (
                    <option key={v}>{v}</option>
                  ))}
                </select>
              </label>
              <label className="ck-case">
                <input type="checkbox" checked={m.reverse} onChange={(e) => regler({ reverse: e.target.checked })} /> Sens inverse
              </label>
              <label className="ck-case">
                <input type="checkbox" checked={m.accessory === "whisk"} onChange={(e) => regler({ accessory: e.target.checked ? "whisk" : "blade" })} /> Fouet
              </label>
              <p className="ck-aide">
                {m.tempC > 0 || m.reverse
                  ? "Vitesse 3 au plus en chauffe ou en sens inverse."
                  : m.accessory === "whisk"
                    ? "Vitesse 4 au plus avec le fouet."
                    : m.speed >= 7
                      ? "Vitesses 7 à 10 : 10 min au plus."
                      : "Sens inverse : la lame remue sans couper."}
              </p>
            </>
          )}
        </>
      )}
    </div>
  );
}

/** Durée en heures, minutes et secondes, selon ce que le programme permet. */
function Duree({ s, min, max, pas, poser }: { s: number; min: number; max: number; pas: number; poser: (s: number) => void }) {
  const h = Math.floor(s / 3600), mn = Math.floor((s % 3600) / 60), sec = s % 60;
  const avecH = max >= 3600, avecS = pas < 60;
  const lire = (nh: number, nm: number, ns: number) => {
    let v = nh * 3600 + nm * 60 + ns;
    if (pas > 1) v = Math.round(v / pas) * pas;
    poser(Math.min(max, Math.max(min, v)));
  };
  const champ = (v: number, unite: string, f: (n: number) => void, maxi: number) => (
    <span className="ck-unite">
      <input className="fl-input" type="number" inputMode="numeric" min={0} max={maxi} value={v} aria-label={unite} onChange={(e) => f(Math.max(0, Math.floor(Number(e.target.value) || 0)))} />
      <i>{unite}</i>
    </span>
  );
  return (
    <div className="ck-champ ck-duree">
      <span>
        Durée <small>({duree(min)} à {duree(max)})</small>
      </span>
      <span className="ck-hms">
        {avecH && champ(h, "h", (v) => lire(v, mn, sec), Math.floor(max / 3600))}
        {champ(avecH ? mn : Math.floor(s / 60), "min", (v) => lire(avecH ? h : 0, v, sec), avecH ? 59 : Math.floor(max / 60))}
        {avecS && champ(sec, "s", (v) => lire(h, mn, v), 59)}
      </span>
    </div>
  );
}
