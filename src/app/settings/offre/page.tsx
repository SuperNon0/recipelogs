import { hubMode } from "@/lib/auth/hub";
import { redirect } from "next/navigation";
import Link from "next/link";
import { Check, ChevronLeft, Download, Lock } from "lucide-react";
import { DemandeOffre } from "@/components/settings/DemandeOffre";
import { Help } from "@/components/ui/Help";
import { authMode } from "@/lib/auth/config";
import { requirePage } from "@/lib/auth/guard";
import { listerDemandes } from "@/lib/auth/passerelle";
import { realAccountOf } from "@/lib/auth/viewer";
import { droits, type Droits } from "@/lib/droits";
import { GROUPES } from "@/lib/fiches";
import { MODULE_CLES, estModule, ficheDe, type ModuleCle } from "@/lib/modules";
import { compteurs, gereOffre, jourEnLettres, phraseDemande, type Compteur, type Sujet } from "@/lib/offre";

export const dynamic = "force-dynamic";

const nombre = (n: number) => n.toLocaleString("fr-FR");

/**
 * Mon offre : la formule du site, où il en est, et ce qui est compris ou non. C'est aussi ici
 * qu'arrive quelqu'un qui ouvre la page d'une partie coupée (?module=…) ou qui veut modifier un
 * site en lecture seule : au lieu de le renvoyer sans rien dire, on lui explique.
 */
export default async function OffrePage({ searchParams }: { searchParams: Promise<{ module?: string }> }) {
  if (hubMode()) redirect("/parametres");
  const viewer = await requirePage("read");
  const { module: ouverte } = await searchParams;
  const { off, limites, offre, options, essaiFin, lecture } = await droits();
  const demande = estModule(ouverte) && off.has(ouverte) ? ouverte : null;
  const gere = gereOffre(viewer);
  const email = realAccountOf(viewer)?.email?.toLowerCase();

  // Demandes déjà parties et pas encore réglées : on ne propose pas de les refaire.
  const support = gere && authMode() === "oidc" && !!email;
  const [envoyees, chiffres] = await Promise.all([support ? listerDemandes(email!) : null, gere ? compteurs(off, limites) : []]);
  const enCours = envoyees?.ok ? envoyees.demandes.filter((d) => d.statut !== "ferme").map((d) => d.messages[0]?.texte ?? "") : [];
  const bouton = (sujet: Sujet, texte: string, principal = false) =>
    support && <DemandeOffre sujet={sujet} phrase={phraseDemande(sujet)} texte={texte} principal={principal} dejaEnvoyee={enCours.some((t) => t.startsWith(phraseDemande(sujet)))} />;

  const compris = MODULE_CLES.filter((m) => !off.has(m));
  const absents = MODULE_CLES.filter((m) => off.has(m));

  return (
    <div className="set-page">
      <a href="/parametres" className="crumb">
        <ChevronLeft size={14} /> Paramètres
      </a>
      <div className="page-head">
        <h1>
          Mon offre{" "}
          <Help title="Mon offre" example="Ton offre comprend 30 lectures par mois et tu en as fait 12 : il t'en reste 18 jusqu'à la fin du mois.">
            Ce que ton RecipeLog comprend, et où tu en es. Une partie qui n&apos;est pas dans ton offre n&apos;apparaît nulle part ailleurs sur le site. Si
            tu l&apos;avais avant, ce que tu y as mis n&apos;est pas effacé : tout revient dès qu&apos;elle est ouverte.
          </Help>
        </h1>
        <p className="sub">Ce que ton RecipeLog comprend{gere && ", et où tu en es"}</p>
      </div>

      {demande && (
        <section className="acct-card offre-info">
          <h2>« {ficheDe(demande).nom} » n&apos;est pas dans ton offre</h2>
          <p>{ficheDe(demande).phrase}</p>
          <p className="set-note">
            C&apos;est pour ça que la page demandée ne s&apos;ouvre pas. Si tu t&apos;en servais avant, rien n&apos;est effacé : tout revient dès que cette partie est
            ouverte.{!gere && " Demande à la personne qui gère ton RecipeLog."}
          </p>
          <div>{bouton(demande, "Demander cette partie", true)}</div>
        </section>
      )}

      <Formule offre={offre} options={options} essaiFin={essaiFin} lecture={lecture}>
        {lecture && (
          <Link href="/settings/export" className="fl-btn fl-btn-secondary">
            <Download size={15} /> Tout exporter
          </Link>
        )}
        {(lecture || essaiFin) && bouton("continuer", "Continuer avec RecipeLog", !!lecture)}
        {!lecture && !essaiFin && bouton("plus", "Demander une offre plus grande")}
      </Formule>

      {chiffres.length > 0 && (
        <>
          <div className="sect-title">
            <h2>Où tu en es</h2>
          </div>
          <div className="fl-list">
            {chiffres.map((c) => (
              <LigneCompteur key={c.nom} c={c} />
            ))}
          </div>
        </>
      )}

      <div className="sect-title">
        <h2>Compris dans ton offre</h2>
      </div>
      <Modules cles={compris} icone={<Check size={16} />} />

      {absents.length > 0 && (
        <>
          <div className="sect-title">
            <h2>Pas dans ton offre</h2>
          </div>
          <Modules cles={absents} icone={<Lock size={15} />} off={off}>
            {(m) => m !== demande && bouton(m, "Demander")}
          </Modules>
        </>
      )}
    </div>
  );
}

