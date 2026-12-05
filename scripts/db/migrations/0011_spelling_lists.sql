CREATE TABLE "spelling_clips" (
	"arcade_id" uuid NOT NULL,
	"key" text NOT NULL,
	"audio" "bytea" NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "spelling_clips_arcade_id_key_pk" PRIMARY KEY("arcade_id","key")
);
--> statement-breakpoint
ALTER TABLE "spelling_clips" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "spelling_lists" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"player_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"retired_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "spelling_lists" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "spelling_progress" (
	"player_id" uuid NOT NULL,
	"word" text NOT NULL,
	"rung" smallint DEFAULT 0 NOT NULL,
	"sealed" boolean DEFAULT false NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "spelling_progress_player_id_word_pk" PRIMARY KEY("player_id","word")
);
--> statement-breakpoint
ALTER TABLE "spelling_progress" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "spelling_words" (
	"list_id" uuid NOT NULL,
	"position" smallint NOT NULL,
	"word" text NOT NULL,
	"sentence" text,
	"clip" text NOT NULL,
	"sentence_clip" text,
	CONSTRAINT "spelling_words_list_id_word_pk" PRIMARY KEY("list_id","word")
);
--> statement-breakpoint
ALTER TABLE "spelling_words" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "spelling_clips" ADD CONSTRAINT "spelling_clips_arcade_id_arcades_id_fk" FOREIGN KEY ("arcade_id") REFERENCES "public"."arcades"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "spelling_lists" ADD CONSTRAINT "spelling_lists_player_id_players_id_fk" FOREIGN KEY ("player_id") REFERENCES "public"."players"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "spelling_progress" ADD CONSTRAINT "spelling_progress_player_id_players_id_fk" FOREIGN KEY ("player_id") REFERENCES "public"."players"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "spelling_words" ADD CONSTRAINT "spelling_words_list_id_spelling_lists_id_fk" FOREIGN KEY ("list_id") REFERENCES "public"."spelling_lists"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "spelling_lists_player" ON "spelling_lists" USING btree ("player_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "spelling_lists_one_in_use" ON "spelling_lists" USING btree ("player_id") WHERE "spelling_lists"."retired_at" is null;