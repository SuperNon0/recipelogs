import type { Metadata, Viewport } from "next";
import "./globals.css";
import { preparerDepart } from "@/lib/depart";
import { droits } from "@/lib/droits";
import { moduleDeLaPage, moduleEteint, pageExplication, permissionsSansModules } from "@/lib/modules";
import { AppSidebar, AppTabBar, AppTopBar, type NavCounts } from "@/components/AppNav";
import { CommandPalette } from "@/components/ui/CommandPalette";
import { ZoomReset } from "@/components/ZoomReset";
import { AppGuard } from "@/components/AppGuard";
import { HorsLigne } from "@/components/HorsLigne";
import { DemarrageRapide } from "@/components/DemarrageRapide";
import { getSiteUrl } from "@/app/actions/settings";
import { prisma } from "@/lib/prisma";
import { APPLE_TOUCH_ICON } from "@/lib/apple-touch-icon";
import { headers } from "next/headers";
import Script from "next/script";
import { getViewer, realAccountOf, viewerCan, viewerPermissions } from "@/lib/auth/viewer";
import { PATH_HEADER, SEARCH_HEADER } from "@/lib/auth/path";
import { authMode } from "@/lib/auth/config";
import { safeReturnPath } from "@/lib/auth/oidc";
import { redirect } from "next/navigation";
import { ALL_PERMISSIONS } from "@/lib/auth/permissions";
import { PermissionsProvider } from "@/components/auth/Permissions";
import { AccessGate } from "@/components/auth/AccessGate";
import { ViewAsBanner } from "@/components/auth/AccessButtons";
import { DemoBanner } from "@/components/DemoBanner";
import { isDemo } from "@/lib/demo";
import { getAnnonces, type Annonces } from "@/lib/auth/passerelle";
import { isMaintenanceEmail } from "@/lib/auth/maintenance";
import { PlatformBanners } from "@/components/PlatformBanners";
import { LectureBanner } from "@/components/LectureBanner";
import { MaintenancePage } from "@/components/MaintenancePage";
import { SessionKeeper } from "@/components/auth/SessionKeeper";
import { hiddenCookbookIds, visibleRecipeWhere } from "@/lib/auth/visibility";
import { horsVariantes } from "@/lib/recipes";

// Le menu latéral affiche des compteurs lus en base : jamais de page figée au build.
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "RecipeLog",
  description: "Gestion de recettes de pâtisserie",
  appleWebApp: { capable: true, title: "RecipeLog", statusBarStyle: "black-translucent" },
  icons: {
    // Logo de l'onglet du navigateur. Écrit ici à la main : dès que `icons` est rempli,
    // Next.js n'ajoute plus tout seul src/app/icon.svg, et l'onglet restait sans logo.
    icon: [
      { url: "/icon.svg", type: "image/svg+xml" },
      { url: "/icons/icon-32.png", sizes: "32x32", type: "image/png" },
    ],
    // Icône de l'écran d'accueil de l'iPhone, intégrée à la page (voir apple-touch-icon.ts).
    apple: [{ url: APPLE_TOUCH_ICON, sizes: "180x180", type: "image/png" }],
  },
  // Anciens iPhone : ouvrir l'appli installée en plein écran, sans la barre de Safari.
  other: { "apple-mobile-web-app-capable": "yes" },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  // Couleur de la barre du téléphone : posée par encre.js d'après le thème affiché.
};

/* Design « encre » : avant l'affichage, relit l'accent et le thème gardés sur
   cet appareil (rien ne clignote). Ambre par défaut, thème automatique. */
const APPARENCE_AVANT_AFFICHAGE = `try {
  var p = JSON.parse(localStorage.getItem("encre-apparence") || "{}"), h = document.documentElement;
  if (p.accent) h.dataset.accent = p.accent;
  if (p.theme === "sombre") h.dataset.theme = "dark";
  else if (p.theme === "clair") h.dataset.theme = "light";
  else { h.dataset.theme = matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark"; h.dataset.encreAuto = ""; }
} catch (e) {}`;

/** <html> du design « encre » : accent ambre par défaut, pas d'historique pour
 *  les feuilles (Next.js a le sien), icônes lues dans /encre/icones.svg. */
function EncreHtml({ children }: { children: React.ReactNode }) {
  return (
    <html
      lang="fr"
      data-accent="ambre"
      data-accent-defaut="ambre"
      data-encre-sans-retour=""
      data-encre-sprite="/encre/icones.svg"
      suppressHydrationWarning
    >
      {children}
    </html>
  );
}

/** Sans les recettes : ni compteurs, ni dossiers dans le menu. */
const SANS_RECETTES: NavCounts = { recipes: 0, favorites: 0, cookbooks: 0, lists: 0, production: 0, noFolder: 0, folders: [] };

