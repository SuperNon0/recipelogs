import Link from "next/link";
import { BadgeEuro, ChevronRight, ClipboardList, FileClock, FilePlus2, Library, Plus, ShoppingBasket, ShoppingCart, Star, Store, type LucideIcon } from "lucide-react";
import { RecipeSelectionProvider } from "@/components/RecipeSelection";
import { ShoppingListRow } from "@/components/ShoppingListMenus";
import { RecipeMenuProvider } from "@/components/recipe/RecipeMenu";
import { RecipeTable } from "@/components/recipe/RecipeTable";
import { InvoiceList } from "@/components/suppliers/InvoiceList";
import { OrderReminder } from "@/components/suppliers/OrderReminder";
import { RecettesExemple } from "./RecettesExemple";
import type { Access } from "@/lib/auth/permissions";
import { visibleRecipeWhere } from "@/lib/auth/visibility";
import { viewerCan, type Viewer } from "@/lib/auth/viewer";
import { exemplesEffacables } from "@/lib/depart";
import { DOCUMENTS, type Besoin, type ModuleCle } from "@/lib/modules";
import { rappelsCommandes } from "@/lib/orderReminders";
import { listPdfThemes } from "@/lib/pdfThemes";
import { listPendingInvoices, type PendingInvoiceItem } from "@/lib/pendingInvoices";
import { prisma } from "@/lib/prisma";
import { listProductionItems } from "@/lib/productionData";
import { listPurchaseOrders } from "@/lib/purchaseOrders";
import { listAllFolders, listRecipes, toRecipeRows, type RecipeListItem } from "@/lib/recipes";
import { listShoppingLists } from "@/lib/shopping";

/**
 * Les cases de l'accueil : chaque module y ajoute la sienne. Un nouveau module qui a quelque chose
 * à montrer tous les jours n'a qu'une entrée à écrire ici. Une case vide n'est pas affichée.
 */
type Contexte = { viewer: Viewer; off: ReadonlySet<ModuleCle> };
type Case = {
  cle: string;
  module: Besoin;
  /** Permission nécessaire (« read » sinon). */
  droit?: Access;
  /** Prend toute la largeur (tableau). */
  large?: boolean;
  charger: (c: Contexte) => Promise<React.ReactNode>;
};
type Raccourci = { href: string; nom: string; icon: LucideIcon; module: Besoin; droit?: Access };

/** Boutons du haut : ce qu'on vient faire le plus souvent, module par module. */
export const RACCOURCIS: Raccourci[] = [
  { href: "/recipes/new", nom: "Nouvelle recette", icon: Plus, module: "recettes", droit: "recipes.edit" },
  { href: "/production", nom: "Production", icon: ClipboardList, module: "production" },
  { href: "/factures", nom: "Ajouter une facture", icon: FilePlus2, module: "factures", droit: "costs.edit" },
  { href: "/fournisseurs/commandes", nom: "Commander", icon: ShoppingCart, module: "commandes", droit: "costs.edit" },
  { href: "/shopping/new", nom: "Liste de courses", icon: ShoppingBasket, module: "courses", droit: "shopping.edit" },
  { href: "/cookbooks/new", nom: "Nouveau cahier", icon: Library, module: "cahiers", droit: "cookbooks.edit" },
  { href: "/fournisseurs", nom: "Comparer les prix", icon: Store, module: "fournisseurs", droit: "costs.view" },
  { href: "/produits-vendus", nom: "Produits vendus", icon: BadgeEuro, module: "ventes", droit: "costs.view" },
];

const MAX = 4;
const pluriel = (n: number, mot: string) => `${n} ${mot}${n > 1 ? "s" : ""}`;

function Titre({ children, href, lien }: { children: React.ReactNode; href: string; lien: string }) {
  return (
    <div className="sect-title">
      <h2>{children}</h2>
      <Link href={href}>{lien}</Link>
    </div>
  );
}

function Ligne({ href, icon: Icon, nom, detail, droite }: { href: string; icon: LucideIcon; nom: string; detail?: string; droite?: string }) {
  return (
    <Link href={href} className="fl-row">
      <span className="ic">
        <Icon size={16} />
      </span>
      <span className="set-tx">
        <b>
          <span>{nom}</span>
        </b>
        {detail && <small>{detail}</small>}
      </span>
      {droite && <span className="num accueil-droite">{droite}</span>}
      <ChevronRight size={16} className="set-chev" />
    </Link>
  );
}

/** Les recettes en tableau, avec leur menu d'actions. */
async function Recettes({ recettes, dates }: { recettes: RecipeListItem[]; dates: "viewed" | "updated" }) {
  const [folders, themes] = await Promise.all([listAllFolders(), listPdfThemes()]);
  const dossiers = folders.map((f) => ({ id: f.id, name: f.name, color: f.color }));
  return (
    <RecipeMenuProvider folders={dossiers} themes={themes}>
      <RecipeSelectionProvider>
        <RecipeTable recipes={toRecipeRows(recettes)} folders={dossiers} from="/" dates={dates} />
      </RecipeSelectionProvider>
    </RecipeMenuProvider>
  );
}

const documentEnAttente = (d: PendingInvoiceItem) => ({
  // Une mercuriale se traite sur la fiche de son fournisseur, une facture sur la page Factures.
  href: d.kind === "facture" ? "/factures" : d.supplierId ? `/fournisseurs/${d.supplierId}` : "/fournisseurs/liste",
  nom: d.kind === "facture" ? "Facture" : `Mercuriale${d.supplierName ? ` ${d.supplierName}` : ""}`,
  detail: [d.pdf ? "PDF" : pluriel(d.pages, "page"), d.note].filter(Boolean).join(" · "),
});

