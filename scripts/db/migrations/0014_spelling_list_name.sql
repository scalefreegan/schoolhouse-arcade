ALTER TABLE "spelling_lists" ADD COLUMN "name" text;--> statement-breakpoint
-- By hand: the lists there already are named in the order each player was given them.
UPDATE "spelling_lists" AS l SET "name" = 'Spelling List ' || x.n
FROM (SELECT "id", row_number() OVER (PARTITION BY "player_id" ORDER BY "created_at", "id") AS n FROM "spelling_lists") AS x
WHERE x."id" = l."id" AND l."name" IS NULL;
