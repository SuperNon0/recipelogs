/** Adresse d'API inconnue : une réponse courte en JSON. */
const introuvable = () => Response.json({ error: "Adresse inconnue." }, { status: 404, headers: { "Cache-Control": "no-store" } });

export const dynamic = "force-dynamic";
export { introuvable as GET, introuvable as POST, introuvable as PUT, introuvable as PATCH, introuvable as DELETE };