export const CASES: Case[] = [
  {
    // Pack de départ d'un nouveau client : ses recettes d'exemple, à effacer ou à garder.
    cle: "exemples",
    module: "recettes",
    droit: "recipes.delete",
    large: true,
    charger: async ({ viewer }) => {
      const { effacer, gardees } = await exemplesEffacables();
      if (!effacer.length && !gardees.length) return null;
      return <RecettesExemple effacer={effacer} gardees={gardees.map((r) => r.name)} peutGarder={viewerCan(viewer, "recipes.edit")} />;
    },
  },
  {
    cle: "commandes",
    module: "commandes",
    droit: "costs.view",
    charger: async ({ viewer }) => {
      const { jour, rappels } = await rappelsCommandes();
      return rappels.length > 0 && <OrderReminder jour={jour} rappels={rappels} peutCommander={viewerCan(viewer, "costs.edit")} />;
    },
  },
  {
    cle: "documents",
    module: DOCUMENTS,
    droit: "costs.edit",
    charger: async () => {
      const attente = await listPendingInvoices();
      if (!attente.length) return null;
      return (
        <>
          <Titre href={documentEnAttente(attente[0]).href} lien={attente.length > MAX ? `Voir les ${attente.length}` : "Ouvrir"}>
            À traiter
          </Titre>
          <div className="fl-list">
            {attente.slice(0, MAX).map((d) => (
              <Ligne key={d.id} icon={FileClock} {...documentEnAttente(d)} />
            ))}
          </div>
        </>
      );
    },
  },
  {
    cle: "production",
    module: "production",
    charger: async () => {
      const items = await listProductionItems();
      if (!items.length) return null;
      return (
        <>
          <Titre href="/production" lien={items.length > MAX ? `Voir les ${items.length}` : "Fiche de production"}>
            À produire
          </Titre>
          <div className="fl-list">
            {items.slice(0, MAX).map((i) => (
              <Ligne
                key={i.id}
                href="/production"
                icon={ClipboardList}
                nom={i.name}
                droite={i.yieldLabel ? `${i.amount.toLocaleString("fr-FR")} ${i.yieldLabel}` : `× ${i.amount.toLocaleString("fr-FR")}`}
              />
            ))}
          </div>
        </>
      );
    },
  },
  {
    cle: "favoris",
    module: "recettes",
    large: true,
    charger: async () => {
      const favoris = await prisma.recipe.findMany({
        where: { favorite: true, ...(await visibleRecipeWhere()) },
        orderBy: { updatedAt: "desc" },
        take: 8,
        select: { id: true, name: true, folder: { select: { color: true } } },
      });
      if (!favoris.length) return null;
      return (
        <>
          <Titre href="/favorites" lien="Tous les favoris">
            Favoris
          </Titre>
          <div className="accueil-favoris">
            {favoris.map((f) => (
              <Link key={f.id} href={`/recipes/${f.id}?from=/`} className="fl-chip">
                {f.folder ? <span className="dot" style={{ background: f.folder.color }} /> : <Star size={13} />}
                {f.name}
              </Link>
            ))}
          </div>
        </>
      );
    },
  },
  {
    cle: "recettes",
    module: "recettes",
    large: true,
    charger: async ({ off }) => {
      // Les dernières ouvertes ; sans le module « Historique » (ou rien d'ouvert encore), les dernières modifiées.
      const ouvertes = off.has("historique") ? [] : await listRecipes({ recentlyViewed: 6 });
      const recettes = ouvertes.length ? ouvertes : await listRecipes({ limit: 6 });
      if (!recettes.length) return null;
      return (
        <>
          <Titre href="/recipes" lien="Toutes les recettes">
            {ouvertes.length ? "Ouvertes récemment" : "Récemment modifiées"}
          </Titre>
          <Recettes recettes={recettes} dates={ouvertes.length ? "viewed" : "updated"} />
        </>
      );
    },
  },
  {
    cle: "courses",
    module: "courses",
    charger: async () => {
      const [listes, coches] = await Promise.all([
        listShoppingLists(),
        prisma.shoppingListItem.groupBy({ by: ["shoppingListId"], where: { checked: true }, _count: { _all: true } }),
      ]);
      const coche = new Map(coches.map((c) => [c.shoppingListId, c._count._all]));
      // Les courses pas encore finies.
      const reste = listes.filter((l) => l._count.items > (coche.get(l.id) ?? 0));
      if (!reste.length) return null;
      return (
        <>
          <Titre href="/shopping" lien="Toutes les listes">
            Courses en cours
          </Titre>
          <div className="fl-list">
            {reste.slice(0, 3).map((l) => (
              <ShoppingListRow
                key={l.id}
                list={{ id: l.id, name: l.name, recipeNames: l.recipes.map((r) => r.recipe.name), total: l._count.items, checked: coche.get(l.id) ?? 0 }}
              />
            ))}
          </div>
        </>
      );
    },
  },
  {
    cle: "factures",
    module: "factures",
    droit: "costs.view",
    charger: async () => {
      const factures = await listPurchaseOrders({ limite: 3 });
      if (!factures.length) return null;
      return (
        <>
          <Titre href="/factures" lien="Toutes les factures">
            Dernières factures
          </Titre>
          <InvoiceList orders={factures} />
        </>
      );
    },
  },
];
