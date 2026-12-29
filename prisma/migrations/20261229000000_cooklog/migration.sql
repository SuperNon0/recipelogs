-- Module CookLog (robot Monsieur Cuisine) : étapes en blocs, robots reliés, liaisons, ordres.
-- Rien n'est modifié dans les tables existantes.
CREATE TABLE "cooklog_recipes" (
    "recipe_id" INTEGER NOT NULL,
    "steps" JSONB NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "previous" JSONB,
    "edited_by" VARCHAR(80),
    CONSTRAINT "cooklog_recipes_pkey" PRIMARY KEY ("recipe_id")
);
ALTER TABLE "cooklog_recipes" ADD CONSTRAINT "cooklog_recipes_recipe_id_fkey" FOREIGN KEY ("recipe_id") REFERENCES "recipes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "cooklog_robots" (
    "id" SERIAL NOT NULL,
    "name" VARCHAR(80) NOT NULL,
    "model" VARCHAR(80),
    "app_version" VARCHAR(40),
    "key_hash" TEXT NOT NULL,
    "rights" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_seen_at" TIMESTAMP(3),
    "revoked_at" TIMESTAMP(3),
    "status" JSONB,
    "status_at" TIMESTAMP(3),
    CONSTRAINT "cooklog_robots_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "cooklog_robots_key_hash_key" ON "cooklog_robots"("key_hash");

CREATE TABLE "cooklog_pairings" (
    "code" VARCHAR(12) NOT NULL,
    "secret_hash" TEXT NOT NULL,
    "name" VARCHAR(80) NOT NULL,
    "model" VARCHAR(80),
    "app_version" VARCHAR(40),
    "ip" VARCHAR(64),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "state" VARCHAR(12) NOT NULL DEFAULT 'attente',
    "robot_id" INTEGER,
    "key_once" TEXT,
    CONSTRAINT "cooklog_pairings_pkey" PRIMARY KEY ("code")
);
CREATE INDEX "cooklog_pairings_created_at_idx" ON "cooklog_pairings"("created_at");

CREATE TABLE "cooklog_commands" (
    "id" SERIAL NOT NULL,
    "robot_id" INTEGER NOT NULL,
    "type" VARCHAR(20) NOT NULL,
    "payload" JSONB NOT NULL DEFAULT '{}',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "delivered_at" TIMESTAMP(3),
    "done_at" TIMESTAMP(3),
    "result" VARCHAR(12),
    "message" VARCHAR(300),
    CONSTRAINT "cooklog_commands_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "cooklog_commands_robot_id_done_at_idx" ON "cooklog_commands"("robot_id", "done_at");
ALTER TABLE "cooklog_commands" ADD CONSTRAINT "cooklog_commands_robot_id_fkey" FOREIGN KEY ("robot_id") REFERENCES "cooklog_robots"("id") ON DELETE CASCADE ON UPDATE CASCADE;
