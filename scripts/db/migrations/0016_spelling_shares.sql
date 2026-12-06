CREATE TABLE "spelling_shares" (
	"token" text PRIMARY KEY NOT NULL,
	"list_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "spelling_shares_list_id_unique" UNIQUE("list_id")
);
--> statement-breakpoint
ALTER TABLE "spelling_shares" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "spelling_shares" ADD CONSTRAINT "spelling_shares_list_id_spelling_lists_id_fk" FOREIGN KEY ("list_id") REFERENCES "public"."spelling_lists"("id") ON DELETE cascade ON UPDATE no action;