async function loadNavCounts(): Promise<NavCounts> {
  // Rôle limité à certaines catégories : les compteurs ne comptent que ses recettes.
  const vis = await visibleRecipeWhere();
  // Les variantes sont rangées sous leur recette : comptées avec elle, pas à part.
  const rangees = { AND: [await horsVariantes(), vis] };
  const [recipes, favorites, cookbooks, hiddenCookbooks, lists, production, noFolder, folders] = await Promise.all([
    prisma.recipe.count({ where: rangees }),
    prisma.recipe.count({ where: { favorite: true, ...vis } }),
    prisma.cookbook.count(),
    hiddenCookbookIds(),
    prisma.shoppingList.count(),
    prisma.productionItem.count({ where: { recipe: vis } }),
    prisma.recipe.count({ where: { folderId: null, ...rangees } }),
    prisma.folder.findMany({
      orderBy: { name: "asc" },
      select: { id: true, name: true, color: true, _count: { select: { recipes: { where: rangees } } } },
    }),
  ]);
  return {
    recipes,
    favorites,
    cookbooks: cookbooks - hiddenCookbooks.size,
    lists,
    production,
    noFolder,
    folders: folders.map((f) => ({ id: f.id, name: f.name, color: f.color, count: f._count.recipes })),
  };
}

export default async function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const h = await headers();
  const path = h.get(PATH_HEADER) ?? "";
  const viewer = await getViewer();
  // Partage public : pas de compte demandé (le middleware le garde en lecture seule).
  const gated = !path.startsWith("/share") && !viewerCan(viewer, "read");

  // Polices servies par le site lui-même (src/encre/polices.css, public/polices/).
  const fonts = (
    <head>
      <script dangerouslySetInnerHTML={{ __html: APPARENCE_AVANT_AFFICHAGE }} />
      <meta name="color-scheme" content="dark light" />
      <link rel="preload" href="/polices/archivo-latin.woff2" as="font" type="font/woff2" crossOrigin="" />
      <link rel="preload" href="/polices/dm-serif-display-latin.woff2" as="font" type="font/woff2" crossOrigin="" />
    </head>
  );
  const encreJs = <Script src="/encre/encre.js" strategy="afterInteractive" />;

  // Plateforme (connexion par Authentik) : pas encore connecté → page de connexion, puis retour ici.
  if (gated && viewer.kind === "anonymous" && authMode() === "oidc") {
    const search = h.get(SEARCH_HEADER) ?? "";
    redirect(`/auth/connexion?retour=${encodeURIComponent(safeReturnPath(`${path || "/"}${search}`))}`);
  }

  // Plateforme : maintenance en cours (page d'attente, sauf pour l'équipe RecipeLog) et bandeaux.
  const annonces: Annonces = authMode() === "oidc" ? await getAnnonces() : { maintenance: null, bandeaux: [] };
  const equipeRecipeLog = isMaintenanceEmail(viewer.kind === "unknown" ? viewer.email : realAccountOf(viewer)?.email);
  if (annonces.maintenance && !equipeRecipeLog && !path.startsWith("/share")) {
    return (
      <EncreHtml>
        {fonts}
        <body>
          <MaintenancePage message={annonces.maintenance.message} fin={annonces.maintenance.fin} logout />
          {encreJs}
        </body>
      </EncreHtml>
    );
  }

  // Comptes activés et visiteur sans accès : page de demande, d'attente, de refus ou de blocage.
  if (gated) {
    return (
      <EncreHtml>
        {fonts}
        <body>
          <AccessGate viewer={viewer} logout={authMode() === "oidc"} />
          {encreJs}
        </body>
      </EncreHtml>
    );
  }

  // Plateforme : modules coupés dans le panel admin (src/lib/modules.ts). « Mon offre » explique pourquoi.
  const { off, lecture } = await droits();
  const moduleIci = moduleDeLaPage(path);
  const eteint = moduleIci && moduleEteint([moduleIci], off);
  if (eteint) redirect(pageExplication(eteint));

  // Site tout neuf : les dossiers et les recettes d'exemple choisis à sa création.
  await preparerDepart();
  const [siteUrl, counts] = await Promise.all([getSiteUrl(), off.has("recettes") ? SANS_RECETTES : loadNavCounts()]);
  const viewingAs = viewer.kind === "account" && viewer.realAccount ? viewer.account : null;
  const perms = permissionsSansModules(viewerPermissions(viewer), off);
  // Permissions absentes : les boutons marqués data-needs="…" sont masqués (styles/auth.css).
  const missing = ALL_PERMISSIONS.filter((p) => !perms.includes(p));

  return (
    <EncreHtml>
      {fonts}
      <body data-no={missing.length ? missing.join(" ") : undefined}>
        <PermissionsProvider permissions={perms} modulesOff={[...off]}>
        <div className="app">
          <AppSidebar siteUrl={siteUrl} counts={counts} />
          <div className="main">
            <AppTopBar />
            {/* Bandeaux dans la colonne : sous la barre du téléphone, sans pousser le menu de côté. */}
            {isDemo() && <DemoBanner />}
            <PlatformBanners bandeaux={annonces.bandeaux} maintenanceEnCours={annonces.maintenance ? annonces.maintenance.message : null} />
            {lecture && !path.startsWith("/share") && <LectureBanner lecture={lecture} />}
            {viewingAs && <ViewAsBanner email={viewingAs.email} role={viewingAs.role?.name ?? "sans rôle"} />}
            <main className="app-main">
              <div className="app-content">{children}</div>
            </main>
          </div>
        </div>
        <AppTabBar />
        <CommandPalette />
        </PermissionsProvider>
        <ZoomReset />
        <AppGuard />
        <HorsLigne />
        <DemarrageRapide actif={process.env.RECIPELOG_DEMARRAGE_RAPIDE_OFF !== "1"} />
        {authMode() === "oidc" && viewer.kind === "account" && <SessionKeeper />}
        {encreJs}
      </body>
    </EncreHtml>
  );
}
