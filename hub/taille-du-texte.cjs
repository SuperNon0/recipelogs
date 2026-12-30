/**
 * PostCSS : toutes les tailles de texte de RecipeLog suivent « Taille du texte » (Paramètres → Apparence du hub, jeton --tt).
 * 13px devient calc(13px * var(--tt, 1)). Fait au build : rien à écrire dans les styles.
 */
const PX = /(?<![\w.(-])(\d*\.?\d+)px/;
module.exports = () => ({
  postcssPlugin: "recipelog-taille-du-texte",
  Once(racine) {
    racine.walkDecls(/^font(-size)?$/, (d) => {
      if (d.value.includes("--tt") || d.value.includes("--t-scale")) return;
      d.value = d.value.replace(PX, "calc($1px * var(--tt, 1))");
    });
  },
});
module.exports.postcss = true;
