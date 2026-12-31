import Link from "next/link";
import { redirect } from "next/navigation";
import { Compass } from "lucide-react";
import { SearchField } from "@/components/ui/SearchField";
import { EmptyState } from "@/components/EmptyState";
import { CASES, RACCOURCIS } from "@/components/accueil/cases";
import { preparerDepart } from "@/lib/depart";
import { modulesCoupes } from "@/lib/droits";
import { besoinCoupe } from "@/lib/modules";
import { requirePage } from "@/lib/auth/guard";
import { viewerCan } from "@/lib/auth/viewer";
import { FUSEAU } from "@/lib/orderDays";

export const dynamic = "force-dynamic";

/** Avant, la liste des recettes était ici : ses adresses gardées en favori ouvrent la nouvelle page. */
const ANCIENS = ["folder", "category", "tag", "q", "variantes"];

/**
 * Accueil : ce qu'il y a à commander, à traiter, à produire, et les dernières recettes. Chaque
 * module y ajoute sa case (src/components/accueil/cases.tsx), donc la page marche quelle que soit
 * la formule.
 */
export default async function HomePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const viewer = await requirePage("read");
  const sp = await searchParams;
  const garde = ANCIENS.filter((k) => typeof sp[k] === "string");
  if (garde.length) redirect(`/recipes?${new URLSearchParams(garde.map((k) => [k, sp[k] as string]))}`);

  await preparerDepart();
  const off = await modulesCoupes();
  const ouverte = (c: { module: Parameters<typeof besoinCoupe>[0][number]; droit?: Parameters<typeof viewerCan>[1] }) => !besoinCoupe([c.module], off) && viewerCan(viewer, c.droit ?? "read");
  const raccourcis = RACCOURCIS.filter(ouverte);
  const cases = (await Promise.all(CASES.filter(ouverte).map(async (c) => ({ ...c, contenu: await c.charger({ viewer, off }) })))).filter((c) => c.contenu);

  return (
    <>
      <div className="page-head">
        <h1>Accueil</h1>
        <p className="sub accueil-jour">{new Date().toLocaleDateString("fr-FR", { timeZone: FUSEAU, weekday: "long", day: "numeric", month: "long" })}</p>
      </div>

      <SearchField />

      {raccourcis.length > 0 && (
        <nav className="q-tuiles accueil-raccourcis" aria-label="Raccourcis">
          {raccourcis.map(({ href, nom, icon: Icon }) => (
            <Link key={href} href={href} className="qt">
              <Icon size={22} />
              {nom}
            </Link>
          ))}
        </nav>
      )}

      {cases.length > 0 ? (
        <div className="accueil-cases">
          {cases.map((c) => (
            <section key={c.cle} className={c.large ? "large" : undefined}>
              {c.contenu}
            </section>
          ))}
        </div>
      ) : (
        <EmptyState
          icon={Compass}
          title={raccourcis.length ? "Rien pour l'instant" : "Bienvenue"}
          description={
            raccourcis.length
              ? "Ce qu'il y a à faire et tes derniers ajouts s'afficheront ici. Commence avec un des boutons ci-dessus."
              : "Aucune partie de RecipeLog n'est ouverte pour ton compte. Demande à la personne qui gère le site."
          }
        />
      )}
    </>
  );
}
