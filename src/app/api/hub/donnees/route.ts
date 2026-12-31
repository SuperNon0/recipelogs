import { signalerErreur } from "@/lib/hub/erreurs";
import { join } from "node:path";
import { revalidatePath } from "next/cache";
import { hubMode, INTERNE_HEADER, vientDeLaFacade } from "@/lib/auth/hub";
import { ImportRefuse, apercu, exporterTout, importerTout, verifier } from "@/lib/hub/donnees";

export const dynamic = "force-dynamic";

/** Mes données (hub/serveur.ts → kit.donnees) : seule la façade appelle, avec un en-tête qu'elle retire à toute demande venue de dehors. */
const refus = (req: Request) =>
  hubMode() && vientDeLaFacade(req.headers) && req.headers.get(INTERNE_HEADER) === "1" ? null : Response.json({ error: "Adresse inconnue." }, { status: 404 });

export async function GET(req: Request) {
  return refus(req) ?? Response.json(await exporterTout());
}

export async function POST(req: Request) {
  const non = refus(req);
  if (non) return non;
  try {
    const { donnees, confirmer } = (await req.json()) as { donnees: unknown; confirmer: boolean };
    const d = verifier(donnees);
    if (!confirmer) return Response.json({ texte: await apercu(d) });
    const texte = await importerTout(d, join(process.env.PASSERELLE_DONNEES || "data/kit"));
    revalidatePath("/", "layout");
    return Response.json({ texte });
  } catch (e) {
    if (e instanceof ImportRefuse) return Response.json({ refus: e.message }, { status: 422 });
    console.error("Import des données :", e);
    await signalerErreur(e, "Import des données");
    return Response.json({ refus: "L'import a échoué : la base n'a pas changé. Le détail est dans le journal du site." }, { status: 422 });
  }
}
