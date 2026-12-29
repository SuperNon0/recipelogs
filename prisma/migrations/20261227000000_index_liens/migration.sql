-- Index sur les liens suivis à chaque ouverture de page (fiche d'un ingrédient, courses, historique)
-- et à chaque suppression : sans eux, la base relisait toute la table.
CREATE INDEX IF NOT EXISTS "account_recipe_views_recipe_id_idx" ON "account_recipe_views"("recipe_id");
CREATE INDEX IF NOT EXISTS "ingredients_ingredient_base_id_idx" ON "ingredients"("ingredient_base_id");
CREATE INDEX IF NOT EXISTS "ingredients_base_chosen_product_id_idx" ON "ingredients_base"("chosen_product_id");
CREATE INDEX IF NOT EXISTS "shopping_list_items_recipe_id_idx" ON "shopping_list_items"("recipe_id");
CREATE INDEX IF NOT EXISTS "shopping_list_recipes_recipe_id_idx" ON "shopping_list_recipes"("recipe_id");