function Formule({ offre, options, essaiFin, lecture, children }: Pick<Droits, "offre" | "options" | "essaiFin" | "lecture"> & { children: React.ReactNode }) {
  return (
    <section className="acct-card offre-info" data-lecture={lecture ? "" : undefined}>
      <h2>{offre ? `Formule ${offre}` : "Ton RecipeLog"}</h2>
      {options.length > 0 && (
        <p>
          En plus : <b>{options.map((o) => (o.nb > 1 ? `${o.nb} × ${o.nom}` : o.nom)).join(", ")}</b>
        </p>
      )}
      {lecture === "essai" ? (
        <p>
          Ton essai {essaiFin ? `s'est terminé le ${jourEnLettres(essaiFin)}` : "est terminé"}. Tu peux encore tout lire, tout imprimer et tout exporter, mais plus rien créer
          ni modifier, ni toi, ni Claude, ni l&apos;IA. Rien n&apos;est effacé : tout repart dès que tu choisis une formule.
        </p>
      ) : lecture ? (
        <p>
          Ton RecipeLog est en lecture seule. Tu peux tout lire, tout imprimer et tout exporter, mais plus rien créer ni modifier, ni toi, ni Claude, ni l&apos;IA. Rien
          n&apos;est effacé : écris-nous pour le rouvrir.
        </p>
      ) : essaiFin ? (
        <p>
          Essai jusqu&apos;au {jourEnLettres(essaiFin)}. Après cette date, tu pourras toujours tout lire et tout exporter, mais plus rien modifier tant que tu n&apos;as pas choisi une
          formule. Rien ne sera effacé.
        </p>
      ) : (
        <p>Tout ce qui est coché plus bas est ouvert sur ton site.</p>
      )}
      <div className="acct-actions offre-boutons">{children}</div>
    </section>
  );
}

function LigneCompteur({ c }: { c: Compteur }) {
  const unite = c.unite ? ` ${c.unite}` : "";
  const part = c.max ? Math.min(100, Math.round((c.utilise / c.max) * 100)) : null;
  return (
    <div className="fl-row offre-compteur">
      <div className="offre-compteur-tete">
        <span>
          {c.nom}
          <Help title={c.nom}>{c.aide}</Help>
        </span>
        <span className="num">{c.max === null ? `${nombre(c.utilise)}${unite}, sans limite` : `${nombre(c.utilise)} sur ${nombre(c.max)}${unite}`}</span>
      </div>
      {part !== null && (
        <div className="set-progress" role="progressbar" aria-valuenow={part} aria-valuemin={0} aria-valuemax={100} aria-label={c.nom}>
          <div style={{ width: `${part}%`, background: part >= 100 ? "var(--danger)" : part >= 80 ? "var(--accent-3)" : "var(--accent)" }} />
        </div>
      )}
    </div>
  );
}

function Modules({ cles, icone, off, children }: { cles: ModuleCle[]; icone: React.ReactNode; off?: ReadonlySet<ModuleCle>; children?: (m: ModuleCle) => React.ReactNode }) {
  return (
    <div className="fl-list">
      {GROUPES.flatMap((g) => cles.filter((m) => ficheDe(m).groupe === g)).map((m) => {
        const f = ficheDe(m);
        const manque = (f.besoins ?? []).filter((b) => off?.has(b as ModuleCle)).map((b) => `« ${ficheDe(b as ModuleCle).nom} »`);
        return (
          <div key={m} className="fl-row offre-module" data-absent={off ? "" : undefined}>
            <span className="ic">{icone}</span>
            <span className="set-tx">
              <b>
                <span>{f.nom}</span>
              </b>
              <small>
                {f.phrase}
                {manque.length > 0 && ` Va avec ${manque.join(" et ")}.`}
              </small>
            </span>
            {children?.(m)}
          </div>
        );
      })}
    </div>
  );
}
