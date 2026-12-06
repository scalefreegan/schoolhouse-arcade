CREATE TABLE "spelling_word_clips" (
	"key" text PRIMARY KEY NOT NULL,
	"audio" "bytea" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "spelling_word_clips" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
-- By hand: the words already recorded for an arcade become the whole site's (one copy of each).
INSERT INTO "spelling_word_clips" ("key", "audio", "created_at")
SELECT DISTINCT ON (c."key") c."key", c."audio", c."created_at"
FROM "spelling_clips" AS c
WHERE c."key" IN (SELECT "clip" FROM "spelling_words")
ORDER BY c."key", c."created_at"
ON CONFLICT DO NOTHING;
