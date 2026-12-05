ALTER TABLE "spelling_lists" ADD COLUMN "full_at" timestamp with time zone;--> statement-breakpoint
-- By hand: a list whose words all stand at the top already (rung 4) has
-- nothing left to fill. Marked now, so that no later miss and recovery is
-- paid as filling it.
UPDATE "spelling_lists" l SET "full_at" = now() WHERE NOT EXISTS (SELECT 1 FROM "spelling_words" w LEFT JOIN "spelling_progress" p ON p."player_id" = l."player_id" AND p."word" = w."word" WHERE w."list_id" = l."id" AND coalesce(p."rung", 0) < 4);
