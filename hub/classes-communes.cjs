/**
 * Interface commune du hub : au build, chaque brique de RecipeLog reçoit aussi la classe du hub (bouton « btn »,
 * carte « carte », puce « chip »), donc son dessin et ses animations. RecipeLog ne redessine pas ces briques :
 * quand le hub les change, elles changent ici aussi, y compris dans le code qui arrive de beta-instance.
 */
const PAIRES = [
  ["fl-btn", "btn sm"],
  ["fl-btn-primary", "pri"],
  ["fl-btn-ghost", "gh"],
  ["fl-btn-danger", "dn"],
  ["fl-btn-pending", "prg"],
  ["fl-btn-icon", "ico"],
  ["fl-chip", "chip"],
  ["fl-card", "carte"],
];

/** « fl-btn fl-btn-primary » → « btn sm fl-btn pri fl-btn-primary ». Un sélecteur (« .fl-btn ») n'est pas touché. */
const communes = (texte) =>
  PAIRES.reduce((t, [a, b]) => t.replace(new RegExp(`(?<![\\w.-])${a}(?![\\w-])`, "g"), `${b} ${a}`), texte);

module.exports = function (source) {
  return communes(source);
};
module.exports.communes = communes;
