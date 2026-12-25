-- Une recette « figée » dans un cahier garde sa copie même si la recette d'origine est
-- supprimée : la ligne du cahier perd seulement son lien (recipe_id devient vide).
-- Les recettes « liées » sont retirées du cahier par l'application, avant la suppression.
ALTER TABLE "cookbooks_recipes" DROP CONSTRAINT "cookbooks_recipes_recipe_id_fkey";
ALTER TABLE "cookbooks_recipes" ALTER COLUMN "recipe_id" DROP NOT NULL;
ALTER TABLE "cookbooks_recipes" ADD CONSTRAINT "cookbooks_recipes_recipe_id_fkey"
  FOREIGN KEY ("recipe_id") REFERENCES "recipes"("id") ON DELETE SET NULL ON UPDATE CASCADE;
